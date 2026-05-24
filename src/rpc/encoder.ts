/**
 * Encode RPC requests for the Google NotebookLM batchexecute API.
 *
 * Port of notebooklm-py/src/notebooklm/rpc/encoder.py. The wire format is:
 *
 *   [[[rpc_id, json_params, null, "generic"]]]         // rpc_request
 *
 *   f.req=<url-encoded-rpc_request>&at=<csrf_token>&   // form body
 *
 *   ?rpcids=<method>&source-path=/...&rt=c&f.sid=<sid> // query string
 *
 * Compact JSON encoding (no spaces) matches Chrome's devtools output; any
 * deviation will be rejected by the server.
 */

import type { RpcMethodValue } from "./types.js";

/**
 * Any JSON-shaped value that can appear in an RPC params array.
 * Google's protocol leans heavily on nested arrays with `null` placeholders,
 * so we allow `null` here rather than pretending they'd be `undefined`.
 */
export type RpcValue =
  | null
  | boolean
  | number
  | string
  | RpcValue[]
  | { [k: string]: RpcValue };

/**
 * Triple-nest the params into batchexecute's required request envelope.
 * The outer array lets the server batch multiple RPC calls in a single HTTP
 * request — we always send exactly one.
 */
export function encodeRpcRequest(
  method: RpcMethodValue,
  params: RpcValue[],
): RpcValue {
  // Compact JSON without whitespace; Google rejects pretty-printed payloads.
  const paramsJson = JSON.stringify(params);
  return [[[method, paramsJson, null, "generic"]]];
}

/**
 * Build the form-urlencoded POST body. The trailing `&` mirrors Chrome's
 * observed request shape — it's not strictly required, but helps when
 * comparing captures.
 */
export function buildRequestBody(
  rpcRequest: RpcValue,
  csrfToken: string | undefined,
): string {
  const fReq = JSON.stringify(rpcRequest);
  const parts = [`f.req=${encodeURIComponent(fReq)}`];
  if (csrfToken) parts.push(`at=${encodeURIComponent(csrfToken)}`);
  return parts.join("&") + "&";
}

/** Query parameters attached to every batchexecute request. */
export function buildUrlParams(
  method: RpcMethodValue,
  sourcePath: string,
  sessionId: string | undefined,
): URLSearchParams {
  const q = new URLSearchParams({
    rpcids: method,
    "source-path": sourcePath,
    hl: "en",
    rt: "c", // chunked response mode
  });
  if (sessionId) q.set("f.sid", sessionId);
  return q;
}
