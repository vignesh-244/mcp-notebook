/**
 * User settings — currently just the global output language.
 *
 * GET_USER_SETTINGS / SET_USER_SETTINGS use a deeply nested payload; the
 * language code lives at result[0][2][4][0] on read and is passed inline
 * on write. Mirrors notebooklm-py's _settings.py implementation.
 */

import type { RpcClient } from "../rpc/client.js";
import { RpcMethod } from "../rpc/types.js";

import { asString, getPath } from "./_helpers.js";

export async function getLanguage(rpc: RpcClient): Promise<string | null> {
  const result = await rpc.call(
    RpcMethod.GET_USER_SETTINGS,
    [null, [1, null, null, null, null, null, null, null, null, null, [1]]],
    { sourcePath: "/", allowNull: true },
  );
  return asString(getPath(result, [0, 2, 4, 0])) ?? null;
}

export async function setLanguage(rpc: RpcClient, code: string): Promise<string | null> {
  const result = await rpc.call(
    RpcMethod.SET_USER_SETTINGS,
    [[[null, [[null, null, null, null, [code]]]]]],
    { sourcePath: "/", allowNull: true },
  );
  return asString(getPath(result, [2, 4, 0])) ?? code;
}
