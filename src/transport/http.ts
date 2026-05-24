/**
 * Streamable-HTTP transport — exposes the MCP server as an HTTP endpoint
 * compatible with remote MCP clients and Vercel-hosted deployments.
 */

import { randomUUID } from "node:crypto";
import type {
  IncomingMessage,
  Server as HttpServer,
  ServerResponse,
} from "node:http";
import { createServer as createHttpServer } from "node:http";

import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";

import { getConfig } from "../config.js";
import { logger } from "../logger.js";
import { createServer, SERVER_NAME, SERVER_VERSION } from "../server.js";

const MAX_BODY_BYTES = 4 * 1024 * 1024;

type JsonValue =
  | null
  | boolean
  | number
  | string
  | JsonValue[]
  | { [k: string]: JsonValue };

async function readJsonBody(req: IncomingMessage): Promise<JsonValue | null> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let aborted = false;
    req.on("data", (chunk: Buffer) => {
      if (aborted) return;
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        aborted = true;
        req.destroy();
        reject(new Error(`Request body exceeds ${MAX_BODY_BYTES} bytes`));
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (aborted) return;
      const buf = Buffer.concat(chunks);
      if (buf.length === 0) return resolve(null);
      try {
        resolve(JSON.parse(buf.toString("utf8")) as JsonValue);
      } catch (err) {
        reject(err);
      }
    });
    req.on("error", (err) => {
      if (!aborted) reject(err);
    });
  });
}

function sendJson(res: ServerResponse, status: number, body: Record<string, unknown>): void {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json");
  res.end(JSON.stringify(body));
}

export async function startHttp(): Promise<void> {
  const cfg = getConfig();
  const server = createServer();
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: () => randomUUID(),
  });
  // Cast: SDK's concrete transport has `onclose` as a getter returning
  // `(() => void) | undefined`, which is structurally incompatible with
  // the `Transport` interface's `onclose?: () => void` under
  // exactOptionalPropertyTypes. The class implements the interface in
  // practice; this is a known TS structural-typing quirk.
  await server.connect(transport as unknown as Transport);

  const httpServer: HttpServer = createHttpServer(async (req, res) => {
    const url = req.url ?? "/";
    if (req.method === "GET" && url === "/healthz") {
      sendJson(res, 200, { ok: true, name: SERVER_NAME, version: SERVER_VERSION });
      return;
    }
    if (url !== "/mcp" && url !== "/") {
      sendJson(res, 404, { error: "Not found" });
      return;
    }
    try {
      const body = req.method === "POST" ? await readJsonBody(req) : undefined;
      await transport.handleRequest(req, res, body);
    } catch (err) {
      logger.error("http.request_failed", {
        error: err instanceof Error ? err.message : String(err),
      });
      if (!res.headersSent) {
        sendJson(res, 500, {
          error: "Internal server error",
          detail: err instanceof Error ? err.message : String(err),
        });
      }
    }
  });

  const shutdown = async (signal: NodeJS.Signals): Promise<void> => {
    logger.info("shutdown", { signal });
    httpServer.close();
    try {
      await server.close();
    } catch (err) {
      logger.error("shutdown.failed", {
        error: err instanceof Error ? err.message : String(err),
      });
    }
    process.exit(0);
  };
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);

  await new Promise<void>((resolve) => {
    httpServer.listen(cfg.httpPort, () => {
      logger.info("server.started", {
        name: SERVER_NAME,
        version: SERVER_VERSION,
        transport: "http",
        port: cfg.httpPort,
        endpoint: "/mcp",
      });
      resolve();
    });
  });
}
