/**
 * Download tools — fetch the actual artifact bytes/content.
 *
 * For media artifacts (audio, video, infographic, slide-deck) we resolve a
 * cookie-authenticated URL and either:
 *  - write the bytes to disk if `outputPath` is provided, OR
 *  - return base64 inline (capped to a sane size) if not.
 *
 * Inline content artifacts (report, mind-map, data-table) ship the content
 * directly in the artifact payload, no second HTTP call needed.
 */

import fs from "node:fs/promises";
import path from "node:path";

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import type { NotebookLMClient } from "../api/client.js";
import { ProtocolError } from "../errors.js";
import { getConfig } from "../config.js";

import { okJson, registerTool } from "./_shared.js";

const MAX_INLINE_BYTES = 6 * 1024 * 1024; // ~6MB — keep well under tool-call limits

const notebookId = z.string().min(1).describe("Notebook UUID.");
const artifactId = z.string().min(1).describe("Artifact UUID.");

async function writeBytes(targetPath: string, bytes: Uint8Array): Promise<string> {
  const resolved = path.resolve(targetPath);
  await fs.mkdir(path.dirname(resolved), { recursive: true });
  await fs.writeFile(resolved, bytes);
  return resolved;
}

async function writeText(targetPath: string, text: string): Promise<string> {
  const resolved = path.resolve(targetPath);
  await fs.mkdir(path.dirname(resolved), { recursive: true });
  await fs.writeFile(resolved, text, "utf8");
  return resolved;
}

export function registerDownloadTools(
  server: McpServer,
  getClient: () => Promise<NotebookLMClient>,
): void {
  registerTool(server, {
    name: "download_artifact",
    title: "Download an artifact",
    description:
      "Resolve and download an artifact's content. " +
      "If `outputPath` is provided the bytes/text are written there and the absolute path is returned. " +
      "If omitted, small artifacts are returned inline (text directly, binaries as base64). " +
      "Slide decks accept a `format` of pdf or pptx.",
    inputSchema: {
      notebook: notebookId,
      artifact: artifactId,
      outputPath: z
        .string()
        .optional()
        .describe("If set, write to this filesystem path on the server."),
      format: z
        .enum(["pdf", "pptx"])
        .optional()
        .describe("For slide decks only."),
    },
    annotations: {
      readOnlyHint: true,
      openWorldHint: true,
      destructiveHint: false,
    },
    handler: async ({ notebook, artifact, outputPath, format }) => {
      const client = await getClient();
      const a = await client.artifacts.get(notebook, artifact);
      if (!a) {
        throw new ProtocolError(`Artifact ${artifact} not found in notebook ${notebook}.`);
      }
      const cfg = getConfig();
      const dlTimeoutMs = Math.max(cfg.httpTimeoutMs, 5 * 60 * 1000);

      // Slide decks need an EXPORT_ARTIFACT round-trip.
      if (a.type === "slide_deck") {
        const url = await client.artifacts.exportSlideDeck(notebook, artifact, format);
        const { bytes, contentType } = await client.rpc.downloadUrl(url, dlTimeoutMs);
        if (outputPath) {
          const written = await writeBytes(outputPath, bytes);
          return okJson({
            kind: "slide-deck",
            format: format ?? "pdf",
            bytesWritten: bytes.length,
            output: written,
            contentType,
          });
        }
        return okJson(inlineMedia("slide-deck", bytes, contentType));
      }

      // Quiz / flashcards: served via interactive HTML.
      if (a.type === "quiz_or_flashcards") {
        const html = await client.artifacts.interactiveHtml(notebook, artifact);
        if (outputPath) {
          const written = await writeText(outputPath, html);
          return okJson({
            kind: "interactive-html",
            output: written,
            charCount: html.length,
          });
        }
        return okJson({
          kind: "interactive-html",
          contentPreview: html.slice(0, 4000),
          charCount: html.length,
          truncated: html.length > 4000,
        });
      }

      const dl = client.artifacts.extractDownload(a);
      if (!dl) {
        throw new ProtocolError(
          `No downloadable content discovered for artifact ${a.id} (type=${a.type}).`,
        );
      }

      // Inline-text artifacts (report, mind-map JSON, data-table JSON).
      if (dl.inlineText !== undefined) {
        if (outputPath) {
          const written = await writeText(outputPath, dl.inlineText);
          return okJson({
            kind: dl.kind,
            output: written,
            charCount: dl.inlineText.length,
          });
        }
        return okJson({
          kind: dl.kind,
          mimeType: dl.mimeType,
          content: dl.inlineText,
          charCount: dl.inlineText.length,
        });
      }

      // Binary fetch via the cookie-authenticated URL.
      if (!dl.url) {
        throw new ProtocolError(
          `Artifact ${a.id} download descriptor lacked both inline text and URL.`,
        );
      }
      const { bytes, contentType } = await client.rpc.downloadUrl(dl.url, dlTimeoutMs);
      if (outputPath) {
        const written = await writeBytes(outputPath, bytes);
        return okJson({
          kind: dl.kind,
          mimeType: contentType ?? dl.mimeType,
          bytesWritten: bytes.length,
          output: written,
        });
      }
      return okJson(inlineMedia(dl.kind, bytes, contentType ?? dl.mimeType ?? null));
    },
  });
}

function inlineMedia(
  kind: string,
  bytes: Uint8Array,
  contentType: string | null,
): Record<string, unknown> {
  if (bytes.length > MAX_INLINE_BYTES) {
    return {
      kind,
      mimeType: contentType,
      bytes: bytes.length,
      error:
        `Artifact is ${bytes.length} bytes (> ${MAX_INLINE_BYTES} inline limit). ` +
        `Re-call with \`outputPath\` to write to disk.`,
    };
  }
  return {
    kind,
    mimeType: contentType,
    bytes: bytes.length,
    base64: Buffer.from(bytes).toString("base64"),
  };
}
