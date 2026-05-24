/**
 * Domain DTOs returned from the API layer.
 *
 * These are the parsed/normalized shapes the MCP tools consume. They are
 * intentionally narrow — only the fields we have confidence in are exposed.
 * Raw RPC payloads are accessible via `_raw` for debugging.
 */

import type { RpcValue } from "../rpc/encoder.js";

export type Notebook = {
  id: string;
  title: string;
  /** Unix epoch seconds, when discoverable. */
  createdAt?: number;
  /** Emoji or icon code, when set. */
  emoji?: string;
};

export type SourceType =
  | "url"
  | "youtube"
  | "text"
  | "drive"
  | "file"
  | "unknown";

export type Source = {
  id: string;
  title: string;
  /** "ready" | "processing" | "error" | "preparing" | "unknown" */
  status: string;
  type: SourceType;
};

export type Artifact = {
  id: string;
  title: string;
  /** Numeric type code (1=audio, 2=report, 3=video, 4=quiz/flashcards, …). */
  typeCode: number;
  /** Human-friendly type label. */
  type: string;
  /** "in_progress" | "pending" | "completed" | "failed" | "unknown" */
  status: string;
  _raw?: RpcValue;
};

export type GenerationTask = {
  /** Identifier returned by CREATE_ARTIFACT — used to poll status. */
  taskId: string;
  /** Sometimes the same as taskId; sometimes a separate artifact handle. */
  artifactId?: string;
  status: string;
};

export type Note = {
  id: string;
  title: string;
  content: string;
  /** True when the entry holds a mind-map JSON instead of free text. */
  isMindMap: boolean;
};

export type ChatReference = {
  sourceId: string;
  citationNumber: number;
  citedText: string;
};

export type ChatTurn = {
  /** "question" | "answer" */
  role: string;
  text: string;
  /** Citation/reference ids, for answer turns. */
  references?: ChatReference[];
};

export type AskResult = {
  answer: string;
  conversationId: string;
  turnNumber: number;
  isFollowUp: boolean;
  references: ChatReference[];
};

export type ResearchSourceResult = {
  /** "web" | "report" — `report` is a deep-research synthesized markdown doc. */
  kind: "web" | "report" | "unknown";
  title: string;
  url?: string;
  description?: string;
  /** Markdown body for deep-research report entries. */
  content?: string;
  /** Authoritative source-type tag from the server. 1=web, 2=drive, 5=report. */
  resultType?: number;
};

export type ResearchTask = {
  /** Research task identifier — required for IMPORT_RESEARCH. */
  taskId: string;
  /** Original query text. */
  query: string;
  /** "in_progress" | "completed" | "unknown" */
  status: string;
  /** Optional one-line synthesis the server emits alongside results. */
  summary?: string;
  /** Discovered sources (web mode) or generated reports (deep mode). */
  results: ResearchSourceResult[];
};

export type ShareStatus = {
  access: "restricted" | "anyone_with_link" | "unknown";
  viewLevel: "full" | "chat_only" | "unknown";
  users: Array<{ email: string; permission: "owner" | "editor" | "viewer" | "unknown" }>;
  _raw?: RpcValue;
};

export type ArtifactDownload = {
  /** "audio" | "video" | "infographic" | "slide-deck-pdf" | "slide-deck-pptx" | "report" | "data-table" | "mind-map" | "quiz" | "flashcards" | "interactive-html" */
  kind: string;
  /** Direct, cookie-authenticated URL when applicable. */
  url?: string;
  /** Inline content (markdown report, mind-map JSON string, …). */
  inlineText?: string;
  /** MIME type hint, when known. */
  mimeType?: string;
};
