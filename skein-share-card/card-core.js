"use strict";

(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) {
    Object.assign(module.exports, api);
    module.exports.ShareCardCore = api;
  }
  root.ShareCardCore = api;
})(typeof globalThis === "object" ? globalThis : this, function () {
  // A template is only a full set of setting values: same keys the controls
  // write, nothing that CSS keys off the template id. Two templates with the
  // same values must render the same card.
  const TEMPLATES = {
    memo: { template: "memo", ratio: "1:1", layout: "quote", background: "paper", accent: "rust", font: "serif", fontSize: 25, lineHeight: 180, letterSpacing: 0, paragraphSpacing: 17, padding: 74, radius: 27, border: "line", paper: "plain", titleRule: "none" , titleScale: 175, align: "left" , bgStyle: "solid", bgAngle: 135, texture: "none", textureOpacity: 12, watermarkPosition: "bottom-right", watermarkOpacity: 100, pagination: "height", pageStyle: "padded" },
    ruled: { template: "ruled", ratio: "1:1", layout: "title", background: "white", accent: "blue", font: "sans", fontSize: 24, lineHeight: 190, letterSpacing: 0, paragraphSpacing: 14, padding: 68, radius: 17, border: "card", paper: "ruled", titleRule: "none" , titleScale: 175, align: "left" , bgStyle: "solid", bgAngle: 135, texture: "none", textureOpacity: 12, watermarkPosition: "bottom-right", watermarkOpacity: 100, pagination: "height", pageStyle: "padded" },
    bulletin: { template: "bulletin", ratio: "1:1", layout: "badge", background: "dark", accent: "yellow", font: "sans", fontSize: 24, lineHeight: 165, letterSpacing: 1, paragraphSpacing: 20, padding: 64, radius: 14, border: "none", paper: "plain", titleRule: "thick" , titleScale: 165, align: "left" , bgStyle: "solid", bgAngle: 135, texture: "none", textureOpacity: 12, watermarkPosition: "bottom-right", watermarkOpacity: 100, pagination: "height", pageStyle: "padded" },
    magazine: { template: "magazine", ratio: "1:1", layout: "title", background: "white", accent: "rust", font: "serif", fontSize: 25, lineHeight: 175, letterSpacing: 0, paragraphSpacing: 18, padding: 80, radius: 7, border: "none", paper: "plain", titleRule: "double" , titleScale: 190, align: "left" , bgStyle: "solid", bgAngle: 135, texture: "none", textureOpacity: 12, watermarkPosition: "bottom-right", watermarkOpacity: 100, pagination: "height", pageStyle: "padded" },
    warm: { template: "warm", ratio: "1:1", layout: "quote", background: "warm", accent: "rust", font: "serif", fontSize: 25, lineHeight: 185, letterSpacing: 0, paragraphSpacing: 18, padding: 72, radius: 20, border: "line", paper: "plain", titleRule: "none" , titleScale: 175, align: "left" , bgStyle: "solid", bgAngle: 135, texture: "none", textureOpacity: 12, watermarkPosition: "bottom-right", watermarkOpacity: 100, pagination: "height", pageStyle: "padded" },
    grid: { template: "grid", ratio: "1:1", layout: "title", background: "white", accent: "red", font: "sans", fontSize: 24, lineHeight: 175, letterSpacing: 5, paragraphSpacing: 16, padding: 76, radius: 0, border: "none", paper: "plain", titleRule: "thin" , titleScale: 160, align: "left" , bgStyle: "solid", bgAngle: 135, texture: "none", textureOpacity: 12, watermarkPosition: "bottom-right", watermarkOpacity: 100, pagination: "height", pageStyle: "padded" },
  };
  const RATIO_SIZES = Object.freeze({
    "1:1": Object.freeze([1080, 1080]), "3:4": Object.freeze([1080, 1440]), "4:3": Object.freeze([1080, 810]),
    "3:2": Object.freeze([1080, 720]), "2:3": Object.freeze([1080, 1620]), "3:5": Object.freeze([1080, 1800]),
    "9:16": Object.freeze([1080, 1920]), "16:9": Object.freeze([1080, 608]),
  });

  const pad = (value) => String(value).padStart(2, "0");
  const unquote = (value) => {
    const text = value.trim();
    if (text.length >= 2 && text[0] === '"' && text.at(-1) === '"') {
      try { return JSON.parse(text); } catch { return text.slice(1, -1); }
    }
    if (text.length >= 2 && text[0] === "'" && text.at(-1) === "'") return text.slice(1, -1).replace(/''/g, "'");
    return text;
  };

  function parseFrontMatter(markdown) {
    const source = String(markdown ?? "").replace(/\r\n?/g, "\n");
    if (!source.startsWith("---\n")) return { meta: {}, body: source };
    const end = source.indexOf("\n---", 4);
    if (end < 0 || !/^\n---(?:\n|$)/.test(source.slice(end))) return { meta: {}, body: source };
    const header = source.slice(4, end);
    const meta = {};
    for (const line of header.split("\n")) {
      if (!line.trim() || /^\s*#/.test(line)) continue;
      const match = line.match(/^([A-Za-z_][\w-]*):\s*(.*)$/);
      if (!match) continue;
      meta[match[1]] = unquote(match[2]);
    }
    return { meta, body: source.slice(end + 5) };
  }

  function prepareDocument(markdown, hostMeta) {
    const parsed = parseFrontMatter(markdown);
    const meta = { ...parsed.meta, ...(hostMeta && typeof hostMeta === "object" ? hostMeta : {}) };
    let body = parsed.body;
    const firstHeading = body.match(/^\s*#\s+(.+?)\s*(?:\n+|$)/);
    if (firstHeading) {
      const headingTitle = unquote(firstHeading[1].replace(/\s+#+\s*$/, ""));
      if (!meta.title) meta.title = headingTitle;
      if (String(meta.title).trim() === headingTitle.trim()) body = body.slice(firstHeading[0].length).replace(/^\s*\n/, "");
    }
    return { meta, body };
  }

  function plainMarkdown(markdown) {
    return String(markdown ?? "")
      .replace(/^---\n[\s\S]*?\n---(?:\n|$)/, "")
      .replace(/```[\s\S]*?```/g, (block) => block.replace(/^```[^\n]*|```$/g, ""))
      .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
      .replace(/<[^>]+>/g, " ")
      .replace(/[*_~`>#|\-]+/g, " ");
  }

  function countWords(markdown) {
    const text = plainMarkdown(markdown);
    const cjk = text.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu)?.length ?? 0;
    const latin = text.replace(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu, " ").match(/[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu)?.length ?? 0;
    return cjk + latin;
  }

  const readingMinutes = (words) => words > 0 ? Math.ceil(words / 400) : 0;
  const localDate = (value) => {
    if (value == null || value === "") return "";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "";
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  };
  const baseName = (name) => String(name || "note").replace(/^.*[\\/]/, "").replace(/\.[^.]+$/, "");

  function sourceLabel(mode, meta) {
    if (mode === "hidden") return "";
    if (mode === "book") return String(meta.book || meta.source || meta.source_url || "");
    return baseName(meta.fileName);
  }

  function exportFileName(fileName, now, mode, page) {
    const date = new Date(now);
    const stamp = `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}`;
    const safe = baseName(fileName).replace(/[<>:"/\\|?*\x00-\x1f]+/g, "-").replace(/[. ]+$/g, "") || "card";
    return `${safe}-${stamp}-${mode === "paged" ? `p${page}` : "long"}.png`;
  }

  function exportBundleName(fileName, now, extension) {
    const date = new Date(now);
    const stamp = `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}`;
    const safe = baseName(fileName).replace(/[<>:"/\\|?*\x00-\x1f]+/g, "-").replace(/[. ]+$/g, "") || "card";
    return `${safe}-${stamp}-cards.${extension}`;
  }

  function templateSettings(id) {
    if (!TEMPLATES[id]) throw new Error(`Unknown template: ${id}`);
    return { ...TEMPLATES[id] };
  }

  function fitScale(viewportWidth, viewportHeight, cardWidth, cardHeight, gutter = 0) {
    const width = Number(cardWidth) || 1;
    const height = Number(cardHeight) || 1;
    return Math.max(0, Math.min(1, (Number(viewportWidth) - gutter) / width, (Number(viewportHeight) - gutter) / height));
  }

  function normalizeSettings(value, factory) {
    const base = factory && typeof factory === "object" ? { ...factory } : { ...TEMPLATES.memo };
    const input = value && typeof value === "object" ? value : {};
    const template = TEMPLATES[input.template] ? input.template : (TEMPLATES[base.template] ? base.template : "memo");
    const isLegacyPartial = Object.keys(input).length > 0 && !("mode" in input) && !("scale" in input);
    const normalized = { ...base, ...(isLegacyPartial ? TEMPLATES[template] : input), template };
    if (isLegacyPartial) {
      for (const key of ["watermark", "sourceMode", "showAuthor", "showAvatar", "showDate", "showWords", "showReading", "showSource", "showLogo", "showQuote", "showPage"]) {
        if (key in input) normalized[key] = input[key];
      }
      normalized.showTitle = true;
    }
    const valid = {
      template: Object.keys(TEMPLATES), layout: ["title", "quote", "badge"], background: ["paper", "white", "warm", "yellow", "dark"],
      font: ["sans", "serif", "mono"], border: ["none", "line", "card"], accent: ["rust", "blue", "green", "red", "yellow"],
      paper: ["plain", "ruled", "ringed"], titleRule: ["none", "thin", "double", "thick"], align: ["left", "center"], bgStyle: ["solid", "gradient", "transparent"], texture: ["none", "grain", "dots", "lines"], watermarkPosition: ["top-left", "top-right", "bottom-left", "bottom-right"],
      ratio: ["auto", ...Object.keys(RATIO_SIZES), "custom"], mode: ["long", "paged"], pagination: ["height", "heading"], pageStyle: ["padded", "plain", "of"], sourceMode: ["document", "book"],
    };
    if (normalized.sourceMode === "hidden") {
      normalized.sourceMode = "document";
      normalized.showSource = false;
    }
    for (const [key, choices] of Object.entries(valid)) {
      if (!choices.includes(normalized[key])) normalized[key] = key === "ratio" ? "1:1" : (TEMPLATES[template][key] ?? base[key]);
    }
    normalized.titleScale = Math.min(220, Math.max(120, Number(normalized.titleScale) || 175));
    normalized.bgAngle = Math.min(360, Math.max(0, Number(normalized.bgAngle) || 135));
    normalized.textureOpacity = Math.min(30, Math.max(0, Number(normalized.textureOpacity ?? 12)));
    normalized.watermarkOpacity = Math.min(100, Math.max(10, Number(normalized.watermarkOpacity ?? 100)));
    normalized.customWidth = Math.min(2400, Math.max(600, Number(normalized.customWidth) || 1080));
    normalized.customHeight = Math.min(2400, Math.max(600, Number(normalized.customHeight) || 1080));
    normalized.scale = [1, 2].includes(Number(normalized.scale)) ? Number(normalized.scale) : Number(base.scale) || 1;
    return normalized;
  }

  const numberedName = (name, number) => String(name).replace(/(\.[^.]+)?$/, `-${number}$1`);
  const isOversizeGroup = (group, capacity) => group.reduce((sum, item) => sum + (Number(item.height) || 0), 0) > capacity;

  // `byHeading` starts a page at every level-2 heading; a break marker
  // (a line of its own, `<!-- pagebreak -->`) always starts one. Height
  // splitting still applies inside a section.
  function paginateBlocks(blocks, capacity, options = {}) {
    const byHeading = options.byHeading === true;
    const pages = [];
    let page = [];
    let height = 0;
    const flush = () => { if (page.length) pages.push(page); page = []; height = 0; };
    for (let index = 0; index < blocks.length; index += 1) {
      const block = blocks[index];
      if (block.type === "break") { flush(); continue; }
      if (byHeading && block.type === "heading" && block.level === 2) flush();
      const after = blocks[index + 1];
      const next = block.type === "heading" && after && after.type !== "break" && !(byHeading && after.type === "heading") ? after : null;
      const unit = next ? [block, next] : [block];
      const needed = unit.reduce((sum, item) => sum + (Number(item.height) || 0), 0);
      if (page.length && height + needed > capacity) flush();
      if (needed > capacity && page.length) flush();
      page.push(...unit);
      height += needed;
      if (needed > capacity) flush();
      if (next) index += 1;
    }
    flush();
    return pages.length ? pages : [[]];
  }

  return { TEMPLATES, RATIO_SIZES, parseFrontMatter, prepareDocument, plainMarkdown, countWords, readingMinutes, localDate, sourceLabel, exportFileName, exportBundleName, numberedName, templateSettings, fitScale, normalizeSettings, paginateBlocks, isOversizeGroup, baseName };
});
