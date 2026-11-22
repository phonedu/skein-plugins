// D1c's write tools: drafts, proposals, pending transitions and use
// counts, against the stand-in Textus. Every write is either a draft file
// or the existing pending/usage stores; no status is changed here.
import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { loadPlugin } from "../../textus-plugins/packages/textus-plugin/test.mjs";

const DIR = fileURLToPath(new URL(".", import.meta.url));

const cardText = (fm, body) =>
  [
    "---",
    ...Object.entries(fm).flatMap(([key, value]) => {
      if (Array.isArray(value))
        return [`${key}:`, ...value.map((v) => `  - ${JSON.stringify(v)}`)];
      if (value && typeof value === "object")
        return [
          `${key}:`,
          ...Object.entries(value).flatMap(([k, v]) =>
            Array.isArray(v)
              ? [`  ${k}:`, ...v.map((x) => `    - ${JSON.stringify(x)}`)]
              : [`  ${k}: ${JSON.stringify(v)}`],
          ),
        ];
      return [`${key}: ${JSON.stringify(value)}`];
    }),
    "---",
    "",
    body,
    "",
  ].join("\n");

const A1 = {
  path: "asset-library/assets/A-1.md",
  rel: "asset-library/assets/A-1.md",
  fm: {
    id: "A-1",
    title: "报价前检查清单",
    type: "asset",
    status: "active",
    revision: 3,
    updated_at: "2026-11-10T09:00:00+08:00",
    source_ids: ["T-1"],
    tags: ["type:报价"],
    trigger: { stage: "before_delivery", label: "报价前" },
    boundary: { applies_when: ["周期 ≥ 15 天"], fails_when: ["需求方未定稿"] },
    reuse_form: "checklist",
    use_count: 2,
  },
  body: "报价前逐项检查。",
};
const A3 = {
  path: "asset-library/assets/A-3.md",
  rel: "asset-library/assets/A-3.md",
  fm: {
    id: "A-3",
    title: "未激活的资产",
    type: "asset",
    status: "draft",
    revision: 1,
    source_ids: ["T-1"],
    trigger: { stage: "on_demand", label: "需要时" },
    boundary: {
      applies_when: ["需要时"],
      fails_when: ["没有需求"],
      counterexample: "没有需求时强行使用，反而多一步",
    },
    reuse_form: "doc",
  },
  body: "草稿。",
};
const T1 = {
  path: "asset-library/tasks/T-1.md",
  rel: "asset-library/tasks/T-1.md",
  fm: {
    id: "T-1",
    title: "家电清洗调研",
    type: "task",
    status: "active",
    revision: 2,
    source_ids: [],
  },
  body: "调研正文。",
};
const CARDS = [A1, A3, T1];

function harness() {
  const files = new Map(CARDS.map((card) => [card.path, cardText(card.fm, card.body)]));
  const api = {
    l10n: { t: (key, ...args) => [key, ...args].join("|") },
    files: {
      root: async () => "C:/vault",
      find: async () => CARDS.map(({ path, rel }) => ({ path, rel })),
      frontmatter: { get: async (path) => CARDS.find((card) => card.path === path)?.fm ?? {} },
      readText: async (path) => files.get(path) ?? "",
      stat: async (path) => (files.has(path) ? {} : null),
      create: async (path, textValue) => void files.set(path, textValue),
      writeText: async (path, textValue) => void files.set(path, textValue),
      process: async (path, change) => {
        const before = files.get(path);
        const after = await change(before);
        files.set(path, after);
      },
    },
  };
  return { api, files };
}

async function pluginWith() {
  const harnessed = harness();
  const plugin = loadPlugin(DIR, harnessed.api);
  const ctx = await plugin.activate();
  return { ...harnessed, plugin, ctx };
}

test("create_draft: a task lands in the library inbox with its type and body", async () => {
  const { plugin, files, ctx } = await pluginWith();
  const result = await plugin.callTool("create_draft", {
    type: "task",
    title: "新的调研任务",
    body: "本周确认需求。",
    sourceIds: [],
    requestId: "req-create-1",
    rationale: "用户要一个可跟踪的交付",
  });
  assert.equal(result.ok, true);
  assert.match(result.data.id, /^T-\d{8}-[0-9a-f]{4}$/);
  assert.equal(result.data.path, `inbox/${result.data.id}.md`);
  const text = files.get(`asset-library/${result.data.path}`);
  assert.match(text, /\ntype: task\n/);
  assert.match(text, /\nstatus: inbox\n/);
  assert.match(text, /\n本周确认需求。\n/);
  assert.match(
    await ctx.storage.project.readText("audit.jsonl"),
    /"kind":"create".*"rationale":"用户要一个可跟踪的交付"/,
  );
});

test("create_draft: a judgment without a source is rejected", async () => {
  const { plugin, files } = await pluginWith();
  const result = await plugin.callTool("create_draft", {
    type: "judgment",
    title: "一个判断",
    body: "证据不足。",
    sourceIds: [],
    requestId: "req-create-2",
  });
  assert.equal(result.ok, false);
  assert.equal(result.error.code, "VALIDATION_FAILED");
  assert.equal(files.size, CARDS.length);
});

test("create_draft: the same requestId returns the same card", async () => {
  const { plugin, files } = await pluginWith();
  const args = {
    type: "task",
    title: "只建一次",
    body: "正文",
    sourceIds: [],
    requestId: "req-create-3",
  };
  const first = await plugin.callTool("create_draft", args);
  const second = await plugin.callTool("create_draft", args);
  assert.equal(first.ok, true);
  assert.equal(second.data.id, first.data.id);
  assert.equal(
    [...files.keys()].filter((path) => path.startsWith("asset-library/inbox/")).length,
    1,
  );
});

test("create_draft: a task with only an expected outcome is allowed", async () => {
  const { plugin, files } = await pluginWith();
  const result = await plugin.callTool("create_draft", {
    type: "task",
    title: "只写预期结果",
    body: "",
    sourceIds: [],
    expectedOutcome: "两周内交付",
    requestId: "req-create-expected",
  });
  assert.equal(result.ok, true);
  assert.equal(result.data.status, "inbox");
  assert.match(
    files.get(`asset-library/${result.data.path}`),
    /\nexpected_outcome: "两周内交付"\n/,
  );
});

test("create_draft: no argument can make an active card", async () => {
  const { plugin } = await pluginWith();
  const result = await plugin.callTool("create_draft", {
    type: "task",
    title: "想直接激活",
    body: "",
    sourceIds: [],
    status: "active",
    requestId: "req-create-active",
  });
  assert.equal(result.ok, true);
  assert.equal(result.data.status, "inbox");
});

test("create_draft: a source id that climbs out is PERMISSION_DENIED", async () => {
  const { plugin, files } = await pluginWith();
  const result = await plugin.callTool("create_draft", {
    type: "judgment",
    title: "越界的来源",
    body: "",
    sourceIds: ["../T-1"],
    requestId: "req-create-outside",
  });
  assert.equal(result.ok, false);
  assert.equal(result.error.code, "PERMISSION_DENIED");
  assert.equal(files.size, CARDS.length);
});

test("propose_patch: a diff in the queue, no file touched", async () => {
  const { plugin, files } = await pluginWith();
  const before = files.get(A1.path);
  const result = await plugin.callTool("propose_patch", {
    id: "A-1",
    expectedRevision: 3,
    patches: [{ field: "title", after: "报价前检查清单（新版）" }],
    rationale: "标题更准确",
    requestId: "req-patch-1",
  });
  assert.equal(result.ok, true);
  assert.equal(result.data.proposalId, result.data.requestId);
  assert.match(result.data.diff, /\+title: "报价前检查清单（新版）"/);
  assert.equal(files.get(A1.path), before);
  const pending = await plugin.exports.readPending();
  assert.equal(pending.length, 1);
  assert.equal(pending[0].kind, "patch");
  assert.equal(pending[0].cardId, "A-1");
});

test("propose_patch: a stale revision is REVISION_CONFLICT, no proposal", async () => {
  const { plugin } = await pluginWith();
  const result = await plugin.callTool("propose_patch", {
    id: "A-1",
    expectedRevision: 2,
    patches: [{ field: "title", after: "x" }],
    rationale: "x",
    requestId: "req-patch-2",
  });
  assert.equal(result.ok, false);
  assert.equal(result.error.code, "REVISION_CONFLICT");
  assert.deepEqual(await plugin.exports.readPending(), []);
});

test("propose_patch: a status field is refused, no proposal", async () => {
  const { plugin } = await pluginWith();
  const result = await plugin.callTool("propose_patch", {
    id: "A-1",
    expectedRevision: 3,
    patches: [{ field: "status", after: "archived" }],
    rationale: "想直接归档",
    requestId: "req-patch-status",
  });
  assert.equal(result.ok, false);
  assert.equal(result.error.code, "VALIDATION_FAILED");
  assert.deepEqual(await plugin.exports.readPending(), []);
});

test("propose_patch: boundary children diff by field, not as a block", async () => {
  const { plugin } = await pluginWith();
  const result = await plugin.callTool("propose_patch", {
    id: "A-1",
    expectedRevision: 3,
    patches: [
      { field: "boundary_applies", after: ["周期 ≥ 20 天"] },
      { field: "boundary_counterexample", after: "15 天项目延期 3 天" },
    ],
    rationale: "边界更准确",
    requestId: "req-patch-boundary",
  });
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.match(result.data.diff, /-    - "周期 ≥ 15 天"/);
  assert.match(result.data.diff, /\+    - "周期 ≥ 20 天"/);
  assert.match(result.data.diff, /\+  counterexample: "15 天项目延期 3 天"/);
  assert.match(result.data.diff, /^\s{3}fails_when:$/m);
  assert.match(result.data.diff, /^\s{5}- "需求方未定稿"$/m);
  assert.doesNotMatch(result.data.diff, /^-boundary:/m);
});

test("propose_patch: an id that climbs out is PERMISSION_DENIED", async () => {
  const { plugin } = await pluginWith();
  const result = await plugin.callTool("propose_patch", {
    id: "../../A-1",
    expectedRevision: 3,
    patches: [{ field: "title", after: "x" }],
    rationale: "x",
    requestId: "req-patch-outside",
  });
  assert.equal(result.ok, false);
  assert.equal(result.error.code, "PERMISSION_DENIED");
});

test("request_confirm: pending only, the card keeps its status", async () => {
  const { plugin, files } = await pluginWith();
  const result = await plugin.callTool("request_confirm", {
    id: "A-3",
    expectedRevision: 1,
    target: "active",
    reason: "证据齐了",
    evidenceIds: ["T-1"],
    requestId: "req-confirm-1",
  });
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.data.status, "pending");
  assert.equal(result.data.target, "active");
  const pending = await plugin.exports.readPending();
  assert.equal(pending.length, 1);
  assert.equal(pending[0].target, "active");
  assert.match(files.get(A3.path), /\nstatus: "?draft"?\n/);
});

test("request_confirm: a target the state machine does not allow is refused", async () => {
  const { plugin } = await pluginWith();
  const result = await plugin.callTool("request_confirm", {
    id: "A-3",
    expectedRevision: 1,
    target: "done",
    reason: "x",
    evidenceIds: ["T-1"],
    requestId: "req-confirm-2",
  });
  assert.equal(result.ok, false);
  assert.equal(result.error.code, "INVALID_STATE");
});

test("record_use: counters move, verified_count stays, retries do not double count", async () => {
  const { plugin, files, ctx } = await pluginWith();
  const args = {
    assetId: "A-1",
    context: "报价交付",
    result: "better",
    requestId: "req-use-1",
  };
  const first = await plugin.callTool("record_use", args);
  assert.equal(first.ok, true);
  assert.equal(first.data.useCount, 3);
  assert.equal(first.data.verifiedCount, 0);
  assert.match(files.get(A1.path), /\nuse_count: 3\n/);
  assert.match(files.get(A1.path), /\nlast_used_at: /);
  const second = await plugin.callTool("record_use", args);
  assert.equal(second.data.useCount, 3);
  assert.equal((await plugin.exports.readPending()).length, 0);
  assert.match(
    await ctx.storage.project.readText("audit.jsonl"),
    /"kind":"use".*"cardId":"A-1"/,
  );
  assert.match(files.get("asset-library/_usage/A-1.jsonl"), /"context":"报价交付"/);
});

test("record_use: a draft asset is INVALID_STATE", async () => {
  const { plugin } = await pluginWith();
  const result = await plugin.callTool("record_use", {
    assetId: "A-3",
    requestId: "req-use-2",
  });
  assert.equal(result.ok, false);
  assert.equal(result.error.code, "INVALID_STATE");
});

test("write tools require a requestId", async () => {
  const { plugin } = await pluginWith();
  const result = await plugin.callTool("record_use", { assetId: "A-1" });
  assert.equal(result.ok, false);
  assert.equal(result.error.code, "VALIDATION_FAILED");
});
