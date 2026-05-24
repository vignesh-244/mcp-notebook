/**
 * Auth diagnostic tool — verifies cookies + tokens are usable.
 */

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import type { NotebookLMClient } from "../api/client.js";

import { okJson, registerTool } from "./_shared.js";

export function registerAuthTools(
  server: McpServer,
  getClient: () => Promise<NotebookLMClient>,
): void {
  registerTool(server, {
    name: "auth_status",
    title: "Check NotebookLM authentication",
    description:
      "Verify the current cookies / CSRF token / session ID are valid by hitting the homepage and listing notebooks. Use this first when debugging.",
    inputSchema: {},
    annotations: { readOnlyHint: true, openWorldHint: true },
    handler: async () => {
      const client = await getClient();
      const nbs = await client.notebooks.list();
      return okJson({
        authenticated: true,
        notebookCount: nbs.length,
        sample: nbs.slice(0, 3).map((n) => ({ id: n.id, title: n.title })),
        csrfTokenPrefix: client.rpc.auth.csrfToken.slice(0, 8) + "…",
        sessionIdPrefix: client.rpc.auth.sessionId.slice(0, 8) + "…",
      });
    },
  });
}
