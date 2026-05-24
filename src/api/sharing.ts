/**
 * Sharing — public link state, view level, per-user permissions.
 */

import type { RpcClient } from "../rpc/client.js";
import {
  RpcMethod,
  ShareAccess,
  SharePermission,
  ShareViewLevel,
} from "../rpc/types.js";

import { notebookSourcePath } from "./_helpers.js";
import type { ShareStatus } from "./types.js";

export async function getShareStatus(
  rpc: RpcClient,
  notebookId: string,
): Promise<ShareStatus> {
  const result = await rpc.call(
    RpcMethod.GET_SHARE_STATUS,
    [notebookId, [2]],
    { sourcePath: notebookSourcePath(notebookId), allowNull: true },
  );
  // The full parse is structurally complex; we surface the raw payload too
  // so MCP tool callers can inspect it if they need a field we missed.
  return {
    access: "unknown",
    viewLevel: "unknown",
    users: [],
    _raw: result,
  };
}

export async function setPublicAccess(
  rpc: RpcClient,
  args: {
    notebookId: string;
    enabled: boolean;
    viewLevel?: keyof typeof ShareViewLevel;
  },
): Promise<void> {
  const accessCode = args.enabled
    ? ShareAccess.ANYONE_WITH_LINK
    : ShareAccess.RESTRICTED;
  // Optional: separately set the view level (full vs chat-only).
  await rpc.call(
    RpcMethod.SHARE_NOTEBOOK,
    [
      [[args.notebookId, null, [accessCode], [accessCode, ""]]],
      1,
      null,
      [2],
    ],
    { sourcePath: notebookSourcePath(args.notebookId), allowNull: true },
  );

  if (args.viewLevel) {
    await setViewLevel(rpc, args.notebookId, args.viewLevel);
  }
}

export async function setViewLevel(
  rpc: RpcClient,
  notebookId: string,
  level: keyof typeof ShareViewLevel,
): Promise<void> {
  // SET_VIEW_LEVEL piggybacks on RENAME_NOTEBOOK with a chat-only flag at slot 8.
  const code = ShareViewLevel[level] === ShareViewLevel.CHAT_ONLY ? 2 : 1;
  await rpc.call(
    RpcMethod.RENAME_NOTEBOOK,
    [
      notebookId,
      [[null, null, null, null, null, null, null, null, [[code]]]],
    ],
    { sourcePath: notebookSourcePath(notebookId), allowNull: true },
  );
}

export async function shareWithUser(
  rpc: RpcClient,
  args: {
    notebookId: string;
    email: string;
    permission?: keyof typeof SharePermission;
    notify?: boolean;
    message?: string | undefined;
  },
): Promise<void> {
  const permCode = args.permission ? SharePermission[args.permission] : SharePermission.VIEWER;
  const notify = args.notify !== false;
  const messageFlag = args.message ? 0 : 1;
  await rpc.call(
    RpcMethod.SHARE_NOTEBOOK,
    [
      [
        [
          args.notebookId,
          [[args.email, null, permCode]],
          null,
          [messageFlag, args.message ?? ""],
        ],
      ],
      notify ? 1 : 0,
      null,
      [2],
    ],
    { sourcePath: notebookSourcePath(args.notebookId), allowNull: true },
  );
}

export async function removeUser(
  rpc: RpcClient,
  notebookId: string,
  email: string,
): Promise<void> {
  await rpc.call(
    RpcMethod.SHARE_NOTEBOOK,
    [[[notebookId, [[email, null, -1]], null, [0, ""]]], 0, null, [2]],
    { sourcePath: notebookSourcePath(notebookId), allowNull: true },
  );
}
