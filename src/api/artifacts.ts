/**
 * Artifact list / mutate / generate / download.
 *
 * Generation methods all use the single CREATE_ARTIFACT RPC (R7cb6c) but with
 * markedly different inner payloads — Google packs the type discriminator at
 * `params[2][2]` and then expects type-specific options at varying offsets
 * inside `params[2]`. The shapes below mirror what notebooklm-py sends.
 */

import { ProtocolError, TimeoutError } from "../errors.js";
import type { RpcValue } from "../rpc/encoder.js";
import type { RpcClient } from "../rpc/client.js";
import {
  ArtifactStatus,
  ArtifactTypeCode,
  AudioFormat,
  AudioLength,
  InfographicDetail,
  InfographicOrientation,
  InfographicStyle,
  QuizDifficulty,
  QuizQuantity,
  RpcMethod,
  SlideDeckFormat,
  SlideDeckLength,
  VideoFormat,
  VideoStyle,
  artifactStatusToString,
} from "../rpc/types.js";

import {
  asArray,
  asNumber,
  asString,
  getPath,
  notebookSourcePath,
  sourceIdsDouble,
  sourceIdsTriple,
} from "./_helpers.js";
import type { Artifact, ArtifactDownload, GenerationTask } from "./types.js";

// ─── Type label mapping ────────────────────────────────────────────────────
function typeCodeLabel(code: number): string {
  switch (code) {
    case ArtifactTypeCode.AUDIO: return "audio";
    case ArtifactTypeCode.REPORT: return "report";
    case ArtifactTypeCode.VIDEO: return "video";
    case ArtifactTypeCode.QUIZ: return "quiz_or_flashcards";
    case ArtifactTypeCode.MIND_MAP: return "mind_map";
    case ArtifactTypeCode.INFOGRAPHIC: return "infographic";
    case ArtifactTypeCode.SLIDE_DECK: return "slide_deck";
    case ArtifactTypeCode.DATA_TABLE: return "data_table";
    default: return `unknown_${code}`;
  }
}

// ─── List / mutate ─────────────────────────────────────────────────────────
function parseArtifact(item: RpcValue): Artifact | null {
  if (!Array.isArray(item)) return null;
  const id = asString(item[0]);
  if (!id) return null;
  const title = asString(item[1]) ?? "Untitled artifact";
  const typeCode = asNumber(item[2]) ?? -1;
  const statusCode = asNumber(item[4]) ?? -1;
  return {
    id,
    title,
    typeCode,
    type: typeCodeLabel(typeCode),
    status: artifactStatusToString(statusCode),
    _raw: item,
  };
}

export async function listArtifacts(
  rpc: RpcClient,
  notebookId: string,
): Promise<Artifact[]> {
  const result = await rpc.call(
    RpcMethod.LIST_ARTIFACTS,
    [[2], notebookId, 'NOT artifact.status = "ARTIFACT_STATUS_SUGGESTED"'],
    { sourcePath: notebookSourcePath(notebookId), allowNull: true },
  );
  const items = asArray(getPath(result, [0]) ?? null);
  return items.map(parseArtifact).filter((a): a is Artifact => a !== null);
}

export async function getArtifact(
  rpc: RpcClient,
  notebookId: string,
  artifactId: string,
): Promise<Artifact | null> {
  // No dedicated get-one RPC; fetch list and find. With prefix support.
  const list = await listArtifacts(rpc, notebookId);
  return list.find((a) => a.id === artifactId || a.id.startsWith(artifactId)) ?? null;
}

export async function deleteArtifact(
  rpc: RpcClient,
  notebookId: string,
  artifactId: string,
): Promise<void> {
  await rpc.call(RpcMethod.DELETE_ARTIFACT, [[2], artifactId], {
    sourcePath: notebookSourcePath(notebookId),
    allowNull: true,
  });
}

export async function renameArtifact(
  rpc: RpcClient,
  notebookId: string,
  artifactId: string,
  newTitle: string,
): Promise<void> {
  await rpc.call(
    RpcMethod.RENAME_ARTIFACT,
    [[artifactId, newTitle], [["title"]]],
    { sourcePath: notebookSourcePath(notebookId), allowNull: true },
  );
}

// ─── Wait for completion ───────────────────────────────────────────────────
export async function waitForArtifact(
  rpc: RpcClient,
  notebookId: string,
  artifactId: string,
  timeoutMs: number,
  intervalMs = 5_000,
): Promise<Artifact> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const a = await getArtifact(rpc, notebookId, artifactId);
    if (a) {
      if (a.status === "completed") return a;
      if (a.status === "failed") {
        throw new ProtocolError(`Artifact ${a.id} generation failed.`, {
          artifactId: a.id,
        });
      }
    }
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new TimeoutError(
    `Artifact ${artifactId} did not complete in ${timeoutMs}ms`,
    { artifactId },
  );
}

// ─── Generation helpers ────────────────────────────────────────────────────
/**
 * Fetch every source ID in a notebook. The CREATE_ARTIFACT call needs the
 * source IDs in two nested representations; an empty array is rejected by
 * the server with error code 3 (INVALID_ARGUMENT). Python auto-fetches when
 * the caller doesn't specify, so we mirror that behavior here.
 */
async function getNotebookSourceIds(
  rpc: RpcClient,
  notebookId: string,
): Promise<string[]> {
  const result = await rpc.call(
    RpcMethod.GET_NOTEBOOK,
    [notebookId, null, [2], null, 0],
    { sourcePath: notebookSourcePath(notebookId), allowNull: true },
  );
  // Mirror notebooklm-py `_core.get_source_ids` — sources live at result[0][1],
  // and each source's canonical id is at src[0][0] (triple-nested).
  const sources = asArray(getPath(result, [0, 1]) ?? null);
  const ids: string[] = [];
  for (const src of sources) {
    if (!Array.isArray(src)) continue;
    const idHolder = src[0];
    const id = Array.isArray(idHolder) ? asString(idHolder[0]) : asString(idHolder);
    if (id) ids.push(id);
  }
  return ids;
}

/**
 * Resolve a final list of source IDs for a generate call. If the caller
 * supplied any, use those verbatim; otherwise fetch every source from the
 * notebook (the same behavior as the NotebookLM web UI's "use all sources").
 */
async function resolveSourceIds(
  rpc: RpcClient,
  notebookId: string,
  explicit: readonly string[] | undefined,
): Promise<string[]> {
  if (explicit && explicit.length > 0) return [...explicit];
  return getNotebookSourceIds(rpc, notebookId);
}

/**
 * Parse the CREATE_ARTIFACT response. Mirrors `_parse_generation_result`
 * from notebooklm-py: the artifact id is at `result[0][0]` and serves as
 * both the polling task_id and the eventual artifact_id. Status code lives
 * at `result[0][4]`.
 */
function parseGenerationResult(result: RpcValue): GenerationTask {
  const artifactData = getPath(result, [0]);
  if (!Array.isArray(artifactData)) {
    throw new ProtocolError(
      "CREATE_ARTIFACT returned an unexpected shape (no artifact entry).",
      { preview: JSON.stringify(result).slice(0, 300) },
    );
  }
  const artifactId = asString(artifactData[0]);
  if (!artifactId) {
    throw new ProtocolError(
      "CREATE_ARTIFACT response did not contain an artifact ID. " +
        "This usually means the server rejected the parameters " +
        "(missing or unsupported source IDs, invalid format/length, …).",
      { preview: JSON.stringify(result).slice(0, 300) },
    );
  }
  const statusCode = asNumber(artifactData[4]) ?? ArtifactStatus.PENDING;
  return {
    taskId: artifactId,
    artifactId,
    status: artifactStatusToString(statusCode),
  };
}

/**
 * Single chokepoint for every CREATE_ARTIFACT call. Uses `allowNull: true`
 * because the server occasionally returns `null` while still queuing the
 * artifact — Python's `_call_generate` does the same.
 */
async function callCreate(
  rpc: RpcClient,
  notebookId: string,
  innerPayload: RpcValue,
): Promise<GenerationTask> {
  const result = await rpc.call(
    RpcMethod.CREATE_ARTIFACT,
    [[2], notebookId, innerPayload],
    { sourcePath: notebookSourcePath(notebookId), allowNull: true },
  );
  if (result === null) {
    throw new ProtocolError(
      "CREATE_ARTIFACT returned null. Common causes: rate-limited by Google, " +
        "no sources attached to the notebook, or unsupported parameter " +
        "combination (e.g. cinematic video without an Ultra subscription).",
      { reason: "null_result" },
    );
  }
  return parseGenerationResult(result);
}

// ─── Generate: audio ───────────────────────────────────────────────────────
export type AudioFormatKey = keyof typeof AudioFormat;
export type AudioLengthKey = keyof typeof AudioLength;

export async function generateAudio(
  rpc: RpcClient,
  args: {
    notebookId: string;
    instructions?: string | undefined;
    format?: AudioFormatKey;
    length?: AudioLengthKey;
    language?: string | undefined;
    sourceIds?: readonly string[];
  },
): Promise<GenerationTask> {
  const sources = await resolveSourceIds(rpc, args.notebookId, args.sourceIds);
  const formatCode = args.format ? AudioFormat[args.format] : null;
  const lengthCode = args.length ? AudioLength[args.length] : null;
  const inner: RpcValue = [
    null, null, ArtifactTypeCode.AUDIO, sourceIdsTriple(sources), null, null,
    [
      null,
      [
        args.instructions ?? null,
        lengthCode,
        null,
        sourceIdsDouble(sources),
        args.language ?? "en",
        null,
        formatCode,
      ],
    ],
  ];
  return callCreate(rpc, args.notebookId, inner);
}

// ─── Generate: video ───────────────────────────────────────────────────────
export type VideoFormatKey = keyof typeof VideoFormat;
export type VideoStyleKey = keyof typeof VideoStyle;
export type VideoLengthKey = "SHORT" | "DEFAULT" | "LONG";

export async function generateVideo(
  rpc: RpcClient,
  args: {
    notebookId: string;
    instructions?: string | undefined;
    format?: VideoFormatKey;
    style?: VideoStyleKey;
    language?: string | undefined;
    sourceIds?: readonly string[];
  },
): Promise<GenerationTask> {
  const sources = await resolveSourceIds(rpc, args.notebookId, args.sourceIds);
  const formatCode = args.format ? VideoFormat[args.format] : null;
  const styleCode = args.style ? VideoStyle[args.style] : null;
  const inner: RpcValue = [
    null, null, ArtifactTypeCode.VIDEO, sourceIdsTriple(sources), null, null, null, null,
    [
      null,
      null,
      [
        sourceIdsDouble(sources),
        args.language ?? "en",
        args.instructions ?? null,
        null,
        formatCode,
        styleCode,
      ],
    ],
  ];
  return callCreate(rpc, args.notebookId, inner);
}

export async function generateCinematicVideo(
  rpc: RpcClient,
  args: {
    notebookId: string;
    instructions?: string | undefined;
    language?: string | undefined;
    sourceIds?: readonly string[];
  },
): Promise<GenerationTask> {
  // Cinematic videos use a specific 5-element inner payload (no style code)
  // and require a Google AI Ultra subscription. Mirrors notebooklm-py
  // `generate_cinematic_video`.
  const sources = await resolveSourceIds(rpc, args.notebookId, args.sourceIds);
  const inner: RpcValue = [
    null, null, ArtifactTypeCode.VIDEO, sourceIdsTriple(sources), null, null, null, null,
    [
      null,
      null,
      [
        sourceIdsDouble(sources),
        args.language ?? "en",
        args.instructions ?? null,
        null,
        VideoFormat.CINEMATIC,
      ],
    ],
  ];
  return callCreate(rpc, args.notebookId, inner);
}

// ─── Generate: report ──────────────────────────────────────────────────────
export async function generateReport(
  rpc: RpcClient,
  args: {
    notebookId: string;
    title: string;
    description: string;
    prompt?: string | undefined;
    language?: string | undefined;
    sourceIds?: readonly string[];
  },
): Promise<GenerationTask> {
  const sources = await resolveSourceIds(rpc, args.notebookId, args.sourceIds);
  const inner: RpcValue = [
    null, null, ArtifactTypeCode.REPORT, sourceIdsTriple(sources), null, null, null,
    [
      null,
      [
        args.title,
        args.description,
        null,
        sourceIdsDouble(sources),
        args.language ?? "en",
        args.prompt ?? "Create a report based on the provided sources.",
        null,
        true,
      ],
    ],
  ];
  return callCreate(rpc, args.notebookId, inner);
}

// ─── Generate: quiz / flashcards ───────────────────────────────────────────
export type QuizQuantityKey = keyof typeof QuizQuantity;
export type QuizDifficultyKey = keyof typeof QuizDifficulty;

export async function generateQuiz(
  rpc: RpcClient,
  args: {
    notebookId: string;
    instructions?: string | undefined;
    quantity?: QuizQuantityKey;
    difficulty?: QuizDifficultyKey;
    sourceIds?: readonly string[];
  },
): Promise<GenerationTask> {
  const sources = await resolveSourceIds(rpc, args.notebookId, args.sourceIds);
  const quantityCode = args.quantity ? QuizQuantity[args.quantity] : null;
  const difficultyCode = args.difficulty ? QuizDifficulty[args.difficulty] : null;
  // Quiz/flashcards share the same RPC type code (4); the quiz variant is
  // marked with `2` at slot 0 of the inner-inner payload.
  const inner: RpcValue = [
    null, null, ArtifactTypeCode.QUIZ, sourceIdsTriple(sources),
    null, null, null, null, null,
    [
      null,
      [2, null, args.instructions ?? null, null, null, null, null, [quantityCode, difficultyCode]],
    ],
  ];
  return callCreate(rpc, args.notebookId, inner);
}

export async function generateFlashcards(
  rpc: RpcClient,
  args: {
    notebookId: string;
    instructions?: string | undefined;
    quantity?: QuizQuantityKey;
    difficulty?: QuizDifficultyKey;
    sourceIds?: readonly string[];
  },
): Promise<GenerationTask> {
  const sources = await resolveSourceIds(rpc, args.notebookId, args.sourceIds);
  const quantityCode = args.quantity ? QuizQuantity[args.quantity] : null;
  const difficultyCode = args.difficulty ? QuizDifficulty[args.difficulty] : null;
  // Flashcards variant marked with `1` at slot 0; difficulty/quantity tuple
  // is reversed compared to quiz (per upstream `generate_flashcards`).
  const inner: RpcValue = [
    null, null, ArtifactTypeCode.QUIZ, sourceIdsTriple(sources),
    null, null, null, null, null,
    [
      null,
      [1, null, args.instructions ?? null, null, null, null, [difficultyCode, quantityCode]],
    ],
  ];
  return callCreate(rpc, args.notebookId, inner);
}

// ─── Generate: infographic ─────────────────────────────────────────────────
export async function generateInfographic(
  rpc: RpcClient,
  args: {
    notebookId: string;
    instructions?: string | undefined;
    style?: keyof typeof InfographicStyle;
    orientation?: keyof typeof InfographicOrientation;
    detail?: keyof typeof InfographicDetail;
    language?: string | undefined;
    sourceIds?: readonly string[];
  },
): Promise<GenerationTask> {
  const sources = await resolveSourceIds(rpc, args.notebookId, args.sourceIds);
  const styleCode = args.style ? InfographicStyle[args.style] : null;
  const orientCode = args.orientation ? InfographicOrientation[args.orientation] : null;
  const detailCode = args.detail ? InfographicDetail[args.detail] : null;
  const inner: RpcValue = [
    null, null, ArtifactTypeCode.INFOGRAPHIC, sourceIdsTriple(sources),
    null, null, null, null, null, null, null, null, null, null,
    [[args.instructions ?? null, args.language ?? "en", null, orientCode, detailCode, styleCode]],
  ];
  return callCreate(rpc, args.notebookId, inner);
}

// ─── Generate: slide deck ──────────────────────────────────────────────────
export async function generateSlideDeck(
  rpc: RpcClient,
  args: {
    notebookId: string;
    instructions?: string | undefined;
    format?: keyof typeof SlideDeckFormat;
    length?: keyof typeof SlideDeckLength;
    language?: string | undefined;
    sourceIds?: readonly string[];
  },
): Promise<GenerationTask> {
  const sources = await resolveSourceIds(rpc, args.notebookId, args.sourceIds);
  const formatCode = args.format ? SlideDeckFormat[args.format] : null;
  const lengthCode = args.length ? SlideDeckLength[args.length] : null;
  const inner: RpcValue = [
    null, null, ArtifactTypeCode.SLIDE_DECK, sourceIdsTriple(sources),
    null, null, null, null, null, null, null, null, null, null, null, null, null,
    [[args.instructions ?? null, args.language ?? "en", formatCode, lengthCode]],
  ];
  return callCreate(rpc, args.notebookId, inner);
}

// ─── Generate: data table ──────────────────────────────────────────────────
export async function generateDataTable(
  rpc: RpcClient,
  args: {
    notebookId: string;
    instructions: string;
    language?: string | undefined;
    sourceIds?: readonly string[];
  },
): Promise<GenerationTask> {
  const sources = await resolveSourceIds(rpc, args.notebookId, args.sourceIds);
  const inner: RpcValue = [
    null, null, ArtifactTypeCode.DATA_TABLE, sourceIdsTriple(sources),
    null, null, null, null, null, null, null, null, null, null, null, null, null, null, null,
    [null, [args.instructions, args.language ?? "en"]],
  ];
  return callCreate(rpc, args.notebookId, inner);
}

// ─── Generate: mind map ────────────────────────────────────────────────────
export async function generateMindMap(
  rpc: RpcClient,
  args: {
    notebookId: string;
    sourceIds?: readonly string[];
    contextLabel?: string | undefined;
  },
): Promise<{ mindMapJson: string }> {
  const sources = await resolveSourceIds(rpc, args.notebookId, args.sourceIds);
  const result = await rpc.call(
    RpcMethod.GENERATE_MIND_MAP,
    [
      sourceIdsTriple(sources),
      null, null, null, null,
      ["interactive_mindmap", [[args.contextLabel ?? "[CONTEXT]", ""]], ""],
      null,
      [2, null, [1]],
    ],
    { sourcePath: notebookSourcePath(args.notebookId), allowNull: true },
  );
  const mindMapJson = asString(getPath(result, [0, 0])) ?? "";
  if (!mindMapJson) {
    throw new ProtocolError("Mind map response did not contain JSON content.");
  }
  return { mindMapJson };
}

// ─── Slide revision ────────────────────────────────────────────────────────
export async function reviseSlide(
  rpc: RpcClient,
  args: {
    notebookId: string;
    artifactId: string;
    slideIndex: number;
    prompt: string;
  },
): Promise<void> {
  await rpc.call(
    RpcMethod.REVISE_SLIDE,
    [[2], args.artifactId, [[[args.slideIndex, args.prompt]]]],
    { sourcePath: notebookSourcePath(args.notebookId), allowNull: true },
  );
}

// ─── Quiz/flashcard interactive HTML ───────────────────────────────────────
export async function getInteractiveHtml(
  rpc: RpcClient,
  notebookId: string,
  artifactId: string,
): Promise<string> {
  const result = await rpc.call(
    RpcMethod.GET_INTERACTIVE_HTML,
    [artifactId],
    { sourcePath: notebookSourcePath(notebookId), allowNull: true },
  );
  const html = asString(getPath(result, [0])) ?? asString(result) ?? "";
  if (!html) {
    throw new ProtocolError("Interactive HTML response was empty.");
  }
  return html;
}

// ─── Download URL extraction ───────────────────────────────────────────────
/**
 * Extract a download descriptor from an Artifact's raw payload.
 *
 * Different artifact types expose downloadable content in different slots:
 *  - Audio/video: array of [url, quality, mime] at index [6][5] or [8].
 *  - Infographic: PNG URL at [6] or [8].
 *  - Report: markdown content at index [7] (string).
 *  - Slide deck: requires a separate EXPORT_ARTIFACT call to obtain a URL.
 *  - Data table: structured data in payload, no URL.
 *  - Quiz/flashcards: served via GET_INTERACTIVE_HTML, not a file URL.
 *  - Mind map: stored as a note with JSON content.
 */
export function extractDownload(artifact: Artifact): ArtifactDownload | null {
  const raw = artifact._raw;
  if (!Array.isArray(raw)) return null;

  switch (artifact.typeCode) {
    case ArtifactTypeCode.AUDIO: {
      const url = pickFirstUrl(getPath(raw, [6, 5])) ?? pickFirstUrl(getPath(raw, [8]));
      return url
        ? { kind: "audio", url, mimeType: "audio/mpeg" }
        : null;
    }
    case ArtifactTypeCode.VIDEO: {
      const url = pickFirstUrl(getPath(raw, [6, 5])) ?? pickFirstUrl(getPath(raw, [8]));
      return url ? { kind: "video", url, mimeType: "video/mp4" } : null;
    }
    case ArtifactTypeCode.INFOGRAPHIC: {
      const url = pickFirstUrl(getPath(raw, [8])) ?? pickFirstUrl(getPath(raw, [6]));
      return url ? { kind: "infographic", url, mimeType: "image/png" } : null;
    }
    case ArtifactTypeCode.REPORT: {
      const inline = asString(getPath(raw, [7])) ?? asString(getPath(raw, [8]));
      return inline
        ? { kind: "report", inlineText: inline, mimeType: "text/markdown" }
        : null;
    }
    case ArtifactTypeCode.MIND_MAP: {
      const inline = asString(getPath(raw, [8])) ?? asString(getPath(raw, [7]));
      return inline
        ? { kind: "mind-map", inlineText: inline, mimeType: "application/json" }
        : null;
    }
    case ArtifactTypeCode.DATA_TABLE: {
      // Serialize the raw payload — the table rows are nested arrays.
      const data = getPath(raw, [18]) ?? getPath(raw, [17]);
      if (data === undefined) return null;
      return {
        kind: "data-table",
        inlineText: JSON.stringify(data),
        mimeType: "application/json",
      };
    }
    case ArtifactTypeCode.SLIDE_DECK: {
      // Requires EXPORT_ARTIFACT — caller should use exportSlideDeck().
      return null;
    }
    case ArtifactTypeCode.QUIZ: {
      // Served via GET_INTERACTIVE_HTML; caller should use that endpoint.
      return null;
    }
    default:
      return null;
  }
}

function pickFirstUrl(value: RpcValue | undefined): string | undefined {
  if (!value) return undefined;
  if (typeof value === "string" && /^https?:\/\//.test(value)) return value;
  if (Array.isArray(value)) {
    for (const v of value) {
      const found = pickFirstUrl(v);
      if (found) return found;
    }
  }
  return undefined;
}

/**
 * Request a download URL for a slide deck via EXPORT_ARTIFACT.
 * `format`: 1 = PDF (default), 2 = PPTX. Code values discovered from
 * notebooklm-py's _artifacts.py.
 */
export async function exportSlideDeck(
  rpc: RpcClient,
  notebookId: string,
  artifactId: string,
  format: "pdf" | "pptx" = "pdf",
): Promise<string> {
  const formatCode = format === "pptx" ? 2 : 1;
  const result = await rpc.call(
    RpcMethod.EXPORT_ARTIFACT,
    [artifactId, formatCode],
    { sourcePath: notebookSourcePath(notebookId), allowNull: true },
  );
  const url = pickFirstUrl(result);
  if (!url) {
    throw new ProtocolError("EXPORT_ARTIFACT did not return a download URL.");
  }
  return url;
}
