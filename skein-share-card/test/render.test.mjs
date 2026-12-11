import test from "node:test";
import assert from "node:assert/strict";
import renderer from "../render-card.js";
import raster from "../rasterize.js";

test("markdown parser covers v1 block syntax", () => {
  const blocks = renderer.parseMarkdown('# Title\n\n> Quote\n\n- one\n  - nested\n\n```js\nx()\n```\n\n| A | B |\n|---|---|\n| 1 | 2 |\n\n![alt](img.png)');
  assert.deepEqual(blocks.map((block) => block.type), ["heading", "quote", "list", "code", "table", "image"]);
  assert.equal(blocks[2].items[0].children[0].text, "nested");
  assert.equal(blocks[4].rows.length, 1);
});

test("inline parser escapes html and supports formatting and formulas as code", () => {
  const html = renderer.inlineMarkdown('<x> **bold** *em* ~~gone~~ `code` [link](https://x) $x+y$');
  assert.match(html, /&lt;x&gt;/);
  assert.match(html, /<strong>bold<\/strong>/);
  assert.match(html, /<em>em<\/em>/);
  assert.match(html, /<del>gone<\/del>/);
  assert.match(html, /<a>link<\/a>/);
  assert.match(html, /class="formula"/);
});

test("inline images become inert asset markers instead of network-capable sources", () => {
  const html = renderer.inlineMarkdown("before ![map](img/map.png) ![remote](https://example.test/x.png)");
  assert.match(html, /class="card-inline-image"/);
  assert.match(html, /data-src="img\/map\.png"/);
  assert.match(html, /data-src="https:\/\/example\.test\/x\.png"/);
  assert.doesNotMatch(html, /<img/);
});

test("card variables include inline spacing and typography settings", () => {
  const calls = [];
  renderer.applyCardVariables({ setProperty: (name, value) => calls.push([name, value]) }, {
    padding: 44, radius: 16, fontSize: 15, lineHeight: 180, letterSpacing: 25, paragraphSpacing: 10,
  });
  assert.deepEqual(calls, [
    ["--card-padding", "44px"], ["--card-radius", "16px"], ["--card-font-size", "15px"], ["--card-title-ratio", "1.75"], ["--card-angle", "135deg"], ["--card-texture-opacity", "0.12"],
    ["--card-watermark-opacity", "1"], ["--card-line-height", "1.8"], ["--card-letter-spacing", "0.25em"], ["--card-paragraph-gap", "10px"],
  ]);
});

test("headings carry their level so pagination can split at ##", () => {
  const card = renderer.renderCard(fakeDocument(), { markdown: "## 一节\n\n正文", meta: {}, settings: {} });
  const content = card.children.find((child) => child.className === "card-content");
  assert.equal(content.children[0].dataset.blockLevel, "2");
  assert.equal(content.children[1].dataset.blockLevel, undefined);
});

test("a page-break marker needs no blank line to be a marker", () => {
  assert.deepEqual(renderer.parseMarkdown("before\n<!-- pagebreak -->\nafter").map((block) => block.type), ["paragraph", "break", "paragraph"]);
  assert.deepEqual(renderer.parseMarkdown("before\n\n<!-- pagebreak -->\nafter").map((block) => block.type), ["paragraph", "break", "paragraph"]);
});

test("a page-break marker becomes a hidden block, not card text", () => {
  const markdown = "before\n\n<!-- pagebreak -->\n\nafter";
  const blocks = renderer.parseMarkdown(markdown);
  assert.deepEqual(blocks.map((block) => block.type), ["paragraph", "break", "paragraph"]);
  const card = renderer.renderCard(fakeDocument(), { markdown, meta: {}, settings: {} });
  const content = card.children.find((child) => child.className === "card-content");
  const marker = content.children.find((child) => child.className === "card-break");
  assert.equal(marker.hidden, true);
  assert.equal(content.children.some((child) => String(child.textContent).includes("pagebreak")), false);
});

test("the page number takes one of the three offered styles", () => {
  const pageText = (pageStyle) => {
    const card = renderer.renderCard(fakeDocument(), {
      markdown: "Body", meta: { page: 2, pages: 4 },
      settings: { pageStyle, showSource: false },
    });
    const footer = card.children.find((child) => child.tagName === "FOOTER");
    return footer.children.find((child) => child.className === "card-page").textContent;
  };
  assert.equal(pageText("padded"), "02");
  assert.equal(pageText("plain"), "2");
  assert.equal(pageText("of"), "2 / 4");
  assert.equal(pageText(undefined), "02");
});

test("the watermark is a corner mark, not a footer item", () => {
  const card = renderer.renderCard(fakeDocument(), {
    markdown: "Body", meta: { author: "Lin", page: 2 },
    settings: { watermark: "@lin", watermarkPosition: "top-left", watermarkOpacity: 40, showAuthor: true, showPage: true },
  });
  const footer = card.children.find((child) => child.tagName === "FOOTER");
  assert.equal(card.children.some((child) => child.className === "card-watermark"), true);
  assert.equal(footer.children.some((child) => child.className === "card-watermark"), false);
  const mark = card.children.find((child) => child.className === "card-watermark");
  assert.equal(mark.dataset.position, "top-left");
  assert.equal(mark.textContent, "@lin");
});

test("rendered cards omit an empty footer", () => {
  const card = renderer.renderCard(fakeDocument(), { markdown: "Body", meta: {}, settings: { showSource: false, showPage: false } });
  assert.equal(card.children.some((child) => child.tagName === "FOOTER"), false);
});

function fakeDocument() {
  const make = (tagName) => ({
    tagName: tagName.toUpperCase(), children: [], dataset: {}, className: "", style: { setProperty() {} }, textContent: "", innerHTML: "",
    append(...nodes) { this.children.push(...nodes); }, querySelectorAll() { return []; },
  });
  return { createElement: make };
}

test("the SVG document wraps the styled card in a foreignObject", () => {
  const node = {
    offsetWidth: 1080,
    offsetHeight: 720,
    setAttribute() {},
    cloneNode() {
      return { setAttribute() {}, querySelectorAll() { return []; } };
    },
    querySelectorAll() {
      return [];
    },
  };
  globalThis.getComputedStyle = () => ({ [Symbol.iterator]: function* () {}, getPropertyValue: () => "" });
  globalThis.XMLSerializer = class {
    serializeToString() {
      return "<article/>";
    }
  };
  const svg = raster.toSvg(node);
  assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" width="1080" height="720" viewBox="0 0 1080 720">/);
  assert.match(svg, /<foreignObject width="100%" height="100%">/);
});
