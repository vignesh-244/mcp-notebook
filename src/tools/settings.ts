import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import type { NotebookLMClient } from "../api/client.js";

import { okJson, registerTool } from "./_shared.js";

export function registerSettingsTools(
  server: McpServer,
  getClient: () => Promise<NotebookLMClient>,
): void {
  registerTool(server, {
    name: "language_get",
    title: "Get default output language",
    description:
      "Return the GLOBAL default output language code used for artifact generation.",
    inputSchema: {},
    annotations: { readOnlyHint: true, openWorldHint: true },
    handler: async () => {
      const client = await getClient();
      return okJson({ language: await client.settings.getLanguage() });
    },
  });

  registerTool(server, {
    name: "language_set",
    title: "Set default output language (GLOBAL)",
    description:
      "Set the GLOBAL default output language for artifact generation. Affects every notebook in the account.",
    inputSchema: {
      code: z
        .string()
        .min(2)
        .describe("BCP-47-style language code, e.g. 'en', 'ja', 'zh_Hans'."),
    },
    annotations: { readOnlyHint: false, openWorldHint: true, idempotentHint: true },
    handler: async ({ code }) => {
      const client = await getClient();
      const result = await client.settings.setLanguage(code);
      return okJson({ language: result });
    },
  });
}
