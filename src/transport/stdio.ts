/**
 * Stdio transport — the default for desktop MCP clients (Claude Desktop,
 * Cursor, Windsurf, Zed, …).
 */

import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";

import { logger } from "../logger.js";
import { createServer, SERVER_NAME, SERVER_VERSION } from "../server.js";

export async function startStdio(): Promise<void> {
  const server = createServer();
  const transport = new StdioServerTransport();

  const shutdown = async (signal: NodeJS.Signals): Promise<void> => {
    logger.info("shutdown", { signal });
    try {
      await server.close();
    } catch (err) {
      logger.error("shutdown.failed", {
        error: err instanceof Error ? err.message : String(err),
      });
    }
    process.exit(0);
  };
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);

  await server.connect(transport);
  logger.info("server.started", {
    name: SERVER_NAME,
    version: SERVER_VERSION,
    transport: "stdio",
  });
}
