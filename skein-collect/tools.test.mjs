// D1c's read-only tools against the toolchain's stand-in Textus: the
// search/read/resolve trio, their envelopes, limits and the manifest the
// host offers to the model.
import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { loadPlugin } from "../../textus-plugins/packages/textus-plugin/test.mjs";

const DIR = fileURLToPath(new URL(".", import.meta.url));

const cardText = (fm, body) =>
  [
    "---",
    ...Object.entries(fm).flatMap(([key, value]) => {
      if (Array.isArray(value)) return [`${key}:`, ...value.map((v) => `  - ${JSON.stringify(v)}`)];
      if (value && typeof value === "object")
        return [`${key}:`, ...Object.entries(value).flatMap(([k, v]) =>
          Array.isArray(v) ? [`  ${k}:`, ...v.map((x) => `    - ${JSON.stringify(x)}`)] : [`  ${k}: ${JSON.stringify(v)}`],
        )];
      return [`${key}: ${JSON.stringify(value)}`];
    }),
    "---",
    "",
    body,
    "",
  ].join("\n");

const ASSET = {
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
    last_used_at: "2026-11-20T09:00:00+08:00",
    use_count: 2,
  },
  body: "报价前逐项检查。",
};
const TASK = {
  path: "asset-library/tasks/T-1.md",
  rel: "asset-library/tasks/T-1.md",
  fm: {
    id: "T-1",
    title: "家电清洗调研",
    type: "task",
    status: "active",
    revision: 2,
    updated_at: "2026-11-11T09:00:00+08:00",
    source_ids: [],
    expected_outcome: "2 周内交付",
  },
  body: "调研正文。",
};
const JUDGMENT = {
  path: "asset-library/judgments/J-1.md",
  rel: "asset-library/judgments/J-1.md",
  fm: {
    id: "J-1",
    title: "外部确认是主要风险",
    type: "judgment",
    status: "draft",
    revision: 1,
    updated_at: "2026-11-12T09:00:00+08:00",
    source_ids: ["T-1"],
  },
  body: "判断正文。",
};
const ARCHIVED = {
  path: "asset-library/assets/A-2.md",
  rel: "asset-library/assets/A-2.md",
  fm: {
    id: "A-2",
    title: "旧资产",
    type: "asset",
    status: "archived",
    revision: 4,
    updated_at: "2026-10-01T09:00:00+08:00",
    source_ids: [],
    trigger: { stage: "before_delivery", label: "旧" },
    reuse_form: "doc",
  },
  body: "旧正文。",
};
const DRAFT = {
  path: "asset-library/assets/A-3.md",
  rel: "asset-library/assets/A-3.md",
  fm: {
    id: "A-3",
    title: "没有触发阶段的草稿",
    type: "asset",
    status: "draft",
    revision: 1,
    source_ids: ["T-1"],
    reuse_form: "doc",
  },
  body: "草稿。",
};
// Active but without a trigger: it must still stay out of trigger matches.
const UNTRIGGERED = {
  path: "asset-library/assets/A-4.md",
  rel: "asset-library/assets/A-4.md",
  fm: {
    id: "A-4",
    title: "没有触发阶段的资产",
    type: "asset",
    status: "active",
    revision: 1,
    source_ids: [],
    boundary: { applies_when: ["需要时"], fails_when: ["没有需求"] },
    reuse_form: "doc",
  },
  body: "没有触发阶段。",
};

const CARDS = [ASSET, TASK, JUDGMENT, ARCHIVED, DRAFT, UNTRIGGERED];
const FILES = new Map(CARDS.map((card) => [card.path, cardText(card.fm, card.body)]));
const FMS = new Map(CARDS.map((card) => [card.path, card.fm]));
const HISTORY = [{
  path: "asset-library/_history/A-1/2026-11-09T09-00-00-000Z.md",
  rel: "asset-library/_history/A-1/2026-11-09T09-00-00-000Z.md",
  fm: { revision: 2, updated_at: "2026-11-09T09:00:00+08:00", created_by: "user" },
}];

function api(overrides = {}) {
  return {
    l10n: { t: (key, ...args) => [key, ...args].join("|") },
    files: {
      root: async () => "C:/vault",
      find: async (pattern) =>
        pattern.includes("_history")
          ? HISTORY.map(({ path, rel }) => ({ path, rel }))
          : CARDS.map(({ path, rel }) => ({ path, rel })),
      frontmatter: {
        get: async (path) => FMS.get(path) ?? HISTORY.find((h) => h.path === path)?.fm ?? {},
      },
      readText: async (path) => FILES.get(path) ?? "",
    },
    ...overrides,
  };
}

async function pluginWith(overrides) {
  const plugin = loadPlugin(DIR, api(overrides));
  await plugin.activate();
  return plugin;
}

test("manifest: the seven tools, ai.tools, tools.js loaded", async () => {
  const plugin = await pluginWith();
  const tools = [
    "create_draft",
    "propose_patch",
    "read_note",
    "record_use",
    "request_confirm",
    "resolve_assets_for_trigger",
    "search_notes",
  ];
  assert.deepEqual(
    plugin.manifest.contributes.aiTools.map((tool) => tool.name).sort(),
    tools,
  );
  assert.ok(plugin.manifest.permissions.includes("ai.tools"));
  assert.ok(plugin.manifest.main.includes("tools.js"));
  assert.deepEqual(
    [...(plugin.registered.registerTool?.keys() ?? [])].sort(),
    tools,
  );
});

test("search_notes: title/body/tags, snippet and no archived by default", async () => {
  const plugin = await pluginWith();
  const result = await plugin.callTool("search_notes", { query: "报价" });
  assert.equal(result.ok, true);
  assert.equal(result.data.total, 1);
  assert.equal(result.data.items[0].id, "A-1");
  assert.match(result.data.items[0].snippet, /报价前逐项检查/);
  assert.deepEqual(result.data.items[0].matchedFields, ["title", "body", "tags"]);
});

test("search_notes: an explicit archived status brings the archived card back", async () => {
  const plugin = await pluginWith();
  const result = await plugin.callTool("search_notes", {
    query: "旧",
    statuses: ["archived"],
  });
  assert.equal(result.ok, true);
  assert.deepEqual(result.data.items.map((item) => item.id), ["A-2"]);
});

test("search_notes: a query with no match is an empty list, not a guess", async () => {
  const plugin = await pluginWith();
  const result = await plugin.callTool("search_notes", { query: "不存在的词" });
  assert.equal(result.ok, true);
  assert.deepEqual(result.data.items, []);
  assert.equal(result.data.total, 0);
});

test("read_note: the full card, evidence, outbound and inbound", async () => {
  const plugin = await pluginWith();
  const result = await plugin.callTool("read_note", { id: "T-1" });
  assert.equal(result.ok, true);
  assert.equal(result.data.card.body.trim(), "调研正文。");
  assert.equal(result.data.card.expectedOutcome, "2 周内交付");
  assert.deepEqual(result.data.inbound.map((item) => item.id).sort(), [
    "A-1",
    "A-3",
    "J-1",
  ]);
});

test("read_note: a missing card is NOT_FOUND, not an empty card", async () => {
  const plugin = await pluginWith();
  const result = await plugin.callTool("read_note", { id: "missing" });
  assert.equal(result.ok, false);
  assert.equal(result.error.code, "NOT_FOUND");
});

test("read_note: an id that climbs out of the library is PERMISSION_DENIED", async () => {
  const plugin = await pluginWith();
  const result = await plugin.callTool("read_note", { id: "../../outside" });
  assert.equal(result.ok, false);
  assert.equal(result.error.code, "PERMISSION_DENIED");
});

test("read_note: history is returned only when asked for", async () => {
  const plugin = await pluginWith();
  const plain = await plugin.callTool("read_note", { id: "A-1" });
  assert.equal(plain.data.history, undefined);
  const withHistory = await plugin.callTool("read_note", {
    id: "A-1",
    includeHistory: true,
  });
  assert.equal(withHistory.ok, true);
  assert.equal(withHistory.data.history.length, 1);
  assert.equal(withHistory.data.history[0].revision, 2);
});

test("resolve_assets_for_trigger: active assets with the stage only", async () => {
  const plugin = await pluginWith();
  const result = await plugin.callTool("resolve_assets_for_trigger", {
    stage: "before_delivery",
  });
  assert.equal(result.ok, true);
  assert.deepEqual(result.data.items.map((item) => item.id), ["A-1"]);
  assert.deepEqual(result.data.items[0].boundarySummary.failsWhen, ["需求方未定稿"]);
});

test("resolve_assets_for_trigger: an active asset without a trigger is left out", async () => {
  const plugin = await pluginWith();
  const result = await plugin.callTool("resolve_assets_for_trigger", {
    stage: "before_delivery",
  });
  assert.equal(result.ok, true);
  assert.deepEqual(result.data.items.map((item) => item.id), ["A-1"]);
});

test("resolve_assets_for_trigger: a task type puts the matching asset first", async () => {
  const plugin = await pluginWith();
  const result = await plugin.callTool("resolve_assets_for_trigger", {
    stage: "before_delivery",
    taskType: "报价",
  });
  assert.equal(result.ok, true);
  assert.equal(result.data.items[0].id, "A-1");
});

test("validation: a query over 200 characters and an unknown stage fail", async () => {
  const plugin = await pluginWith();
  const long = await plugin.callTool("search_notes", { query: "x".repeat(201) });
  assert.equal(long.ok, false);
  assert.equal(long.error.code, "VALIDATION_FAILED");
  const stage = await plugin.callTool("resolve_assets_for_trigger", {
    stage: "whenever",
  });
  assert.equal(stage.ok, false);
  assert.equal(stage.error.code, "VALIDATION_FAILED");
});

test("no folder: the tools answer STORAGE_UNAVAILABLE", async () => {
  const plugin = await pluginWith({
    files: {
      root: async () => null,
      find: async () => [],
      frontmatter: { get: async () => ({}) },
      readText: async () => "",
    },
  });
  const result = await plugin.callTool("search_notes", { query: "x" });
  assert.equal(result.ok, false);
  assert.equal(result.error.code, "STORAGE_UNAVAILABLE");
  assert.equal(result.error.retryable, true);
});

test("rate limit: the 31st search in a minute is RATE_LIMITED", async () => {
  const plugin = await pluginWith();
  let result;
  for (let i = 0; i < 31; i += 1)
    result = await plugin.callTool("search_notes", { query: "报价" });
  assert.equal(result.ok, false);
  assert.equal(result.error.code, "RATE_LIMITED");
  assert.equal(result.error.retryable, true);
});
