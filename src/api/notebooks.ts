/**
 * Notebook CRUD API.
 *
 * Response shapes (from notebooklm-py `types.Notebook.from_api_response`):
 *  - data[0]  = title (string)
 *  - data[2]  = id (string)
 *  - data[5][5][0] = created_at Unix timestamp
 *  - data[5][1] = is_owner flag (False = owner, True = shared)
 *
 * LIST_NOTEBOOKS wraps these in one outer array: `[[notebook, notebook, …]]`.
 * CREATE_NOTEBOOK returns a single notebook object with the same shape.
 */

import type { RpcValue } from "../rpc/encoder.js";
import type { RpcClient } from "../rpc/client.js";
import { RpcMethod } from "../rpc/types.js";

import { asArray, asNumber, asString, getPath } from "./_helpers.js";
import type { Notebook } from "./types.js";

function parseNotebook(item: RpcValue): Notebook | null {
  if (!Array.isArray(item)) return null;
  const title = asString(item[0])?.replace("thought\n", "").trim() ?? "";
  const id = asString(item[2]);
  if (!id) return null;
  const out: Notebook = { id, title };
  // Creation timestamp at data[5][5][0] (Unix seconds).
  const ts = asNumber(getPath(item, [5, 5, 0]));
  if (ts !== undefined) out.createdAt = ts;
  return out;
}

export async function listNotebooks(rpc: RpcClient): Promise<Notebook[]> {
  const result = await rpc.call(RpcMethod.LIST_NOTEBOOKS, [null, 1, null, [2]], {
    sourcePath: "/",
    allowNull: true,
  });
  // Response: [[notebook, notebook, ...]] — unwrap one level.
  const wrapped = asArray(getPath(result, [0]) ?? null);
  const items = wrapped.length > 0 ? wrapped : asArray(result);
  return items.map(parseNotebook).filter((nb): nb is Notebook => nb !== null);
}

export async function createNotebook(
  rpc: RpcClient,
  title: string,
): Promise<Notebook> {
  const result = await rpc.call(
    RpcMethod.CREATE_NOTEBOOK,
    [title, null, null, [2], [1]],
    { sourcePath: "/" },
  );
  const parsed = parseNotebook(result);
  if (parsed) return parsed;
  // Occasionally the server wraps the response one level deeper.
  const alt = parseNotebook(getPath(result, [0]) ?? null);
  if (alt) return alt;
  throw new Error(
    `CREATE_NOTEBOOK returned an unexpected shape: ${JSON.stringify(result).slice(0, 200)}`,
  );
}

export async function deleteNotebook(
  rpc: RpcClient,
  notebookId: string,
): Promise<void> {
  await rpc.call(RpcMethod.DELETE_NOTEBOOK, [[notebookId], [2]], {
    sourcePath: "/",
    allowNull: true,
  });
}

export async function renameNotebook(
  rpc: RpcClient,
  notebookId: string,
  newTitle: string,
): Promise<void> {
  // IMPORTANT: upstream uses source_path="/" (home context) here. Passing
  // /notebook/{id} makes the call appear to succeed but the rename does not
  // persist — discovered while probing against the real API.
  await rpc.call(
    RpcMethod.RENAME_NOTEBOOK,
    [notebookId, [[null, null, null, [null, newTitle]]]],
    { sourcePath: "/", allowNull: true },
  );
}

export async function getNotebookRaw(
  rpc: RpcClient,
  notebookId: string,
): Promise<RpcValue> {
  return rpc.call(
    RpcMethod.GET_NOTEBOOK,
    [notebookId, null, [2], null, 0],
    { sourcePath: `/notebook/${notebookId}` },
  );
}
