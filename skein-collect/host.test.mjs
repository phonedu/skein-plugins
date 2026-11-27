// Unit tests for skein.collect, against the toolchain's stand-in Textus
// (packages/textus-plugin/test.mjs in the textus-plugins checkout, which
// E0 clones to C:/Project/textus-plugins).
import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { loadPlugin } from "../../textus-plugins/packages/textus-plugin/test.mjs";

const DIR = fileURLToPath(new URL(".", import.meta.url));

const NOON = Date.UTC(2026, 10, 17, 4, 5, 6); // 2026-11-17, picked fixed

test("makeId: N- prefix, the day stamp, 4 hex from rand", () => {
  const { makeId } = loadPlugin(DIR).exports;
  const now = Date.UTC(2026, 10, 17, 15, 0, 0);
  assert.equal(makeId(now, () => "0a1b"), "N-20261117-0a1b");
});

test("noteText: shared front matter minus type, raw text as the body", () => {
  const { noteText, makeId } = loadPlugin(DIR).exports;
  const now = Date.UTC(2026, 10, 17, 15, 0, 0);
  const id = makeId(now, () => "0a1b");
  const text = noteText('他说："先收集，再整理"', id, now);
  assert.match(text, /^---\n/);
  assert.match(text, /id: N-20261117-0a1b\n/);
  assert.match(text, /title: "他说：\\"先收集，再整理\\""\n/);
  assert.match(text, /status: inbox\n/);
  assert.match(text, /revision: 1\n/);
  assert.match(text, /created_by: skein\.collect\n/);
  assert.match(text, /source_ids: \[\]\n/);
  assert.doesNotMatch(text, /^type:/m);
  assert.match(text, /created_at: 2026-11-17T\d{2}:\d{2}:00[+-]\d{2}:\d{2}\n/);
  assert.match(text, /\n他说："先收集，再整理"\n$/);
});

test("capture: trims the field and lands the note in the library's inbox", async () => {
  const created = [];
  const notices = [];
  const opened = [];
  const plugin = loadPlugin(DIR, {
    l10n: { t: (key, ...args) => [key, ...args].join("|") },
    files: {
      root: async () => "C:/lib",
      stat: async () => null,
      create: async (path, text) => void created.push([path, text]),
    },
    ui: {
      form: async () => ({ text: "  买一台除湿机  " }),
      notice: async (text) => void notices.push(text),
    },
    layout: { open: async (path) => void opened.push(path) },
  });
  await plugin.activate();
  await plugin.run("skein.collect.capture");
  assert.equal(created.length, 1);
  const [path, text] = created[0];
  // Ruling 60: a capture is a card of the loop - the same folder a
  // create_draft task lands in, not a folder of its own.
  assert.match(path, /^asset-library\/inbox\/N-\d{8}-[0-9a-f]{4}\.md$/);
  assert.match(text, /title: "买一台除湿机"/);
  assert.match(text, /\n买一台除湿机\n$/);
  assert.equal(notices.length, 1);
  assert.deepEqual(opened, ["C:/lib/" + path]);
});

test("capture: an occupied id is skipped, the next one is used", async () => {
  const created = [];
  const statPaths = [];
  const plugin = loadPlugin(DIR, {
    l10n: { t: (key, ...args) => [key, ...args].join("|") },
    files: {
      root: async () => "C:/lib",
      stat: async (path) => {
        statPaths.push(path);
        return statPaths.length === 1 ? {} : null; // first id taken
      },
      create: async (path) => void created.push(path),
    },
    ui: { form: async () => ({ text: "x" }) },
  });
  await plugin.activate();
  await plugin.run("skein.collect.capture");
  assert.equal(statPaths.length, 2);
  assert.notEqual(statPaths[0], statPaths[1]);
  assert.equal(created[0], statPaths[1]);
});

test("capture: cancelled or empty form writes nothing", async () => {
  let created = 0;
  const messages = [];
  const plugin = loadPlugin(DIR, {
    l10n: { t: (key, ...args) => [key, ...args].join("|") },
    files: {
      root: async () => "C:/lib",
      stat: async () => null,
      create: async () => void (created += 1),
    },
    ui: {
      form: async () => null,
      message: async (text) => void messages.push(text),
    },
  });
  await plugin.activate();
  await plugin.run("skein.collect.capture");
  assert.equal(created, 0);
  assert.deepEqual(messages, []); // cancelled: not even a message
  const empty = loadPlugin(DIR, {
    l10n: { t: (key, ...args) => [key, ...args].join("|") },
    files: { root: async () => "C:/lib", stat: async () => null, create: async () => void (created += 1) },
    ui: { form: async () => ({ text: "   " }), message: async (text) => void messages.push(text) },
  });
  await empty.activate();
  await empty.run("skein.collect.capture");
  assert.equal(created, 0);
  assert.deepEqual(messages, ["empty"]);
});

test("capture: a refusing backend (no folder open) reports failure, writes nothing", async () => {
  const created = [];
  const messages = [];
  const plugin = loadPlugin(DIR, {
    l10n: { t: (key, ...args) => [key, ...args].join("|") },
    files: {
      stat: async () => null,
      create: async () => Promise.reject("no folder open"),
    },
    ui: { form: async () => ({ text: "x" }), message: async (text) => void messages.push(text) },
  });
  await plugin.activate();
  await plugin.run("skein.collect.capture");
  assert.deepEqual(created, []);
  assert.equal(messages.length, 1);
  assert.match(messages[0], /^failed\|.*no folder open/);
});

test("assetItems: workflow order, status, id and path", () => {
  const { assetItems } = loadPlugin(DIR, {
    l10n: { t: (key) => key },
  }).exports;
  const items = assetItems([
    { path: "asset-library/inbox/N-20261121-abcd.md", frontmatter: { status: "inbox" } },
    { path: "asset-library/tasks/T-20261121-0001.md", frontmatter: { id: "T-1", title: "调研", status: "active", updated_at: "2026-11-20T00:00:00Z" } },
    { path: "asset-library/judgments/J-1.md", frontmatter: { id: "J-1", title: "判断", status: "confirmed" } },
    { path: "asset-library/assets/A-1.md", frontmatter: { id: "A-1", title: "资产", status: "active" } },
    { path: "asset-library/_history/A-1/old.md", frontmatter: { title: "old" } },
  ]);
  assert.deepEqual(items.map((i) => i.group), ["typeAsset", "typeTask", "typeJudgment", "typeInbox"]);
  assert.equal(items[0].label, "资产");
  assert.equal(items[0].detail, "A-1");
  assert.equal(items[0].badge.tone, "accent");
  assert.equal(items[1].location.path, "asset-library/tasks/T-20261121-0001.md");
  assert.equal(items[3].label, "N-20261121-abcd");
});

test("asset list: the provider reads the open folder's asset-library", async () => {
  const plugin = loadPlugin(DIR, {
    l10n: { t: (key, ...args) => [key, ...args].join("|") },
    files: {
      root: async () => "C:/lib",
      find: async () => [
        { path: "asset-library/assets/A-1.md", rel: "assets/A-1.md" },
        { path: "asset-library/tasks/T-1.md", rel: "tasks/T-1.md" },
      ],
      frontmatter: {
        get: async (path) => ({ id: path.includes("A-1") ? "A-1" : "T-1", title: path.includes("A-1") ? "资产" : "任务", status: "active" }),
      },
      onDidCreate: () => ({ dispose() {} }),
      onDidChange: () => ({ dispose() {} }),
      onDidRename: () => ({ dispose() {} }),
      onDidDelete: () => ({ dispose() {} }),
      onDidChangeRoot: () => ({ dispose() {} }),
    },
  });
  await plugin.activate();
  const provider = plugin.registered.registerList.get("skein.collect.assets");
  const items = await provider.items();
  assert.equal(items.length, 2);
  assert.deepEqual(items.map((i) => i.detail), ["A-1", "T-1"]);
});

test("manifest: the assets tab is a list on desktop and both mobile systems", () => {
  const { manifest } = loadPlugin(DIR);
  assert.deepEqual(manifest.platforms, ["desktop", "ios", "android"]);
  assert.deepEqual(manifest.contributes.sidebarTabs, [
    { id: "skein.collect.assets", title: "%assets%", type: "list" },
  ]);
  // The phone's Today line opens the list by the same id.
  assert.ok(
    manifest.contributes.commands.some(
      (c) => c.command === "skein.collect.assets" && c.title === "%assets%",
    ),
    "skein.collect.assets is a declared command",
  );
});
