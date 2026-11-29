import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { loadPlugin } from "../../../textus-plugins/packages/textus-plugin/test.mjs";

const DIR = fileURLToPath(new URL("..", import.meta.url));

test("host normalizes typed arrays, array buffers, and compatibility arrays", () => {
  const plugin = loadPlugin(DIR, { l10n: { t: (key) => key } });
  const typed = new Uint8Array([1, 2]);
  assert.equal(plugin.exports.toBytes(typed), typed);
  assert.deepEqual([...plugin.exports.toBytes(Uint8Array.from([3, 4]).buffer)], [3, 4]);
  assert.deepEqual([...plugin.exports.toBytes([5, 6])], [5, 6]);
});

test("command captures the front document before opening preview", async () => {
  const opened = [];
  const plugin = loadPlugin(DIR, {
    l10n: { t: (key) => key },
    editor: { getText: async () => "# Note", getPath: async () => "notes/a.md" },
    layout: { openView: async (...args) => opened.push(args) },
  });
  await plugin.activate();
  await plugin.run("skein.share-card.open");
  assert.equal(opened[0][0], "skein.share-card.preview");
  assert.deepEqual(opened[0][1].state, { path: "notes/a.md", markdown: "# Note" });
});

test("webview sends host front matter, persists defaults, and writes binary PNG bytes", async () => {
  const stored = new Map();
  const writes = [];
  const folders = [];
  let provider;
  const plugin = loadPlugin(DIR, {
    l10n: { t: (key, ...args) => [key, ...args].join("|") },
    views: { registerWebview: (_id, value) => { provider = value; return { dispose() {} }; } },
    ui: { notice: async () => {} },
    files: {
      createFolder: async (path) => folders.push(path),
      write: async (path, bytes) => writes.push([path, [...bytes]]),
      stat: async (path) => path.endsWith("a-p1.png") ? {} : null,
      frontmatter: { get: async () => ({ title: "Host title", tags: ["one"] }) },
    },
  });
  const ctx = await plugin.activate();
  ctx.storage.global.get = async (key) => stored.get(key);
  ctx.storage.global.set = async (key, value) => stored.set(key, value);
  const handlers = [];
  const sent = [];
  const view = { onDidReceiveMessage: (fn) => handlers.push(fn), postMessage: async (message) => sent.push(message), setTitle: async () => {}, set html(_v) {} };
  await provider.resolve(view, { state: { path: "a.md", markdown: "x" } });
  await handlers[0]({ type: "ready" });
  assert.deepEqual(sent.at(-1).state.meta, { title: "Host title", tags: ["one"] });
  await handlers[0]({ type: "set-defaults", settings: { template: "ruled" } });
  assert.deepEqual(stored.get("defaults"), plugin.exports.safeSettings({ template: "ruled" }));
  await handlers[0]({ type: "save", files: [{ name: "a-p1.png", bytes: new Uint8Array([1, 2]) }] });
  assert.deepEqual(folders, ["附件/卡片"]);
  assert.deepEqual(writes, [["附件/卡片/a-p1-2.png", [1, 2]]]);
});

test("asset request resolves a path relative to the document and returns bytes", async () => {
  let provider;
  const sent = [];
  const plugin = loadPlugin(DIR, {
    l10n: { t: (key) => key },
    views: { registerWebview: (_id, value) => { provider = value; return { dispose() {} }; } },
    files: { stat: async () => null, read: async (path) => { assert.equal(path, "notes/img/a.png"); return new Uint8Array([7]); }, frontmatter: { get: async () => ({}) } },
    path: { dirname: (path) => path.replace(/\/[^/]*$/, ""), join: (...parts) => parts.filter(Boolean).join("/"), normalize: (path) => path },
  });
  await plugin.activate();
  let handler;
  const view = { onDidReceiveMessage: (fn) => { handler = fn; }, postMessage: async (msg) => sent.push(msg), setTitle: async () => {}, set html(_v) {} };
  await provider.resolve(view, { state: { path: "notes/doc.md", markdown: "" } });
  await handler({ type: "asset", requestId: "r1", path: "img/a.png" });
  assert.equal(sent.at(-1).bytes instanceof Uint8Array, true);
  assert.deepEqual([...sent.at(-1).bytes], [7]);
  assert.equal(sent.at(-1).mime, "image/png");
});

test("notice messages are forwarded to the host UI", async () => {
  let provider;
  const notices = [];
  const plugin = loadPlugin(DIR, {
    l10n: { t: (key) => key },
    views: { registerWebview: (_id, value) => { provider = value; return { dispose() {} }; } },
    files: { stat: async () => null },
    ui: { notice: async (message) => notices.push(message) },
  });
  await plugin.activate();
  let handler;
  const view = { onDidReceiveMessage: (fn) => { handler = fn; }, postMessage: async () => {}, setTitle: async () => {}, set html(_v) {} };
  await provider.resolve(view, { state: { path: null, markdown: "" } });
  await handler({ type: "notice", message: "Long image warning" });
  assert.deepEqual(notices, ["Long image warning"]);
});
