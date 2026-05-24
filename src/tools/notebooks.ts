import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import type { NotebookLMClient } from "../api/client.js";

import { okJson, okText, registerTool } from "./_shared.js";

const notebookId = z.string().min(1).describe("Notebook UUID.");

export function registerNotebookTools(
  server: McpServer,
  getClient: () => Promise<NotebookLMClient>,
): void {
  registerTool(server, {
    name: "notebook_list",
    title: "List notebooks",
    description: "List every notebook owned by the authenticated user.",
    inputSchema: {},
    annotations: { readOnlyHint: true, openWorldHint: true },
    handler: async () => {
      const client = await getClient();
      return okJson({ notebooks: await client.notebooks.list() });
    },
  });

  registerTool(server, {
    name: "notebook_create",
    title: "Create a notebook",
    description: "Create a new NotebookLM notebook with the given title.",
    inputSchema: {
      title: z.string().min(1).describe("Title for the new notebook."),
    },
    annotations: { readOnlyHint: false, openWorldHint: true },
    handler: async ({ title }) => {
      const client = await getClient();
      return okJson(await client.notebooks.create(title));
    },
  });

  registerTool(server, {
    name: "notebook_rename",
    title: "Rename a notebook",
    description: "Change a notebook's title.",
    inputSchema: { notebook: notebookId, title: z.string().min(1) },
    annotations: { readOnlyHint: false, openWorldHint: true },
    handler: async ({ notebook, title }) => {
      const client = await getClient();
      await client.notebooks.rename(notebook, title);
      return okText("Renamed.");
    },
  });

  registerTool(server, {
    name: "notebook_delete",
    title: "Delete a notebook",
    description: "Permanently delete a notebook. Destructive.",
    inputSchema: { notebook: notebookId },
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: true,
    },
    handler: async ({ notebook }) => {
      const client = await getClient();
      await client.notebooks.delete(notebook);
      return okText("Deleted.");
    },
  });

  registerTool(server, {
    name: "notebook_raw",
    title: "Get raw notebook payload",
    description:
      "Return the raw GET_NOTEBOOK response (useful for debugging when the parsed shape is missing a field you need).",
    inputSchema: { notebook: notebookId },
    annotations: { readOnlyHint: true, openWorldHint: true },
    handler: async ({ notebook }) => {
      const client = await getClient();
      return okJson({ notebook, raw: await client.notebooks.raw(notebook) });
    },
  });
}
