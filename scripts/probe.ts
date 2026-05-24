/**
 * Live diagnostic probe.
 *
 * Exercises each domain end-to-end against the real NotebookLM API using
 * the configured storage_state.json. Creates a disposable test notebook,
 * runs every mutation, verifies persistence by re-reading, and prints a
 * pass/fail report.
 *
 * Usage:
 *   NOTEBOOKLM_STORAGE_PATH=~/.notebooklm/storage_state.json \
 *     tsx scripts/probe.ts
 */

import { NotebookLMClient } from "../src/api/client.js";

const PROBE_TITLE = `__probe_${new Date().toISOString().replace(/[:.]/g, "-")}`;

type ProbeResult = {
  name: string;
  ok: boolean;
  detail?: string;
  error?: string;
};

const results: ProbeResult[] = [];

function record(name: string, ok: boolean, detail?: string, error?: unknown): void {
  const entry: ProbeResult = { name, ok };
  if (detail !== undefined) entry.detail = detail;
  if (error !== undefined) {
    entry.error = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  }
  results.push(entry);
  const tag = ok ? "PASS" : "FAIL";
  process.stdout.write(`[${tag}] ${name}${detail ? ` — ${detail}` : ""}\n`);
  if (!ok && entry.error) process.stdout.write(`       ${entry.error}\n`);
}

async function probe(): Promise<void> {
  const client = await NotebookLMClient.fromEnv();

  // ─── Auth ────────────────────────────────────────────────────────────
  try {
    const nbs = await client.notebooks.list();
    record("auth + list", true, `${nbs.length} notebooks`);
  } catch (err) {
    record("auth + list", false, undefined, err);
    return;
  }

  // ─── Create ──────────────────────────────────────────────────────────
  let testId = "";
  try {
    const created = await client.notebooks.create(PROBE_TITLE);
    testId = created.id;
    if (!testId) throw new Error("No ID returned");
    record("notebook.create", true, `id=${testId.slice(0, 8)}`);
  } catch (err) {
    record("notebook.create", false, undefined, err);
    return;
  }

  // ─── Rename notebook (verify by re-listing) ──────────────────────────
  const renamed = `${PROBE_TITLE}_renamed`;
  try {
    await client.notebooks.rename(testId, renamed);
    const list = await client.notebooks.list();
    const hit = list.find((n) => n.id === testId);
    const ok = hit?.title === renamed;
    record(
      "notebook.rename (persisted?)",
      ok,
      ok ? `title=${hit?.title}` : `still titled "${hit?.title ?? "<missing>"}"`,
    );
  } catch (err) {
    record("notebook.rename", false, undefined, err);
  }

  // ─── Add URL source ──────────────────────────────────────────────────
  let urlSourceId: string | undefined;
  try {
    const s = await client.sources.addUrl(testId, "https://example.com");
    urlSourceId = s.id;
    record("source.addUrl", !!s.id, `id=${s.id?.slice(0, 8) ?? "<empty>"}`);
  } catch (err) {
    record("source.addUrl", false, undefined, err);
  }

  // ─── Add text source ─────────────────────────────────────────────────
  let textSourceId: string | undefined;
  try {
    const s = await client.sources.addText(
      testId,
      "Probe content. This is test text for a source.",
      "Probe text source",
    );
    textSourceId = s.id;
    record("source.addText", !!s.id, `id=${s.id?.slice(0, 8) ?? "<empty>"}`);
  } catch (err) {
    record("source.addText", false, undefined, err);
  }

  // ─── List sources (persistence check) ────────────────────────────────
  try {
    const srcs = await client.sources.list(testId);
    const matched = [urlSourceId, textSourceId].filter(
      (id): id is string => Boolean(id),
    ).filter((id) => srcs.some((s) => s.id === id || s.id.startsWith(id.slice(0, 8))));
    record(
      "source.list (persisted?)",
      srcs.length >= matched.length && matched.length > 0,
      `found ${srcs.length} total, ${matched.length} of ${[urlSourceId, textSourceId].filter(Boolean).length} created match`,
    );
  } catch (err) {
    record("source.list", false, undefined, err);
  }

  // ─── Rename a source ─────────────────────────────────────────────────
  if (textSourceId) {
    try {
      await client.sources.rename(testId, textSourceId, "Probe renamed");
      const srcs = await client.sources.list(testId);
      const hit = srcs.find((s) => s.id === textSourceId);
      const ok = hit?.title === "Probe renamed";
      record(
        "source.rename (persisted?)",
        ok,
        ok ? "title updated" : `title still "${hit?.title ?? "<missing>"}"`,
      );
    } catch (err) {
      record("source.rename", false, undefined, err);
    }
  }

  // ─── Notes: create / update / list / delete ──────────────────────────
  let noteId: string | undefined;
  try {
    const n = await client.notes.create({
      notebookId: testId,
      title: "Probe note",
      content: "Hello from probe.",
    });
    noteId = n.id;
    record("note.create", !!n.id, `id=${n.id?.slice(0, 8)}`);
  } catch (err) {
    record("note.create", false, undefined, err);
  }
  if (noteId) {
    try {
      await client.notes.update({
        notebookId: testId,
        noteId,
        title: "Probe note v2",
        content: "Hello v2",
      });
      const notes = await client.notes.list(testId);
      const hit = notes.find((n) => n.id === noteId);
      const ok = hit?.title === "Probe note v2";
      record(
        "note.update (persisted?)",
        ok,
        ok ? "title updated" : `found "${hit?.title ?? "<missing>"}"`,
      );
    } catch (err) {
      record("note.update", false, undefined, err);
    }
    try {
      await client.notes.delete(testId, noteId);
      const notes = await client.notes.list(testId);
      const stillThere = notes.some((n) => n.id === noteId);
      record("note.delete (persisted?)", !stillThere,
        stillThere ? "note still present" : "removed");
    } catch (err) {
      record("note.delete", false, undefined, err);
    }
  }

  // Wait for the URL source to finish indexing BEFORE downstream ops that
  // need a ready source (chat, generation). Delete after.
  if (urlSourceId) {
    try {
      await client.sources.waitFor(testId, urlSourceId, 180_000);
      record("source.waitFor", true, "url source reached READY");
    } catch (err) {
      record("source.waitFor", false, undefined, err);
    }
  }

  // ─── Chat: ask and verify conversation ID came back ──────────────────
  try {
    const ans = await client.chat.ask({
      notebookId: testId,
      question: "What is example.com's purpose?",
      timeoutMs: 120_000,
    });
    const ok = ans.answer.length > 0 && ans.conversationId.length > 0;
    record("chat.ask", ok, `answer=${ans.answer.slice(0, 60)}…, conv=${ans.conversationId.slice(0, 8)}`);
  } catch (err) {
    record("chat.ask", false, undefined, err);
  }

  // ─── Settings: read language ─────────────────────────────────────────
  try {
    const lang = await client.settings.getLanguage();
    record("language.get", true, `lang=${lang ?? "null"}`);
  } catch (err) {
    record("language.get", false, undefined, err);
  }

  // ─── Sharing: read status ────────────────────────────────────────────
  try {
    const s = await client.sharing.status(testId);
    record("share.status", true, `access=${s.access}, users=${s.users.length}`);
  } catch (err) {
    record("share.status", false, undefined, err);
  }

  // ─── Research: start a fast web search, wait, import 2 results ───────
  try {
    const start = await client.research.start({
      notebookId: testId,
      query: "what is example.com used for",
      mode: "fast",
      from: "web",
    });
    record("research.start", !!start.taskId, `taskId=${start.taskId.slice(0, 8)}`);

    const completed = await client.research.waitFor(testId, 240_000, 4_000);
    const ok = completed.status === "completed" && completed.results.length > 0;
    record(
      "research.waitFor",
      ok,
      `status=${completed.status}, results=${completed.results.length}`,
    );

    if (ok) {
      const sourcesBefore = await client.sources.list(testId);
      const imp = await client.research.import({
        notebookId: testId,
        taskId: completed.taskId,
        entries: completed.results.slice(0, 2),
      });
      const sourcesAfter = await client.sources.list(testId);
      const grew = sourcesAfter.length - sourcesBefore.length;
      record(
        "research.import (persisted?)",
        grew >= 1,
        `requested=${imp.requested}, server reported ${imp.imported.length}, source list grew by ${grew}`,
      );
    }
  } catch (err) {
    record("research.start/wait/import", false, undefined, err);
  }

  // ─── Generation: quick mind-map (instant, lowest rate-limit risk) ────
  try {
    const mm = await client.artifacts.generateMindMap({
      notebookId: testId,
      ...(urlSourceId ? { sourceIds: [urlSourceId] } : {}),
    });
    record(
      "artifact.generateMindMap",
      mm.mindMapJson.length > 0,
      `jsonBytes=${mm.mindMapJson.length}`,
    );
  } catch (err) {
    record("artifact.generateMindMap", false, undefined, err);
  }

  // ─── Generation: audio kickoff (NOT waited — that takes 10-20 min) ───
  // We just verify the CREATE_ARTIFACT call returns a task ID without the
  // server rejecting our payload (the original bug returned [3] = INVALID).
  try {
    const audio = await client.artifacts.generateAudio({
      notebookId: testId,
      format: "BRIEF",
      length: "SHORT",
    });
    record(
      "artifact.generateAudio (kicked off)",
      Boolean(audio.taskId),
      `taskId=${audio.taskId.slice(0, 8)}, status=${audio.status}`,
    );
    // Best-effort cleanup so we don't leave a queued audio job around.
    if (audio.artifactId) {
      try {
        await client.artifacts.delete(testId, audio.artifactId);
      } catch {
        /* ignore — cleanup only */
      }
    }
  } catch (err) {
    record("artifact.generateAudio (kicked off)", false, undefined, err);
  }

  // ─── Generation: report (text artifact, instant return of task id) ───
  try {
    const report = await client.artifacts.generateReport({
      notebookId: testId,
      title: "Probe Briefing",
      description: "Short briefing doc for probe verification.",
    });
    record(
      "artifact.generateReport (kicked off)",
      Boolean(report.taskId),
      `taskId=${report.taskId.slice(0, 8)}, status=${report.status}`,
    );
    if (report.artifactId) {
      try {
        await client.artifacts.delete(testId, report.artifactId);
      } catch {
        /* ignore */
      }
    }
  } catch (err) {
    record("artifact.generateReport (kicked off)", false, undefined, err);
  }

  // ─── Delete sources (cleanup + verify) ───────────────────────────────
  for (const [label, sid] of [["url", urlSourceId], ["text", textSourceId]] as const) {
    if (!sid) continue;
    try {
      await client.sources.delete(testId, sid);
      const srcs = await client.sources.list(testId);
      const stillThere = srcs.some((s) => s.id === sid);
      record(
        `source.delete ${label} (persisted?)`,
        !stillThere,
        stillThere ? "still present" : "removed",
      );
    } catch (err) {
      record(`source.delete ${label}`, false, undefined, err);
    }
  }

  // ─── Delete the test notebook ────────────────────────────────────────
  try {
    await client.notebooks.delete(testId);
    const list = await client.notebooks.list();
    const stillThere = list.some((n) => n.id === testId);
    record(
      "notebook.delete (persisted?)",
      !stillThere,
      stillThere ? "still present" : "removed",
    );
  } catch (err) {
    record("notebook.delete", false, undefined, err);
  }

  // ─── Summary ─────────────────────────────────────────────────────────
  const passed = results.filter((r) => r.ok).length;
  const failed = results.length - passed;
  process.stdout.write(`\n── summary — ${passed}/${results.length} passed, ${failed} failed ──\n`);
  if (failed > 0) {
    for (const r of results) {
      if (!r.ok) process.stdout.write(`  ✗ ${r.name}: ${r.error ?? r.detail ?? "(no detail)"}\n`);
    }
    process.exit(1);
  }
}

probe().catch((err: unknown) => {
  process.stderr.write(`probe failed: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
