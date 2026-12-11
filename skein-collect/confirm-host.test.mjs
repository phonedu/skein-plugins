// Unit tests for D1b's host half (host.js) against the toolchain's stand-in
// Textus: requests, the confirm center's state, confirming (with the
// revision check and history), rejecting, snoozing, the done gate and
// record_use. Files are a Map; front matter seeds are parsed, and a read
// after a write re-parses the scalar fields the write changed.
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { loadPlugin } from "../../textus-plugins/packages/textus-plugin/test.mjs";

const DIR = fileURLToPath(new URL(".", import.meta.url));
const require = createRequire(import.meta.url);
const core = require("./confirm-core.js").confirmCore;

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
      get: async (path) => {
        const base = structuredClone(parsed.get(path) ?? {});
        const text = texts.get(path);
        if (typeof text !== "string") return base;
        // A transition writes through `process`; a later read must see the
        // new status and revision, not the seed. The scalars a transition
        // or a use may change are re-read from the file; nested shapes
        // (boundary, trigger) keep their seeded values, which no write
        // here touches.
        for (const key of [
          "status",
          "revision",
          "title",
          "blocked_reason",
          "actual_outcome",
          "variance",
          "updated_at",
          "use_count",
          "verified_count",
          "last_used_at",
        ]) {
          const value = core.readField(text, key);
          if (value !== "") {
            base[key] = key === "revision" || key === "use_count" || key === "verified_count"
              ? Number(value)
              : value;
          }
        }
        return base;
      },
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
  const openedViews = [];
  const shownTabs = [];
  const statusItems = [];
  const plugin = loadPlugin(DIR, {
    env: { platform: options.platform ?? "macos" },
    l10n: { t: (key, ...args) => [key, ...args].join("|") },
    files,
    ui: {
      pick: async () => (picks.length ? picks.shift() : null),
      form: async () => (forms.length ? forms.shift() : null),
      confirm: async () => (confirmed.length ? confirmed.shift() : true),
      message: async (textValue) => void messages.push(textValue),
      notice: async (textValue) => void notices.push(textValue),
      statusItem: (id, item) => {
        statusItems.push({ id, item });
        return {
          update: (next) => statusItems.push({ id, item: next }),
          dispose: () => statusItems.push({ id, disposed: true }),
        };
      },
    },
    layout: {
      open: async (path) => void opened.push(path),
      openView: async (id, options) => {
        opened.push(id);
        openedViews.push({ id, options: options ?? {} });
      },
      showSidebarTab: async (id) => void shownTabs.push(id),
    },
  });
  return {
    plugin,
    files,
    picks,
    forms,
    messages,
    notices,
    confirmed,
    opened,
    openedViews,
    shownTabs,
    statusItems,
  };
}

async function activate(h) {
  const ctx = await h.plugin.activate();
  return ctx;
}

/** A detail page as the host drives it: its messages, its listener and its
 *  dispose, without a frame. */
function fakeDetailView() {
  let onMessage = null;
  let onDispose = null;
  const messages = [];
  const view = {
    id: `wv-${Math.random().toString(36).slice(2)}`,
    html: "",
    postMessage: async (message) => void messages.push(message),
    onDidReceiveMessage: (listener) => {
      onMessage = listener;
      return { dispose() {} };
    },
    onDidDispose: (listener) => {
      onDispose = listener;
      return { dispose() {} };
    },
    asWebviewUri: (path) => path,
    setTitle: async () => {},
  };
  return {
    view,
    messages,
    send: (message) => onMessage?.(message),
    dispose: () => onDispose?.(),
  };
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

test("blocked: the reason lands on the card, and leaving blocked clears it", async () => {
  // Ruling 61: the block's why is on the card, not only in the request -
  // a stale reason must not survive a way out.
  const h = harness({
    picks: ["blocked", "active"],
    forms: [{ reason: "客户确认人两周没回" }, { reason: "" }],
    confirmed: [true],
  });
  await activate(h);
  await h.plugin.run("skein.collect.requestTransition", "asset-library/tasks/T-1.md");
  // The state machine's first valid target for a done task is blocked.
  const [req] = await h.plugin.exports.readPending();
  assert.equal(req.target, "blocked");
  await h.plugin.exports.confirmRequest(req.id);
  const blocked = h.files.entries.get("asset-library/tasks/T-1.md");
  assert.match(blocked, /\nstatus: blocked\n/);
  assert.match(blocked, /\nblocked_reason: "客户确认人两周没回"\n/);

  await h.plugin.run("skein.collect.requestTransition", "asset-library/tasks/T-1.md");
  const [out] = await h.plugin.exports.readPending();
  await h.plugin.exports.confirmRequest(out.id);
  const text = h.files.entries.get("asset-library/tasks/T-1.md");
  assert.doesNotMatch(text, /\nblocked_reason: "[^"]+"/);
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

// ---------------------------------------------------------------
// D1e: the card detail, the source chain, the uses and the versions
// ---------------------------------------------------------------

test("detail: a card's content, its sources and what can be done with it", async () => {
  const h = harness();
  await activate(h);
  const detail = await h.plugin.exports.cardDetail(
    "asset-library/assets/A-1.md",
  );
  assert.equal(detail.folder, true);
  assert.equal(detail.card.title, "报价前检查清单");
  assert.equal(detail.card.type, "asset");
  assert.equal(detail.card.status, "draft");
  assert.equal(detail.card.id, "A-1");
  assert.equal(detail.card.revision, 3);
  assert.equal(detail.card.body.trim(), "报价前逐项检查。");
  assert.deepEqual(detail.card.boundary.appliesWhen, ["周期 ≥ 15 天"]);
  assert.deepEqual(detail.card.boundary.failsWhen, ["需求方未定稿"]);
  assert.equal(
    detail.card.boundary.counterexample,
    "10 天项目延期 6 天",
  );
  assert.equal(detail.card.trigger.stageLabel, "triggerBeforeDelivery");
  assert.equal(detail.card.trigger.label, "报价前");
  assert.equal(detail.card.reuseFormLabel, "reuseChecklist");
  assert.equal(detail.card.canRequest, true);
  assert.equal(detail.card.canUse, false);
  assert.equal(detail.sources.length, 1);
  assert.equal(detail.sources[0].id, "T-1");
  assert.equal(detail.sources[0].title, "家电清洗调研");
  assert.equal(detail.sources[0].type, "task");
  assert.equal(detail.citedBy.length, 0);
  assert.equal(detail.usage.total, 0);
  assert.deepEqual(detail.history, []);
});

test("detail: the source chain runs both ways, and a missing id is shown", async () => {
  const h = harness();
  await activate(h);
  const cited = await h.plugin.exports.cardDetail(
    "asset-library/tasks/T-2.md",
  );
  assert.equal(cited.citedBy.length, 1);
  assert.equal(cited.citedBy[0].title, "外部确认是主要风险");
  assert.equal(cited.citedBy[0].type, "judgment");

  h.files.parsed.set("asset-library/assets/A-1.md", {
    ...ASSET_FM,
    source_ids: ["T-1", "GONE-1"],
  });
  const missing = await h.plugin.exports.cardDetail(
    "asset-library/assets/A-1.md",
  );
  assert.equal(missing.sources.length, 2);
  assert.equal(missing.sources[1].missing, true);
  assert.equal(missing.sources[1].id, "GONE-1");
});

test("detail: uses are read from _usage, newest first, and counted apart from verification", async () => {
  const h = harness();
  h.files.entries.set(
    "asset-library/_usage/A-2.jsonl",
    [
      JSON.stringify({
        at: "2026-11-20T10:00:00.000Z",
        context: "报价前那次",
        result: "better",
      }),
      JSON.stringify({
        at: "2026-11-21T10:00:00.000Z",
        context: "复盘时复用",
        result: "same",
        taskId: "T-1",
      }),
      "",
      "not json",
      "[]",
      "{}",
      JSON.stringify({ result: "better" }),
      JSON.stringify({ at: "2026-11-22T10:00:00.000Z", result: "sideways" }),
      JSON.stringify({
        at: "2026-11-19T10:00:00.000Z",
        context: {},
        taskId: { id: "T" },
        result: "better",
      }),
    ].join("\n") + "\n",
  );
  await activate(h);
  const detail = await h.plugin.exports.cardDetail(
    "asset-library/assets/A-2.md",
  );
  assert.equal(detail.usage.total, 4);
  assert.equal(detail.usage.skipped, 4);
  assert.deepEqual(detail.usage.counts, {
    better: 2,
    same: 1,
    worse: 0,
    none: 1,
  });
  // By the use's own time, newest first: the last line appended (an older
  // day, as a backfill writes it) reads last.
  assert.equal(detail.usage.rows[0].at, "2026-11-22T10:00:00.000Z");
  assert.equal(detail.usage.rows[1].at, "2026-11-21T10:00:00.000Z");
  assert.equal(detail.usage.rows[1].context, "复盘时复用");
  assert.equal(detail.usage.rows[1].taskId, "T-1");
  assert.equal(detail.usage.rows[3].at, "2026-11-19T10:00:00.000Z");
  assert.equal(detail.usage.rows[3].context, "");
  assert.equal(detail.usage.rows[3].taskId, "");
  assert.equal(detail.card.useCount, 0);
  assert.equal(detail.card.verifiedCount, 0);
  assert.equal(detail.card.lastUsedAt, "");
});

test("detail: versions are the card's own snapshots, by revision and time", async () => {
  const h = harness();
  const oldA2 = OLD_ASSET_TEXT.replace(
    'title: "旧资产"',
    'title: "旧资产（初版）"',
  ).replace("revision: 1", "revision: 0");
  h.files.entries.set(
    "asset-library/_history/A-2/2026-11-20T10-00-00-000Z.md",
    oldA2,
  );
  h.files.parsed.set("asset-library/_history/A-2/2026-11-20T10-00-00-000Z.md", {
    ...OLD_ASSET_FM,
    title: "旧资产（初版）",
    revision: 0,
  });
  h.files.entries.set(
    "asset-library/_history/A-1/2026-11-21T10-00-00-000Z.md",
    "---\nid: A-1\nrevision: 9\n---\n",
  );
  h.files.parsed.set("asset-library/_history/A-1/2026-11-21T10-00-00-000Z.md", {
    id: "A-1",
    revision: 9,
  });
  await activate(h);
  const detail = await h.plugin.exports.cardDetail(
    "asset-library/assets/A-2.md",
  );
  assert.equal(detail.history.length, 1);
  assert.equal(detail.history[0].revision, 0);
  assert.equal(detail.history[0].title, "旧资产（初版）");
  assert.equal(
    detail.history[0].path,
    "asset-library/_history/A-2/2026-11-20T10-00-00-000Z.md",
  );
});

test("detail: a version diff shows the change since, and another card's version is refused", async () => {
  const h = harness();
  const version = "asset-library/_history/A-2/2026-11-20T10-00-00-000Z.md";
  h.files.entries.set(
    version,
    OLD_ASSET_TEXT.replace('title: "旧资产"', 'title: "旧资产（初版）"').replace(
      "revision: 1",
      "revision: 0",
    ),
  );
  await activate(h);
  const diff = await h.plugin.exports.versionDiff(
    "asset-library/assets/A-2.md",
    version,
  );
  assert.ok(
    diff.ops.some((op) => op.op === "del" && op.text === 'title: "旧资产（初版）"'),
  );
  assert.ok(
    diff.ops.some((op) => op.op === "add" && op.text === 'title: "旧资产"'),
  );
  await assert.rejects(
    () =>
      h.plugin.exports.versionDiff(
        "asset-library/assets/A-2.md",
        "asset-library/assets/A-1.md",
      ),
    (error) => error.code === "PERMISSION_DENIED",
  );
  await assert.rejects(
    () =>
      h.plugin.exports.versionDiff(
        "asset-library/assets/A-2.md",
        "asset-library/_history/A-1/2026-11-21T10-00-00-000Z.md",
      ),
    (error) => error.code === "PERMISSION_DENIED",
  );
});

test("detail: only the card and its own snapshots open", async () => {
  const h = harness();
  await activate(h);
  await h.plugin.exports.openDetailFile(
    "asset-library/assets/A-2.md",
    "asset-library/assets/A-2.md",
  );
  assert.deepEqual(h.opened, ["asset-library/assets/A-2.md"]);
  await assert.rejects(
    () =>
      h.plugin.exports.openDetailFile(
        "asset-library/assets/A-2.md",
        "asset-library/assets/A-1.md",
      ),
    (error) => error.code === "PERMISSION_DENIED",
  );
});

test("detail: a request for the card is shown waiting, with its target", async () => {
  const h = harness({
    picks: ["active", ["T-1"]],
    forms: [{ reason: "证据齐了" }],
  });
  await activate(h);
  await h.plugin.run(
    "skein.collect.requestTransition",
    "asset-library/assets/A-1.md",
  );
  const detail = await h.plugin.exports.cardDetail(
    "asset-library/assets/A-1.md",
  );
  assert.equal(detail.pending.count, 1);
  assert.equal(detail.pending.items[0].targetLabel, "targetActive");
  assert.equal(detail.card.status, "draft");
});

test("detail: a list row opens the detail view on that card", async () => {
  const h = harness();
  await activate(h);
  assert.ok(h.plugin.registered.registerWebview?.has("skein.collect.detail"));
  const provider = h.plugin.registered.registerList.get("skein.collect.assets");
  const items = await provider.items();
  const row = items.find((item) => item.label === "报价前检查清单");
  assert.ok(
    row.actions.some((action) => action.command === "skein.collect.openDetail"),
  );
  await provider.onSelect(row);
  assert.equal(h.opened.at(-1), "skein.collect.detail");
  assert.equal(
    h.openedViews.at(-1).options.state.path,
    "asset-library/assets/A-1.md",
  );
});

test("detail: a version path is the card's own snapshot, relative and one level deep", async () => {
  const h = harness();
  const good = "asset-library/_history/A-1/old.md";
  h.files.entries.set(good, "---\nid: A-1\nrevision: 0\n---\n");
  await activate(h);
  await h.plugin.exports.openDetailFile("asset-library/assets/A-1.md", good);
  assert.ok(h.opened.includes(good));
  assert.ok(
    (await h.plugin.exports.versionDiff("asset-library/assets/A-1.md", good))
      .ops.length > 0,
  );

  const bad = [
    // Another card's folder, a prefix of this one, and a subfolder.
    "asset-library/_history/A-10/other.md",
    "asset-library/_history/A-1-old/other.md",
    "asset-library/_history/A-1/nested/secret.md",
    // A climb, and an absolute path that happens to end in the right text.
    "asset-library/_history/A-1/../A-10/other.md",
    "..\\..\\vault\\asset-library\\_history\\A-1\\old.md",
    "C:\\lib\\asset-library\\_history\\A-1\\old.md",
    "/vault/asset-library/_history/A-1/old.md",
  ];
  for (const path of bad) {
    await assert.rejects(
      () =>
        h.plugin.exports.versionDiff("asset-library/assets/A-1.md", path),
      (error) => error.code === "PERMISSION_DENIED",
    );
    await assert.rejects(
      () =>
        h.plugin.exports.openDetailFile("asset-library/assets/A-1.md", path),
      (error) => error.code === "PERMISSION_DENIED",
    );
  }
});

test("detail: history rows keep the vault-relative path find gave", async () => {
  const h = harness();
  const version = "asset-library/_history/A-2/2026-11-20T10-00-00-000Z.md";
  h.files.entries.set(
    version,
    OLD_ASSET_TEXT.replace('title: "旧资产"', 'title: "旧资产（初版）"'),
  );
  h.files.parsed.set(version, { ...OLD_ASSET_FM, title: "旧资产（初版）" });
  const findAll = h.files.find;
  h.files.find = async () => {
    const all = await findAll();
    return all.map((file) =>
      file.path === version ? { path: `C:/lib/${version}`, rel: version } : file,
    );
  };
  await activate(h);
  const detail = await h.plugin.exports.cardDetail(
    "asset-library/assets/A-2.md",
  );
  assert.equal(detail.history.length, 1);
  assert.equal(detail.history[0].path, version);
  const diff = await h.plugin.exports.versionDiff(
    "asset-library/assets/A-2.md",
    version,
  );
  assert.ok(
    diff.ops.some((op) => op.op === "del" && op.text === 'title: "旧资产（初版）"'),
  );
});

test("detail: a newly opened page uses its own card, not the last pin", async () => {
  const h = harness();
  await activate(h);
  const provider = h.plugin.registered.registerWebview.get(
    "skein.collect.detail",
  );
  const first = fakeDetailView();
  await provider.resolve(first.view, {
    state: { path: "asset-library/assets/A-1.md" },
  });
  first.send({ type: "ready" });
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(first.messages.at(-1).state.card.id, "A-1");
  // The page says which card it shows; closing it must not keep that card
  // for the next tab, which was opened on another one.
  first.send({ type: "pin", path: "asset-library/assets/A-1.md" });
  await new Promise((resolve) => setTimeout(resolve, 20));
  first.dispose();

  const second = fakeDetailView();
  await provider.resolve(second.view, {
    state: { path: "asset-library/assets/A-2.md" },
  });
  second.send({ type: "ready" });
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(second.messages.at(-1).state.card.id, "A-2");
});

test("detail: one tab's source navigation leaves another tab alone", async () => {
  const h = harness();
  await activate(h);
  const provider = h.plugin.registered.registerWebview.get(
    "skein.collect.detail",
  );
  const first = fakeDetailView();
  await provider.resolve(first.view, {
    state: { path: "asset-library/assets/A-1.md" },
  });
  first.send({ type: "ready" });
  await new Promise((resolve) => setTimeout(resolve, 50));
  const second = fakeDetailView();
  await provider.resolve(second.view, {
    state: { path: "asset-library/assets/A-2.md" },
  });
  second.send({ type: "ready" });
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(second.messages.at(-1).state.card.id, "A-2");

  first.send({ type: "show", path: "asset-library/judgments/J-1.md" });
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(first.messages.at(-1).state.card.id, "J-1");
  second.send({ type: "refresh" });
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(second.messages.at(-1).state.card.id, "A-2");
});

test("detail: a card asked for with no page wins over the tab's old state", async () => {
  const h = harness();
  await activate(h);
  const provider = h.plugin.registered.registerWebview.get(
    "skein.collect.detail",
  );
  // The tab is closed, so the list's click opens the view; the host may
  // hand the remade frame the tab's old saved state instead.
  await h.plugin.exports.openDetail("asset-library/assets/A-1.md");
  const view = fakeDetailView();
  await provider.resolve(view.view, {
    state: { path: "asset-library/assets/A-2.md" },
  });
  view.send({ type: "ready" });
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(view.messages.at(-1).state.card.id, "A-1");
});

// ---------------------------------------------------------------
// D1f: the monthly review, its record and the backfill
// ---------------------------------------------------------------

test("review: the page gets the report, the record is written, a use is backfilled", async (t) => {
  // The fixtures are written for November 2026; pin the clock so the month
  // the review reports does not follow the calendar.
  const realNow = Date.now;
  Date.now = () => Date.parse("2026-11-20T02:00:00Z");
  t.after(() => { Date.now = realNow; });
  const h = harness({
    forms: [
      { at: "2026-11-10", context: "手动复用", result: "better" },
      { reason: "never used" },
    ],
    confirmed: [true],
  });
  // A 60-day-old asset no review found used, and two months naming it.
  h.files.entries.set(
    "asset-library/assets/A-9.md",
    [
      "---",
      'id: "A-9"',
      'title: "旧清单"',
      "type: asset",
      "status: active",
      "created_at: 2026-09-01T09:00:00+08:00",
      "revision: 1",
      "use_count: 0",
      "---",
      "",
      "body",
      "",
    ].join("\n"),
  );
  h.files.parsed.set("asset-library/assets/A-9.md", {
    id: "A-9",
    title: "旧清单",
    type: "asset",
    status: "active",
    created_at: "2026-09-01T09:00:00+08:00",
    revision: 1,
    use_count: 0,
  });
  h.files.entries.set(
    "asset-library/_reviews/2026-10.md",
    "---\ntype: review\nmonth: 2026-10\nunused:\n  - \"A-9\"\n---\n",
  );
  h.files.parsed.set("asset-library/_reviews/2026-10.md", {
    month: "2026-10",
    unused: ["A-9"],
  });
  h.files.entries.set(
    "asset-library/_reviews/2026-09.md",
    "---\ntype: review\nmonth: 2026-09\nunused:\n  - \"A-9\"\n---\n",
  );
  h.files.parsed.set("asset-library/_reviews/2026-09.md", {
    month: "2026-09",
    unused: ["A-9"],
  });
  await activate(h);

  const provider = h.plugin.registered.registerWebview.get(
    "skein.collect.review",
  );
  assert.ok(provider, "the review view is registered");
  const page = fakeDetailView();
  await provider.resolve(page.view);
  page.send({ type: "ready" });
  await new Promise((resolve) => setTimeout(resolve, 80));
  const report = page.messages.find((m) => m.type === "review");
  assert.ok(report, "a report arrives");
  assert.equal(report.state.month, "2026-11");
  assert.equal(report.state.done, false);
  const stale = report.state.stale.find((row) => row.id === "A-9");
  assert.ok(stale, "the stale asset is listed");
  assert.equal(stale.cycles, 2);
  assert.ok(report.state.unused.some((row) => row.id === "A-9"));

  // A use done outside the tools, recorded later: counters move, the
  // usage line keeps the day it happened, and the review remembers it.
  page.send({ type: "backfill", path: "asset-library/assets/A-9.md" });
  await new Promise((resolve) => setTimeout(resolve, 80));
  const card = h.files.entries.get("asset-library/assets/A-9.md");
  assert.match(card, /\nuse_count: 1\n/);
  assert.match(card, /\nlast_used_at: 2026-11-10T12:00:00\+08:00\n/);
  const usage = h.files.entries.get("asset-library/_usage/A-9.jsonl");
  assert.match(usage, /"at":"2026-11-10T12:00:00\+08:00"/);
  assert.match(usage, /"context":"手动复用"/);
  assert.match(usage, /"result":"better"/);

  // The card it would deprecate: the review asks for `deprecated` alone,
  // and the record gets the ask the host actually made.
  page.send({ type: "deprecate", path: "asset-library/assets/A-9.md" });
  await new Promise((resolve) => setTimeout(resolve, 80));

  // Completing the month writes the record, decisions and answers alike.
  page.send({
    type: "complete",
    answers: {
      judgment: "无",
      unused: "A-9",
      fields: "variance",
    },
  });
  await new Promise((resolve) => setTimeout(resolve, 80));
  const record = h.files.entries.get("asset-library/_reviews/2026-11.md");
  assert.ok(record, "the month's record is written");
  assert.match(record, /\nmonth: 2026-11\n/);
  // The backfill made it used: no stale asset is left to list.
  assert.match(record, /\nunused:\n  \[\]\n/);
  assert.match(record, /\n  - "A-9: backfill"\n/);
  assert.match(record, /\n  - "A-9: deprecate requested"\n/);
  assert.match(record, /\nA-9\n/);
  assert.match(record, /\njudgment_answer: "无"\n/);

  // The month opened again keeps its answers, and a completion that names
  // none changes neither. (The fixture parses a written file by hand.)
  h.files.parsed.set("asset-library/_reviews/2026-11.md", {
    type: "review",
    month: "2026-11",
    at: "2026-11-23T21:00:00+08:00",
    judgment_answer: "无",
    unused_answer: "A-9",
    field_answer: "variance",
    unused: [],
  });
  page.send({ type: "refresh" });
  await new Promise((resolve) => setTimeout(resolve, 80));
  const again = page.messages.filter((m) => m.type === "review").at(-1);
  assert.equal(again.state.done, true);
  assert.deepEqual(again.state.answers, {
    judgment: "无",
    unused: "A-9",
    fields: "variance",
  });
  page.send({
    type: "complete",
    answers: { judgment: "", unused: "", fields: "" },
  });
  await new Promise((resolve) => setTimeout(resolve, 80));
  const kept = h.files.entries.get("asset-library/_reviews/2026-11.md");
  assert.match(kept, /\njudgment_answer: "无"\n/);
  assert.match(kept, /\nunused_answer: "A-9"\n/);
  assert.match(kept, /\nfield_answer: "variance"\n/);
});

test("assets status item: a phone's Today gets the library line and its page command", async () => {
  const h = harness({ platform: "ios" });
  await activate(h);
  // The line is set while starting, not only when the list first opens:
  // Today needs it before the page has been visited.
  await new Promise((resolve) => setTimeout(resolve, 20));
  const atStartup = h.statusItems.filter((s) => s.id === "assets").at(-1);
  assert.ok(atStartup, "the assets line is set at startup on a phone");
  assert.equal(atStartup.item.command, "skein.collect.assets");
  assert.match(atStartup.item.text, /assetCount\|/);

  const list = h.plugin.registered.registerList.get("skein.collect.assets");
  const items = await list.items();
  assert.ok(items.length > 0, "the fixture's cards are listed");

  // The line's command opens the list page: the host decides where.
  await h.plugin.run("skein.collect.assets");
  assert.deepEqual(h.shownTabs, ["skein.collect.assets"]);
});

test("assets status item: a desktop keeps it out of the status area", async () => {
  const h = harness({ platform: "macos" });
  await activate(h);
  const list = h.plugin.registered.registerList.get("skein.collect.assets");
  await list.items();
  assert.equal(
    h.statusItems.filter((s) => s.id === "assets").length,
    0,
    "a desktop's bar is unchanged",
  );
});
