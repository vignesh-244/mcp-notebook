/**
 * RPC method IDs and enums for the Google NotebookLM batchexecute API.
 *
 * These identifiers are UNDOCUMENTED and change at Google's discretion.
 * When a method ID changes you'll get a ProtocolError with a hint about
 * which IDs appeared in the response; the fix is to update the mapping
 * below. Upstream reference: notebooklm-py/src/notebooklm/rpc/types.py
 */

export const BATCHEXECUTE_URL =
  "https://notebooklm.google.com/_/LabsTailwindUi/data/batchexecute";

export const QUERY_URL =
  "https://notebooklm.google.com/_/LabsTailwindUi/data/google.internal.labs.tailwind.orchestration.v1.LabsTailwindOrchestrationService/GenerateFreeFormStreamed";

export const RpcMethod = {
  // Notebooks
  LIST_NOTEBOOKS: "wXbhsf",
  CREATE_NOTEBOOK: "CCqFvf",
  GET_NOTEBOOK: "rLM1Ne",
  RENAME_NOTEBOOK: "s0tc2d",
  DELETE_NOTEBOOK: "WWINqb",

  // Sources
  ADD_SOURCE: "izAoDd",
  ADD_SOURCE_FILE: "o4cbdc",
  DELETE_SOURCE: "tGMBJ",
  GET_SOURCE: "hizoJc",
  REFRESH_SOURCE: "FLmJqe",
  CHECK_SOURCE_FRESHNESS: "yR9Yof",
  UPDATE_SOURCE: "b7Wfje",
  DISCOVER_SOURCES: "qXyaNe",

  // Summary / query
  SUMMARIZE: "VfAZjd",
  GET_SOURCE_GUIDE: "tr032e",
  GET_SUGGESTED_REPORTS: "ciyUvf",

  // Artifacts
  CREATE_ARTIFACT: "R7cb6c",
  LIST_ARTIFACTS: "gArtLc",
  DELETE_ARTIFACT: "V5N4be",
  RENAME_ARTIFACT: "rc3d8d",
  EXPORT_ARTIFACT: "Krh3pd",
  SHARE_ARTIFACT: "RGP97b",
  GET_INTERACTIVE_HTML: "v9rmvd",
  REVISE_SLIDE: "KmcKPe",

  // Research
  START_FAST_RESEARCH: "Ljjv0c",
  START_DEEP_RESEARCH: "QA9ei",
  POLL_RESEARCH: "e3bVqc",
  IMPORT_RESEARCH: "LBwxtb",

  // Notes / mind maps
  GENERATE_MIND_MAP: "yyryJe",
  CREATE_NOTE: "CYK0Xb",
  GET_NOTES_AND_MIND_MAPS: "cFji9",
  UPDATE_NOTE: "cYAfTb",
  DELETE_NOTE: "AH0mwd",

  // Conversation
  GET_LAST_CONVERSATION_ID: "hPTbtc",
  GET_CONVERSATION_TURNS: "khqZz",

  // Sharing
  SHARE_NOTEBOOK: "QDyure",
  GET_SHARE_STATUS: "JFMDGd",

  // Misc
  REMOVE_RECENTLY_VIEWED: "fejl7e",
  GET_USER_SETTINGS: "ZwVcOc",
  SET_USER_SETTINGS: "hT54vc",
} as const;

export type RpcMethodValue = (typeof RpcMethod)[keyof typeof RpcMethod];

// ─── Artifact type codes (used in CREATE_ARTIFACT params[2][2]) ────────────
export const ArtifactTypeCode = {
  AUDIO: 1,
  REPORT: 2,
  VIDEO: 3,
  QUIZ: 4,
  FLASHCARDS: 4, // Same type code; differentiated by payload slot
  MIND_MAP: 5,
  INFOGRAPHIC: 7,
  SLIDE_DECK: 8,
  DATA_TABLE: 9,
} as const;

// ─── Status codes ─────────────────────────────────────────────────────────
export const ArtifactStatus = {
  PROCESSING: 1,
  PENDING: 2,
  COMPLETED: 3,
  FAILED: 4,
} as const;

export function artifactStatusToString(code: number): string {
  switch (code) {
    case ArtifactStatus.PROCESSING:
      return "in_progress";
    case ArtifactStatus.PENDING:
      return "pending";
    case ArtifactStatus.COMPLETED:
      return "completed";
    case ArtifactStatus.FAILED:
      return "failed";
    default:
      return "unknown";
  }
}

export const SourceStatus = {
  PROCESSING: 1,
  READY: 2,
  ERROR: 3,
  PREPARING: 5,
} as const;

export function sourceStatusToString(code: number): string {
  switch (code) {
    case SourceStatus.PROCESSING:
      return "processing";
    case SourceStatus.READY:
      return "ready";
    case SourceStatus.ERROR:
      return "error";
    case SourceStatus.PREPARING:
      return "preparing";
    default:
      return "unknown";
  }
}

// ─── Option enums (codes sent in CREATE_ARTIFACT params) ──────────────────
export const AudioFormat = {
  DEEP_DIVE: 1,
  BRIEF: 2,
  CRITIQUE: 3,
  DEBATE: 4,
} as const;

export const AudioLength = {
  SHORT: 1,
  DEFAULT: 2,
  LONG: 3,
} as const;

export const VideoFormat = {
  EXPLAINER: 1,
  BRIEF: 2,
  CINEMATIC: 3,
} as const;

export const VideoStyle = {
  AUTO_SELECT: 1,
  CUSTOM: 2,
  CLASSIC: 3,
  WHITEBOARD: 4,
  KAWAII: 5,
  ANIME: 6,
  WATERCOLOR: 7,
  RETRO_PRINT: 8,
  HERITAGE: 9,
  PAPER_CRAFT: 10,
} as const;

export const QuizQuantity = {
  FEWER: 1,
  STANDARD: 2,
  MORE: 2, // Alias: Google's API treats MORE and STANDARD identically
} as const;

export const QuizDifficulty = {
  EASY: 1,
  MEDIUM: 2,
  HARD: 3,
} as const;

export const InfographicOrientation = {
  LANDSCAPE: 1,
  PORTRAIT: 2,
  SQUARE: 3,
} as const;

export const InfographicDetail = {
  CONCISE: 1,
  STANDARD: 2,
  DETAILED: 3,
} as const;

export const InfographicStyle = {
  AUTO_SELECT: 1,
  SKETCH_NOTE: 2,
  PROFESSIONAL: 3,
  BENTO_GRID: 4,
  EDITORIAL: 5,
  INSTRUCTIONAL: 6,
  BRICKS: 7,
  CLAY: 8,
  ANIME: 9,
  KAWAII: 10,
  SCIENTIFIC: 11,
} as const;

export const SlideDeckFormat = {
  DETAILED_DECK: 1,
  PRESENTER_SLIDES: 2,
} as const;

export const SlideDeckLength = {
  DEFAULT: 1,
  SHORT: 2,
} as const;

export const ChatGoal = {
  DEFAULT: 1,
  CUSTOM: 2,
  LEARNING_GUIDE: 3,
} as const;

export const ChatResponseLength = {
  DEFAULT: 1,
  LONGER: 4,
  SHORTER: 5,
} as const;

export const DriveMimeType = {
  GOOGLE_DOC: "application/vnd.google-apps.document",
  GOOGLE_SLIDES: "application/vnd.google-apps.presentation",
  GOOGLE_SHEETS: "application/vnd.google-apps.spreadsheet",
  PDF: "application/pdf",
} as const;

export const ShareAccess = {
  RESTRICTED: 0,
  ANYONE_WITH_LINK: 1,
} as const;

export const ShareViewLevel = {
  FULL_NOTEBOOK: 0,
  CHAT_ONLY: 1,
} as const;

export const SharePermission = {
  OWNER: 1,
  EDITOR: 2,
  VIEWER: 3,
  REMOVE: 4,
} as const;
