import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import type { NotebookLMClient } from "../api/client.js";

import { okJson, okText, registerTool } from "./_shared.js";

const notebookId = z.string().min(1).describe("Notebook UUID.");
const noteId = z.string().min(1).describe("Note UUID.");

export function registerNoteTools(
  server: McpServer,
  getClient: () => Promise<NotebookLMClient>,
): void {
  registerTool(server, {
    name: "note_list",
    title: "List notes",
    description: "List notes (and mind-maps) inside a notebook.",
    inputSchema: { notebook: notebookId },
    annotations: { readOnlyHint: true, openWorldHint: true },
    handler: async ({ notebook }) => {
      const client = await getClient();
      return okJson({ notes: await client.notes.list(notebook) });
    },
  });

  registerTool(server, {
    name: "note_create",
    title: "Create a note",
    description: "Create a new note with title and content.",
    inputSchema: {
      notebook: notebookId,
      title: z.string().min(1),
      content: z.string(),
    },
    annotations: { readOnlyHint: false, openWorldHint: true },
    handler: async ({ notebook, title, content }) => {
      const client = await getClient();
      return okJson(await client.notes.create({ notebookId: notebook, title, content }));
    },
  });

  registerTool(server, {
    name: "note_update",
    title: "Update a note",
    description: "Update a note's title and/or content.",
    inputSchema: {
      notebook: notebookId,
      note: noteId,
      title: z.string().optional(),
      content: z.string().optional(),
    },
    annotations: { readOnlyHint: false, openWorldHint: true },
    handler: async ({ notebook, note, title, content }) => {
      const client = await getClient();
      await client.notes.update({
        notebookId: notebook,
        noteId: note,
        ...(title !== undefined ? { title } : {}),
        ...(content !== undefined ? { content } : {}),
      });
      return okText("Saved.");
    },
  });

  registerTool(server, {
    name: "note_delete",
    title: "Delete a note",
    description: "Delete a note. Destructive.",
    inputSchema: { notebook: notebookId, note: noteId },
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: true,
    },
    handler: async ({ notebook, note }) => {
      const client = await getClient();
      await client.notes.delete(notebook, note);
      return okText("Deleted.");
    },
  });
}
