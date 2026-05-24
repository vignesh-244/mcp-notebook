#!/usr/bin/env node
/**
 * notebooklm-mcp-rpc entry point.
 *
 * Selects a transport based on MCP_TRANSPORT (defaults to stdio).
 */

import { getConfig } from "./config.js";
import { logger } from "./logger.js";
import { startHttp } from "./transport/http.js";
import { startStdio } from "./transport/stdio.js";

async function main(): Promise<void> {
  const cfg = getConfig();
  if (cfg.transport === "http") await startHttp();
  else await startStdio();
}

main().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  logger.error("startup.failed", { error: message });
  process.stderr.write(`notebooklm-mcp-rpc: fatal: ${message}\n`);
  process.exit(1);
});
