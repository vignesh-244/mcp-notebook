/**
 * Central tool registration. The `getClient` callback is lazy so the
 * server can boot before authentication has been verified — only when a
 * tool is actually invoked do we resolve cookies + tokens.
 */

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import type { NotebookLMClient } from "../api/client.js";

import { registerArtifactTools } from "./artifacts.js";
import { registerAuthTools } from "./auth.js";
import { registerChatTools } from "./chat.js";
import { registerDownloadTools } from "./downloads.js";
import { registerNotebookTools } from "./notebooks.js";
import { registerNoteTools } from "./notes.js";
import { registerResearchTools } from "./research.js";
import { registerSettingsTools } from "./settings.js";
import { registerSharingTools } from "./sharing.js";
import { registerSourceTools } from "./sources.js";

export function registerAllTools(
  server: McpServer,
  getClient: () => Promise<NotebookLMClient>,
): void {
  registerAuthTools(server, getClient);
  registerNotebookTools(server, getClient);
  registerSourceTools(server, getClient);
  registerChatTools(server, getClient);
  registerArtifactTools(server, getClient);
  registerDownloadTools(server, getClient);
  registerNoteTools(server, getClient);
  registerResearchTools(server, getClient);
  registerSharingTools(server, getClient);
  registerSettingsTools(server, getClient);
}
