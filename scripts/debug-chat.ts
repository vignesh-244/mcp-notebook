/**
 * Debug helper: capture the raw chat streamed response from a real notebook
 * and print the parsed chunks so we can eyeball the payload shape.
 */

import { NotebookLMClient } from "../src/api/client.js";
import {
  parseChunkedResponse,
  stripAntiXssi,
} from "../src/rpc/decoder.js";

async function main(): Promise<void> {
  const client = await NotebookLMClient.fromEnv();
  const nbs = await client.notebooks.list();
  // Prefer a notebook with at least one source — any will do; the server
  // answers even on empty notebooks but with different shapes.
  const target = nbs.find((n) => n.title.toLowerCase().includes("probe")) ?? nbs[0];
  if (!target) {
    process.stderr.write("No notebooks available.\n");
    process.exit(1);
  }
  process.stderr.write(`Using notebook ${target.id} — "${target.title}"\n`);

  const fReq: unknown = [
    null,
    JSON.stringify([
      [],
      "What is this notebook about?",
      null,
      [2, null, [1], [1]],
      null,
      null,
      null,
      target.id,
      1,
    ]),
  ];
  const body =
    `f.req=${encodeURIComponent(JSON.stringify(fReq))}` +
    `&at=${encodeURIComponent(client.rpc.auth.csrfToken)}&`;
  const raw = await client.rpc.chatRaw(body, `/notebook/${target.id}`, 120_000);
  process.stdout.write(`\n── raw response (${raw.length} bytes) ──\n`);
  process.stdout.write(raw.slice(0, 2000) + (raw.length > 2000 ? "\n…(truncated)\n" : "\n"));
  process.stdout.write("\n── parsed chunks ──\n");
  const chunks = parseChunkedResponse(stripAntiXssi(raw));
  chunks.forEach((c, i) => {
    const s = JSON.stringify(c);
    process.stdout.write(`[${i}] ${s.slice(0, 600)}${s.length > 600 ? "…" : ""}\n`);
  });
}

main().catch((err: unknown) => {
  process.stderr.write(`debug failed: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
