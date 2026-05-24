/**
 * Notes & mind-maps live behind the same RPC (cFji9). We disambiguate by
 * trying to JSON-parse the content — mind-maps are stored as JSON blobs
 * with a top-level `nodes`/`children` key.
 */

import type { RpcValue } from "../rpc/encoder.js";
import type { RpcClient } from "../rpc/client.js";
import { RpcMethod } from "../rpc/types.js";

import { asArray, asString, getPath, notebookSourcePath } from "./_helpers.js";
import type { Note } from "./types.js";

function parseNote(item: RpcValue): Note | null {
  if (!Array.isArray(item)) return null;
  const id = asString(item[0]);
  if (!id) return null;
  const inner = item[1];
  if (!Array.isArray(inner)) {
    // Deleted-note marker: [id, null, 2] — skip.
    return null;
  }
  const content = asString(inner[1]) ?? "";
  const title = asString(inner[4]) ?? "Untitled note";
  let isMindMap = false;
  if (content.startsWith("{")) {
    try {
      const parsed = JSON.parse(content) as Record<string, unknown>;
      if (parsed && (Object.hasOwn(parsed, "nodes") || Object.hasOwn(parsed, "children"))) {
        isMindMap = true;
      }
    } catch {
      /* keep isMindMap=false */
    }
  }
  return { id, title, content, isMindMap };
}

export async function listNotes(
  rpc: RpcClient,
  notebookId: string,
): Promise<Note[]> {
  const result = await rpc.call(
    RpcMethod.GET_NOTES_AND_MIND_MAPS,
    [notebookId],
    { sourcePath: notebookSourcePath(notebookId), allowNull: true },
  );
  const items = asArray(getPath(result, [0]) ?? null);
  return items
    .map(parseNote)
    .filter((n): n is Note => n !== null);
}

export async function createNote(
  rpc: RpcClient,
  args: {
    notebookId: string;
    title: string;
    content: string;
  },
): Promise<{ id: string }> {
  // CREATE_NOTE returns just an ID; title/content must be set via UPDATE.
  const created = await rpc.call(
    RpcMethod.CREATE_NOTE,
    [args.notebookId, "", [1], null, "New Note"],
    { sourcePath: notebookSourcePath(args.notebookId) },
  );
  const noteId = asString(getPath(created, [0])) ?? asString(getPath(created, [0, 0])) ?? "";
  if (!noteId) {
    throw new Error("CREATE_NOTE response did not contain a note ID.");
  }
  await updateNote(rpc, {
    notebookId: args.notebookId,
    noteId,
    title: args.title,
    content: args.content,
  });
  return { id: noteId };
}

export async function updateNote(
  rpc: RpcClient,
  args: {
    notebookId: string;
    noteId: string;
    title?: string | undefined;
    content?: string | undefined;
  },
): Promise<void> {
  // UPDATE_NOTE expects [notebookId, noteId, [[[content, title, [], 0]]]]
  const inner: RpcValue = [[[
    args.content ?? "",
    args.title ?? "",
    [],
    0,
  ]]];
  await rpc.call(
    RpcMethod.UPDATE_NOTE,
    [args.notebookId, args.noteId, inner],
    { sourcePath: notebookSourcePath(args.notebookId), allowNull: true },
  );
}

export async function deleteNote(
  rpc: RpcClient,
  notebookId: string,
  noteId: string,
): Promise<void> {
  await rpc.call(
    RpcMethod.DELETE_NOTE,
    [notebookId, null, [noteId]],
    { sourcePath: notebookSourcePath(notebookId), allowNull: true },
  );
}
