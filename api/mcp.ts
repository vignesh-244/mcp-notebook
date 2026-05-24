/**
 * Vercel serverless entrypoint for the Streamable-HTTP transport.
 *
 * Why this works on stock Vercel Node functions: the entire RPC stack is
 * pure TypeScript talking to Google over fetch — no Python, no native
 * deps. As long as you provide auth via the env vars (storage_state.json
 * inline in NOTEBOOKLM_AUTH_JSON is the typical pattern), this Just Works.
 */

import { randomUUID } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";

import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";

import { createServer } from "../src/server.js";

let transportPromise: Promise<StreamableHTTPServerTransport> | null = null;

async function getTransport(): Promise<StreamableHTTPServerTransport> {
  if (transportPromise) return transportPromise;
  transportPromise = (async () => {
    const server = createServer();
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: () => randomUUID(),
    });
    await server.connect(transport as unknown as Transport);
    return transport;
  })();
  return transportPromise;
}

export default async function handler(
  req: IncomingMessage & { body?: unknown },
  res: ServerResponse,
): Promise<void> {
  try {
    const transport = await getTransport();
    await transport.handleRequest(req, res, req.body);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (!res.headersSent) {
      res.statusCode = 500;
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ error: "Internal server error", detail: message }));
    }
  }
}

export const config = {
  runtime: "nodejs",
  // Long enough to ride out a slow chat or short generate; tune up if you
  // expose `artifact_wait` on this endpoint and want to block on video.
  maxDuration: 300,
};
