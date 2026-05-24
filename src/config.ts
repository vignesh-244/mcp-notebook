/**
 * Runtime configuration for the notebooklm-mcp-rpc server.
 *
 * Resolved once at startup from environment variables. Do not read
 * `process.env` elsewhere — it makes behavior surprising and breaks tests.
 */

import { z } from "zod";

const envSchema = z.object({
  NOTEBOOKLM_STORAGE_PATH: z.string().trim().optional(),
  NOTEBOOKLM_AUTH_JSON: z.string().optional(),
  NOTEBOOKLM_COOKIES: z.string().trim().optional(),
  NOTEBOOKLM_CSRF_TOKEN: z.string().trim().optional(),
  NOTEBOOKLM_SESSION_ID: z.string().trim().optional(),
  NOTEBOOKLM_HTTP_TIMEOUT_MS: z.coerce.number().int().positive().default(30_000),
  MCP_TRANSPORT: z.enum(["stdio", "http"]).default("stdio"),
  PORT: z.coerce.number().int().positive().default(3000),
  LOG_LEVEL: z
    .enum(["silent", "error", "warn", "info", "debug"])
    .default("info"),
});

export type Config = {
  storagePath: string | undefined;
  authJson: string | undefined;
  explicitCookies: string | undefined;
  explicitCsrf: string | undefined;
  explicitSessionId: string | undefined;
  httpTimeoutMs: number;
  transport: "stdio" | "http";
  httpPort: number;
  logLevel: "silent" | "error" | "warn" | "info" | "debug";
};

let cached: Config | undefined;

export function getConfig(): Config {
  if (cached) return cached;
  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((i) => `${i.path.join(".")}: ${i.message}`)
      .join("; ");
    throw new Error(`Invalid environment configuration: ${issues}`);
  }
  const e = parsed.data;
  cached = {
    storagePath: e.NOTEBOOKLM_STORAGE_PATH || undefined,
    authJson: e.NOTEBOOKLM_AUTH_JSON || undefined,
    explicitCookies: e.NOTEBOOKLM_COOKIES || undefined,
    explicitCsrf: e.NOTEBOOKLM_CSRF_TOKEN || undefined,
    explicitSessionId: e.NOTEBOOKLM_SESSION_ID || undefined,
    httpTimeoutMs: e.NOTEBOOKLM_HTTP_TIMEOUT_MS,
    transport: e.MCP_TRANSPORT,
    httpPort: e.PORT,
    logLevel: e.LOG_LEVEL,
  };
  return cached;
}

/** Test-only: reset the memoized config. */
export function resetConfigForTests(): void {
  cached = undefined;
}
