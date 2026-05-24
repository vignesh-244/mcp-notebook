/**
 * Source management.
 *
 * - `listSources` reuses GET_NOTEBOOK and parses out the source array.
 * - `addUrl` / `addText` / `addYoutube` use ADD_SOURCE with different inner
 *   payload shapes. URL is a 2-element `[url, ""]`; text is a 1-element
 *   `[content]` paired with a separate title slot; youtube is a URL with a
 *   marker so the server's auto-detect picks the right pipeline.
 * - We deliberately do NOT implement file uploads in this v0 — that uses
 *   a separate resumable upload protocol against /upload/_/.
 */

import type { RpcValue } from "../rpc/encoder.js";
import type { RpcClient } from "../rpc/client.js";
import { RpcMethod, sourceStatusToString } from "../rpc/types.js";
import { ProtocolError } from "../errors.js";

import {
  asArray,
  asNumber,
  asString,
  getPath,
  notebookSourcePath,
  requireString,
} from "./_helpers.js";
import type { Source, SourceType } from "./types.js";

/**
 * Map server-side type codes (observed at src[2][4]) to our user-facing
 * SourceType. These are the SourceType string-enum codes used by Google.
 */
function classifySource(typeCode: number | undefined): SourceType {
  // Known codes: 1=google_docs, 2=google_slides, 3=google_spreadsheet,
  // 4=pdf, 5=pasted_text, 6=web_page, 7=youtube, 8/9=google_drive_audio/video
  switch (typeCode) {
    case 5: return "text";
    case 6: return "url";
    case 7: return "youtube";
    case 1: case 2: case 3: return "drive";
    case 4: return "file";
    default: return "unknown";
  }
}

/**
 * Parse a source entry as it appears inside GET_NOTEBOOK's notebook-info
 * sources array. Shape from notebooklm-py `_sources.list`:
 *   src[0][0] = source id (or src[0] if not nested)
 *   src[1]    = title
 *   src[2][4] = type code (integer)
 *   src[2][7][0] = URL (when applicable)
 *   src[3][1] = status code (1=processing, 2=ready, 3=error, 5=preparing)
 */
function parseSource(item: RpcValue): Source | null {
  if (!Array.isArray(item)) return null;
  const idHolder = item[0];
  const id = Array.isArray(idHolder) ? asString(idHolder[0]) : asString(idHolder);
  if (!id) return null;
  const title = asString(item[1]) ?? "Untitled source";
  const typeCode = asNumber(getPath(item, [2, 4]));
  const statusCode = asNumber(getPath(item, [3, 1]));
  return {
    id,
    title,
    type: classifySource(typeCode),
    status: statusCode !== undefined ? sourceStatusToString(statusCode) : "unknown",
  };
}

export async function listSources(
  rpc: RpcClient,
  notebookId: string,
): Promise<Source[]> {
  const result = await rpc.call(
    RpcMethod.GET_NOTEBOOK,
    [notebookId, null, [2], null, 0],
    { sourcePath: notebookSourcePath(notebookId), allowNull: true },
  );
  // Response shape: result = [nb_info, ...extra]. Sources live at nb_info[1].
  // Upstream indexes result[0][1]; older captures show result[1] directly —
  // try both to be resilient.
  const primary = asArray(getPath(result, [0, 1]) ?? null);
  const fallback = primary.length === 0 ? asArray(getPath(result, [1]) ?? null) : primary;
  return fallback.map(parseSource).filter((s): s is Source => s !== null);
}

/** Convenience for picking a single source by ID. */
export async function findSource(
  rpc: RpcClient,
  notebookId: string,
  sourceId: string,
): Promise<Source | null> {
  const sources = await listSources(rpc, notebookId);
  return sources.find((s) => s.id === sourceId || s.id.startsWith(sourceId)) ?? null;
}

/**
 * Detect a YouTube video ID in a URL. Mirrors notebooklm-py's
 * `_extract_youtube_video_id`. When present we take the YouTube-specific
 * path — the server rejects plain URL payloads that point at youtube.com.
 */
function extractYoutubeVideoId(url: string): string | null {
  const patterns = [
    /[?&]v=([0-9A-Za-z_-]{11})/,
    /youtu\.be\/([0-9A-Za-z_-]{11})/,
    /youtube\.com\/embed\/([0-9A-Za-z_-]{11})/,
    /youtube\.com\/shorts\/([0-9A-Za-z_-]{11})/,
  ];
  for (const p of patterns) {
    const m = p.exec(url);
    if (m?.[1]) return m[1];
  }
  return null;
}

/**
 * Add a URL source. Dispatches to the YouTube-specific payload when the URL
 * looks like a YouTube link — the server needs different slot positions
 * for video URLs vs. plain web pages.
 */
export async function addUrl(
  rpc: RpcClient,
  notebookId: string,
  url: string,
  _title?: string,
): Promise<Source> {
  const videoId = extractYoutubeVideoId(url);
  const result = videoId
    ? await addYoutubeInternal(rpc, notebookId, url)
    : await addPlainUrlInternal(rpc, notebookId, url);
  const parsed = parseAddSourceResponse(result);
  if (!parsed) {
    throw new ProtocolError("ADD_SOURCE response did not contain a source ID.");
  }
  return parsed;
}

/** Plain web page URL. Payload shape: [[null,null,[url],null,null,null,null,null]] */
async function addPlainUrlInternal(
  rpc: RpcClient,
  notebookId: string,
  url: string,
): Promise<RpcValue> {
  const inner: RpcValue = [[null, null, [url], null, null, null, null, null]];
  return rpc.call(
    RpcMethod.ADD_SOURCE,
    [inner, notebookId, [2], null, null],
    { sourcePath: notebookSourcePath(notebookId) },
  );
}

/** YouTube-specific ADD_SOURCE shape (URL goes in slot 7 with a 1 marker at 10). */
async function addYoutubeInternal(
  rpc: RpcClient,
  notebookId: string,
  url: string,
): Promise<RpcValue> {
  const inner: RpcValue = [
    [null, null, null, null, null, null, null, [url], null, null, 1],
  ];
  return rpc.call(
    RpcMethod.ADD_SOURCE,
    [
      inner,
      notebookId,
      [2],
      [1, null, null, null, null, null, null, null, null, null, [1]],
    ],
    { sourcePath: notebookSourcePath(notebookId), allowNull: true },
  );
}

export async function addYoutube(
  rpc: RpcClient,
  notebookId: string,
  url: string,
): Promise<Source> {
  const result = await addYoutubeInternal(rpc, notebookId, url);
  const parsed = parseAddSourceResponse(result);
  if (!parsed) {
    throw new ProtocolError("ADD_SOURCE (youtube) returned no source ID.");
  }
  return parsed;
}

/**
 * Pasted-text source. Payload shape:
 *   [[null, [title, content], null, null, null, null, null, null]]
 * — note the 8 null slots are mandatory; the server rejects shorter arrays.
 */
export async function addText(
  rpc: RpcClient,
  notebookId: string,
  content: string,
  title?: string,
): Promise<Source> {
  const inner: RpcValue = [
    [null, [title ?? "Pasted text", content], null, null, null, null, null, null],
  ];
  const result = await rpc.call(
    RpcMethod.ADD_SOURCE,
    [inner, notebookId, [2], null, null],
    { sourcePath: notebookSourcePath(notebookId) },
  );
  const parsed = parseAddSourceResponse(result);
  if (!parsed) {
    throw new ProtocolError("ADD_SOURCE response did not contain a source ID.");
  }
  return parsed;
}

/**
 * ADD_SOURCE response shape per notebooklm-py `Source.from_api_response`:
 *   Deeply-nested form: [[[[id], title, metadata, ...]]]
 *   Medium-nested form: [[[id], title, metadata, ...]]
 * So the ID is either at result[0][0][0][0] or result[0][0][0]. Walk to find
 * the first string at a plausible depth and treat it as the ID.
 */
function parseAddSourceResponse(result: RpcValue): Source | null {
  if (!Array.isArray(result)) return null;

  // Try deeply-nested first (most common for add_source).
  const deepEntry = getPath(result, [0, 0]);
  if (Array.isArray(deepEntry)) {
    const idHolder = deepEntry[0];
    const id = Array.isArray(idHolder) ? asString(idHolder[0]) : asString(idHolder);
    const title = asString(deepEntry[1]) ?? "";
    if (id) return { id, title, status: "processing", type: "unknown" };
  }

  // Fallback: look at result[0] as the entry.
  const shallowEntry = getPath(result, [0]);
  if (Array.isArray(shallowEntry)) {
    const idHolder = shallowEntry[0];
    const id = Array.isArray(idHolder) ? asString(idHolder[0]) : asString(idHolder);
    const title = asString(shallowEntry[1]) ?? "";
    if (id) return { id, title, status: "processing", type: "unknown" };
  }

  return null;
}

export async function deleteSource(
  rpc: RpcClient,
  notebookId: string,
  sourceId: string,
): Promise<void> {
  await rpc.call(RpcMethod.DELETE_SOURCE, [[[sourceId]]], {
    sourcePath: notebookSourcePath(notebookId),
    allowNull: true,
  });
}

export async function renameSource(
  rpc: RpcClient,
  notebookId: string,
  sourceId: string,
  newTitle: string,
): Promise<void> {
  await rpc.call(
    RpcMethod.UPDATE_SOURCE,
    [null, [sourceId], [[[newTitle]]]],
    { sourcePath: notebookSourcePath(notebookId), allowNull: true },
  );
}

export async function refreshSource(
  rpc: RpcClient,
  notebookId: string,
  sourceId: string,
): Promise<void> {
  await rpc.call(RpcMethod.REFRESH_SOURCE, [null, [sourceId], [2]], {
    sourcePath: notebookSourcePath(notebookId),
    allowNull: true,
  });
}

export type SourceFulltext = {
  sourceId: string;
  title: string;
  content: string;
  charCount: number;
};

export async function getFulltext(
  rpc: RpcClient,
  notebookId: string,
  sourceId: string,
): Promise<SourceFulltext> {
  const result = await rpc.call(
    RpcMethod.GET_SOURCE,
    [[sourceId], [2], [2]],
    { sourcePath: notebookSourcePath(notebookId), allowNull: true },
  );
  // Title at result[0][0]; content blocks at result[3].
  const title = asString(getPath(result, [0, 0])) ?? "Untitled";
  const blocks = asArray(getPath(result, [3]) ?? null);
  // Each block is typically [text, ...]
  const content = blocks
    .map((b) => (Array.isArray(b) ? asString(b[0]) ?? "" : asString(b) ?? ""))
    .filter(Boolean)
    .join("\n\n");
  return {
    sourceId: requireString(sourceId, "sourceId"),
    title,
    content,
    charCount: content.length,
  };
}

export type SourceGuide = {
  sourceId: string;
  summary: string;
  keywords: string[];
};

export async function getGuide(
  rpc: RpcClient,
  notebookId: string,
  sourceId: string,
): Promise<SourceGuide> {
  const result = await rpc.call(
    RpcMethod.GET_SOURCE_GUIDE,
    [[[[sourceId]]]],
    { sourcePath: notebookSourcePath(notebookId), allowNull: true },
  );
  // Shape: [[[null, [summary], [[keywords]]]]]
  const inner = getPath(result, [0, 0]);
  const summary = asString(getPath(inner ?? null, [1, 0])) ?? "";
  const keywordEntries = asArray(getPath(inner ?? null, [2]) ?? null);
  const keywords = keywordEntries
    .map((e) => (Array.isArray(e) ? asString(e[0]) : asString(e)))
    .filter((s): s is string => Boolean(s));
  return { sourceId, summary, keywords };
}

/**
 * Poll `listSources` until the given source reaches READY (or terminal error).
 * Returns the resolved Source or throws TimeoutError if `timeoutMs` elapses.
 */
export async function waitForSource(
  rpc: RpcClient,
  notebookId: string,
  sourceId: string,
  timeoutMs: number,
  intervalMs = 3_000,
): Promise<Source> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const sources = await listSources(rpc, notebookId);
    const found = sources.find((s) => s.id === sourceId || s.id.startsWith(sourceId));
    if (!found) {
      // Source might still be registering — wait once then fail clearly.
      await sleep(intervalMs);
      continue;
    }
    if (found.status === "ready") return found;
    if (found.status === "error") {
      throw new ProtocolError(`Source ${found.id} processing failed.`, {
        sourceId: found.id,
      });
    }
    await sleep(intervalMs);
  }
  const { TimeoutError } = await import("../errors.js");
  throw new TimeoutError(`Source ${sourceId} did not become ready in ${timeoutMs}ms`);
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}
