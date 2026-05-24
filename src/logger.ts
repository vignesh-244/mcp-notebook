/**
 * Minimal stderr logger.
 *
 * CRITICAL: When the MCP server runs over stdio, stdout is owned by the
 * JSON-RPC protocol. Anything we log MUST go to stderr or the client will
 * disconnect with "Invalid JSON" errors. Do not use `console.log`.
 */

import { getConfig } from "./config.js";

const LEVELS = { silent: 0, error: 1, warn: 2, info: 3, debug: 4 } as const;
type Level = keyof typeof LEVELS;

function shouldLog(level: Exclude<Level, "silent">): boolean {
  return LEVELS[getConfig().logLevel] >= LEVELS[level];
}

function fmt(
  level: Exclude<Level, "silent">,
  msg: string,
  meta?: Record<string, unknown>,
): string {
  const ts = new Date().toISOString();
  const base = `[${ts}] ${level.toUpperCase().padEnd(5)} ${msg}`;
  if (!meta || Object.keys(meta).length === 0) return base;
  try {
    return `${base} ${JSON.stringify(meta)}`;
  } catch {
    return `${base} [unserializable meta]`;
  }
}

export const logger = {
  error(msg: string, meta?: Record<string, unknown>): void {
    if (shouldLog("error")) process.stderr.write(fmt("error", msg, meta) + "\n");
  },
  warn(msg: string, meta?: Record<string, unknown>): void {
    if (shouldLog("warn")) process.stderr.write(fmt("warn", msg, meta) + "\n");
  },
  info(msg: string, meta?: Record<string, unknown>): void {
    if (shouldLog("info")) process.stderr.write(fmt("info", msg, meta) + "\n");
  },
  debug(msg: string, meta?: Record<string, unknown>): void {
    if (shouldLog("debug")) process.stderr.write(fmt("debug", msg, meta) + "\n");
  },
};
