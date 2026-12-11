import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath, pathToFileURL } from "node:url";
import { join } from "node:path";

// The harness lives in the textus-plugins checkout beside this repository, or
// wherever TEXTUS_PLUGINS_DIR points.
const harness = process.env.TEXTUS_PLUGINS_DIR
  ? pathToFileURL(join(process.env.TEXTUS_PLUGINS_DIR, "packages/textus-plugin/test.mjs")).href
  : new URL("../../../textus-plugins/packages/textus-plugin/test.mjs", import.meta.url).href;
const { loadPlugin } = await import(harness).catch((error) => {
  if (error?.code !== "ERR_MODULE_NOT_FOUND") throw error;
  throw new Error(`Plugin test harness not found: ${harness}\nSet TEXTUS_PLUGINS_DIR or clone textus-plugins beside this repository.`);
});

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

test("asset paths cannot name an absolute or UNC file, even encoded", () => {
  const normalize = (path) => {
    const out = [];
    for (const part of String(path).replace(/\\/g, "/").split("/")) {
      if (!part || part === ".") continue;
      if (part === ".." && out.length && out.at(-1) !== "..") out.pop();
      else out.push(part);
    }
    return out.join("/") || ".";
  };
  const plugin = loadPlugin(DIR, {
    l10n: { t: (key) => key },
    path: {
      dirname: (path) => path.replace(/\/[^/]*$/, ""),
      join: (...parts) => normalize(parts.filter(Boolean).join("/")),
      normalize,
    },
  });
  const relative = plugin.exports.relativeAsset;
  assert.equal(relative("notes/doc.md", "img/a.png"), "notes/img/a.png");
  assert.equal(relative("notes/daily/doc.md", "../img/a.png"), "notes/img/a.png");
  assert.equal(relative("notes/doc.md", "../../outside.png"), null);
  for (const bad of ["C:\\secret.png", "/etc/passwd", "\\\\server\\share\\x.png", "%43%3A%5Csecret.png", "https://example.test/x.png", "data:image/png;base64,AA"]) {
    assert.equal(relative("notes/doc.md", bad), null, bad);
  }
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

test("registers PNG and SVG export formats over the same card", async () => {
  const formats = [];
  const stored = new Map([["defaults", { template: "ruled", mode: "paged", scale: 2 }]]);
  const plugin = loadPlugin(DIR, {
    l10n: { t: (key) => key },
    export: { registerFormat: (id, format) => { formats.push([id, format]); return { dispose() {} }; } },
  });
  const ctx = await plugin.activate();
  ctx.storage.global.get = async (key) => stored.get(key);
  assert.equal(formats.length, 2);
  const [pngId, png] = formats[0];
  assert.equal(pngId, "png");
  assert.equal(png.extension, "png");
  assert.equal(typeof png.export, "function");
  const [svgId, svg] = formats[1];
  assert.equal(svgId, "svg");
  assert.equal(svg.extension, "svg");
  assert.equal(typeof svg.export, "function");
  const settings = plugin.exports.exportSettings(stored.get("defaults"));
  assert.equal(settings.mode, "long");
  assert.equal(settings.template, "ruled");
  assert.equal(settings.scale, 2);
});

test("export meta falls back to the file name and counts the body", () => {
  const plugin = loadPlugin(DIR, { l10n: { t: (key) => key } });
  const parsed = plugin.exports.ShareCardCore.prepareDocument("正文第一段，写了几句话。\n");
  const meta = plugin.exports.exportMeta(parsed, { sourceMode: "document" }, "notes/未命名.md", "2026-12-11");
  assert.equal(meta.title, "未命名");
  assert.equal(meta.date, "2026-12-11");
  assert.ok(meta.words > 0);
  assert.equal(typeof meta.sourceLabel, "string");
});

test("keeps the profile avatar in plugin storage and hands it to the view", async () => {
  const stored = new Map([["avatar", "data:image/jpeg;base64,AAAA"]]);
  let provider;
  const sent = [];
  const plugin = loadPlugin(DIR, {
    l10n: { t: (key) => key },
    views: { registerWebview: (_id, value) => { provider = value; return { dispose() {} }; } },
    ui: { notice: async () => {} },
    files: { stat: async () => null, frontmatter: { get: async () => ({}) } },
  });
  const ctx = await plugin.activate();
  ctx.storage.global.get = async (key) => stored.get(key);
  ctx.storage.global.set = async (key, value) => stored.set(key, value);
  const handlers = [];
  const view = { onDidReceiveMessage: (fn) => handlers.push(fn), postMessage: async (message) => sent.push(message), setTitle: async () => {}, set html(_v) {} };
  await provider.resolve(view, { state: { path: null, markdown: "x" } });
  await handlers[0]({ type: "ready" });
  assert.equal(sent.at(-1).avatar, "data:image/jpeg;base64,AAAA");
  await handlers[0]({ type: "set-avatar", dataUrl: "data:image/jpeg;base64,BBBB" });
  assert.equal(stored.get("avatar"), "data:image/jpeg;base64,BBBB");
  assert.deepEqual(sent.at(-1), { type: "avatar-set", avatar: "data:image/jpeg;base64,BBBB" });
  await handlers[0]({ type: "set-avatar", dataUrl: "" });
  assert.equal(stored.get("avatar"), "");
});
