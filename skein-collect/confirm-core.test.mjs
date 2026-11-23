// Unit tests for D1b's confirm core (confirm-core.js), the pure half of
// skein.collect: the front matter edited as text, the state machine, the
// labels and the pending queue. No Textus is needed.
import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { loadPlugin } from "../../textus-plugins/packages/textus-plugin/test.mjs";

const DIR = fileURLToPath(new URL(".", import.meta.url));
const core = loadPlugin(DIR).exports.confirmCore;

const CARD = [
  "---",
  "schema_version: 1",
  "theory_version: 1",
  'id: "A-20261121-abcd"',
  'title: "报价前检查清单"',
  "type: asset",
  "status: draft",
  "created_at: 2026-11-01T09:00:00+08:00",
  "updated_at: 2026-11-10T09:00:00+08:00",
  "revision: 3",
  "created_by: user",
  "source_ids: []",
  "boundary:",
  "  applies_when:",
  '    - "周期 ≥ 15 天"',
  "  fails_when:",
  '    - "需求方未定稿"',
  '  counterexample: "10 天项目延期 6 天"',
  "trigger:",
  "  stage: before_delivery",
  '  label: "报价前"',
  "reuse_form: checklist",
  "---",
  "",
  "正文第一行。",
  "正文第二行。",
  "",
].join("\n");

const NOW = "2026-11-21T12:00:00+08:00";
const NOW_MS = Date.parse(NOW);

test("front matter: read a scalar, a quoted title and a nested map", () => {
  assert.equal(core.readRawField(CARD, "status"), "draft");
  assert.equal(core.readField(CARD, "title"), "报价前检查清单");
  assert.equal(core.readField(CARD, "revision"), "3");
  const fm = core.splitFrontMatter(CARD);
  assert.equal(fm.start, 0);
  assert.ok(fm.end > 10);
  assert.equal(fm.lines[fm.bodyStart], "");
});

test("front matter: a field changes in place, everything else stays", () => {
  const next = core.setFieldText(CARD, "status", "active");
  assert.match(next, /\nstatus: active\n/);
  assert.doesNotMatch(next, /status: draft/);
  assert.match(next, /\nrevision: 3\n/);
  assert.match(next, /\n正文第一行。\n正文第二行。\n$/);
  const lines = next.split("\n");
  assert.equal(lines.findIndex((l) => l.startsWith("boundary:")), CARD.split("\n").findIndex((l) => l.startsWith("boundary:")));
});

test("front matter: a missing key is added before the closing ---", () => {
  const next = core.setFieldText(CARD, "use_count", 2);
  const lines = next.split("\n");
  const count = lines.findIndex((l) => l === "use_count: 2");
  const close = lines.findIndex((l, i) => i > count && l === "---");
  assert.ok(count > 0 && close > count);
  assert.equal(lines[count + 1], "---");
});

test("front matter: a list is written as a block sequence, an empty one as []", () => {
  const list = core.setFieldText(CARD, "source_ids", ["T-1", "T-2"]);
  assert.match(list, /\nsource_ids:\n  - "T-1"\n  - "T-2"\n/);
  const empty = core.setFieldText(list, "source_ids", []);
  assert.match(empty, /\nsource_ids: \[\]\n/);
});

test("front matter: a nested map is rewritten whole, unknown children kept", () => {
  const fm = {
    boundary: {
      applies_when: ["周期 ≥ 15 天"],
      fails_when: ["需求方未定稿", "预算未批"],
      counterexample: "10 天项目延期 6 天",
    },
  };
  const next = core.setFieldText(CARD, "boundary", fm.boundary);
  assert.match(next, /\nboundary:\n  applies_when:\n    - "周期 ≥ 15 天"\n  fails_when:\n    - "需求方未定稿"\n    - "预算未批"\n  counterexample: "10 天项目延期 6 天"\n/);
  assert.match(next, /\ntrigger:\n  stage: before_delivery\n/);
});

test("front matter: a file without one gets front matter, the body kept", () => {
  const next = core.setFieldText("只是正文。\n", "status", "inbox");
  assert.equal(next, '---\nstatus: inbox\n---\n\n只是正文。\n');
});

test("front matter: CRLF files stay CRLF", () => {
  const crlf = CARD.replace(/\n/g, "\r\n");
  const next = core.setFieldText(crlf, "status", "active");
  assert.ok(!/[^\r]\n/.test(next), "every line break is CRLF");
  assert.match(next, /\r\nstatus: active\r\n/);
});

test("transition: status, revision + 1, updated_at unquoted", () => {
  const next = core.applyTransition(CARD, {
    target: "active",
    revision: 3,
    now: NOW,
    extra: { actual_outcome: "一次通过" },
  });
  assert.match(next, /\nstatus: active\n/);
  assert.match(next, /\nrevision: 4\n/);
  assert.ok(next.includes(`\nupdated_at: ${NOW}\n`), "updated_at unquoted");
  assert.match(next, /\nactual_outcome: "一次通过"\n/);
  assert.match(next, /\n正文第一行。/);
});

test("diff: only the changed lines, with the body in context", () => {
  const next = core.setFieldText(CARD, "status", "active");
  const ops = core.diffLines(CARD, next);
  assert.deepEqual(ops.filter((o) => o.op === "del").map((o) => o.text), ["status: draft"]);
  assert.deepEqual(ops.filter((o) => o.op === "add").map((o) => o.text), ["status: active"]);
  assert.ok(ops.filter((o) => o.op === "equal").length > 10);
  const text = core.formatDiff(ops);
  assert.match(text, /\n-status: draft\n\+status: active\n/);
});

test("patch: title and body in one write, revision + 1", () => {
  const next = core.applyPatch(CARD, {
    patches: [
      { field: "title", after: "报价前五项检查" },
      { field: "body", after: "新的正文。\n" },
    ],
    fm: { title: "报价前检查清单", revision: 3 },
    revision: 3,
    now: NOW,
  });
  assert.match(next, /\ntitle: "报价前五项检查"\n/);
  assert.match(next, /\nrevision: 4\n/);
  assert.match(next, /\n新的正文。\n$/);
  assert.doesNotMatch(next, /正文第一行/);
});

test("patch: source ids only append", () => {
  const next = core.applyPatch(CARD, {
    patches: [{ field: "sourceIds", after: ["T-1"] }],
    fm: { source_ids: [], revision: 3 },
    revision: 3,
    now: NOW,
  });
  assert.match(next, /\nsource_ids:\n  - "T-1"\n/);
  assert.throws(
    () =>
      core.applyPatch(CARD, {
        patches: [{ field: "sourceIds", after: ["T-1"] }],
        fm: { source_ids: ["T-2"], revision: 3 },
        revision: 3,
        now: NOW,
      }),
    (error) => error.code === "VALIDATION_FAILED" && /append/.test(error.detail),
  );
});

test("patch: a forbidden field is refused", () => {
  assert.throws(
    () =>
      core.applyPatch(CARD, {
        patches: [{ field: "status", after: "active" }],
        fm: {},
        revision: 3,
        now: NOW,
      }),
    (error) => error.code === "VALIDATION_FAILED" && /not allowed/.test(error.detail),
  );
});

test("patch: boundary and trigger children write their parents", () => {
  const next = core.applyPatch(CARD, {
    patches: [
      { field: "boundary_fails", after: ["需求方未定稿", "预算未批"] },
      { field: "trigger_label", after: "每次报价前" },
    ],
    fm: {
      boundary: {
        applies_when: ["周期 ≥ 15 天"],
        fails_when: ["需求方未定稿"],
        counterexample: "10 天项目延期 6 天",
      },
      trigger: { stage: "before_delivery", label: "报价前" },
      revision: 3,
    },
    revision: 3,
    now: NOW,
  });
  assert.match(next, /fails_when:\n    - "需求方未定稿"\n    - "预算未批"/);
  assert.match(next, /trigger:\n  stage: before_delivery\n  label: "每次报价前"/);
  assert.match(next, /applies_when:\n    - "周期 ≥ 15 天"/, "the other boundary child stays");
});

const asset = (over) => ({
  id: "A-1",
  type: "asset",
  status: "draft",
  fm: {
    boundary: {
      applies_when: ["a"],
      fails_when: ["b"],
      counterexample: "c",
    },
    trigger: { stage: "before_delivery", label: "报价前" },
    reuse_form: "checklist",
    ...over,
  },
});

test("transition matrix: what each type may become", () => {
  assert.deepEqual(core.validTargets("asset", "draft"), ["active", "archived"]);
  assert.deepEqual(core.validTargets("asset", "active"), ["deprecated", "archived"]);
  assert.deepEqual(core.validTargets("judgment", "draft"), ["confirmed"]);
  assert.deepEqual(core.validTargets("judgment", "confirmed"), ["archived"]);
  assert.deepEqual(core.validTargets("task", "active"), ["blocked", "done", "archived"]);
  assert.deepEqual(core.validTargets("asset", "archived"), []);
  assert.equal(
    core.validateTransition(asset(), "deprecated", {}).code,
    "INVALID_STATE",
  );
});

test("asset activation: evidence, boundary, trigger and reuse form are needed", () => {
  const ok = core.validateTransition(asset(), "active", { evidenceIds: ["T-1"] });
  assert.deepEqual(ok, { ok: true });
  assert.equal(
    core.validateTransition(asset(), "active", {}).code,
    "VALIDATION_FAILED",
  );
  const noBoundary = asset({ boundary: { applies_when: ["a"], fails_when: [], counterexample: "c" } });
  assert.match(
    core.validateTransition(noBoundary, "active", { evidenceIds: ["T-1"] }).detail,
    /fails_when/,
  );
  const noTrigger = asset({ trigger: { stage: "before_delivery" } });
  assert.match(
    core.validateTransition(noTrigger, "active", { evidenceIds: ["T-1"] }).detail,
    /trigger/,
  );
  const noReuse = asset({ reuse_form: "" });
  assert.match(
    core.validateTransition(noReuse, "active", { evidenceIds: ["T-1"] }).detail,
    /reuse_form/,
  );
});

test("judgment confirmation: needs evidence and a task with an actual outcome", () => {
  const judgment = {
    id: "J-1",
    type: "judgment",
    status: "draft",
    fm: { source_ids: ["T-1"] },
  };
  assert.equal(
    core.validateTransition(judgment, "confirmed", { evidenceIds: ["T-1"], cards: [] }).code,
    "VALIDATION_FAILED",
  );
  const task = { id: "T-1", type: "task", status: "done", fm: { actual_outcome: "一次通过" } };
  assert.deepEqual(
    core.validateTransition(judgment, "confirmed", { evidenceIds: ["T-1"], cards: [task] }),
    { ok: true },
  );
  const taskNoResult = { id: "T-1", type: "task", status: "active", fm: {} };
  assert.equal(
    core.validateTransition(judgment, "confirmed", {
      evidenceIds: ["T-1"],
      cards: [taskNoResult],
    }).code,
    "VALIDATION_FAILED",
  );
});

test("task done: the actual outcome is the gate, a filled one passes", () => {
  const task = { id: "T-1", type: "task", status: "active", fm: { actual_outcome: "" } };
  assert.match(core.validateTransition(task, "done", {}).detail, /actual_outcome/);
  assert.deepEqual(core.validateTransition(task, "done", { actualOutcome: "按时" }), { ok: true });
  const filled = { ...task, fm: { actual_outcome: "18 天交付" } };
  assert.deepEqual(core.validateTransition(filled, "done", {}), { ok: true });
  assert.deepEqual(core.validateTransition(task, "blocked", {}), { ok: true });
});

test("labels: observation, unverified, and a judgment's recheck", () => {
  const young = {
    id: "A-1",
    type: "asset",
    status: "active",
    fm: { use_count: 0, created_at: "2026-11-19T00:00:00Z" },
  };
  assert.deepEqual(core.labelsFor(young, { now: NOW_MS }), ["observation"]);
  const old = {
    id: "A-2",
    type: "asset",
    status: "active",
    fm: { use_count: 0, created_at: "2026-11-01T00:00:00Z" },
  };
  assert.deepEqual(core.labelsFor(old, { now: NOW_MS }), ["unverified"]);
  const used = {
    id: "A-3",
    type: "asset",
    status: "active",
    fm: { use_count: 2, last_used_at: "2026-11-20T00:00:00Z", created_at: "2026-01-01T00:00:00Z" },
  };
  assert.deepEqual(core.labelsFor(used, { now: NOW_MS }), []);
  const judgment = {
    id: "J-1",
    type: "judgment",
    status: "confirmed",
    fm: { created_at: "2026-06-01T00:00:00Z" },
  };
  assert.deepEqual(core.labelsFor(judgment, { now: NOW_MS }), ["recheck"]);
  assert.deepEqual(core.labelsFor(judgment, { now: NOW_MS, referenced: ["J-1"] }), []);
  const otherType = { id: "T-1", type: "task", status: "active", fm: {} };
  assert.deepEqual(core.labelsFor(otherType, { now: NOW_MS }), []);
});

test("pending: a request's shape and 24-hour expiry", () => {
  const req = core.request(asset(), {
    path: "asset-library/assets/A-1.md",
    target: "active",
    revision: 3,
    reason: "证据齐了",
    evidenceIds: ["T-1"],
    now: NOW_MS,
    rand: () => "abcd",
  });
  assert.equal(req.kind, "transition");
  assert.equal(req.cardId, "A-1");
  assert.equal(req.expectedRevision, 3);
  assert.equal(req.id, "REQ-20261121-1200-abcd");
  assert.equal(Date.parse(req.expiresAt) - Date.parse(req.createdAt), core.PENDING_TTL);
  assert.deepEqual(core.visiblePending([req], NOW_MS + 1000).length, 1);
  assert.equal(core.visiblePending([req], NOW_MS + core.PENDING_TTL).length, 0);
  assert.equal(core.dropExpired([req], NOW_MS + core.PENDING_TTL).length, 0);
});

test("pending: one per card and target, one patch per card", () => {
  const one = core.request(asset(), { target: "active", now: NOW_MS, rand: () => "0001" });
  const sameTarget = core.request(asset(), { target: "active", now: NOW_MS, rand: () => "0002" });
  const otherTarget = core.request(asset(), { target: "archived", now: NOW_MS, rand: () => "0003" });
  let queue = core.upsertPending([], one);
  queue = core.upsertPending(queue, sameTarget);
  assert.equal(queue.length, 1);
  assert.equal(queue[0].id, sameTarget.id);
  queue = core.upsertPending(queue, otherTarget);
  assert.equal(queue.length, 2);
  const patchOne = core.request(asset(), { kind: "patch", now: NOW_MS, rand: () => "0004" });
  const patchTwo = core.request(asset(), { kind: "patch", now: NOW_MS, rand: () => "0005" });
  let patches = core.upsertPending([], patchOne);
  patches = core.upsertPending(patches, patchTwo);
  assert.equal(patches.length, 1);
  assert.equal(patches[0].id, patchTwo.id);
});

test("pending: snoozed for a day, and a changed card is a conflict", () => {
  const req = core.request(asset(), {
    target: "active",
    revision: 3,
    now: NOW_MS,
    rand: () => "0001",
  });
  const later = { ...req, snoozedUntil: new Date(NOW_MS + core.SNOOZE).toISOString() };
  assert.equal(core.visiblePending([later], NOW_MS + 1000).length, 0);
  assert.equal(core.visiblePending([later], NOW_MS + core.SNOOZE).length, 1);
  assert.equal(core.revisionChanged(CARD, req), false);
  const changed = core.setFieldText(CARD, "revision", 4);
  assert.equal(core.revisionChanged(changed, req), true);
});

test("record use: the count grows, last_used_at is written, verified_count is not", () => {
  const before = core.setFieldText(CARD, "verified_count", 1);
  const next = core.recordUse(before, { now: NOW });
  assert.match(next, /\nuse_count: 1\n/);
  assert.ok(next.includes(`\nlast_used_at: ${NOW}\n`), "last_used_at unquoted");
  assert.match(next, /\nverified_count: 1\n/);
  const twice = core.recordUse(next, { now: NOW });
  assert.match(twice, /\nuse_count: 2\n/);
});

test("proposed text: a transition and a patch, both without writing", () => {
  const req = core.request(asset(), {
    target: "active",
    revision: 3,
    now: NOW_MS,
    rand: () => "0001",
  });
  const fm = { title: "报价前检查清单", revision: 3 };
  const next = core.proposedText(CARD, req, fm);
  assert.match(next, /\nstatus: active\n/);
  assert.match(next, /\nrevision: 4\n/);
  const patch = core.request(asset(), {
    kind: "patch",
    patches: [{ field: "title", after: "新标题" }],
    revision: 3,
    now: NOW_MS,
    rand: () => "0002",
  });
  const patched = core.proposedText(CARD, patch, fm);
  assert.match(patched, /\ntitle: "新标题"\n/);
  assert.match(patched, /\nstatus: draft\n/, "a patch does not change the status");
});

test("tokens: the host's open colours become the frame's variables", () => {
  const vars = core.tokenVars({
    "--ui-bg": "rgb(251, 248, 242)",
    "--ui-text": "rgb(31, 27, 22)",
    "--ui-accent": "rgb(37, 99, 235)",
    "--tone-red": "rgb(180, 35, 24)",
  });
  // The open three straight; the in-betweens mixed from ink over paper.
  assert.equal(vars["--ui-bg"], "rgb(251, 248, 242)");
  assert.equal(vars["--ui-text"], "rgb(31, 27, 22)");
  assert.equal(vars["--ui-accent"], "rgb(37, 99, 235)");
  assert.equal(vars["--ui-danger"], "rgb(180, 35, 24)");
  assert.equal(vars["--ui-muted"], core.mixColor("rgb(31, 27, 22)", "rgb(251, 248, 242)", 0.62));
  assert.match(vars["--ui-border"], /^rgb\(\d+, \d+, \d+\)$/);
  // A host that answers nothing usable: the fallbacks still make a frame.
  const empty = core.tokenVars({});
  assert.equal(empty["--ui-bg"], "#ffffff");
  assert.match(empty["--ui-muted"], /^rgb\(/);
});

test("tokens: the static tiers are the contract's desktop values", () => {
  const vars = core.hostTokens({});
  assert.equal(vars["--text-body"], "15px");
  assert.equal(vars["--space-2"], "8px");
  assert.equal(vars["--shape-s"], "8px");
  assert.equal(vars["--bar-height"], "40px");
  assert.equal(vars["--control-height"], "34px");
  assert.match(vars["--font-sans"], /system-ui/);
  // Colours and tiers together, one object for the frame's root.
  assert.match(vars["--ui-text"], /^#/);
});

test("tokens: a page takes the document's paper, falling back to the frame", () => {
  const vars = core.tokenVars({
    "--ui-bg": "rgb(240, 241, 243)",
    "--ui-text": "rgb(28, 33, 40)",
    "--doc-bg": "rgb(251, 248, 242)",
    "--doc-text": "rgb(31, 27, 22)",
  });
  assert.equal(vars["--doc-bg"], "rgb(251, 248, 242)");
  assert.equal(vars["--doc-text"], "rgb(31, 27, 22)");
  // A host that answers no document colours: the frame's stand in.
  const fallback = core.tokenVars({
    "--ui-bg": "rgb(240, 241, 243)",
    "--ui-text": "rgb(28, 33, 40)",
  });
  assert.equal(fallback["--doc-bg"], "rgb(240, 241, 243)");
  assert.equal(fallback["--doc-text"], "rgb(28, 33, 40)");
});

test("backfill: the counter moves, last_used_at never goes back", () => {
  const CARD = [
    "---",
    'id: "A-1"',
    "use_count: 2",
    "last_used_at: 2026-11-20T10:00:00+08:00",
    "updated_at: 2026-11-20T10:00:00+08:00",
    "---",
    "",
    "body",
    "",
  ].join("\n");
  // A use from the 18th: counted, but the 20th stays the last use.
  const older = core.backfillUse(CARD, {
    at: "2026-11-18T12:00:00+08:00",
    now: "2026-11-23T10:00:00+08:00",
  });
  assert.match(older, /\nuse_count: 3\n/);
  assert.match(older, /\nlast_used_at: 2026-11-20T10:00:00\+08:00\n/);
  // A use from the 22nd becomes the last use.
  const newer = core.backfillUse(CARD, {
    at: "2026-11-22T12:00:00+08:00",
    now: "2026-11-23T10:00:00+08:00",
  });
  assert.match(newer, /\nlast_used_at: 2026-11-22T12:00:00\+08:00\n/);
  assert.match(newer, /\nupdated_at: 2026-11-23T10:00:00\+08:00\n/);
});
