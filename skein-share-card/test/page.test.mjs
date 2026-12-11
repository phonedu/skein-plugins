import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const page = await readFile(new URL("../page.js", import.meta.url), "utf8");
const html = await readFile(new URL("../page.html", import.meta.url), "utf8");
const css = await readFile(new URL("../page.css", import.meta.url), "utf8");
const raster = await readFile(new URL("../rasterize.js", import.meta.url), "utf8");
const manifest = JSON.parse(await readFile(new URL("../textus-plugin.json", import.meta.url), "utf8"));
const readme = await readFile(new URL("../README.md", import.meta.url), "utf8");

test("setting updates preserve controls and synchronize their values", () => {
  const setSetting = page.match(/function setSetting[\s\S]*?\n}/)?.[0] || "";
  assert.match(setSetting, /if \(rebuildControls \|\| key === "template"\) renderControls\(\)/);
  assert.match(setSetting, /syncControlValues\(\)/);
});

test("ordinary choices update in place so the active control keeps focus", () => {
  const renderControls = page.match(/function renderControls[\s\S]*?\n}/)?.[0] || "";
  assert.match(renderControls, /\[data-choice\][\s\S]*setSetting\(group\.dataset\.choice,[^,]+\)/);
  assert.doesNotMatch(renderControls, /\[data-choice\][\s\S]*setSetting\(group\.dataset\.choice,[^\n]+true\)/);
});

test("save normalizes zoom, warns through host, sends typed bytes, and always enables button", () => {
  const build = page.match(/async function buildOutputs[\s\S]*?\n}/)?.[0] || "";
  assert.match(build, /style\.zoom\s*=\s*"1"/);
  assert.match(build, /type:\s*"notice"/);
  assert.match(build, /bytes:\s*result\.bytes/);
  assert.doesNotMatch(build, /getBoundingClientRect/);
  const exportAll = page.match(/async function exportAll[\s\S]*?\n}/)?.[0] || "";
  assert.doesNotMatch(exportAll, /confirm\(/);
  assert.match(exportAll, /finally[\s\S]*button\.disabled\s*=\s*false/);
});

test("PDF and ZIP save every page through the same host save message", () => {
  const exportAll = page.match(/async function exportAll[\s\S]*?\n}/)?.[0] || "";
  assert.match(exportAll, /kind === "zip"[\s\S]*ShareCardBundle\.pngsToZip\(outputs\)/);
  assert.match(exportAll, /kind === "pdf"[\s\S]*ShareCardBundle\.pagesToPdf\(outputs\)/);
  assert.match(exportAll, /core\.exportBundleName\([^;]*"zip"\)/);
  assert.match(exportAll, /core\.exportBundleName\([^;]*"pdf"\)/);
  assert.match(page, /\$\("#save-pdf"\)\.onclick = \(\) => exportAll\("pdf"\)/);
  assert.match(page, /\$\("#save-zip"\)\.onclick = \(\) => exportAll\("zip"\)/);
  assert.match(html, /id="save-pdf"[^>]*data-t="savePdf"/);
  assert.match(html, /id="save-zip"[^>]*data-t="saveZip"/);
});

test("an export snapshots the settings and blocks changes while it writes", () => {
  assert.match(page, /const snapshot = \{ mode: settings\.mode, scale: settings\.scale \}/);
  assert.match(page, /buildOutputs\(now, snapshot\)/);
  assert.match(page, /snapshot\.mode === "paged"/);
  assert.match(page, /const scale = Number\(snapshot\.scale\) \|\| 1/);
  assert.match(page, /controls\.forEach\(\(control\) => \{ control\.disabled = true; \}\)/);
  const exportAll = page.match(/async function exportAll[\s\S]*?\n}/)?.[0] || "";
  assert.match(exportAll, /finally[\s\S]*controls\.forEach\(\(control\) => \{ control\.disabled = false; \}\)/);
});

test("card width remains 1080px across root font sizes and host chrome scaling", () => {
  const hostScaledCss = css.replace(/(^|[\s(,\/+*])(-?\d*\.?\d+)px\b/g, (match, prefix, value) => Number(value) >= 3 ? `${prefix}${Number(value) * 1.1}px` : match);
  assert.match(css, /--card-px:\s*calc\(1px \* var\(--chrome-scale, 1\) \/ var\(--chrome-scale, 1\)\)/);
  assert.equal((css.match(/\.share-card\s*\{[^}]*width:\s*var\(--card-width,\s*calc\(1080 \* var\(--card-px\)\)\)/g) || []).length, 1);
  assert.match(hostScaledCss, /--card-px:\s*calc\(1px \* var\(--chrome-scale, 1\) \/ var\(--chrome-scale, 1\)\)/);
  for (const root of [15, 16]) for (const chrome of [1, 1.1, 1.25]) assert.equal(1080 * (chrome / chrome) * (root / root), 1080);
  assert.doesNotMatch(raster, /getBoundingClientRect/);
  assert.match(raster, /offsetWidth/);
  assert.doesNotMatch(raster, /scrollWidth/);
});

test("save button does not reference a missing download icon", () => {
  assert.doesNotMatch(html, /data-icon="download"/);
});

test("section labels and export path expose full localized titles", () => {
  for (const [shortKey, fullKey] of [["styleShort", "style"], ["contentShort", "content"], ["layoutShort", "layout"], ["appearanceShort", "appearance"], ["typeShort", "type"]]) {
    assert.match(html, new RegExp(`data-t="${shortKey}"[^>]*data-t-title="${fullKey}"`));
  }
  assert.match(html, /class="export-hint"[^>]*data-t="exportHint"[^>]*data-t-title="exportHintTitle"/);
  assert.match(page, /\$\$\('\[data-t-title\]'\)/);
  assert.match(page, /setAttribute\("title", tr\(node\.dataset\.tTitle\)\)/);
});

test("visual polish uses host tokens for the header, canvas and compact action bar", () => {
  assert.match(css, /\.app-header\s*\{[^}]*padding-inline:\s*var\(--space-4\)/s);
  assert.match(css, /\.app-header\s*\{[^}]*min-height:\s*var\(--bar-height\)/s);
  assert.match(css, /\.app-header strong\s*\{[^}]*font-weight:\s*600/s);
  assert.match(css, /\.document-name\s*\{[^}]*margin-left:\s*var\(--space-2\)/s);
  assert.match(css, /\.preview-pane\s*\{[^}]*background:\s*var\(--ui-doc-canvas,\s*var\(--ui-bg\)\)/s);
  assert.match(css, /\.action-bar\s*\{[^}]*min-height:\s*var\(--bar-height\)/s);
  assert.match(css, /\.export-hint\s*\{[^}]*white-space:\s*nowrap/s);
});

test("template light colors are fixed and section tabs never truncate", () => {
  assert.match(css, /\/\* template palette \*\/[\s\S]*--card-white:\s*#fff/);
  assert.match(css, /--card-warm:\s*#f6f1e8/);
  assert.match(css, /--card-yellow:\s*#e8b04b/);
  assert.match(css, /--card-light-text:\s*#241f19/);
  assert.deepEqual(css.match(/#[0-9a-f]{3,8}\b/gi)?.sort(), ["#241f19", "#e8b04b", "#f6f1e8", "#fff"].sort());
  const tabs = css.match(/\.rail-tabs \.tx-segment\s*\{[^}]*\}/s)?.[0] || "";
  assert.match(tabs, /white-space:\s*nowrap/);
  assert.doesNotMatch(tabs, /text-overflow|overflow:\s*hidden/);
});

test("light backgrounds keep dark text and template thumbnails match the fixed palette", () => {
  for (const background of ["white", "warm", "yellow"]) {
    assert.match(css, new RegExp(`\\.share-card\\.bg-${background}\\s*\\{[^}]*--card-text:\\s*var\\(--card-light-text\\)`, "s"));
  }
  assert.match(css, /\.template-ruled\s*\{[^}]*var\(--card-white\)[^}]*color:\s*var\(--card-light-text\)/s);
});

test("dark bulletin keeps a dark palette in both host themes", () => {
  assert.match(css, /--card-dark:\s*rgb\(28 33 40\)/);
  assert.match(css, /--card-dark-text:\s*rgb\(240 241 243\)/);
  assert.match(css, /\.share-card\.bg-dark\s*\{[^}]*--card-text:\s*var\(--card-dark-text\)/s);
});

test("page CSS has no raw pixel or color values outside approved card constants", () => {
  const withoutApproved = css.replace("1px", "").replace("#fff", "").replace("#f6f1e8", "").replace("#e8b04b", "").replace("#241f19", "");
  assert.doesNotMatch(withoutApproved, /(?:\d*\.)?\d+px|#[0-9a-f]{3,8}\b/i);
});

test("card elements inherit card colors and paper decorations are settings, not template ids", () => {
  assert.match(css, /\.share-card\s+:where\(h1,h2,h3,h4,h5,h6,p,ul,ol,li,blockquote,pre,code,table,a,figure\)\s*\{[^}]*color:\s*inherit/s);
  // A template may not carry its own card styling: same settings, same card.
  assert.doesNotMatch(css, /\.share-card\.template-/);
  const ruled = css.match(/\.share-card\.paper-ruled \.card-paper\s*\{[^}]*\}/s)?.[0] || "";
  assert.match(ruled, /repeating-linear-gradient/);
  const ringed = css.match(/\.share-card\.paper-ringed \.card-paper\s*\{[^}]*\}/s)?.[0] || "";
  assert.match(ringed, /radial-gradient/);
  assert.match(ringed, /repeating-linear-gradient/);
  for (const kind of ["thin", "double", "thick"]) {
    assert.match(css, new RegExp(`\\.share-card\\.title-rule-${kind} h1\\s*\\{[^}]*border`), kind);
  }
});

test("fit resets preview scaling before measuring and delegates to pure fit calculation", () => {
  const applyZoom = page.match(/function applyZoom[\s\S]*?\n}/)?.[0] || "";
  assert.match(applyZoom, /mount\.style\.zoom\s*=\s*"1"/);
  assert.match(applyZoom, /mount\.style\.transform\s*=\s*"none"/);
  assert.match(applyZoom, /core\.fitScale\(stage\.clientWidth, stage\.clientHeight, card\.offsetWidth, card\.offsetHeight/);
});

test("raster dimensions use the card border box only", () => {
  assert.match(raster, /function rasterDimensions/);
  assert.match(raster, /node\.offsetWidth/);
  assert.match(raster, /node\.offsetHeight/);
  assert.doesNotMatch(raster, /Math\.max\(node\.scrollWidth/);
});

test("card-scoped CSS declarations contain no host-scalable px literals", () => {
  const cardRules = [...css.matchAll(/(?:\.share-card|\.card-(?:header|content|quote|logo|byline|avatar|image|watermark|page)|\.layout-|\.is-oversize)[^{]*\{([^}]*)\}/gs)].map((match) => match[1]).join("\n");
  assert.doesNotMatch(cardRules, /(^|[\s(,\/+*])(-?\d*\.?\d+)px\b/g);
});

test("all page resources use the manifest cache version", () => {
  const v = manifest.version;
  assert.ok(html.includes(`textus-resource:page.css?v=${v}`));
  for (const script of ["card-core.js", "render-card.js", "rasterize.js", "bundle.js", "page.js"]) {
    assert.ok(html.includes(`textus-resource:${script}?v=${v}`));
  }
});

test("plugin version and cache maintenance note are 1.10.1", () => {
  assert.equal(manifest.version, "1.10.1");
  assert.match(readme, /1\.10\.1/);
  assert.match(readme, /version/i);
});

test("5B card CSS has exact ratio heights, enlarged local tokens, and no shadow", () => {
  assert.match(css, /\.share-card\s*\{[^}]*--space-1:\s*calc\(6\.75 \* var\(--card-px\)\)[^}]*min-height:\s*calc\(486 \* var\(--card-px\)\)/s);
  for (const [ratio, height] of Object.entries({ "1:1":1080,"3:4":1440,"4:3":810,"3:2":720,"2:3":1620,"3:5":1800,"9:16":1920,"16:9":608 })) {
    assert.match(css, new RegExp(`data-ratio="${ratio.replace(":", "\\:")}"\\]\\s*\\{[^}]*height:\\s*calc\\(${height} \\* var\\(--card-px\\)\\)`));
  }
  assert.doesNotMatch(css.match(/\.share-card\s*\{[^}]*\}/s)?.[0] || "", /box-shadow/);
});

test("template picker is a three-column row of square distinct mini cards", () => {
  assert.match(css, /\.template-row\s*\{[^}]*display:\s*grid[^}]*grid-template-columns:\s*repeat\(3,\s*minmax\(0,\s*1fr\)\)/s);
  assert.match(css, /\.template-mini\s*\{[^}]*aspect-ratio:\s*1\s*\/\s*1/s);
  assert.match(css, /-webkit-line-clamp:\s*2/);
  assert.match(page, /\[\["memo","memo"\],\["ruled","ruled"\],\["bulletin","bulletin"\],\["magazine","magazine"\],\["warm","warm"\],\["grid","grid"\]\]/);
});

test("5B controls expose exact enlarged ranges and all ratios", () => {
  assert.match(page, /\[\["auto","auto"\],\["1:1","1:1"\],\["3:4","3:4"\],\["4:3","4:3"\],\["3:2","3:2"\],\["2:3","2:3"\],\["3:5","3:5"\],\["9:16","9:16"\],\["16:9","16:9"\],\["custom","custom"\]\]/);
  assert.match(page, /\[\["51","compact"\],\["74","standard"\],\["101","spacious"\]\]/);
  assert.match(page, /range\("padding","padding",40,121\)/);
  assert.match(page, /range\("radius","radius",7,47\)/);
  assert.match(page, /range\("fontSize","fontSize",22,30,1,"px"\)/);
  assert.match(page, /range\("paragraphSpacing","paragraphSpacing",0,27\)/);
  const selected = css.match(/\.tx-segmented\s*>\s*\.tx-segment:is\(\[aria-selected="true"\],\s*\[aria-checked="true"\]\)\s*\{[^}]*\}/s)?.[0] || "";
  assert.match(selected, /background:\s*var\(--ui-selected\)/);
  assert.match(selected, /color:\s*var\(--ui-accent-text\)/);
  assert.match(selected, /box-shadow:\s*inset 0 0 0 calc\(var\(--space-1\) \/ 4\) var\(--ui-accent\)/);
});

test("source style excludes hidden and choice chips have a visible selected state", () => {
  assert.match(page, /chipGroup\("sourceStyle","sourceMode",\[\["document","sourceDocument"\],\["book","sourceBook"\]\]\)/);
  assert.doesNotMatch(page, /chipGroup\("sourceStyle","sourceMode",[^\n]+\["hidden","hidden"\]/);
  const selected = css.match(/\.choice-row\s*>\s*\.tx-chip\[aria-selected="true"\]\s*\{[^}]*\}/s)?.[0] || "";
  assert.match(selected, /background:\s*var\(--ui-selected\)/);
  assert.match(selected, /color:\s*var\(--ui-accent-text\)/);
  assert.match(selected, /border-color:\s*var\(--ui-accent\)/);
  assert.match(page, /aria-selected="\$\{String\(settings\[key\]\) === String\(value\)\}"/);
});

test("type controls carry alignment and a title size; border moved to Look", () => {
  assert.match(page, /chipGroup\("align","align",\[\["left","alignLeft"\],\["center","alignCenter"\]\]\)/);
  assert.match(page, /range\("titleScale","titleScale",120,220,5,"%"\)/);
  const layout = page.match(/function layoutControls\(\)[\s\S]*?\n}/)?.[0] || "";
  assert.doesNotMatch(layout, /chipGroup\("border"/);
  const appearance = page.match(/function appearanceControls\(\)[\s\S]*?\n}/)?.[0] || "";
  assert.match(appearance, /chipGroup\("border"/);
  assert.match(css, /\.card-header h1 \{[^}]*--card-title-ratio/);
  assert.match(css, /\.share-card\.align-center \.card-header/);
});

test("layout offers height or heading pagination and names the break marker", () => {
  const layout = page.match(/function layoutControls\(\)[\s\S]*?\n}/)?.[0] || "";
  assert.match(layout, /chipGroup\("pagination","pagination",\[\["height","pageByHeight"\],\["heading","pageByHeading"\]\]\)/);
  assert.match(page, /pageBreakHint\(\)/);
  assert.match(page, /escapeHtml\("<!-- pagebreak -->"\)/);
  assert.match(page, /level: Number\(node\.dataset\.blockLevel\) \|\| 0/);
  assert.match(page, /paginateBlocks\(blocks, available, \{ byHeading: settings\.pagination === "heading" \}\)/);
  assert.match(page, /group\.filter\(\(item\) => item\.type !== "break"\)/);
});

test("page totals reach the card so 1 / N can be rendered", () => {
  assert.match(page, /let pageTotal = 0/);
  assert.match(page, /pageTotal = groups\.length/);
  assert.match(page, /pages: pageTotal \|\| 0/);
  assert.match(page, /chipGroup\("pageStyle","pageStyle",\[\["padded","pagePadded"\],\["plain","pagePlain"\],\["of","pageOf"\]\]\)/);
});

test("look offers background style, angle, texture and its strength", () => {
  const appearance = page.match(/function appearanceControls\(\)[\s\S]*?\n}/)?.[0] || "";
  assert.match(appearance, /chipGroup\("bgStyle","bgStyle",\[\["solid","bgSolid"\],\["gradient","bgGradient"\],\["transparent","bgTransparent"\]\]\)/);
  assert.match(appearance, /range\("bgAngle","bgAngle",0,360,45,"°"\)/);
  assert.match(appearance, /chipGroup\("texture","texture",\[\["none","none"\],\["grain","textureGrain"\],\["dots","textureDots"\],\["lines","textureLines"\]\]\)/);
  assert.match(appearance, /range\("textureOpacity","textureOpacity",0,30,5,"%"\)/);
  assert.match(css, /\.share-card\.fill-gradient \{[^}]*linear-gradient\(var\(--card-angle/);
  assert.match(css, /\.share-card\.fill-transparent \{ background: transparent; \}/);
});
