"use strict";

(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) {
    Object.assign(module.exports, api);
    module.exports.ShareCardRenderer = api;
  }
  root.ShareCardRenderer = api;
})(typeof globalThis === "object" ? globalThis : this, function () {
  const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);

  function inlineMarkdown(value) {
    let text = escapeHtml(value);
    const tokens = [];
    const hold = (html) => `\u0000${tokens.push(html) - 1}\u0000`;
    text = text.replace(/`([^`]+)`/g, (_, code) => hold(`<code>${code}</code>`));
    text = text.replace(/\$([^$\n]+)\$/g, (_, formula) => hold(`<code class="formula">${formula}</code>`));
    text = text.replace(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+&quot;.*?&quot;)?\)/g, (_, alt, src) => hold(`<span class="card-inline-image" data-src="${src}" data-alt="${alt}">${alt || src}</span>`));
    text = text.replace(/\[([^\]]+)\]\([^)]+\)/g, (_, label) => `<a>${label}</a>`);
    text = text.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    text = text.replace(/__([^_]+)__/g, "<strong>$1</strong>");
    text = text.replace(/~~([^~]+)~~/g, "<del>$1</del>");
    text = text.replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<em>$2</em>");
    text = text.replace(/(^|[^_])_([^_\n]+)_/g, "$1<em>$2</em>");
    return text.replace(/\u0000(\d+)\u0000/g, (_, index) => tokens[Number(index)]);
  }

  const tableCells = (line) => line.trim().replace(/^\||\|$/g, "").split("|").map((cell) => cell.trim());
  const isTableDivider = (line) => /^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(line);
  // A marker line of its own, with or without blank lines around it.
  const isPageBreak = (line) => /^<!--\s*(?:pagebreak|page-break)\s*-->$/i.test(line.trim());

  function applyCardVariables(style, settings = {}) {
    style.setProperty("--card-padding", `${settings.padding || 74}px`);
    style.setProperty("--card-radius", `${settings.radius ?? 27}px`);
    style.setProperty("--card-font-size", `${settings.fontSize || 25}px`);
    style.setProperty("--card-title-ratio", String((Number(settings.titleScale) || 175) / 100));
    style.setProperty("--card-angle", `${Number(settings.bgAngle) || 135}deg`);
    style.setProperty("--card-texture-opacity", String((Number(settings.textureOpacity ?? 12)) / 100));
    style.setProperty("--card-watermark-opacity", String((Number(settings.watermarkOpacity ?? 100)) / 100));
    style.setProperty("--card-line-height", String((settings.lineHeight || 180) / 100));
    style.setProperty("--card-letter-spacing", `${(settings.letterSpacing || 0) / 100}em`);
    style.setProperty("--card-paragraph-gap", `${settings.paragraphSpacing ?? 17}px`);
    if (settings.ratio === "custom") {
      style.setProperty("--card-width", `calc(${settings.customWidth || 1080} * var(--card-px))`);
      style.setProperty("--card-height", `calc(${settings.customHeight || 1080} * var(--card-px))`);
    } else if (style.removeProperty) {
      style.removeProperty("--card-width");
      style.removeProperty("--card-height");
    }
  }

  function parseList(lines, start) {
    const items = [];
    let index = start;
    while (index < lines.length) {
      const match = lines[index].match(/^(\s{0,4})([-+*]|\d+[.)])\s+(.+)$/);
      if (!match) break;
      const depth = match[1].length >= 2 ? 1 : 0;
      const item = { text: match[3], children: [] };
      if (depth && items.length) items.at(-1).children.push(item);
      else items.push(item);
      index += 1;
    }
    return { block: { type: "list", ordered: /\d/.test(lines[start].trim()[0]), items, protected: true }, next: index };
  }

  function parseMarkdown(markdown) {
    const lines = String(markdown ?? "").replace(/\r\n?/g, "\n").split("\n");
    const blocks = [];
    for (let i = 0; i < lines.length;) {
      const line = lines[i];
      if (!line.trim()) { i += 1; continue; }
      const fence = line.match(/^```\s*([^\s]*)/);
      if (fence) {
        const body = [];
        i += 1;
        while (i < lines.length && !/^```\s*$/.test(lines[i])) body.push(lines[i++]);
        if (i < lines.length) i += 1;
        blocks.push({ type: "code", language: fence[1], text: body.join("\n"), protected: true });
        continue;
      }
      const heading = line.match(/^(#{1,6})\s+(.+)$/);
      if (heading) { blocks.push({ type: "heading", level: heading[1].length, text: heading[2] }); i += 1; continue; }
      if (/^\s*([-*_])(?:\s*\1){2,}\s*$/.test(line)) { blocks.push({ type: "rule" }); i += 1; continue; }
      if (/^>\s?/.test(line)) {
        const body = [];
        while (i < lines.length && /^>\s?/.test(lines[i])) body.push(lines[i++].replace(/^>\s?/, ""));
        blocks.push({ type: "quote", text: body.join("\n"), protected: true });
        continue;
      }
      if (/^(\s{0,4})([-+*]|\d+[.)])\s+/.test(line)) {
        const parsed = parseList(lines, i); blocks.push(parsed.block); i = parsed.next; continue;
      }
      if (line.includes("|") && isTableDivider(lines[i + 1] || "")) {
        const headers = tableCells(line); i += 2; const rows = [];
        while (i < lines.length && lines[i].includes("|") && lines[i].trim()) rows.push(tableCells(lines[i++]));
        blocks.push({ type: "table", headers, rows, protected: true });
        continue;
      }
      const image = line.match(/^!\[([^\]]*)\]\(([^)\s]+)(?:\s+".*?")?\)\s*$/);
      if (image) { blocks.push({ type: "image", alt: image[1], src: image[2], protected: true }); i += 1; continue; }
      // A marker of its own: the author's page break, invisible in the card.
      if (isPageBreak(line)) { blocks.push({ type: "break" }); i += 1; continue; }
      const body = [line]; i += 1;
      while (i < lines.length && lines[i].trim() && !isPageBreak(lines[i]) && !/^(#{1,6})\s|^```|^>\s?|^(\s{0,4})([-+*]|\d+[.)])\s+/.test(lines[i]) && !(lines[i].includes("|") && isTableDivider(lines[i + 1] || ""))) body.push(lines[i++]);
      blocks.push({ type: "paragraph", text: body.join("\n") });
    }
    return blocks;
  }

  function blockElement(doc, block, assets) {
    let element;
    if (block.type === "break") { element = doc.createElement("div"); element.className = "card-break"; element.hidden = true; return element; }
    if (block.type === "heading") element = doc.createElement(`h${block.level}`);
    else if (block.type === "paragraph") element = doc.createElement("p");
    else if (block.type === "quote") element = doc.createElement("blockquote");
    else if (block.type === "rule") return doc.createElement("hr");
    else if (block.type === "code") { element = doc.createElement("pre"); const code = doc.createElement("code"); code.textContent = block.text; element.append(code); return element; }
    else if (block.type === "image") {
      element = doc.createElement("figure"); const source = assets?.[block.src];
      if (source) { const image = doc.createElement("img"); image.src = source; image.alt = block.alt; element.append(image); }
      else { const missing = doc.createElement("div"); missing.className = "card-image-missing"; missing.textContent = block.alt || block.src; element.append(missing); }
      return element;
    } else if (block.type === "list") {
      element = doc.createElement(block.ordered ? "ol" : "ul");
      for (const item of block.items) { const li = doc.createElement("li"); li.innerHTML = inlineMarkdown(item.text); if (item.children.length) { const nested = doc.createElement("ul"); for (const child of item.children) { const childLi = doc.createElement("li"); childLi.innerHTML = inlineMarkdown(child.text); nested.append(childLi); } li.append(nested); } element.append(li); }
      return element;
    } else if (block.type === "table") {
      element = doc.createElement("table"); const head = doc.createElement("thead"); const tr = doc.createElement("tr");
      for (const value of block.headers) { const th = doc.createElement("th"); th.innerHTML = inlineMarkdown(value); tr.append(th); } head.append(tr); element.append(head);
      const body = doc.createElement("tbody"); for (const row of block.rows) { const rowEl = doc.createElement("tr"); for (const value of row) { const td = doc.createElement("td"); td.innerHTML = inlineMarkdown(value); rowEl.append(td); } body.append(rowEl); } element.append(body); return element;
    }
    element.innerHTML = inlineMarkdown(block.text).replace(/\n/g, "<br>");
    for (const marker of element.querySelectorAll(".card-inline-image")) {
      const source = assets?.[marker.dataset.src];
      if (!source) continue;
      const image = doc.createElement("img"); image.src = source; image.alt = marker.dataset.alt || ""; marker.replaceWith(image);
    }
    return element;
  }

  function renderCard(doc, input) {
    const { markdown = "", meta = {}, assets = {}, settings = {}, labels = {} } = input || {};
    const card = doc.createElement("article");
    card.className = `share-card template-${settings.template || "memo"} layout-${settings.layout || "quote"}`;
    card.dataset.ratio = settings.ratio || "auto";
    applyCardVariables(card.style, settings);
    // Paper and grain are their own layers: a gradient must not overwrite
    // the ruled sheet, and computed background-images do not compose.
    if (settings.paper && settings.paper !== "plain") {
      const paper = doc.createElement("span"); paper.className = "card-paper"; paper.setAttribute("aria-hidden", "true"); card.append(paper);
    }
    if (settings.texture && settings.texture !== "none") {
      const texture = doc.createElement("span"); texture.className = "card-texture"; texture.setAttribute("aria-hidden", "true"); card.append(texture);
    }
    const header = doc.createElement("header"); header.className = "card-header";
    if (settings.showQuote !== false) { const quote = doc.createElement("span"); quote.className = "card-quote"; quote.textContent = "“"; header.append(quote); }
    if (settings.showLogo && meta.logo) { const logo = doc.createElement("img"); logo.className = "card-logo"; logo.src = assets[meta.logo] || ""; logo.alt = labels.logo || "Logo"; if (logo.src) header.append(logo); }
    if (settings.showDate !== false && meta.date) { const date = doc.createElement("time"); date.textContent = meta.date; header.append(date); }
    if (settings.showTitle !== false && meta.title) { const title = doc.createElement("h1"); title.textContent = meta.title; header.append(title); }
    const byline = doc.createElement("div"); byline.className = "card-byline";
    if (settings.showAvatar !== false && meta.author) { const avatar = doc.createElement("span"); avatar.className = "card-avatar"; if (meta.avatar && assets[meta.avatar]) { const image = doc.createElement("img"); image.src = assets[meta.avatar]; image.alt = meta.author; avatar.append(image); } else avatar.textContent = Array.from(meta.author.trim())[0] || ""; byline.append(avatar); }
    const bits = [];
    if (settings.showAuthor !== false && meta.author) bits.push(meta.author);
    if (settings.showWords !== false && meta.words != null) bits.push(labels.words ? labels.words.replace("{0}", meta.words) : String(meta.words));
    if (settings.showReading !== false && meta.minutes) bits.push(labels.minutes ? labels.minutes.replace("{0}", meta.minutes) : String(meta.minutes));
    if (bits.length) { const span = doc.createElement("span"); span.textContent = bits.join(" · "); byline.append(span); }
    header.append(byline); card.append(header);
    const content = doc.createElement("section"); content.className = "card-content";
    for (const block of parseMarkdown(markdown)) { const element = blockElement(doc, block, assets); element.dataset.blockType = block.type; if (block.level) element.dataset.blockLevel = String(block.level); if (block.protected) element.dataset.protected = "true"; content.append(element); }
    card.append(content);
    const footer = doc.createElement("footer");
    if (settings.showSource !== false && meta.sourceLabel) { const source = doc.createElement("span"); source.textContent = `${labels.excerpt || ""}${meta.sourceLabel}`; footer.append(source); }
    if (settings.showPage !== false && meta.page) {
      const page = doc.createElement("span");
      page.className = "card-page";
      const total = Number(meta.pages) || 0;
      page.textContent = settings.pageStyle === "plain" ? String(meta.page)
        : settings.pageStyle === "of" ? `${meta.page} / ${total || 1}`
          : String(meta.page).padStart(2, "0");
      footer.append(page);
    }
    if (footer.children.length) card.append(footer);
    // The watermark is a corner mark in the card's margin, not a footer
    // item: it must not push the byline or the page number around.
    if (settings.watermark) {
      const watermark = doc.createElement("span");
      watermark.className = "card-watermark";
      watermark.dataset.position = settings.watermarkPosition || "bottom-right";
      watermark.textContent = settings.watermark;
      card.append(watermark);
    }
    return card;
  }

  return { escapeHtml, inlineMarkdown, parseMarkdown, applyCardVariables, renderCard };
});
