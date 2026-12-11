import test from "node:test";
import assert from "node:assert/strict";
import core from "../card-core.js";

test("front matter parser reads scalar metadata and removes valid header", () => {
  const parsed = core.parseFrontMatter('---\ntitle: "A: note"\nauthor: Lin\nsource_url: https://example.test\n---\n\nBody');
  assert.deepEqual(parsed.meta, { title: "A: note", author: "Lin", source_url: "https://example.test" });
  assert.equal(parsed.body, "\nBody");
});

test("malformed front matter is treated as body", () => {
  const markdown = "---\ntitle: missing close\nBody";
  assert.deepEqual(core.parseFrontMatter(markdown), { meta: {}, body: markdown });
});

test("front matter lists do not discard scalar metadata or leak YAML into body", () => {
  const parsed = core.parseFrontMatter("---\ntitle: Card\nauthor: Lin\ntags:\n  - one\n  - two\n---\n# Body");
  assert.equal(parsed.meta.title, "Card");
  assert.equal(parsed.meta.author, "Lin");
  assert.equal(parsed.body, "# Body");
  assert.doesNotMatch(parsed.body, /---/);
});

test("document preparation removes a duplicate first H1 and uses it as missing title", () => {
  assert.deepEqual(core.prepareDocument("# Same\n\nBody", { title: "Same" }), { meta: { title: "Same" }, body: "Body" });
  assert.deepEqual(core.prepareDocument("# Fallback\n\nBody", {}), { meta: { title: "Fallback" }, body: "Body" });
});

test("word count treats CJK as characters and Latin runs as words", () => {
  assert.equal(core.countWords("你好 **hello world** `x`"), 5);
  assert.equal(core.readingMinutes(401), 2);
  assert.equal(core.readingMinutes(0), 0);
});

test("source label supports document, book and hidden modes", () => {
  assert.equal(core.sourceLabel("document", { fileName: "Trip.md" }), "Trip");
  assert.equal(core.sourceLabel("book", { book: "Mountains", source: "Web" }), "Mountains");
  assert.equal(core.sourceLabel("book", { source: "Web" }), "Web");
  assert.equal(core.sourceLabel("hidden", { fileName: "Trip.md" }), "");
});

test("export names are sanitized and page suffixes are stable", () => {
  const at = new Date(2026, 10, 29, 8, 7);
  assert.equal(core.exportFileName("a:b.md", at, "long", 1), "a-b-20261129-0807-long.png");
  assert.equal(core.exportFileName("a:b.md", at, "paged", 2), "a-b-20261129-0807-p2.png");
  assert.equal(core.numberedName("a.png", 2), "a-2.png");
});

test("file modified time formats as a local date fallback", () => {
  assert.equal(core.localDate(new Date(2026, 10, 29, 8, 7).getTime()), "2026-11-29");
  assert.equal(core.localDate(null), "");
});

test("template parser returns isolated defaults and rejects unknown ids", () => {
  const memo = core.templateSettings("memo");
  assert.equal(memo.template, "memo");
  memo.fontSize = 99;
  assert.notEqual(core.templateSettings("memo").fontSize, 99);
  assert.throws(() => core.templateSettings("missing"), /Unknown template/);
});

test("every template is a complete preset of setting values", () => {
  const keys = Object.keys(core.templateSettings("memo")).sort();
  for (const id of ["memo", "ruled", "bulletin", "magazine", "warm", "grid"]) {
    const preset = core.templateSettings(id);
    assert.equal(preset.template, id);
    assert.deepEqual(Object.keys(preset).sort(), keys, id);
    assert.equal(preset.ratio, "1:1", id);
  }
  assert.equal(core.templateSettings("memo").paper, "plain");
  assert.equal(core.templateSettings("ruled").paper, "ruled");
  assert.equal(core.templateSettings("bulletin").titleRule, "thick");
  assert.equal(core.templateSettings("magazine").titleRule, "double");
  assert.equal(core.templateSettings("warm").background, "warm");
  assert.equal(core.templateSettings("grid").accent, "red");
});

test("normalization keeps the decoration settings and falls back safely", () => {
  const factory = { ...core.templateSettings("memo"), mode: "paged", scale: 1 };
  const kept = core.normalizeSettings({ ...factory, paper: "ruled", titleRule: "double" }, factory);
  assert.equal(kept.paper, "ruled");
  assert.equal(kept.titleRule, "double");
  const fixed = core.normalizeSettings({ ...factory, paper: "torn", titleRule: "sparkle" }, factory);
  assert.equal(fixed.paper, "plain");
  assert.equal(fixed.titleRule, "none");
});

test("watermark position and opacity normalize to the offered corners and range", () => {
  const factory = { ...core.templateSettings("memo"), mode: "paged", scale: 1 };
  for (const position of ["top-left", "top-right", "bottom-left", "bottom-right"]) {
    assert.equal(core.normalizeSettings({ ...factory, watermarkPosition: position }, factory).watermarkPosition, position);
  }
  assert.equal(core.normalizeSettings({ ...factory, watermarkPosition: "centre" }, factory).watermarkPosition, "bottom-right");
  assert.equal(core.normalizeSettings({ ...factory, watermarkOpacity: 0 }, factory).watermarkOpacity, 10);
  assert.equal(core.normalizeSettings({ ...factory, watermarkOpacity: 400 }, factory).watermarkOpacity, 100);
  assert.equal(core.normalizeSettings({ ...factory }, factory).watermarkOpacity, 100);
});

test("page number style normalizes to the three offered forms", () => {
  const factory = { ...core.templateSettings("memo"), mode: "paged", scale: 1 };
  for (const style of ["padded", "plain", "of"]) {
    assert.equal(core.normalizeSettings({ ...factory, pageStyle: style }, factory).pageStyle, style);
  }
  assert.equal(core.normalizeSettings({ ...factory, pageStyle: "roman" }, factory).pageStyle, "padded");
});

test("5B ratio table exposes exact 1080-based dimensions", () => {
  assert.deepEqual(core.RATIO_SIZES, {
    "1:1": [1080, 1080], "3:4": [1080, 1440], "4:3": [1080, 810], "3:2": [1080, 720],
    "2:3": [1080, 1620], "3:5": [1080, 1800], "9:16": [1080, 1920], "16:9": [1080, 608],
  });
});

test("settings normalization accepts every 5B ratio and clamps custom dimensions", () => {
  const factory = { ...core.templateSettings("memo"), mode: "paged", scale: 1, customWidth: 1080, customHeight: 1080 };
  for (const ratio of ["auto", "1:1", "3:4", "4:3", "3:2", "2:3", "3:5", "9:16", "16:9", "custom"]) {
    assert.equal(core.normalizeSettings({ ...factory, ratio }, factory).ratio, ratio);
  }
  assert.deepEqual(Object.fromEntries(Object.entries(core.normalizeSettings({ ...factory, ratio: "custom", customWidth: 200, customHeight: 9999 }, factory)).filter(([key]) => key.startsWith("custom"))), { customWidth: 600, customHeight: 2400 });
  assert.equal(core.normalizeSettings({ ...factory, ratio: "legacy-ratio" }, factory).ratio, "1:1");
});

test("legacy hidden source mode migrates to the source visibility toggle", () => {
  const factory = { ...core.templateSettings("memo"), mode: "paged", scale: 1, sourceMode: "document", showSource: true };
  const migrated = core.normalizeSettings({ ...factory, sourceMode: "hidden", showSource: true }, factory);
  assert.equal(migrated.sourceMode, "document");
  assert.equal(migrated.showSource, false);
  assert.equal(core.normalizeSettings({ ...factory, sourceMode: "book", showSource: false }, factory).sourceMode, "book");
});

test("pagination keeps protected blocks intact and heading with following block", () => {
  const blocks = [
    { type: "heading", height: 30 },
    { type: "paragraph", height: 80 },
    { type: "code", height: 90, protected: true },
    { type: "paragraph", height: 40 },
  ];
  const pages = core.paginateBlocks(blocks, 120);
  assert.deepEqual(pages.map((page) => page.map((block) => block.type)), [
    ["heading", "paragraph"],
    ["code"],
    ["paragraph"],
  ]);
});

test("a page-break marker always starts a new page and never occupies height", () => {
  const blocks = [{ type: "paragraph", height: 20 }, { type: "break", height: 0 }, { type: "paragraph", height: 20 }];
  assert.deepEqual(core.paginateBlocks(blocks, 100).map((page) => page.map((block) => block.type)), [["paragraph"], ["paragraph"]]);
  assert.deepEqual(core.paginateBlocks([{ type: "break", height: 0 }, { type: "paragraph", height: 20 }], 100).map((page) => page.map((block) => block.type)), [["paragraph"]]);
});

test("heading pagination starts a page at each level-2 heading only", () => {
  const blocks = [
    { type: "paragraph", height: 20 },
    { type: "heading", level: 3, height: 10 },
    { type: "paragraph", height: 20 },
    { type: "heading", level: 2, height: 10 },
    { type: "paragraph", height: 20 },
    { type: "heading", level: 2, height: 10 },
    { type: "paragraph", height: 20 },
  ];
  assert.deepEqual(core.paginateBlocks(blocks, 1000).map((page) => page.map((block) => block.type)), [["paragraph", "heading", "paragraph", "heading", "paragraph", "heading", "paragraph"]]);
  assert.deepEqual(core.paginateBlocks(blocks, 1000, { byHeading: true }).map((page) => page.map((block) => block.type)), [
    ["paragraph", "heading", "paragraph"],
    ["heading", "paragraph"],
    ["heading", "paragraph"],
  ]);
});

test("oversized protected block occupies its own page", () => {
  const huge = { type: "table", height: 300, protected: true };
  assert.deepEqual(core.paginateBlocks([{ type: "paragraph", height: 20 }, huge], 100), [
    [{ type: "paragraph", height: 20 }],
    [huge],
  ]);
});

test("pagination moves a heading and its following block together", () => {
  const before = { type: "paragraph", height: 50 };
  const heading = { type: "heading", height: 10 };
  const after = { type: "paragraph", height: 50 };
  assert.deepEqual(core.paginateBlocks([before, heading, after], 100), [[before], [heading, after]]);
});

test("a heading pair is oversized when its combined height exceeds the page", () => {
  assert.equal(core.isOversizeGroup([{ height: 60 }, { height: 60 }], 100), true);
  assert.equal(core.isOversizeGroup([{ height: 40 }, { height: 60 }], 100), false);
});

test("fit scale is calculated from stable viewport and unscaled card dimensions", () => {
  assert.equal(core.fitScale(633, 620, 640, 500, 24), 0.9515625);
  assert.equal(core.fitScale(633, 620, 640, 500, 24), 0.9515625);
  assert.equal(core.fitScale(2000, 2000, 640, 500, 24), 1);
});

test("settings normalization rejects unknown values and makes template combinations coherent", () => {
  const factory = { ...core.templateSettings("memo"), mode: "long", scale: 2, showTitle: true };
  const legacy = core.normalizeSettings({ template: "bulletin", showTitle: false, background: "paper", layout: "missing", font: "comic", border: "wide", accent: "pink" }, factory);
  assert.equal(legacy.template, "bulletin");
  assert.equal(legacy.background, "dark");
  assert.equal(legacy.layout, "badge");
  assert.equal(legacy.font, "sans");
  assert.equal(legacy.border, "none");
  assert.equal(legacy.accent, "yellow");
  assert.equal(legacy.showTitle, true);
  assert.equal(legacy.mode, "long");
  assert.equal(legacy.scale, 2);
});

test("title scale and alignment are settings with safe bounds", () => {
  const factory = { ...core.templateSettings("memo"), mode: "paged", scale: 1 };
  const kept = core.normalizeSettings({ ...factory, titleScale: 200, align: "center" }, factory);
  assert.equal(kept.titleScale, 200);
  assert.equal(kept.align, "center");
  const clamped = core.normalizeSettings({ ...factory, titleScale: 400, align: "right" }, factory);
  assert.equal(clamped.titleScale, 220);
  assert.equal(clamped.align, "left");
  assert.equal(core.normalizeSettings({ ...factory, titleScale: 10 }, factory).titleScale, 120);
});

test("background style, angle and texture are bounded settings", () => {
  const factory = { ...core.templateSettings("memo"), mode: "paged", scale: 1 };
  const kept = core.normalizeSettings({ ...factory, bgStyle: "gradient", bgAngle: 90, texture: "dots", textureOpacity: 24 }, factory);
  assert.equal(kept.bgStyle, "gradient");
  assert.equal(kept.bgAngle, 90);
  assert.equal(kept.texture, "dots");
  assert.equal(kept.textureOpacity, 24);
  const fixed = core.normalizeSettings({ ...factory, bgStyle: "noise", bgAngle: 900, texture: "sparkle", textureOpacity: 99 }, factory);
  assert.equal(fixed.bgStyle, "solid");
  assert.equal(fixed.bgAngle, 360);
  assert.equal(fixed.texture, "none");
  assert.equal(fixed.textureOpacity, 30);
});
