import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import type { NotebookLMClient } from "../api/client.js";

import { okJson, registerTool } from "./_shared.js";

const notebookId = z.string().min(1).describe("Notebook UUID.");

export function registerResearchTools(
  server: McpServer,
  getClient: () => Promise<NotebookLMClient>,
): void {
  registerTool(server, {
    name: "research_start",
    title: "Start a research job",
    description:
      "Kick off web/Drive research. `mode=fast` returns ~5-10 sources in seconds; `mode=deep` runs 15-30 minutes (web only).",
    inputSchema: {
      notebook: notebookId,
      query: z.string().min(1),
      mode: z.enum(["fast", "deep"]).optional(),
      from: z.enum(["web", "drive"]).optional(),
    },
    annotations: { readOnlyHint: false, openWorldHint: true },
    handler: async (input) => {
      const client = await getClient();
      const args: Parameters<typeof client.research.start>[0] = {
        notebookId: input.notebook,
        query: input.query,
        ...(input.mode !== undefined ? { mode: input.mode } : {}),
        ...(input.from !== undefined ? { from: input.from } : {}),
      };
      return okJson(await client.research.start(args));
    },
  });

  registerTool(server, {
    name: "research_poll",
    title: "Poll research status",
    description:
      "Non-blocking check on every research task in a notebook. Returns each " +
      "task's status, the synthesized summary if any, and the discovered " +
      "results (URLs + titles for fast research, markdown reports for deep).",
    inputSchema: { notebook: notebookId },
    annotations: { readOnlyHint: true, openWorldHint: true },
    handler: async ({ notebook }) => {
      const client = await getClient();
      const tasks = await client.research.poll(notebook);
      return okJson({
        tasks,
        latest: tasks[0] ?? null,
        readyToImport: tasks.some((t) => t.results.length > 0),
      });
    },
  });

  registerTool(server, {
    name: "research_wait",
    title: "Wait for research",
    description:
      "Block until a research task completes (or `timeoutSeconds` elapses). " +
      "Returns the completed task with its results so they can be imported via " +
      "`research_import_all` or `research_import_selected` in a follow-up call.",
    inputSchema: {
      notebook: notebookId,
      timeoutSeconds: z.number().int().positive().max(3600).optional(),
    },
    annotations: { readOnlyHint: true, openWorldHint: true },
    handler: async ({ notebook, timeoutSeconds }) => {
      const client = await getClient();
      const result = await client.research.waitFor(notebook, (timeoutSeconds ?? 300) * 1000);
      return okJson(result);
    },
  });

  registerTool(server, {
    name: "research_import_all",
    title: "Import all research results",
    description:
      "Import every result from the latest finished research task as sources " +
      "in the notebook. This works even when `research_poll` shows a task that " +
      "the server hasn't formally marked `completed` — as long as it has results " +
      "attached, they're safe to import. Re-list sources afterwards to confirm.",
    inputSchema: { notebook: notebookId },
    annotations: { readOnlyHint: false, openWorldHint: true },
    handler: async ({ notebook }) => {
      const client = await getClient();
      const tasks = await client.research.poll(notebook);
      // Pick the best task to import: prefer completed; fall back to any task
      // that has results attached (the server occasionally reports a task with
      // results without setting status=completed).
      const target =
        tasks.find((t) => t.status === "completed" && t.results.length > 0) ??
        tasks.find((t) => t.results.length > 0) ??
        null;
      if (!target) {
        return okJson({
          imported: [],
          message: "No research task with results to import.",
          tasks,
        });
      }
      const result = await client.research.import({
        notebookId: notebook,
        taskId: target.taskId,
        entries: target.results,
      });
      return okJson({
        taskId: target.taskId,
        status: target.status,
        requested: result.requested,
        importedCount: result.imported.length,
        imported: result.imported,
        note:
          result.imported.length < result.requested
            ? "Server returned fewer rows than requested — this is normal; re-call source_list to confirm."
            : undefined,
      });
    },
  });

  registerTool(server, {
    name: "research_import_selected",
    title: "Import selected research results",
    description:
      "Import a subset of research results by URL. Useful when you want to " +
      "skip irrelevant sources from a fast-research result set. Pass either " +
      "the full URLs to import, or pass `taskId` explicitly if you want to " +
      "import from a non-latest task.",
    inputSchema: {
      notebook: notebookId,
      urls: z
        .array(z.string().url())
        .min(1)
        .describe("URLs of the result entries to import."),
      taskId: z
        .string()
        .optional()
        .describe("Override the task ID; defaults to the latest task with results."),
    },
    annotations: { readOnlyHint: false, openWorldHint: true },
    handler: async ({ notebook, urls, taskId }) => {
      const client = await getClient();
      const tasks = await client.research.poll(notebook);
      const target = taskId
        ? tasks.find((t) => t.taskId === taskId)
        : tasks.find((t) => t.results.length > 0);
      if (!target) {
        return okJson({
          imported: [],
          message: taskId
            ? `No task with id ${taskId} found.`
            : "No research task with results to import from.",
          tasks,
        });
      }
      const wanted = new Set(urls);
      const entries = target.results.filter(
        (r) => r.url !== undefined && wanted.has(r.url),
      );
      if (entries.length === 0) {
        return okJson({
          imported: [],
          requested: 0,
          message: "None of the supplied URLs match the latest research results.",
          availableUrls: target.results
            .map((r) => r.url)
            .filter((u): u is string => Boolean(u)),
        });
      }
      const result = await client.research.import({
        notebookId: notebook,
        taskId: target.taskId,
        entries,
      });
      return okJson({
        taskId: target.taskId,
        requested: result.requested,
        importedCount: result.imported.length,
        imported: result.imported,
      });
    },
  });
}
