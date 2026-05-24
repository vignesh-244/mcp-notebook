import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import type { NotebookLMClient } from "../api/client.js";

import { okJson, okText, registerTool } from "./_shared.js";

const notebookId = z.string().min(1).describe("Notebook UUID.");

export function registerSharingTools(
  server: McpServer,
  getClient: () => Promise<NotebookLMClient>,
): void {
  registerTool(server, {
    name: "share_status",
    title: "Get sharing status",
    description: "Return the raw share status payload (access level, view level, users).",
    inputSchema: { notebook: notebookId },
    annotations: { readOnlyHint: true, openWorldHint: true },
    handler: async ({ notebook }) => {
      const client = await getClient();
      return okJson(await client.sharing.status(notebook));
    },
  });

  registerTool(server, {
    name: "share_set_public",
    title: "Toggle public sharing",
    description: "Enable or disable the notebook's public link.",
    inputSchema: {
      notebook: notebookId,
      enabled: z.boolean(),
      viewLevel: z.enum(["FULL_NOTEBOOK", "CHAT_ONLY"]).optional(),
    },
    annotations: { readOnlyHint: false, openWorldHint: true, idempotentHint: true },
    handler: async (input) => {
      const client = await getClient();
      const args: Parameters<typeof client.sharing.setPublic>[0] = {
        notebookId: input.notebook,
        enabled: input.enabled,
        ...(input.viewLevel !== undefined ? { viewLevel: input.viewLevel } : {}),
      };
      await client.sharing.setPublic(args);
      return okText(input.enabled ? "Public sharing enabled." : "Public sharing disabled.");
    },
  });

  registerTool(server, {
    name: "share_set_view_level",
    title: "Set view level",
    description: "Set what link viewers can access (full notebook or chat only).",
    inputSchema: {
      notebook: notebookId,
      level: z.enum(["FULL_NOTEBOOK", "CHAT_ONLY"]),
    },
    annotations: { readOnlyHint: false, openWorldHint: true, idempotentHint: true },
    handler: async ({ notebook, level }) => {
      const client = await getClient();
      await client.sharing.setViewLevel(notebook, level);
      return okText(`View level set to ${level}.`);
    },
  });

  registerTool(server, {
    name: "share_add_user",
    title: "Share with a user",
    description: "Grant a Google account access to the notebook.",
    inputSchema: {
      notebook: notebookId,
      email: z.string().email(),
      permission: z.enum(["EDITOR", "VIEWER"]).optional(),
      notify: z.boolean().optional(),
      message: z.string().optional(),
    },
    annotations: { readOnlyHint: false, openWorldHint: true },
    handler: async (input) => {
      const client = await getClient();
      const args: Parameters<typeof client.sharing.addUser>[0] = {
        notebookId: input.notebook,
        email: input.email,
        ...(input.permission !== undefined ? { permission: input.permission } : {}),
        ...(input.notify !== undefined ? { notify: input.notify } : {}),
        ...(input.message !== undefined ? { message: input.message } : {}),
      };
      await client.sharing.addUser(args);
      return okText(`Shared with ${input.email}.`);
    },
  });

  registerTool(server, {
    name: "share_remove_user",
    title: "Remove a user",
    description: "Revoke a user's access to the notebook.",
    inputSchema: { notebook: notebookId, email: z.string().email() },
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: true,
      openWorldHint: true,
    },
    handler: async ({ notebook, email }) => {
      const client = await getClient();
      await client.sharing.removeUser(notebook, email);
      return okText(`Removed ${email}.`);
    },
  });
}
