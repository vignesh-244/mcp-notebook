/**
 * Chat — `ask`, conversation history.
 *
 * Note: `ask` does NOT use batchexecute. It POSTs to a custom streaming
 * endpoint (GenerateFreeFormStreamed). The body is form-encoded with an
 * `f.req` field whose value is JSON, and the response is the same chunked
 * `<bytes>\n<json>\n` framing as batchexecute (but with different payload
 * shapes inside each chunk).
 */

import { ProtocolError } from "../errors.js";
import type { RpcValue } from "../rpc/encoder.js";
import type { RpcClient } from "../rpc/client.js";
import {
  parseChunkedResponse,
  stripAntiXssi,
} from "../rpc/decoder.js";
import {
  ChatGoal,
  ChatResponseLength,
  RpcMethod,
} from "../rpc/types.js";

import {
  asArray,
  asNumber,
  asString,
  getPath,
  notebookSourcePath,
  sourceIdsTriple,
} from "./_helpers.js";
import type { AskResult, ChatReference, ChatTurn } from "./types.js";

/** Build the `f.req` payload for a chat request. */
function buildChatFReq(
  notebookId: string,
  question: string,
  conversationHistory: RpcValue,
  conversationId: string | null,
  sourceIds: readonly string[],
): RpcValue {
  // Inner array, then wrap as `[null, JSON.stringify(inner)]`.
  const inner: RpcValue = [
    sourceIdsTriple(sourceIds),
    question,
    conversationHistory,
    [2, null, [1], [1]],
    conversationId,
    null,
    null,
    notebookId,
    1,
  ];
  return [null, JSON.stringify(inner)];
}

/** Form-encode the chat body (matches the batchexecute body format). */
function encodeChatBody(fReq: RpcValue, csrfToken: string): string {
  return (
    `f.req=${encodeURIComponent(JSON.stringify(fReq))}` +
    `&at=${encodeURIComponent(csrfToken)}&`
  );
}

/**
 * Walk parsed chat chunks and extract the final answer + conversation ID.
 *
 * Observed frame shape (from a live capture):
 *   [["wrb.fr", null, "<stringified JSON>", …]]
 *
 * The stringified JSON decodes to:
 *   [[
 *     "<answer text>",               // [0][0] — progressively grows
 *     null,
 *     [ "<turn_id>", "<conversation_id>", <ts> ],  // [0][2]
 *     null,
 *     [ [ [ <block>, <block>, … ], null, null, null, <turn_type> ] ],
 *     null, null, null,
 *     <is_partial?>                  // false on the final chunk
 *   ]]
 *
 * The server streams the answer one progressively-longer string at a time.
 * Keeping the longest string we see gives us the final answer reliably, even
 * if chunks arrive out of order.
 *
 * `turn_type`: 2 = intermediate "thought" chunk, 1 = final answer. We prefer
 * the last `turn_type==1` chunk when picking the answer.
 */
function parseChatChunks(chunks: RpcValue[]): {
  answer: string;
  references: ChatReference[];
  conversationId: string | null;
  turnNumber: number;
} {
  let bestAnswer = "";
  let bestAnswerIsFinal = false;
  let conversationId: string | null = null;
  let turnNumber = 0;
  const references: ChatReference[] = [];

  for (const chunk of chunks) {
    if (!Array.isArray(chunk)) continue;
    // Chat wraps each frame in an extra array: [[...]].
    const items: RpcValue[] = Array.isArray(chunk[0]) ? chunk : [chunk];
    for (const item of items) {
      if (!Array.isArray(item)) continue;
      if (item[0] !== "wrb.fr") continue;
      const rawPayload = item[2];
      if (typeof rawPayload !== "string") continue;

      // The useful payload is a JSON-encoded string that itself decodes to
      // a nested array. Skip non-JSON frames silently.
      let decoded: RpcValue;
      try {
        decoded = JSON.parse(rawPayload) as RpcValue;
      } catch {
        continue;
      }

      // Skip `di` / `af.httprm` / `e` housekeeping frames.
      const inner = getPath(decoded, [0]);
      if (!Array.isArray(inner)) continue;

      const text = asString(inner[0]);
      const turnType = asNumber(getPath(inner, [4, 0, 4]));
      const cid = asString(getPath(inner, [2, 1]));
      if (cid && !conversationId) conversationId = cid;

      if (text && typeof text === "string") {
        const isFinal = turnType === 1;
        // Prefer the longest "final" answer we see; fall back to longest
        // overall if we never see one marked final.
        if (isFinal) {
          if (!bestAnswerIsFinal || text.length > bestAnswer.length) {
            bestAnswer = text;
            bestAnswerIsFinal = true;
          }
        } else if (!bestAnswerIsFinal && text.length > bestAnswer.length) {
          bestAnswer = text;
        }
      }

      if (turnType !== undefined && turnType > turnNumber) turnNumber = turnType;

      // References: observed at inner[4][0][0][i] as citation blocks, but
      // the exact shape varies. We surface whatever source IDs we can pull
      // from the block tree without being strict about the container shape.
      const blocks = asArray(getPath(inner, [4, 0, 0]) ?? null);
      for (const block of blocks) {
        collectRefs(block, references);
      }
    }
  }

  return { answer: bestAnswer, references, conversationId, turnNumber };
}

/**
 * Best-effort citation extraction. Blocks carry `[start, end, [[[start, end,
 * [text, [...], [[sourceIds]]]]]]]` in observed responses; refs attached to
 * a block show up in slot [2][1]/[2][2]/[2][3] depending on the response.
 * Rather than hard-code a fragile path, we recurse and pull out any
 * string that looks like a UUID plus adjacent text.
 */
function collectRefs(node: RpcValue, out: ChatReference[]): void {
  if (!Array.isArray(node)) return;
  for (const child of node) {
    if (Array.isArray(child)) {
      const first = child[0];
      if (
        typeof first === "string" &&
        /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(first)
      ) {
        const cited = asString(child[1]) ?? asString(child[2]) ?? "";
        out.push({
          sourceId: first,
          citedText: cited,
          citationNumber: out.length + 1,
        });
      } else {
        collectRefs(child, out);
      }
    }
  }
}

export async function ask(
  rpc: RpcClient,
  args: {
    notebookId: string;
    question: string;
    conversationId?: string | undefined;
    sourceIds?: readonly string[];
    timeoutMs?: number;
  },
): Promise<AskResult> {
  const { notebookId, question, conversationId, sourceIds = [], timeoutMs = 180_000 } = args;
  const isFollowUp = Boolean(conversationId);
  const fReq = buildChatFReq(notebookId, question, null, conversationId ?? null, sourceIds);
  const body = encodeChatBody(fReq, rpc.auth.csrfToken);
  const raw = await rpc.chatRaw(body, notebookSourcePath(notebookId), timeoutMs);
  const chunks = parseChunkedResponse(stripAntiXssi(raw));
  const parsed = parseChatChunks(chunks);
  if (!parsed.answer) {
    throw new ProtocolError(
      "Chat response did not contain an answer. Possible auth issue or rate limit.",
      { preview: raw.slice(0, 500) },
    );
  }
  return {
    answer: parsed.answer,
    conversationId: parsed.conversationId ?? conversationId ?? "",
    turnNumber: parsed.turnNumber,
    isFollowUp,
    references: parsed.references,
  };
}

export async function getLastConversationId(
  rpc: RpcClient,
  notebookId: string,
): Promise<string | null> {
  const result = await rpc.call(
    RpcMethod.GET_LAST_CONVERSATION_ID,
    [[], null, notebookId, 1],
    { sourcePath: notebookSourcePath(notebookId), allowNull: true },
  );
  return asString(getPath(result, [0, 0, 0])) ?? null;
}

export async function getConversationTurns(
  rpc: RpcClient,
  notebookId: string,
  conversationId: string,
  limit = 50,
): Promise<ChatTurn[]> {
  const result = await rpc.call(
    RpcMethod.GET_CONVERSATION_TURNS,
    [[], null, null, conversationId, limit],
    { sourcePath: notebookSourcePath(notebookId), allowNull: true },
  );
  const turns = asArray(getPath(result, [0, 0]) ?? null);
  return turns
    .map((t): ChatTurn | null => {
      if (!Array.isArray(t)) return null;
      const text = asString(getPath(t, [0])) ?? "";
      const role = asNumber(getPath(t, [2])) === 1 ? "question" : "answer";
      return { role, text };
    })
    .filter((t): t is ChatTurn => t !== null);
}

export async function configureChat(
  rpc: RpcClient,
  notebookId: string,
  options: {
    mode?: keyof typeof ChatGoal;
    persona?: string | undefined;
    responseLength?: keyof typeof ChatResponseLength;
  },
): Promise<void> {
  const goalCode = options.mode ? ChatGoal[options.mode] : ChatGoal.DEFAULT;
  const lengthCode = options.responseLength
    ? ChatResponseLength[options.responseLength]
    : ChatResponseLength.DEFAULT;
  const goalArray: RpcValue = options.persona
    ? [goalCode, options.persona]
    : [goalCode];

  await rpc.call(
    RpcMethod.RENAME_NOTEBOOK,
    [
      notebookId,
      [[null, null, null, null, null, null, null, [goalArray, [lengthCode]]]],
    ],
    { sourcePath: notebookSourcePath(notebookId), allowNull: true },
  );
}
