/**
 * Research — start a fast/deep research job, poll for results, import them.
 *
 * Response shape for POLL_RESEARCH (verified against live API):
 *   result = [[ task_envelope, task_envelope, … ]]
 *
 *   task_envelope = [
 *     <task_id>,                          // [0]
 *     [                                   // [1] task_info
 *       <notebook_id>,                    //   [1][0]
 *       [<query>, <source_type>],         //   [1][1]
 *       <mode>,                           //   [1][2]   1 = fast, 5 = deep
 *       [                                 //   [1][3]   results container
 *         [ <source>, <source>, … ],      //     [1][3][0] sources array
 *         <summary text>,                 //     [1][3][1] one-line synthesis
 *       ],
 *       <status_code>,                    //   [1][4]   1=in_progress, 2|6=completed
 *     ],
 *     [<seconds>, <nanos>],               // [2] updated_at
 *     [<seconds>, <nanos>],               // [3] created_at
 *     <user_handle>,                      // [4]
 *   ]
 *
 * Each source row in fast research is [url, title, description, 1].
 * Deep research reports use [null, [title, markdown], null, 5, …].
 */

import { TimeoutError } from "../errors.js";
import type { RpcValue } from "../rpc/encoder.js";
import type { RpcClient } from "../rpc/client.js";
import { RpcMethod } from "../rpc/types.js";

import {
  asArray,
  asNumber,
  asString,
  getPath,
  notebookSourcePath,
} from "./_helpers.js";
import type { ResearchSourceResult, ResearchTask } from "./types.js";

const SOURCE_TYPE = { web: 1, drive: 2 } as const;

export async function startResearch(
  rpc: RpcClient,
  args: {
    notebookId: string;
    query: string;
    mode?: "fast" | "deep";
    from?: "web" | "drive";
  },
): Promise<{ taskId: string; reportId?: string }> {
  const mode = args.mode ?? "fast";
  const sourceType = SOURCE_TYPE[args.from ?? "web"];

  if (mode === "deep") {
    if (sourceType !== SOURCE_TYPE.web) {
      throw new Error("Deep research only supports `from: web`.");
    }
    const result = await rpc.call(
      RpcMethod.START_DEEP_RESEARCH,
      [null, [1], [args.query, sourceType], 5, args.notebookId],
      { sourcePath: notebookSourcePath(args.notebookId) },
    );
    const taskId = asString(getPath(result, [0])) ?? "";
    const reportId = asString(getPath(result, [1]));
    return reportId ? { taskId, reportId } : { taskId };
  }

  const result = await rpc.call(
    RpcMethod.START_FAST_RESEARCH,
    [[args.query, sourceType], null, 1, args.notebookId],
    { sourcePath: notebookSourcePath(args.notebookId) },
  );
  const taskId = asString(getPath(result, [0])) ?? "";
  const reportId = asString(getPath(result, [1]));
  return reportId ? { taskId, reportId } : { taskId };
}

/**
 * Convert a single result row from `task_info[3][0]` into our DTO.
 *
 * Three observed shapes:
 *  - Fast/web:  [url, title, description, 1]
 *  - Deep current:  [null, [title, markdown], null, 5, …]
 *  - Deep legacy:   [null, title, null, 5, …, [markdown_chunk, …]]
 */
function parseResultRow(src: RpcValue): ResearchSourceResult | null {
  if (!Array.isArray(src) || src.length < 2) return null;
  const resultType = asNumber(src[3]);

  // Web/fast: src[0] is the URL string.
  const maybeUrl = asString(src[0]);
  if (maybeUrl && /^https?:/i.test(maybeUrl)) {
    const title = asString(src[1]) ?? maybeUrl;
    const description = asString(src[2]);
    const out: ResearchSourceResult = { kind: "web", title, url: maybeUrl };
    if (description) out.description = description;
    if (resultType !== undefined) out.resultType = resultType;
    return out;
  }

  // Deep research current: src[0] is null, src[1] = [title, markdown].
  const inner = src[1];
  if (Array.isArray(inner)) {
    const title = asString(inner[0]) ?? "Untitled report";
    const markdown = asString(inner[1]) ?? "";
    return {
      kind: "report",
      title,
      content: markdown,
      resultType: resultType ?? 5,
    };
  }

  // Deep legacy: src[1] is just the title; markdown chunks live at src[6].
  const legacyTitle = asString(src[1]);
  if (legacyTitle) {
    const chunks = asArray(src[6] ?? null)
      .map((c) => asString(c) ?? "")
      .filter(Boolean);
    return {
      kind: "report",
      title: legacyTitle,
      content: chunks.join("\n\n"),
      resultType: resultType ?? 5,
    };
  }

  return null;
}

function parseResearchTask(envelope: RpcValue): ResearchTask | null {
  if (!Array.isArray(envelope) || envelope.length < 2) return null;
  const taskId = asString(envelope[0]);
  const meta = envelope[1];
  if (!taskId || !Array.isArray(meta)) return null;

  const query = asString(getPath(meta, [1, 0])) ?? "";
  const statusCode = asNumber(meta[4]);
  const sourcesAndSummary = meta[3];
  let resultsRaw: RpcValue = null;
  let summary: string | undefined;
  if (Array.isArray(sourcesAndSummary)) {
    resultsRaw = sourcesAndSummary[0] ?? null;
    const maybeSummary = asString(sourcesAndSummary[1]);
    if (maybeSummary) summary = maybeSummary;
  }

  // Status: 1 = in_progress, 2 or 6 = completed (deep research uses 6).
  const status =
    statusCode === 1 ? "in_progress" :
    statusCode === 2 || statusCode === 6 ? "completed" :
    "unknown";

  const results: ResearchSourceResult[] = [];
  for (const row of asArray(resultsRaw)) {
    const parsed = parseResultRow(row);
    if (parsed) results.push(parsed);
  }

  const out: ResearchTask = { taskId, query, status, results };
  if (summary !== undefined) out.summary = summary;
  return out;
}

export async function pollResearch(
  rpc: RpcClient,
  notebookId: string,
): Promise<ResearchTask[]> {
  const result = await rpc.call(
    RpcMethod.POLL_RESEARCH,
    [null, null, notebookId],
    { sourcePath: notebookSourcePath(notebookId), allowNull: true },
  );
  if (!Array.isArray(result) || result.length === 0) return [];

  // Some responses wrap envelopes in an outer array (`[[envelope, envelope]]`),
  // others ship them directly. Detect by checking the depth of the first item.
  let envelopes: RpcValue[] = result as RpcValue[];
  if (
    Array.isArray(envelopes[0]) &&
    Array.isArray((envelopes[0] as RpcValue[])[0])
  ) {
    envelopes = envelopes[0] as RpcValue[];
  }

  const tasks: ResearchTask[] = [];
  for (const env of envelopes) {
    const parsed = parseResearchTask(env);
    if (parsed) tasks.push(parsed);
  }
  return tasks;
}

/**
 * Import research results as notebook sources.
 *
 * Web entries:    [null, null, [url, title], null, …, 2]
 * Report entries: [null, [title, markdown], null, 3, …, 3]  (deep research)
 *
 * Returns the IDs of imported sources where the API gave them back. The API
 * is known to silently drop entries from the response even when they were
 * imported successfully — re-list sources if you need an authoritative count.
 */
export async function importResearch(
  rpc: RpcClient,
  args: {
    notebookId: string;
    taskId: string;
    entries: ResearchTask["results"];
  },
): Promise<{ imported: Array<{ id: string; title: string }>; requested: number }> {
  if (!args.taskId) {
    throw new Error("importResearch requires a taskId — fetch one via pollResearch.");
  }

  const reports = args.entries.filter(
    (e) => e.kind === "report" && (e.content ?? "").length > 0,
  );
  const webEntries = args.entries.filter(
    (e) => e.kind === "web" && Boolean(e.url),
  );
  const requested = reports.length + webEntries.length;
  if (requested === 0) {
    return { imported: [], requested: 0 };
  }

  const sourceArray: RpcValue[] = [];
  for (const r of reports) {
    sourceArray.push([
      null,
      [r.title, r.content ?? ""],
      null, 3, null, null, null, null, null, null, 3,
    ]);
  }
  for (const w of webEntries) {
    sourceArray.push([
      null,
      null,
      [w.url ?? "", w.title || "Untitled"],
      null, null, null, null, null, null, null, 2,
    ]);
  }

  const result = await rpc.call(
    RpcMethod.IMPORT_RESEARCH,
    [null, [1], args.taskId, args.notebookId, sourceArray],
    { sourcePath: notebookSourcePath(args.notebookId), allowNull: true },
  );

  // Response shape: [[ [[id], title, …], [[id], title, …], … ]]  (or already
  // unwrapped one level). Walk both possibilities.
  let rows: RpcValue[] = Array.isArray(result) ? (result as RpcValue[]) : [];
  if (
    Array.isArray(rows[0]) &&
    Array.isArray((rows[0] as RpcValue[])[0]) &&
    Array.isArray(((rows[0] as RpcValue[])[0] as RpcValue[])[0])
  ) {
    rows = rows[0] as RpcValue[];
  }

  const imported: Array<{ id: string; title: string }> = [];
  for (const row of rows) {
    if (!Array.isArray(row)) continue;
    const idHolder = row[0];
    const id = Array.isArray(idHolder) ? asString(idHolder[0]) : asString(idHolder);
    const title = asString(row[1]) ?? "";
    if (id) imported.push({ id, title });
  }

  return { imported, requested };
}

/**
 * Block until any research task in the notebook reaches a terminal state.
 * Returns the first completed task; falls back to whatever's most recent
 * if the server stops reporting "in_progress" without a "completed" entry.
 */
export async function waitForResearch(
  rpc: RpcClient,
  notebookId: string,
  timeoutMs: number,
  intervalMs = 5_000,
): Promise<ResearchTask> {
  const deadline = Date.now() + timeoutMs;
  let lastSeen: ResearchTask | null = null;

  while (Date.now() < deadline) {
    const tasks = await pollResearch(rpc, notebookId);
    const completed = tasks.find((t) => t.status === "completed");
    if (completed) return completed;
    const inProgress = tasks.find((t) => t.status === "in_progress");
    if (tasks[0]) lastSeen = tasks[0];
    if (!inProgress && tasks.length > 0) {
      // Server isn't reporting in_progress and isn't completed either — return
      // the most recent task so callers can inspect/import what's there.
      return tasks[0]!;
    }
    await new Promise((r) => setTimeout(r, intervalMs));
  }

  if (lastSeen) {
    throw new TimeoutError(
      `Research did not complete in ${timeoutMs}ms (last status: ${lastSeen.status})`,
      { notebookId, lastStatus: lastSeen.status, taskId: lastSeen.taskId },
    );
  }
  throw new TimeoutError(`Research did not complete in ${timeoutMs}ms`, { notebookId });
}
