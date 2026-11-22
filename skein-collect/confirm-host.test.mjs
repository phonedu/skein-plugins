// Unit tests for D1b's host half (host.js) against the toolchain's stand-in
// Textus: requests, the confirm center's state, confirming (with the
// revision check and history), rejecting, snoozing, the done gate and
// record_use. Files are a Map; front matter is given already parsed.
import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { loadPlugin } from "../../textus-plugins/packages/textus-plugin/test.mjs";

const DIR = fileURLToPath(new URL(".", import.meta.url));

const ASSET_TEXT = [
  "---",
  "schema_version: 1",
  "theory_version: 1",
  'id: "A-1"',
  'title: "报价前检查清单"',
  "type: asset",
  "status: draft",
  "created_at: 2026-11-01T09:00:00+08:00",
  "updated_at: 2026-11-10T09:00:00+08:00",
  "revision: 3",
  "created_by: user",
  "source_ids:",
  '  - "T-1"',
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
  "报价前逐项检查。",
  "",
].join("\n");
const ASSET_FM = {
  id: "A-1",
  title: "报价前检查清单",
  type: "asset",
  status: "draft",
  created_at: "2026-11-01T09:00:00+08:00",
  updated_at: "2026-11-10T09:00:00+08:00",
  revision: 3,
  source_ids: ["T-1"],
  boundary: {
    applies_when: ["周期 ≥ 15 天"],
    fails_when: ["需求方未定稿"],
    counterexample: "10 天项目延期 6 天",
  },
  trigger: { stage: "before_delivery", label: "报价前" },
  reuse_form: "checklist",
};

const TASK_TEXT = [
  "---",
  'id: "T-1"',
  'title: "家电清洗调研"',
  "type: task",
  "status: active",
  "created_at: 2026-11-01T09:00:00+08:00",
  "updated_at: 2026-11-10T09:00:00+08:00",
  "revision: 2",
  "source_ids: []",
  'expected_outcome: "2 周内交付"',
  'actual_outcome: ""',
  "---",
  "",
  "调研正文。",
  "",
].join("\n");
const TASK_FM = {
  id: "T-1",
  title: "家电清洗调研",
  type: "task",
  status: "active",
  revision: 2,
  source_ids: [],
  expected_outcome: "2 周内交付",
  actual_outcome: "",
};

const DONE_TASK_TEXT = [
  "---",
  'id: "T-2"',
  'title: "上次交付"',
  "type: task",
  "status: done",
  "revision: 4",
  "source_ids: []",
  'actual_outcome: "一次通过"',
  "---",
  "",
].join("\n");
const DONE_TASK_FM = {
  id: "T-2",
  title: "上次交付",
  type: "task",
  status: "done",
  revision: 4,
  source_ids: [],
  actual_outcome: "一次通过",
};

const JUDGMENT_TEXT = [
  "---",
  'id: "J-1"',
  'title: "外部确认是主要风险"',
  "type: judgment",
  "status: draft",
  "revision: 1",
  "source_ids:",
  '  - "T-2"',
  "---",
  "",
].join("\n");
const JUDGMENT_FM = {
  id: "J-1",
  title: "外部确认是主要风险",
  type: "judgment",
  status: "draft",
  revision: 1,
  source_ids: ["T-2"],
};

const OLD_ASSET_TEXT = [
  "---",
  'id: "A-2"',
  'title: "旧资产"',
  "type: asset",
  "status: active",
  "created_at: 2026-11-01T09:00:00+08:00",
  "updated_at: 2026-11-01T09:00:00+08:00",
  "revision: 1",
  "source_ids: []",
  "use_count: 0",
  "---",
  "",
].join("\n");
const OLD_ASSET_FM = {
  id: "A-2",
  title: "旧资产",
  type: "asset",
  status: "active",
  created_at: "2026-11-01T09:00:00+08:00",
  updated_at: "2026-11-01T09:00:00+08:00",
  revision: 1,
  source_ids: [],
  use_count: 0,
};

function fixture() {
  const texts = new Map([
    ["asset-library/assets/A-1.md", ASSET_TEXT],
    ["asset-library/tasks/T-1.md", TASK_TEXT],
    ["asset-library/tasks/T-2.md", DONE_TASK_TEXT],
    ["asset-library/judgments/J-1.md", JUDGMENT_TEXT],
    ["asset-library/assets/A-2.md", OLD_ASSET_TEXT],
  ]);
  const parsed = new Map([
    ["asset-library/assets/A-1.md", ASSET_FM],
    ["asset-library/tasks/T-1.md", TASK_FM],
    ["asset-library/tasks/T-2.md", DONE_TASK_FM],
    ["asset-library/judgments/J-1.md", JUDGMENT_FM],
    ["asset-library/assets/A-2.md", OLD_ASSET_FM],
  ]);
  const events = [];
  const files = {
    entries: texts,
    parsed,
    events,
    root: async () => "C:/lib",
    find: async () => [...texts.keys()].map((path) => ({ path, rel: path })),
    stat: async (path) => (texts.has(path) ? {} : null),
    readText: async (path) => {
      if (!texts.has(path)) throw new Error(`no ${path}`);
      return texts.get(path);
    },
    create: async (path, textValue, options) => {
      let target = path;
      if (texts.has(target)) {
        if (!options?.unique) throw new Error("exists");
        const ext = target.endsWith(".md") ? ".md" : "";
        const base = target.slice(0, -ext.length);
        let n = 2;
        while (texts.has(`${base} ${n}${ext}`)) n += 1;
        target = `${base} ${n}${ext}`;
      }
      texts.set(target, textValue ?? "");
      events.push(["create", target]);
      return target;
    },
    writeText: async (path, textValue) => {
      texts.set(path, textValue);
      events.push(["write", path]);
    },
    process: async (path, change) => {
      if (!texts.has(path)) throw new Error(`no ${path}`);
      const current = texts.get(path);
      const next = await change(current);
      if (typeof next !== "string" || next === current) return current;
      texts.set(path, next);
      events.push(["write", path]);
      return next;
    },
    frontmatter: {
      get: async (path) => structuredClone(parsed.get(path) ?? {}),
    },
    onDidCreate: () => ({ dispose() {} }),
    onDidChange: () => ({ dispose() {} }),
    onDidRename: () => ({ dispose() {} }),
    onDidDelete: () => ({ dispose() {} }),
    onDidChangeRoot: () => ({ dispose() {} }),
  };
  return files;
}

function harness(options = {}) {
  const files = fixture();
  const picks = [...(options.picks ?? [])];
  const forms = [...(options.forms ?? [])];
  const messages = [];
  const notices = [];
  const confirmed = options.confirmed ?? [];
  const opened = [];
  const plugin = loadPlugin(DIR, {
    l10n: { t: (key, ...args) => [key, ...args].join("|") },
    files,
    ui: {
      pick: async () => (picks.length ? picks.shift() : null),
      form: async () => (forms.length ? forms.shift() : null),
      confirm: async () => (confirmed.length ? confirmed.shift() : true),
      message: async (textValue) => void messages.push(textValue),
      notice: async (textValue) => void notices.push(textValue),
    },
    layout: {
      open: async (path) => void opened.push(path),
      openView: async (id) => void opened.push(id),
    },
  });
  return { plugin, files, picks, forms, messages, notices, confirmed, opened };
}

async function activate(h) {
  const ctx = await h.plugin.activate();
  return ctx;
}

test("request: an active asset approval lands in the queue with its evidence", async () => {
  const h = harness({
    picks: ["active", ["T-1"]],
    forms: [{ reason: "证据齐了" }],
  });
  const ctx = await activate(h);
  await h.plugin.run("skein.collect.requestTransition", "asset-library/assets/A-1.md");
  const pending = await h.plugin.exports.readPending();
  assert.equal(pending.length, 1);
  assert.equal(pending[0].cardId, "A-1");
  assert.equal(pending[0].target, "active");
  assert.deepEqual(pending[0].evidenceIds, ["T-1"]);
  assert.equal(pending[0].reason, "证据齐了");
  assert.equal(pending[0].expectedRevision, 3);
  assert.match(
    await ctx.storage.project.readText("audit.jsonl"),
    /"kind":"request".*"cardId":"A-1".*"target":"active"/,
  );
  assert.equal(h.notices.length, 1);
});

test("confirm: the card changes, history is kept, the queue empties", async () => {
  const h = harness({
    picks: ["active", ["T-1"]],
    forms: [{ reason: "" }],
    confirmed: [true],
  });
  const ctx = await activate(h);
  await h.plugin.run("skein.collect.requestTransition", "asset-library/assets/A-1.md");
  const [req] = await h.plugin.exports.readPending();
  await h.plugin.exports.confirmRequest(req.id);
  assert.deepEqual(await h.plugin.exports.readPending(), []);
  const text = h.files.entries.get("asset-library/assets/A-1.md");
  assert.match(text, /\nstatus: active\n/);
  assert.match(text, /\nrevision: 4\n/);
  const history = [...h.files.entries.keys()].filter((path) =>
    path.startsWith("asset-library/_history/A-1/"),
  );
  assert.equal(history.length, 1);
  assert.equal(h.files.entries.get(history[0]), ASSET_TEXT);
  assert.match(
    await ctx.storage.project.readText("audit.jsonl"),
    /"kind":"confirm".*"cardId":"A-1"/,
  );
});

test("confirm: a card changed after the request is a conflict, nothing written", async () => {
  const h = harness({
    picks: ["active", ["T-1"]],
    forms: [{ reason: "" }],
  });
  await activate(h);
  await h.plugin.run("skein.collect.requestTransition", "asset-library/assets/A-1.md");
  const [req] = await h.plugin.exports.readPending();
  h.files.entries.set(
    "asset-library/assets/A-1.md",
    ASSET_TEXT.replace("revision: 3", "revision: 4"),
  );
  await h.plugin.exports.confirmRequest(req.id);
  assert.match(h.messages.at(-1), /^errConflict/);
  assert.equal((await h.plugin.exports.readPending()).length, 1);
  assert.match(
    h.files.entries.get("asset-library/assets/A-1.md"),
    /\nstatus: draft\n/,
  );
});

test("reject: the request leaves with its reason, the card is untouched", async () => {
  const h = harness({
    picks: ["active", ["T-1"]],
    forms: [{ reason: "" }, { reason: "证据不够" }],
  });
  const ctx = await activate(h);
  await h.plugin.run("skein.collect.requestTransition", "asset-library/assets/A-1.md");
  const [req] = await h.plugin.exports.readPending();
  await h.plugin.exports.rejectRequest(req.id);
  assert.deepEqual(await h.plugin.exports.readPending(), []);
  assert.match(
    await ctx.storage.project.readText("audit.jsonl"),
    /"kind":"reject".*"reason":"证据不够"/,
  );
  assert.match(
    h.files.entries.get("asset-library/assets/A-1.md"),
    /\nstatus: draft\n/,
  );
});

test("snooze: hidden from the center now, still in the queue", async () => {
  const h = harness({
    picks: ["active", ["T-1"]],
    forms: [{ reason: "" }],
  });
  await activate(h);
  await h.plugin.run("skein.collect.requestTransition", "asset-library/assets/A-1.md");
  const [req] = await h.plugin.exports.readPending();
  await h.plugin.exports.snoozeRequest(req.id);
  assert.equal((await h.plugin.exports.confirmState()).items.length, 0);
  const [stored] = await h.plugin.exports.readPending();
  assert.ok(Date.parse(stored.snoozedUntil) > Date.now());
});

test("confirm center: the diff is the transition, the evidence is the source card", async () => {
  const h = harness({
    picks: ["active", ["T-1"]],
    forms: [{ reason: "证据齐了" }],
  });
  await activate(h);
  await h.plugin.run("skein.collect.requestTransition", "asset-library/assets/A-1.md");
  const state = await h.plugin.exports.confirmState();
  assert.equal(state.items.length, 1);
  const item = state.items[0];
  assert.equal(item.title, "报价前检查清单");
  assert.equal(item.targetLabel, "targetActive");
  assert.ok(item.diff.some((op) => op.op === "del" && op.text === "status: draft"));
  assert.ok(item.diff.some((op) => op.op === "add" && op.text === "status: active"));
  assert.equal(item.evidence.length, 1);
  assert.equal(item.evidence[0].title, "家电清洗调研");
  assert.equal(item.evidence[0].snippet, "调研正文。");
  assert.equal(item.conflict, false);
});

test("done gate: no actual outcome offers to fill it, then finishes", async () => {
  const h = harness({
    picks: ["done", "fill"],
    forms: [{ reason: "" }, { actual_outcome: "18 天交付", variance: "低估了外部确认" }],
    confirmed: [true],
  });
  await activate(h);
  await h.plugin.run("skein.collect.requestTransition", "asset-library/tasks/T-1.md");
  const [req] = await h.plugin.exports.readPending();
  assert.equal(req.target, "done");
  await h.plugin.exports.confirmRequest(req.id);
  const text = h.files.entries.get("asset-library/tasks/T-1.md");
  assert.match(text, /\nstatus: done\n/);
  assert.match(text, /\nactual_outcome: "18 天交付"\n/);
  assert.match(text, /\nvariance: "低估了外部确认"\n/);
});

test("done gate: the blocked fallback changes the target instead", async () => {
  const h = harness({
    picks: ["done", "blocked"],
    forms: [{ reason: "" }],
    confirmed: [true],
  });
  await activate(h);
  await h.plugin.run("skein.collect.requestTransition", "asset-library/tasks/T-1.md");
  const [req] = await h.plugin.exports.readPending();
  await h.plugin.exports.confirmRequest(req.id);
  const text = h.files.entries.get("asset-library/tasks/T-1.md");
  assert.match(text, /\nstatus: blocked\n/);
  assert.doesNotMatch(text, /\nactual_outcome: "[^"]+"/);
});

test("judgment gate: a task with an actual outcome is needed, and evidence", async () => {
  const h = harness({
    picks: ["confirmed", ["T-2"]],
    forms: [{ reason: "有结果了" }],
    confirmed: [true],
  });
  await activate(h);
  await h.plugin.run(
    "skein.collect.requestTransition",
    "asset-library/judgments/J-1.md",
  );
  const [req] = await h.plugin.exports.readPending();
  await h.plugin.exports.confirmRequest(req.id);
  const text = h.files.entries.get("asset-library/judgments/J-1.md");
  assert.match(text, /\nstatus: confirmed\n/);
});

test("asset activation refuses without its boundary, trigger and reuse form", async () => {
  const h = harness({
    picks: ["active", ["T-1"]],
    forms: [],
  });
  h.files.parsed.set("asset-library/assets/A-1.md", {
    ...ASSET_FM,
    boundary: {},
  });
  await activate(h);
  await h.plugin.run("skein.collect.requestTransition", "asset-library/assets/A-1.md");
  assert.match(h.messages.at(-1), /^gateFailed\|.*applies_when/);
  assert.deepEqual(await h.plugin.exports.readPending(), []);
});

test("record use: counters on the card, a line in _usage, verified_count untouched", async () => {
  const h = harness({
    picks: ["better"],
    forms: [{ context: "报价前那次" }],
  });
  await activate(h);
  await h.plugin.run("skein.collect.recordUse", "asset-library/assets/A-2.md");
  const text = h.files.entries.get("asset-library/assets/A-2.md");
  assert.match(text, /\nuse_count: 1\n/);
  assert.match(text, /\nlast_used_at: /);
  assert.doesNotMatch(text, /\nverified_count: /);
  const usage = h.files.entries.get("asset-library/_usage/A-2.jsonl");
  assert.ok(usage);
  assert.match(usage, /"result":"better"/);
  assert.match(usage, /"context":"报价前那次"/);
  const history = [...h.files.entries.keys()].filter((path) =>
    path.startsWith("asset-library/_history/A-2/"),
  );
  assert.equal(history.length, 1);
});

test("record use refuses a draft asset", async () => {
  const h = harness({ picks: ["better"], forms: [{}] });
  await activate(h);
  await h.plugin.run("skein.collect.recordUse", "asset-library/assets/A-1.md");
  assert.match(h.messages.at(-1), /^useOnlyActive/);
  assert.doesNotMatch(
    h.files.entries.get("asset-library/assets/A-1.md"),
    /use_count/,
  );
});

test("labels: an unused active asset shows unverified in the list", async () => {
  const h = harness();
  await activate(h);
  const provider = h.plugin.registered.registerList.get("skein.collect.assets");
  const items = await provider.items();
  const old = items.find((item) => item.label === "旧资产");
  assert.match(old.description, /labelUnverified/);
});

test("propose patch: stored, shown as a diff, applied on confirm", async () => {
  const h = harness({ confirmed: [true] });
  await activate(h);
  const { requestId } = await h.plugin.exports.proposePatch({
    cardId: "A-1",
    expectedRevision: 3,
    patches: [{ field: "title", after: "报价前五项检查" }],
    rationale: "标题更具体",
  });
  const state = await h.plugin.exports.confirmState();
  assert.equal(state.items.length, 1);
  assert.equal(state.items[0].kind, "patch");
  assert.ok(
    state.items[0].diff.some(
      (op) => op.op === "add" && op.text === 'title: "报价前五项检查"',
    ),
  );
  await h.plugin.exports.confirmRequest(requestId);
  const text = h.files.entries.get("asset-library/assets/A-1.md");
  assert.match(text, /\ntitle: "报价前五项检查"\n/);
  assert.match(text, /\nstatus: draft\n/);
  assert.match(h.notices.at(-1), /^patchAppliedNotice/);
});

test("propose patch: a stale revision is refused, and a non-append source id", async () => {
  const h = harness();
  await activate(h);
  await assert.rejects(
    () =>
      h.plugin.exports.proposePatch({
        cardId: "A-1",
        expectedRevision: 2,
        patches: [{ field: "title", after: "x" }],
        rationale: "",
      }),
    (error) => error.code === "REVISION_CONFLICT",
  );
  await assert.rejects(
    () =>
      h.plugin.exports.proposePatch({
        cardId: "A-1",
        expectedRevision: 3,
        patches: [{ field: "sourceIds", after: [] }],
        rationale: "",
      }),
    (error) => error.code === "VALIDATION_FAILED",
  );
  assert.deepEqual(await h.plugin.exports.readPending(), []);
});

test("the list skips _history and _usage even with Windows separators", async () => {
  const h = harness();
  h.files.entries.set(
    "asset-library\\_history\\A-1\\old.md",
    "---\nid: A-1\ntitle: old\n---\n",
  );
  h.files.parsed.set("asset-library\\_history\\A-1\\old.md", {
    id: "A-1",
    title: "old",
    type: "asset",
    status: "draft",
  });
  h.files.entries.set(
    "asset-library\\_usage\\A-2.jsonl",
    '{"at":"2026-11-21"}\n',
  );
  await activate(h);
  const provider = h.plugin.registered.registerList.get("skein.collect.assets");
  const items = await provider.items();
  assert.equal(items.length, 5);
  assert.ok(items.every((item) => item.label !== "old"));
});

test("the confirm center's page is registered and opens as a view", async () => {
  const h = harness();
  await activate(h);
  assert.ok(h.plugin.registered.registerWebview?.has("skein.collect.confirm"));
  await h.plugin.run("skein.collect.confirm");
  assert.deepEqual(h.opened, ["skein.collect.confirm"]);
});
