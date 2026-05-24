/**
 * Artifact tools — list/get/delete/rename + every generation type + the
 * `wait` poller.
 *
 * Generation tools never block: they return a task ID immediately. Use
 * `artifact_wait` (or your own polling loop) to follow up.
 */

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import type { NotebookLMClient } from "../api/client.js";

import { okJson, okText, registerTool } from "./_shared.js";

const notebookId = z.string().min(1).describe("Notebook UUID.");
const artifactId = z.string().min(1).describe("Artifact UUID.");

const sourceIdsField = z
  .array(z.string())
  .optional()
  .describe("Restrict generation to these source IDs.");

const languageField = z
  .string()
  .optional()
  .describe("Output language code (e.g. en, ja, zh_Hans).");

export function registerArtifactTools(
  server: McpServer,
  getClient: () => Promise<NotebookLMClient>,
): void {
  // ─── List / get / mutate ─────────────────────────────────────────────
  registerTool(server, {
    name: "artifact_list",
    title: "List artifacts",
    description: "List all generated artifacts in a notebook.",
    inputSchema: { notebook: notebookId },
    annotations: { readOnlyHint: true, openWorldHint: true },
    handler: async ({ notebook }) => {
      const client = await getClient();
      const list = await client.artifacts.list(notebook);
      return okJson({
        artifacts: list.map((a) => ({
          id: a.id,
          title: a.title,
          type: a.type,
          typeCode: a.typeCode,
          status: a.status,
        })),
      });
    },
  });

  registerTool(server, {
    name: "artifact_get",
    title: "Get artifact details",
    description: "Return details for a single artifact.",
    inputSchema: { notebook: notebookId, artifact: artifactId },
    annotations: { readOnlyHint: true, openWorldHint: true },
    handler: async ({ notebook, artifact }) => {
      const client = await getClient();
      const a = await client.artifacts.get(notebook, artifact);
      return okJson({ artifact: a });
    },
  });

  registerTool(server, {
    name: "artifact_delete",
    title: "Delete artifact",
    description: "Delete an artifact. Destructive.",
    inputSchema: { notebook: notebookId, artifact: artifactId },
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: true,
    },
    handler: async ({ notebook, artifact }) => {
      const client = await getClient();
      await client.artifacts.delete(notebook, artifact);
      return okText("Deleted.");
    },
  });

  registerTool(server, {
    name: "artifact_rename",
    title: "Rename artifact",
    description: "Change an artifact's display title.",
    inputSchema: {
      notebook: notebookId,
      artifact: artifactId,
      title: z.string().min(1),
    },
    annotations: { readOnlyHint: false, openWorldHint: true },
    handler: async ({ notebook, artifact, title }) => {
      const client = await getClient();
      await client.artifacts.rename(notebook, artifact, title);
      return okText("Renamed.");
    },
  });

  registerTool(server, {
    name: "artifact_wait",
    title: "Wait for artifact",
    description:
      "Poll the artifact until it reaches COMPLETED status. Long-running — raise `timeoutSeconds` for video jobs.",
    inputSchema: {
      notebook: notebookId,
      artifact: artifactId,
      timeoutSeconds: z.number().int().positive().max(3600).optional(),
    },
    annotations: { readOnlyHint: true, openWorldHint: true },
    handler: async ({ notebook, artifact, timeoutSeconds }) => {
      const client = await getClient();
      const a = await client.artifacts.waitFor(
        notebook,
        artifact,
        (timeoutSeconds ?? 300) * 1000,
      );
      return okJson({
        id: a.id,
        title: a.title,
        type: a.type,
        status: a.status,
      });
    },
  });

  // ─── Generation ──────────────────────────────────────────────────────
  registerTool(server, {
    name: "generate_audio",
    title: "Generate an audio overview (podcast)",
    description:
      "Kick off audio generation. Returns a task/artifact ID; pair with `artifact_wait`.",
    inputSchema: {
      notebook: notebookId,
      instructions: z.string().optional(),
      format: z.enum(["DEEP_DIVE", "BRIEF", "CRITIQUE", "DEBATE"]).optional(),
      length: z.enum(["SHORT", "DEFAULT", "LONG"]).optional(),
      language: languageField,
      sourceIds: sourceIdsField,
    },
    annotations: { readOnlyHint: false, openWorldHint: true },
    handler: async (input) => {
      const client = await getClient();
      const args: Parameters<typeof client.artifacts.generateAudio>[0] = {
        notebookId: input.notebook,
        ...(input.instructions !== undefined ? { instructions: input.instructions } : {}),
        ...(input.format !== undefined ? { format: input.format } : {}),
        ...(input.length !== undefined ? { length: input.length } : {}),
        ...(input.language !== undefined ? { language: input.language } : {}),
        ...(input.sourceIds !== undefined ? { sourceIds: input.sourceIds } : {}),
      };
      return okJson(await client.artifacts.generateAudio(args));
    },
  });

  registerTool(server, {
    name: "generate_video",
    title: "Generate a video overview",
    description:
      "Kick off video generation. Long-running (15-45 min) — use `artifact_wait` separately.",
    inputSchema: {
      notebook: notebookId,
      instructions: z.string().optional(),
      format: z.enum(["EXPLAINER", "BRIEF", "CINEMATIC"]).optional(),
      style: z
        .enum([
          "AUTO_SELECT", "CUSTOM", "CLASSIC", "WHITEBOARD", "KAWAII",
          "ANIME", "WATERCOLOR", "RETRO_PRINT", "HERITAGE", "PAPER_CRAFT",
        ])
        .optional(),
      language: languageField,
      sourceIds: sourceIdsField,
    },
    annotations: { readOnlyHint: false, openWorldHint: true },
    handler: async (input) => {
      const client = await getClient();
      const args: Parameters<typeof client.artifacts.generateVideo>[0] = {
        notebookId: input.notebook,
        ...(input.instructions !== undefined ? { instructions: input.instructions } : {}),
        ...(input.format !== undefined ? { format: input.format } : {}),
        ...(input.style !== undefined ? { style: input.style } : {}),
        ...(input.language !== undefined ? { language: input.language } : {}),
        ...(input.sourceIds !== undefined ? { sourceIds: input.sourceIds } : {}),
      };
      return okJson(await client.artifacts.generateVideo(args));
    },
  });

  registerTool(server, {
    name: "generate_cinematic_video",
    title: "Generate a cinematic video (Veo 3, Ultra-tier only)",
    description:
      "Generate an AI-rendered cinematic documentary-style video using Veo 3. " +
      "Requires a Google AI Ultra subscription on the authenticated account; " +
      "without it the call returns a server error. Style options are not " +
      "supported for cinematic video.",
    inputSchema: {
      notebook: notebookId,
      instructions: z.string().optional(),
      language: languageField,
      sourceIds: sourceIdsField,
    },
    annotations: { readOnlyHint: false, openWorldHint: true },
    handler: async (input) => {
      const client = await getClient();
      const args: Parameters<typeof client.artifacts.generateCinematicVideo>[0] = {
        notebookId: input.notebook,
        ...(input.instructions !== undefined ? { instructions: input.instructions } : {}),
        ...(input.language !== undefined ? { language: input.language } : {}),
        ...(input.sourceIds !== undefined ? { sourceIds: input.sourceIds } : {}),
      };
      return okJson(await client.artifacts.generateCinematicVideo(args));
    },
  });

  registerTool(server, {
    name: "generate_report",
    title: "Generate a report",
    description: "Generate a structured markdown report (briefing doc, study guide, etc.).",
    inputSchema: {
      notebook: notebookId,
      title: z.string().min(1),
      description: z.string().min(1),
      prompt: z.string().optional(),
      language: languageField,
      sourceIds: sourceIdsField,
    },
    annotations: { readOnlyHint: false, openWorldHint: true },
    handler: async (input) => {
      const client = await getClient();
      const args: Parameters<typeof client.artifacts.generateReport>[0] = {
        notebookId: input.notebook,
        title: input.title,
        description: input.description,
        ...(input.prompt !== undefined ? { prompt: input.prompt } : {}),
        ...(input.language !== undefined ? { language: input.language } : {}),
        ...(input.sourceIds !== undefined ? { sourceIds: input.sourceIds } : {}),
      };
      return okJson(await client.artifacts.generateReport(args));
    },
  });

  registerTool(server, {
    name: "generate_quiz",
    title: "Generate a quiz",
    description: "Generate a quiz from notebook content.",
    inputSchema: {
      notebook: notebookId,
      instructions: z.string().optional(),
      quantity: z.enum(["FEWER", "STANDARD", "MORE"]).optional(),
      difficulty: z.enum(["EASY", "MEDIUM", "HARD"]).optional(),
      sourceIds: sourceIdsField,
    },
    annotations: { readOnlyHint: false, openWorldHint: true },
    handler: async (input) => {
      const client = await getClient();
      const args: Parameters<typeof client.artifacts.generateQuiz>[0] = {
        notebookId: input.notebook,
        ...(input.instructions !== undefined ? { instructions: input.instructions } : {}),
        ...(input.quantity !== undefined ? { quantity: input.quantity } : {}),
        ...(input.difficulty !== undefined ? { difficulty: input.difficulty } : {}),
        ...(input.sourceIds !== undefined ? { sourceIds: input.sourceIds } : {}),
      };
      return okJson(await client.artifacts.generateQuiz(args));
    },
  });

  registerTool(server, {
    name: "generate_flashcards",
    title: "Generate flashcards",
    description: "Generate a flashcard deck from notebook content.",
    inputSchema: {
      notebook: notebookId,
      instructions: z.string().optional(),
      quantity: z.enum(["FEWER", "STANDARD", "MORE"]).optional(),
      difficulty: z.enum(["EASY", "MEDIUM", "HARD"]).optional(),
      sourceIds: sourceIdsField,
    },
    annotations: { readOnlyHint: false, openWorldHint: true },
    handler: async (input) => {
      const client = await getClient();
      const args: Parameters<typeof client.artifacts.generateFlashcards>[0] = {
        notebookId: input.notebook,
        ...(input.instructions !== undefined ? { instructions: input.instructions } : {}),
        ...(input.quantity !== undefined ? { quantity: input.quantity } : {}),
        ...(input.difficulty !== undefined ? { difficulty: input.difficulty } : {}),
        ...(input.sourceIds !== undefined ? { sourceIds: input.sourceIds } : {}),
      };
      return okJson(await client.artifacts.generateFlashcards(args));
    },
  });

  registerTool(server, {
    name: "generate_infographic",
    title: "Generate an infographic",
    description: "Generate a poster-style infographic.",
    inputSchema: {
      notebook: notebookId,
      instructions: z.string().optional(),
      style: z
        .enum([
          "AUTO_SELECT", "SKETCH_NOTE", "PROFESSIONAL", "BENTO_GRID",
          "EDITORIAL", "INSTRUCTIONAL", "BRICKS", "CLAY", "ANIME", "KAWAII",
          "SCIENTIFIC",
        ])
        .optional(),
      orientation: z.enum(["LANDSCAPE", "PORTRAIT", "SQUARE"]).optional(),
      detail: z.enum(["CONCISE", "STANDARD", "DETAILED"]).optional(),
      language: languageField,
      sourceIds: sourceIdsField,
    },
    annotations: { readOnlyHint: false, openWorldHint: true },
    handler: async (input) => {
      const client = await getClient();
      const args: Parameters<typeof client.artifacts.generateInfographic>[0] = {
        notebookId: input.notebook,
        ...(input.instructions !== undefined ? { instructions: input.instructions } : {}),
        ...(input.style !== undefined ? { style: input.style } : {}),
        ...(input.orientation !== undefined ? { orientation: input.orientation } : {}),
        ...(input.detail !== undefined ? { detail: input.detail } : {}),
        ...(input.language !== undefined ? { language: input.language } : {}),
        ...(input.sourceIds !== undefined ? { sourceIds: input.sourceIds } : {}),
      };
      return okJson(await client.artifacts.generateInfographic(args));
    },
  });

  registerTool(server, {
    name: "generate_slide_deck",
    title: "Generate a slide deck",
    description: "Generate a slide deck (PDF or PPTX, configurable later via `download_artifact`).",
    inputSchema: {
      notebook: notebookId,
      instructions: z.string().optional(),
      format: z.enum(["DETAILED_DECK", "PRESENTER_SLIDES"]).optional(),
      length: z.enum(["DEFAULT", "SHORT"]).optional(),
      language: languageField,
      sourceIds: sourceIdsField,
    },
    annotations: { readOnlyHint: false, openWorldHint: true },
    handler: async (input) => {
      const client = await getClient();
      const args: Parameters<typeof client.artifacts.generateSlideDeck>[0] = {
        notebookId: input.notebook,
        ...(input.instructions !== undefined ? { instructions: input.instructions } : {}),
        ...(input.format !== undefined ? { format: input.format } : {}),
        ...(input.length !== undefined ? { length: input.length } : {}),
        ...(input.language !== undefined ? { language: input.language } : {}),
        ...(input.sourceIds !== undefined ? { sourceIds: input.sourceIds } : {}),
      };
      return okJson(await client.artifacts.generateSlideDeck(args));
    },
  });

  registerTool(server, {
    name: "generate_data_table",
    title: "Generate a data table",
    description: "Generate a structured data table. `instructions` describes the desired columns.",
    inputSchema: {
      notebook: notebookId,
      instructions: z.string().min(1),
      language: languageField,
      sourceIds: sourceIdsField,
    },
    annotations: { readOnlyHint: false, openWorldHint: true },
    handler: async (input) => {
      const client = await getClient();
      const args: Parameters<typeof client.artifacts.generateDataTable>[0] = {
        notebookId: input.notebook,
        instructions: input.instructions,
        ...(input.language !== undefined ? { language: input.language } : {}),
        ...(input.sourceIds !== undefined ? { sourceIds: input.sourceIds } : {}),
      };
      return okJson(await client.artifacts.generateDataTable(args));
    },
  });

  registerTool(server, {
    name: "generate_mind_map",
    title: "Generate a mind map",
    description:
      "Generate a mind map. Returns the JSON content directly (mind maps are stored as notes).",
    inputSchema: {
      notebook: notebookId,
      sourceIds: sourceIdsField,
      contextLabel: z.string().optional(),
    },
    annotations: { readOnlyHint: false, openWorldHint: true },
    handler: async (input) => {
      const client = await getClient();
      const args: Parameters<typeof client.artifacts.generateMindMap>[0] = {
        notebookId: input.notebook,
        ...(input.sourceIds !== undefined ? { sourceIds: input.sourceIds } : {}),
        ...(input.contextLabel !== undefined ? { contextLabel: input.contextLabel } : {}),
      };
      return okJson(await client.artifacts.generateMindMap(args));
    },
  });

  registerTool(server, {
    name: "revise_slide",
    title: "Revise a slide",
    description: "Submit a natural-language revision for one slide of an existing deck.",
    inputSchema: {
      notebook: notebookId,
      artifact: artifactId,
      slideIndex: z.number().int().min(0),
      prompt: z.string().min(1),
    },
    annotations: { readOnlyHint: false, openWorldHint: true },
    handler: async ({ notebook, artifact, slideIndex, prompt }) => {
      const client = await getClient();
      await client.artifacts.reviseSlide({
        notebookId: notebook,
        artifactId: artifact,
        slideIndex,
        prompt,
      });
      return okText("Revision queued.");
    },
  });
}
