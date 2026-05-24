/**
 * Shared helpers for MCP tool implementations.
 *
 * Why the cast at the end of `registerTool`: the MCP SDK's `ToolCallback`
 * is a discriminated union over Zod v3/v4 raw shapes, which TS cannot narrow
 * structurally from a generic constraint. The wrapper itself stays
 * type-safe — only the registration call needs an unsafe assertion.
 */

import type {
  McpServer,
  ToolCallback,
} from "@modelcontextprotocol/sdk/server/mcp.js";
import type {
  ShapeOutput,
  ZodRawShapeCompat,
} from "@modelcontextprotocol/sdk/server/zod-compat.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";

import { NotebookLMError } from "../errors.js";
import { logger } from "../logger.js";

const MAX_TEXT_BYTES = 256 * 1024;

type ToolAnnotations = {
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
  openWorldHint?: boolean;
};

export function okText(text: string): CallToolResult {
  return { content: [{ type: "text", text: truncate(text) }] };
}

export function okJson(value: unknown): CallToolResult {
  let serialized: string;
  try {
    serialized = JSON.stringify(value, null, 2);
  } catch (err) {
    return fromError(err);
  }
  const out: CallToolResult = {
    content: [{ type: "text", text: truncate(serialized) }],
  };
  out.structuredContent = isJsonObject(value) ? value : { result: value };
  return out;
}

export function fromError(err: unknown): CallToolResult {
  const { message, meta } = describe(err);
  logger.warn("tool.error", { message, ...meta });
  const payload: Record<string, unknown> = { error: message, ...meta };
  return {
    content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
    isError: true,
    structuredContent: payload,
  };
}

function describe(err: unknown): { message: string; meta: Record<string, unknown> } {
  if (err instanceof NotebookLMError) {
    return {
      message: err.message,
      meta: { kind: err.name, reason: err.reason, ...err.meta },
    };
  }
  if (err instanceof Error) {
    return { message: err.message, meta: { kind: "error", name: err.name } };
  }
  return { message: String(err), meta: { kind: "unknown" } };
}

function truncate(text: string): string {
  const bytes = Buffer.byteLength(text, "utf8");
  if (bytes <= MAX_TEXT_BYTES) return text;
  const slice = Buffer.from(text, "utf8")
    .subarray(0, MAX_TEXT_BYTES)
    .toString("utf8");
  const dropped = bytes - Buffer.byteLength(slice, "utf8");
  return (
    slice +
    `\n\n…[truncated ${dropped.toLocaleString()} bytes — narrow your query or write to disk]`
  );
}

function isJsonObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

export function registerTool<Shape extends ZodRawShapeCompat>(
  server: McpServer,
  spec: {
    name: string;
    title: string;
    description: string;
    inputSchema: Shape;
    annotations?: ToolAnnotations;
    handler: (args: ShapeOutput<Shape>) => Promise<CallToolResult> | CallToolResult;
  },
): void {
  const config: {
    title: string;
    description: string;
    inputSchema: Shape;
    annotations?: ToolAnnotations;
  } = {
    title: spec.title,
    description: spec.description,
    inputSchema: spec.inputSchema,
  };
  if (spec.annotations) config.annotations = spec.annotations;

  const callback: ToolCallback<Shape> = (async (
    args: ShapeOutput<Shape>,
    _extra: unknown,
  ): Promise<CallToolResult> => {
    try {
      return await spec.handler(args);
    } catch (err) {
      return fromError(err);
    }
  }) as ToolCallback<Shape>;

  server.registerTool(spec.name, config, callback);
}
