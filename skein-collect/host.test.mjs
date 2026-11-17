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

test("capture: trims the field and lands the note in inbox/", async () => {
  const created = [];
  const notices = [];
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
  });
  await plugin.activate();
  await plugin.run("skein.collect.capture");
  assert.equal(created.length, 1);
  const [path, text] = created[0];
  assert.match(path, /^inbox\/N-\d{8}-[0-9a-f]{4}\.md$/);
  assert.match(text, /title: "买一台除湿机"/);
  assert.match(text, /\n买一台除湿机\n$/);
  assert.equal(notices.length, 1);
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
