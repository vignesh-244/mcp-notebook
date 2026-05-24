/**
 * Debug helper: dump the raw POLL_RESEARCH response so we can fix the parser.
 *
 * Looks for a notebook whose title includes the substring passed as the
 * first argv (default: "glasswing"), then calls POLL_RESEARCH and prints
 * the raw payload tree.
 */

import { NotebookLMClient } from "../src/api/client.js";
import { RpcMethod } from "../src/rpc/types.js";

async function main(): Promise<void> {
  const needle = (process.argv[2] ?? "glasswing").toLowerCase();
  const client = await NotebookLMClient.fromEnv();
  const nbs = await client.notebooks.list();
  const nb = nbs.find((n) => n.title.toLowerCase().includes(needle));
  if (!nb) {
    process.stderr.write(
      `No notebook matched "${needle}". Available titles:\n` +
        nbs.map((n) => `  - ${n.title}`).join("\n") +
        "\n",
    );
    process.exit(1);
  }
  process.stderr.write(`Polling research for ${nb.id} — "${nb.title}"\n`);

  const raw = await client.rpc.call(
    RpcMethod.POLL_RESEARCH,
    [null, null, nb.id],
    { sourcePath: `/notebook/${nb.id}`, allowNull: true },
  );
  process.stdout.write("\n── raw POLL_RESEARCH ──\n");
  process.stdout.write(JSON.stringify(raw, null, 2) + "\n");

  process.stdout.write("\n── parsed via API ──\n");
  const tasks = await client.research.poll(nb.id);
  process.stdout.write(JSON.stringify(tasks, null, 2) + "\n");
}

main().catch((err: unknown) => {
  process.stderr.write(`debug failed: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
