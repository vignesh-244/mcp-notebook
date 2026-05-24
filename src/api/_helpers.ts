/**
 * Shared helpers for domain API modules.
 *
 * These exist because Google's batchexecute payloads are relentlessly nested
 * and index-based — safe extraction utilities keep the per-domain code
 * readable without scattering `Array.isArray` boilerplate everywhere.
 */

import { ProtocolError } from "../errors.js";
import type { RpcValue } from "../rpc/encoder.js";

/** Ensure the value is an array or return []. */
export function asArray(v: RpcValue): RpcValue[] {
  return Array.isArray(v) ? v : [];
}

/** Read a nested array element by index path, returning undefined if any step fails. */
export function getPath(v: RpcValue, path: readonly number[]): RpcValue | undefined {
  let cur: RpcValue = v;
  for (const idx of path) {
    if (!Array.isArray(cur)) return undefined;
    const next = cur[idx];
    if (next === undefined) return undefined;
    cur = next;
  }
  return cur;
}

export function asString(v: RpcValue | undefined): string | undefined {
  return typeof v === "string" ? v : undefined;
}
export function asNumber(v: RpcValue | undefined): number | undefined {
  return typeof v === "number" ? v : undefined;
}

export function requireString(v: RpcValue | undefined, label: string): string {
  if (typeof v !== "string") {
    throw new ProtocolError(`Expected string for ${label}, got ${typeof v}`);
  }
  return v;
}

/** Build `/notebook/<id>` source-path used by most notebook-scoped RPCs. */
export function notebookSourcePath(notebookId: string): string {
  return `/notebook/${notebookId}`;
}

/** Convert a source-id list to the triple-nested shape expected by several RPCs. */
export function sourceIdsTriple(ids: readonly string[]): RpcValue {
  return ids.map((id) => [[id]]);
}

/** Double-nested variant used by CREATE_ARTIFACT inner payloads. */
export function sourceIdsDouble(ids: readonly string[]): RpcValue {
  return ids.map((id) => [id]);
}
