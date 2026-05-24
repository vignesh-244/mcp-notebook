/**
 * MCP server factory.
 *
 * The NotebookLMClient is created lazily on the first tool invocation —
 * this lets the process boot even if auth is misconfigured, so the client
 * sees a clear `auth_status` error instead of the server failing to start.
 */

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import { NotebookLMClient } from "./api/client.js";
import { logger } from "./logger.js";
import { registerAllTools } from "./tools/index.js";

export const SERVER_NAME = "notebooklm-mcp-rpc";
export const SERVER_VERSION = "0.1.0";

const SERVER_INSTRUCTIONS = `\
NotebookLM MCP server (pure-RPC). Talks Google's batchexecute protocol
directly — no Python or external CLI required.

Authentication
  Configure ONE of these via env vars:
    1. NOTEBOOKLM_STORAGE_PATH — path to a Playwright storage_state.json
       (the file produced by \`notebooklm login\` from notebooklm-py).
    2. NOTEBOOKLM_AUTH_JSON — inline JSON contents of storage_state.json.
    3. NOTEBOOKLM_COOKIES + NOTEBOOKLM_CSRF_TOKEN + NOTEBOOKLM_SESSION_ID —
       bring-your-own; useful when integrating with another auth pipeline.

Quick verification
  Call \`auth_status\` first. It hits the homepage, scrapes tokens, and
  lists notebooks. Errors carry a structured \`reason\` field
  (auth | rate_limit | timeout | network | server | client | protocol)
  to drive retry / re-auth logic.

Generation tools (generate_audio, generate_video, …) are fire-and-forget:
they return a task ID immediately. Use \`artifact_wait\` to block on
completion in a separate call (typical: 10-45 minutes for video).
`;

let cachedClientPromise: Promise<NotebookLMClient> | null = null;

function getClient(): Promise<NotebookLMClient> {
  if (!cachedClientPromise) {
    cachedClientPromise = NotebookLMClient.fromEnv().catch((err) => {
      // Drop the cache on failure so a follow-up call can retry once the
      // operator fixes the env vars / refreshes storage_state.json.
      cachedClientPromise = null;
      throw err;
    });
  }
  return cachedClientPromise;
}

export function createServer(): McpServer {
  logger.debug("server.creating");
  const server = new McpServer(
    { name: SERVER_NAME, version: SERVER_VERSION },
    {
      capabilities: { tools: { listChanged: false }, logging: {} },
      instructions: SERVER_INSTRUCTIONS,
    },
  );
  registerAllTools(server, getClient);
  return server;
}
