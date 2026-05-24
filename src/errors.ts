/**
 * Error taxonomy for notebooklm-mcp-rpc.
 *
 * Mirrors the structure of notebooklm-py's exceptions so MCP clients can
 * reason about the failure and drive retry logic without pattern-matching
 * free-form error strings.
 */

export type ErrorReason =
  | "auth" // session expired or cookies invalid
  | "rate_limit" // API throttling / UserDisplayableError
  | "timeout"
  | "network"
  | "server" // 5xx
  | "client" // 4xx non-auth
  | "protocol" // response didn't match expected shape
  | "unknown";

export class NotebookLMError extends Error {
  constructor(
    message: string,
    public readonly reason: ErrorReason = "unknown",
    public readonly meta: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = "NotebookLMError";
  }
}

export class AuthError extends NotebookLMError {
  constructor(message: string, meta: Record<string, unknown> = {}) {
    super(message, "auth", meta);
    this.name = "AuthError";
  }
}

export class RateLimitError extends NotebookLMError {
  constructor(message: string, meta: Record<string, unknown> = {}) {
    super(message, "rate_limit", meta);
    this.name = "RateLimitError";
  }
}

export class TimeoutError extends NotebookLMError {
  constructor(message: string, meta: Record<string, unknown> = {}) {
    super(message, "timeout", meta);
    this.name = "TimeoutError";
  }
}

export class NetworkError extends NotebookLMError {
  constructor(message: string, meta: Record<string, unknown> = {}) {
    super(message, "network", meta);
    this.name = "NetworkError";
  }
}

export class ServerError extends NotebookLMError {
  constructor(message: string, meta: Record<string, unknown> = {}) {
    super(message, "server", meta);
    this.name = "ServerError";
  }
}

export class ClientError extends NotebookLMError {
  constructor(message: string, meta: Record<string, unknown> = {}) {
    super(message, "client", meta);
    this.name = "ClientError";
  }
}

export class ProtocolError extends NotebookLMError {
  constructor(message: string, meta: Record<string, unknown> = {}) {
    super(message, "protocol", meta);
    this.name = "ProtocolError";
  }
}
