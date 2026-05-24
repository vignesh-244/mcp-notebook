/**
 * RPC client for NotebookLM — wraps fetch with the batchexecute + chat
 * streaming protocols, auth-refresh on 401/403, and standardized errors.
 *
 * Port of notebooklm-py/src/notebooklm/_core.py (simplified: no asyncio
 * locks — JS is single-threaded per event loop and we serialize refresh via
 * a shared promise).
 */

import type { AuthTokens } from "../auth.js";
import { fetchTokens } from "../auth.js";
import { getConfig } from "../config.js";
import {
  AuthError,
  ClientError,
  NetworkError,
  NotebookLMError,
  RateLimitError,
  ServerError,
  TimeoutError,
} from "../errors.js";
import { logger } from "../logger.js";

import {
  buildRequestBody,
  buildUrlParams,
  encodeRpcRequest,
  type RpcValue,
} from "./encoder.js";
import { decodeResponse } from "./decoder.js";
import {
  BATCHEXECUTE_URL,
  QUERY_URL,
  type RpcMethodValue,
} from "./types.js";

const USER_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/123.0.0.0 Safari/537.36";

export type RpcCallOptions = {
  sourcePath?: string;
  allowNull?: boolean;
  timeoutMs?: number;
};

export class RpcClient {
  private _auth: AuthTokens;
  private _refreshPromise: Promise<void> | null = null;
  // Chat API requires a monotonically-increasing _reqid per call.
  private _reqidCounter = 100_000 + Math.floor(Math.random() * 100_000);

  constructor(auth: AuthTokens) {
    this._auth = auth;
  }

  get auth(): AuthTokens {
    return this._auth;
  }

  /**
   * Refresh tokens by re-scraping the NotebookLM homepage. Concurrent callers
   * share a single refresh round-trip so we don't hammer Google with N+1
   * requests under load.
   */
  async refreshAuth(): Promise<void> {
    if (this._refreshPromise) {
      await this._refreshPromise;
      return;
    }
    this._refreshPromise = (async () => {
      logger.info("auth.refreshing");
      try {
        const { csrfToken, sessionId } = await fetchTokens(
          this._auth.cookieHeader,
        );
        this._auth = { ...this._auth, csrfToken, sessionId };
        logger.info("auth.refreshed");
      } finally {
        this._refreshPromise = null;
      }
    })();
    await this._refreshPromise;
  }

  /** Allocate a unique `_reqid` for chat requests. */
  nextReqid(): number {
    this._reqidCounter += 1;
    return this._reqidCounter;
  }

  /**
   * Execute a single RPC method. Handles auth-refresh-and-retry exactly once
   * per call — if the second attempt still fails, the error propagates.
   */
  async call(
    method: RpcMethodValue,
    params: RpcValue[],
    options: RpcCallOptions = {},
  ): Promise<RpcValue> {
    return this._callInner(method, params, options, false);
  }

  private async _callInner(
    method: RpcMethodValue,
    params: RpcValue[],
    options: RpcCallOptions,
    isRetry: boolean,
  ): Promise<RpcValue> {
    const cfg = getConfig();
    const sourcePath = options.sourcePath ?? "/";
    const timeoutMs = options.timeoutMs ?? cfg.httpTimeoutMs;

    const query = buildUrlParams(method, sourcePath, this._auth.sessionId);
    const url = `${BATCHEXECUTE_URL}?${query.toString()}`;
    const body = buildRequestBody(
      encodeRpcRequest(method, params),
      this._auth.csrfToken,
    );

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    let res: Response;
    try {
      res = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
          Cookie: this._auth.cookieHeader,
          "User-Agent": USER_AGENT,
        },
        body,
        signal: controller.signal,
      });
    } catch (err) {
      clearTimeout(timer);
      if ((err as { name?: string })?.name === "AbortError") {
        throw new TimeoutError(
          `RPC ${method} timed out after ${timeoutMs}ms`,
          { method, timeoutMs },
        );
      }
      throw new NetworkError(
        `RPC ${method} network error: ${err instanceof Error ? err.message : String(err)}`,
        { method },
      );
    }
    clearTimeout(timer);

    if (!res.ok) {
      // 401/403 — try once to refresh tokens then retry.
      if ((res.status === 401 || res.status === 403) && !isRetry) {
        logger.info("rpc.auth_retry", { method, status: res.status });
        try {
          await this.refreshAuth();
        } catch (refreshErr) {
          throw new AuthError(
            `Auth refresh failed after HTTP ${res.status}: ${
              refreshErr instanceof Error ? refreshErr.message : String(refreshErr)
            }`,
            { method, status: res.status },
          );
        }
        return this._callInner(method, params, options, true);
      }
      await this._throwHttpError(res, method);
    }

    const text = await res.text();

    try {
      return decodeResponse(text, method, options.allowNull ?? false);
    } catch (err) {
      // decodeResponse may throw AuthError / RateLimitError / ProtocolError —
      // retry once on auth and bubble the rest.
      if (err instanceof AuthError && !isRetry) {
        logger.info("rpc.auth_retry_after_decode", { method });
        await this.refreshAuth();
        return this._callInner(method, params, options, true);
      }
      throw err;
    }
  }

  private async _throwHttpError(
    res: Response,
    method: RpcMethodValue,
  ): Promise<never> {
    const status = res.status;
    const preview = (await res.text()).slice(0, 500);
    const meta = { method, status, preview };

    if (status === 429) {
      const retryAfter = res.headers.get("retry-after");
      throw new RateLimitError(
        `Rate limited calling ${method}` +
          (retryAfter ? ` (retry after ${retryAfter}s)` : ""),
        retryAfter ? { ...meta, retryAfter } : meta,
      );
    }
    if (status >= 500) {
      throw new ServerError(
        `Server error ${status} calling ${method}: ${res.statusText}`,
        meta,
      );
    }
    if (status === 401 || status === 403) {
      throw new AuthError(
        `HTTP ${status} calling ${method} — session likely expired.`,
        meta,
      );
    }
    throw new ClientError(
      `HTTP ${status} calling ${method}: ${res.statusText}`,
      meta,
    );
  }

  /**
   * POST to the GenerateFreeFormStreamed (chat) endpoint and return the raw
   * streamed response text. The caller parses it — the chat response shape
   * is different enough from batchexecute that the decoder doesn't apply.
   */
  async chatRaw(
    formBody: string,
    notebookSourcePath: string,
    timeoutMs: number,
  ): Promise<string> {
    const reqid = this.nextReqid();
    const query = new URLSearchParams({
      hl: "en",
      _reqid: String(reqid),
      rt: "c",
    });
    if (this._auth.sessionId) query.set("f.sid", this._auth.sessionId);
    query.set("source-path", notebookSourcePath);

    const url = `${QUERY_URL}?${query.toString()}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const res = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
          Cookie: this._auth.cookieHeader,
          "User-Agent": USER_AGENT,
        },
        body: formBody,
        signal: controller.signal,
      });
      if (!res.ok) {
        await this._throwHttpError(res, "chat" as RpcMethodValue);
      }
      return await res.text();
    } catch (err) {
      if (err instanceof NotebookLMError) throw err;
      if ((err as { name?: string })?.name === "AbortError") {
        throw new TimeoutError(`Chat request timed out after ${timeoutMs}ms`);
      }
      throw new NetworkError(
        `Chat request failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * GET a Google-hosted media URL with the current cookies. Used by artifact
   * downloads (audio mp3, video mp4, slide pdf/pptx, infographic png, …).
   * Redirects are followed; some assets live on `lh3.google.com` or
   * `*.googleusercontent.com` and require the same Cookie header.
   */
  async downloadUrl(
    url: string,
    timeoutMs: number,
  ): Promise<{ bytes: Uint8Array; contentType: string | null }> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        method: "GET",
        headers: {
          Cookie: this._auth.cookieHeader,
          "User-Agent": USER_AGENT,
        },
        redirect: "follow",
        signal: controller.signal,
      });
      if (!res.ok) {
        throw new NetworkError(
          `Download failed: HTTP ${res.status} ${res.statusText}`,
          { url, status: res.status },
        );
      }
      const buf = new Uint8Array(await res.arrayBuffer());
      return { bytes: buf, contentType: res.headers.get("content-type") };
    } catch (err) {
      if (err instanceof NotebookLMError) throw err;
      if ((err as { name?: string })?.name === "AbortError") {
        throw new TimeoutError(`Download timed out after ${timeoutMs}ms`, { url });
      }
      throw new NetworkError(
        `Download error: ${err instanceof Error ? err.message : String(err)}`,
        { url },
      );
    } finally {
      clearTimeout(timer);
    }
  }
}
