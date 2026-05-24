import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import type { NotebookLMClient } from "../api/client.js";

import { okJson, okText, registerTool } from "./_shared.js";

const notebookId = z.string().min(1).describe("Notebook UUID.");
const sourceId = z.string().min(1).describe("Source UUID.");

export function registerSourceTools(
  server: McpServer,
  getClient: () => Promise<NotebookLMClient>,
): void {
  registerTool(server, {
    name: "source_list",
    title: "List sources",
    description: "List the sources currently attached to a notebook.",
    inputSchema: { notebook: notebookId },
    annotations: { readOnlyHint: true, openWorldHint: true },
    handler: async ({ notebook }) => {
      const client = await getClient();
      return okJson({ sources: await client.sources.list(notebook) });
    },
  });

  registerTool(server, {
    name: "source_add_url",
    title: "Add a URL source",
    description:
      "Add a web URL or YouTube link as a source. NotebookLM auto-detects YouTube URLs.",
    inputSchema: {
      notebook: notebookId,
      url: z.string().url(),
      title: z.string().optional(),
    },
    annotations: {
      readOnlyHint: false,
      idempotentHint: false,
      openWorldHint: true,
    },
    handler: async ({ notebook, url, title }) => {
      const client = await getClient();
      return okJson(await client.sources.addUrl(notebook, url, title));
    },
  });

  registerTool(server, {
    name: "source_add_text",
    title: "Add a text source",
    description: "Paste raw text as a source.",
    inputSchema: {
      notebook: notebookId,
      content: z.string().min(1),
      title: z.string().optional(),
    },
    annotations: {
      readOnlyHint: false,
      idempotentHint: false,
      openWorldHint: true,
    },
    handler: async ({ notebook, content, title }) => {
      const client = await getClient();
      return okJson(await client.sources.addText(notebook, content, title));
    },
  });

  registerTool(server, {
    name: "source_delete",
    title: "Delete a source",
    description: "Remove a source from a notebook. Destructive.",
    inputSchema: { notebook: notebookId, source: sourceId },
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: true,
    },
    handler: async ({ notebook, source }) => {
      const client = await getClient();
      await client.sources.delete(notebook, source);
      return okText("Deleted.");
    },
  });

  registerTool(server, {
    name: "source_rename",
    title: "Rename a source",
    description: "Change a source's display title.",
    inputSchema: {
      notebook: notebookId,
      source: sourceId,
      title: z.string().min(1),
    },
    annotations: { readOnlyHint: false, openWorldHint: true },
    handler: async ({ notebook, source, title }) => {
      const client = await getClient();
      await client.sources.rename(notebook, source, title);
      return okText("Renamed.");
    },
  });

  registerTool(server, {
    name: "source_refresh",
    title: "Refresh a URL/Drive source",
    description:
      "Re-fetch and re-index a URL or Google Drive source so the notebook has the latest version.",
    inputSchema: { notebook: notebookId, source: sourceId },
    annotations: { readOnlyHint: false, openWorldHint: true },
    handler: async ({ notebook, source }) => {
      const client = await getClient();
      await client.sources.refresh(notebook, source);
      return okText("Refresh queued.");
    },
  });

  registerTool(server, {
    name: "source_fulltext",
    title: "Get source fulltext",
    description: "Retrieve the indexed plaintext content of a source.",
    inputSchema: { notebook: notebookId, source: sourceId },
    annotations: { readOnlyHint: true, openWorldHint: true },
    handler: async ({ notebook, source }) => {
      const client = await getClient();
      return okJson(await client.sources.fulltext(notebook, source));
    },
  });

  registerTool(server, {
    name: "source_guide",
    title: "Get the AI source guide",
    description: "Return the auto-generated summary and keywords for a source.",
    inputSchema: { notebook: notebookId, source: sourceId },
    annotations: { readOnlyHint: true, openWorldHint: true },
    handler: async ({ notebook, source }) => {
      const client = await getClient();
      return okJson(await client.sources.guide(notebook, source));
    },
  });

  registerTool(server, {
    name: "source_wait",
    title: "Wait for source processing",
    description:
      "Poll until the source reaches READY status, or fail with a TimeoutError after the configured timeout.",
    inputSchema: {
      notebook: notebookId,
      source: sourceId,
      timeoutSeconds: z
        .number()
        .int()
        .positive()
        .max(3600)
        .optional()
        .describe("Default 120s."),
    },
    annotations: { readOnlyHint: true, openWorldHint: true },
    handler: async ({ notebook, source, timeoutSeconds }) => {
      const client = await getClient();
      const result = await client.sources.waitFor(
        notebook,
        source,
        (timeoutSeconds ?? 120) * 1000,
      );
      return okJson(result);
    },
  });
}
