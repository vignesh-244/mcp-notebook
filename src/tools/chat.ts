import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import type { NotebookLMClient } from "../api/client.js";

import { okJson, okText, registerTool } from "./_shared.js";

const notebookId = z.string().min(1).describe("Notebook UUID.");

export function registerChatTools(
  server: McpServer,
  getClient: () => Promise<NotebookLMClient>,
): void {
  registerTool(server, {
    name: "chat_ask",
    title: "Ask NotebookLM a question",
    description:
      "Send a question to NotebookLM and return the answer plus citations. " +
      "If `conversationId` is omitted the server starts a new conversation.",
    inputSchema: {
      notebook: notebookId,
      question: z.string().min(1),
      conversationId: z
        .string()
        .optional()
        .describe("Continue an existing conversation."),
      sourceIds: z
        .array(z.string())
        .optional()
        .describe("Restrict the answer to specific sources."),
      timeoutSeconds: z
        .number()
        .int()
        .positive()
        .max(600)
        .optional()
        .describe("Default 180s."),
    },
    annotations: { readOnlyHint: true, openWorldHint: true },
    handler: async ({ notebook, question, conversationId, sourceIds, timeoutSeconds }) => {
      const client = await getClient();
      return okJson(
        await client.chat.ask({
          notebookId: notebook,
          question,
          conversationId,
          ...(sourceIds !== undefined ? { sourceIds } : {}),
          timeoutMs: (timeoutSeconds ?? 180) * 1000,
        }),
      );
    },
  });

  registerTool(server, {
    name: "chat_last_conversation_id",
    title: "Get last conversation ID",
    description: "Return the most recent conversation ID for a notebook.",
    inputSchema: { notebook: notebookId },
    annotations: { readOnlyHint: true, openWorldHint: true },
    handler: async ({ notebook }) => {
      const client = await getClient();
      const id = await client.chat.lastConversationId(notebook);
      return okJson({ conversationId: id });
    },
  });

  registerTool(server, {
    name: "chat_history",
    title: "Get conversation turns",
    description: "Return the question/answer turns of a conversation.",
    inputSchema: {
      notebook: notebookId,
      conversationId: z.string().min(1),
      limit: z.number().int().positive().max(500).optional(),
    },
    annotations: { readOnlyHint: true, openWorldHint: true },
    handler: async ({ notebook, conversationId, limit }) => {
      const client = await getClient();
      return okJson({
        turns: await client.chat.history(notebook, conversationId, limit),
      });
    },
  });

  registerTool(server, {
    name: "chat_configure",
    title: "Configure chat behavior",
    description:
      "Set the notebook's chat mode, persona, and response-length preference.",
    inputSchema: {
      notebook: notebookId,
      mode: z.enum(["DEFAULT", "CUSTOM", "LEARNING_GUIDE"]).optional(),
      persona: z.string().max(10_000).optional(),
      responseLength: z.enum(["DEFAULT", "LONGER", "SHORTER"]).optional(),
    },
    annotations: { readOnlyHint: false, openWorldHint: true },
    handler: async ({ notebook, mode, persona, responseLength }) => {
      const client = await getClient();
      await client.chat.configure(notebook, {
        ...(mode !== undefined ? { mode } : {}),
        persona,
        ...(responseLength !== undefined ? { responseLength } : {}),
      });
      return okText("Configured.");
    },
  });
}
