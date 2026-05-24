/**
 * Decode batchexecute responses from Google NotebookLM.
 *
 * Port of notebooklm-py/src/notebooklm/rpc/decoder.py.
 *
 * Wire format:
 *  1. A `)]}'` anti-XSSI prefix (strip first).
 *  2. Alternating `<byte_count>\n<json_payload>\n` chunks (rt=c mode).
 *  3. Each chunk is a JSON array whose first item is the frame kind:
 *       ["wrb.fr", method_id, <result>, …]    // success
 *       ["er",    method_id, <error>]         // error
 *
 *  Result field: either a JSON-encoded string (parse-once) or an array.
 */

import {
  AuthError,
  ClientError,
  ProtocolError,
  RateLimitError,
  ServerError,
} from "../errors.js";
import { logger } from "../logger.js";

import type { RpcValue } from "./encoder.js";

/** Strip Google's anti-XSSI prefix: `)]}'\n` (or `)]}'\r\n` on Windows captures). */
export function stripAntiXssi(response: string): string {
  if (response.startsWith(")]}'")) {
    const match = /^\)]\}'\r?\n/.exec(response);
    if (match) return response.slice(match[0].length);
  }
  return response;
}

/**
 * Parse chunked response format. Tolerates stray blank lines and up to ~10%
 * malformed chunks; beyond that we raise so callers can distinguish transient
 * noise from an actual protocol change.
 */
export function parseChunkedResponse(response: string): RpcValue[] {
  const trimmed = response.trim();
  if (!trimmed) return [];

  const lines = trimmed.split("\n");
  const chunks: RpcValue[] = [];
  let skipped = 0;
  let i = 0;

  while (i < lines.length) {
    const line = (lines[i] ?? "").trim();
    if (!line) {
      i++;
      continue;
    }

    // Byte counts are purely framing — the value is ignored.
    if (/^-?\d+$/.test(line)) {
      i++;
      if (i < lines.length) {
        const payload = lines[i] ?? "";
        try {
          chunks.push(JSON.parse(payload) as RpcValue);
        } catch (err) {
          skipped++;
          logger.warn("decoder.chunk_malformed", {
            line: i + 1,
            preview: payload.slice(0, 100),
            error: err instanceof Error ? err.message : String(err),
          });
        }
        i++;
      }
      continue;
    }

    // Inline JSON — emitted by some error cases.
    try {
      chunks.push(JSON.parse(line) as RpcValue);
    } catch {
      skipped++;
      logger.warn("decoder.nonjson_line", {
        line: i + 1,
        preview: line.slice(0, 100),
      });
    }
    i++;
  }

  if (skipped > 0) {
    const rate = skipped / lines.length;
    if (rate > 0.1) {
      throw new ProtocolError(
        `Response parsing failed: ${skipped}/${lines.length} chunks malformed. ` +
          `This usually indicates an API protocol change.`,
        { preview: response.slice(0, 500) },
      );
    }
    logger.warn("decoder.partial", { skipped, total: lines.length });
  }

  return chunks;
}

/** Collect every RPC ID present in chunks — useful for debugging ID changes. */
export function collectRpcIds(chunks: RpcValue[]): string[] {
  const ids: string[] = [];
  for (const chunk of chunks) {
    if (!Array.isArray(chunk)) continue;
    // Some responses wrap items in an outer array; detect and unwrap.
    const items: RpcValue[] = Array.isArray(chunk[0]) ? chunk : [chunk];
    for (const item of items) {
      if (!Array.isArray(item) || item.length < 2) continue;
      const head = item[0];
      const id = item[1];
      if ((head === "wrb.fr" || head === "er") && typeof id === "string") {
        ids.push(id);
      }
    }
  }
  return ids;
}

/** Recursively detect embedded UserDisplayableError markers. */
function containsUserDisplayableError(obj: RpcValue): boolean {
  if (typeof obj === "string") return obj.includes("UserDisplayableError");
  if (Array.isArray(obj)) return obj.some(containsUserDisplayableError);
  if (obj && typeof obj === "object") {
    return Object.values(obj).some(containsUserDisplayableError);
  }
  return false;
}

/** Human-readable messages for well-known numeric error codes. */
function describeErrorCode(code: number): { message: string; retryable: boolean } {
  switch (code) {
    case 400:
      return {
        message: "Invalid request parameters. Check your input and try again.",
        retryable: false,
      };
    case 401:
      return {
        message: "Authentication required. Refresh your storage_state.json.",
        retryable: false,
      };
    case 403:
      return {
        message: "Insufficient permissions for this operation.",
        retryable: false,
      };
    case 404:
      return { message: "Requested resource not found.", retryable: false };
    case 429:
      return {
        message: "API rate limit exceeded. Wait 5-10 minutes and retry.",
        retryable: true,
      };
    case 500:
    case 502:
    case 503:
    case 504:
      return {
        message: `Server error ${code}. This is usually transient.`,
        retryable: true,
      };
    default:
      if (code >= 400 && code < 500) {
        return {
          message: `Client error ${code}. Check your request parameters.`,
          retryable: false,
        };
      }
      if (code >= 500 && code < 600) {
        return {
          message: `Server error ${code}. Try again later.`,
          retryable: true,
        };
      }
      return { message: `Error code: ${code}`, retryable: false };
  }
}

/**
 * Extract the result payload for a given RPC ID, or throw.
 *
 * Key nuance: when `wrb.fr` is present but `result_data` is null AND index 5
 * contains a UserDisplayableError string, the call was silently rate-limited.
 * We surface that as RateLimitError so callers can back off.
 */
export function extractRpcResult(
  chunks: RpcValue[],
  rpcId: string,
): RpcValue {
  for (const chunk of chunks) {
    if (!Array.isArray(chunk)) continue;
    const items: RpcValue[] = Array.isArray(chunk[0]) ? chunk : [chunk];

    for (const item of items) {
      if (!Array.isArray(item) || item.length < 3) continue;
      const head = item[0];
      const id = item[1];

      if (head === "er" && id === rpcId) {
        const errorCode = item[2];
        let message: string;
        if (typeof errorCode === "number") {
          const { message: m, retryable } = describeErrorCode(errorCode);
          message = m;
          if (errorCode === 401 || errorCode === 403) {
            throw new AuthError(message, { rpcId, code: errorCode });
          }
          if (errorCode === 429 || retryable === true) {
            throw new RateLimitError(message, { rpcId, code: errorCode });
          }
          if (errorCode >= 500) {
            throw new ServerError(message, { rpcId, code: errorCode });
          }
          if (errorCode >= 400) {
            throw new ClientError(message, { rpcId, code: errorCode });
          }
          throw new ProtocolError(message, { rpcId, code: errorCode });
        }
        message = errorCode != null ? String(errorCode) : "Unknown RPC error";
        throw new ProtocolError(message, { rpcId, code: errorCode });
      }

      if (head === "wrb.fr" && id === rpcId) {
        const raw = item[2] ?? null;

        // Detect UserDisplayableError in the error slot (index 5).
        if (raw === null && item.length > 5 && item[5] != null) {
          if (containsUserDisplayableError(item[5] as RpcValue)) {
            throw new RateLimitError(
              "API rate limit or quota exceeded. Wait before retrying.",
              { rpcId, code: "USER_DISPLAYABLE_ERROR" },
            );
          }
        }

        if (typeof raw === "string") {
          try {
            return JSON.parse(raw) as RpcValue;
          } catch {
            return raw;
          }
        }
        return raw;
      }
    }
  }
  return null;
}

/**
 * Full decode pipeline.
 *
 * If `allowNull` is false (default) and the response doesn't contain the
 * expected RPC ID we throw a ProtocolError that names the IDs we did see —
 * the usual signal that Google rotated the method ID.
 */
export function decodeResponse(
  rawResponse: string,
  rpcId: string,
  allowNull = false,
): RpcValue {
  const cleaned = stripAntiXssi(rawResponse);
  const chunks = parseChunkedResponse(cleaned);
  const preview = cleaned.slice(0, 500);

  const foundIds = collectRpcIds(chunks);
  logger.debug("decoder.found_ids", { target: rpcId, found: foundIds });

  const result = extractRpcResult(chunks, rpcId);

  if (result === null && !allowNull) {
    if (foundIds.length > 0 && !foundIds.includes(rpcId)) {
      throw new ProtocolError(
        `No result for RPC '${rpcId}'. Response contained IDs [${foundIds.join(", ")}]. ` +
          `The method ID may have changed upstream.`,
        { rpcId, foundIds, preview },
      );
    }
    if (foundIds.includes(rpcId)) {
      throw new ProtocolError(
        `RPC '${rpcId}' returned null (possible server error or parameter mismatch).`,
        { rpcId, foundIds, preview },
      );
    }
    throw new ProtocolError(
      `No result for RPC '${rpcId}' (response contained no RPC data — ${chunks.length} chunks).`,
      { rpcId, preview },
    );
  }

  return result;
}
