/**
 * Authentication for NotebookLM.
 *
 * Three inputs are accepted (in priority order):
 *  1. Explicit cookies + csrf + session-id env vars.
 *  2. Inline storage_state JSON via NOTEBOOKLM_AUTH_JSON.
 *  3. A storage_state.json file on disk (path in NOTEBOOKLM_STORAGE_PATH).
 *
 * We then fetch https://notebooklm.google.com/ with those cookies to
 * extract the SNlM0e CSRF token and FdrFJe session ID, which every
 * batchexecute call needs. Tokens are refreshed automatically on auth
 * failures — see RpcClient.refreshAuth.
 */

import fs from "node:fs/promises";
import path from "node:path";

import { AuthError, NetworkError } from "./errors.js";
import { logger } from "./logger.js";

/** Minimum cookies required for authentication. */
const MINIMUM_REQUIRED_COOKIES = new Set(["SID"]);

/** Primary allowlist of cookie domains we trust for auth. */
const ALLOWED_COOKIE_DOMAINS = new Set([
  ".google.com",
  "notebooklm.google.com",
  ".googleusercontent.com",
]);

/**
 * Regional Google ccTLD suffixes (after `.google.`). Users outside the US
 * often have SID cookies set on these regional domains rather than
 * `.google.com` — we accept both.
 */
const GOOGLE_REGIONAL_CCTLDS = new Set([
  "com.sg", "com.au", "com.br", "com.mx", "com.ar", "com.hk", "com.tw",
  "com.my", "com.ph", "com.vn", "com.pk", "com.bd", "com.ng", "com.eg",
  "com.tr", "com.ua", "com.co", "com.pe", "com.sa", "com.ae",
  "co.uk", "co.jp", "co.in", "co.kr", "co.za", "co.nz", "co.id",
  "co.th", "co.il", "co.ve", "co.cr", "co.ke", "co.ug", "co.tz",
  "co.ma", "co.ao", "co.mz", "co.zw", "co.bw",
  "cn", "de", "fr", "it", "es", "nl", "pl", "ru", "ca", "be", "at",
  "ch", "se", "no", "dk", "fi", "pt", "gr", "cz", "ro", "hu", "ie",
  "sk", "bg", "hr", "si", "lt", "lv", "ee", "lu", "cl", "cat",
]);

function isAllowedAuthDomain(domain: string): boolean {
  if (ALLOWED_COOKIE_DOMAINS.has(domain)) return true;
  if (domain === ".google.com") return true;
  if (domain.startsWith(".google.")) {
    return GOOGLE_REGIONAL_CCTLDS.has(domain.slice(8));
  }
  return false;
}

export type AuthTokens = {
  cookies: Record<string, string>;
  /** Full Cookie header value. */
  cookieHeader: string;
  /** SNlM0e token, required in every RPC body. */
  csrfToken: string;
  /** FdrFJe, passed as `f.sid` query param. */
  sessionId: string;
};

type StorageStateCookie = {
  name?: string;
  value?: string;
  domain?: string;
};

type StorageState = { cookies?: StorageStateCookie[] };

function buildCookieHeader(cookies: Record<string, string>): string {
  return Object.entries(cookies)
    .map(([k, v]) => `${k}=${v}`)
    .join("; ");
}

/**
 * Extract Google auth cookies from a storage_state.json structure.
 *
 * When the same cookie name exists on multiple domains, we prefer the base
 * `.google.com` value — otherwise non-determministic ordering can cause
 * intermittent auth failures (mirrors the fix in notebooklm-py PR #34).
 */
export function extractCookiesFromStorage(
  storage: StorageState,
): Record<string, string> {
  const cookies: Record<string, string> = {};
  const sources: Record<string, string> = {};

  for (const cookie of storage.cookies ?? []) {
    const { domain = "", name, value = "" } = cookie;
    if (!name || !isAllowedAuthDomain(domain)) continue;

    const isBase = domain === ".google.com";
    if (!(name in cookies) || isBase) {
      cookies[name] = value;
      sources[name] = domain;
    }
  }

  const missing = [...MINIMUM_REQUIRED_COOKIES].filter((k) => !(k in cookies));
  if (missing.length > 0) {
    throw new AuthError(
      `Missing required cookies: ${missing.join(", ")}. ` +
        `Re-run \`notebooklm login\` (from notebooklm-py) to refresh storage_state.json.`,
      { foundNames: Object.keys(cookies) },
    );
  }
  logger.debug("auth.cookies_extracted", {
    count: Object.keys(cookies).length,
    sidDomain: sources["SID"],
  });
  return cookies;
}

/** Load storage state from disk, validating the path. */
async function loadStorageFile(filePath: string): Promise<StorageState> {
  const resolved = path.resolve(filePath);
  let raw: string;
  try {
    raw = await fs.readFile(resolved, "utf8");
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "ENOENT") {
      throw new AuthError(
        `Storage file not found: ${resolved}. Produce one with \`notebooklm login\` ` +
          `or set NOTEBOOKLM_AUTH_JSON / NOTEBOOKLM_COOKIES.`,
      );
    }
    throw new AuthError(
      `Failed to read storage file ${resolved}: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  try {
    return JSON.parse(raw) as StorageState;
  } catch (err) {
    throw new AuthError(
      `storage_state.json is not valid JSON: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}

/** Parse `NOTEBOOKLM_AUTH_JSON` inline env var. */
function parseInlineAuthJson(raw: string): StorageState {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new AuthError(
      "NOTEBOOKLM_AUTH_JSON is set but empty. Unset it or provide valid JSON.",
    );
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch (err) {
    throw new AuthError(
      `NOTEBOOKLM_AUTH_JSON is not valid JSON: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  if (!parsed || typeof parsed !== "object" || !("cookies" in parsed)) {
    throw new AuthError(
      'NOTEBOOKLM_AUTH_JSON must contain a "cookies" key, matching Playwright storage_state format.',
    );
  }
  return parsed as StorageState;
}

/** Parse a `Cookie:` header-style string into a name→value record. */
function parseCookieHeader(raw: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const pair of raw.split(";")) {
    const trimmed = pair.trim();
    if (!trimmed) continue;
    const eq = trimmed.indexOf("=");
    if (eq < 0) continue;
    const name = trimmed.slice(0, eq).trim();
    const value = trimmed.slice(eq + 1).trim();
    if (name) out[name] = value;
  }
  const missing = [...MINIMUM_REQUIRED_COOKIES].filter((k) => !(k in out));
  if (missing.length > 0) {
    throw new AuthError(
      `NOTEBOOKLM_COOKIES missing required cookies: ${missing.join(", ")}`,
    );
  }
  return out;
}

/**
 * Resolve cookies from whichever source is configured.
 * Throws AuthError if nothing is configured.
 */
export async function loadCookies(options: {
  storagePath?: string | undefined;
  authJson?: string | undefined;
  explicitCookies?: string | undefined;
}): Promise<Record<string, string>> {
  if (options.explicitCookies) {
    return parseCookieHeader(options.explicitCookies);
  }
  if (options.authJson) {
    return extractCookiesFromStorage(parseInlineAuthJson(options.authJson));
  }
  if (options.storagePath) {
    return extractCookiesFromStorage(await loadStorageFile(options.storagePath));
  }
  throw new AuthError(
    "No NotebookLM authentication configured. Set NOTEBOOKLM_STORAGE_PATH, " +
      "NOTEBOOKLM_AUTH_JSON, or NOTEBOOKLM_COOKIES.",
  );
}

/**
 * Fetch the NotebookLM homepage and scrape the CSRF token (SNlM0e) and
 * session ID (FdrFJe) from the inlined WIZ_global_data object.
 *
 * If the homepage 302s us to the login flow, the session is dead — we
 * raise AuthError rather than quietly returning garbage.
 */
export async function fetchTokens(
  cookieHeader: string,
  signal?: AbortSignal,
): Promise<{ csrfToken: string; sessionId: string }> {
  let res: Response;
  try {
    res = await fetch("https://notebooklm.google.com/", {
      method: "GET",
      headers: {
        Cookie: cookieHeader,
        "User-Agent":
          "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) " +
          "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/123.0.0.0 Safari/537.36",
        "Accept-Language": "en-US,en;q=0.9",
      },
      redirect: "follow",
      ...(signal ? { signal } : {}),
    });
  } catch (err) {
    throw new NetworkError(
      `Failed to fetch NotebookLM homepage: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  if (!res.ok) {
    throw new NetworkError(
      `Homepage fetch returned HTTP ${res.status} ${res.statusText}.`,
      { status: res.status },
    );
  }

  const finalUrl = res.url;
  if (/accounts\.google\.com|ServiceLogin/.test(finalUrl)) {
    throw new AuthError(
      `Session expired — homepage redirected to ${finalUrl}. ` +
        `Refresh your storage_state.json via \`notebooklm login\`.`,
    );
  }

  const html = await res.text();

  const csrfMatch = /"SNlM0e"\s*:\s*"([^"]+)"/.exec(html);
  if (!csrfMatch?.[1]) {
    throw new AuthError(
      "Could not extract CSRF token (SNlM0e). The page structure may have changed " +
        "or your session is no longer valid.",
    );
  }
  const sidMatch = /"FdrFJe"\s*:\s*"([^"]+)"/.exec(html);
  if (!sidMatch?.[1]) {
    throw new AuthError(
      "Could not extract session ID (FdrFJe). The page structure may have changed " +
        "or your session is no longer valid.",
    );
  }

  return { csrfToken: csrfMatch[1], sessionId: sidMatch[1] };
}

/**
 * High-level entry point. Produces a fully-resolved AuthTokens object using
 * whatever configuration is available.
 */
export async function resolveAuth(options: {
  storagePath?: string | undefined;
  authJson?: string | undefined;
  explicitCookies?: string | undefined;
  explicitCsrf?: string | undefined;
  explicitSessionId?: string | undefined;
}): Promise<AuthTokens> {
  const cookies = await loadCookies(options);
  const cookieHeader = buildCookieHeader(cookies);

  // Caller can short-circuit the homepage scrape by pre-supplying the tokens.
  if (options.explicitCsrf && options.explicitSessionId) {
    return {
      cookies,
      cookieHeader,
      csrfToken: options.explicitCsrf,
      sessionId: options.explicitSessionId,
    };
  }

  const { csrfToken, sessionId } = await fetchTokens(cookieHeader);
  return { cookies, cookieHeader, csrfToken, sessionId };
}
