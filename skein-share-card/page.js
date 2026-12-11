"use strict";

const api = acquireTextusApi();
const core = ShareCardCore;
const renderer = ShareCardRenderer;
const raster = ShareCardRaster;
const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const tr = (key, ...args) => api.t(key, ...args);
const bytesToBase64 = (bytes) => {
  bytes = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 0x8000) binary += String.fromCharCode(...bytes.slice(offset, offset + 0x8000));
  return btoa(binary);
};

let documentState = { path: null, markdown: "" };
let factory = {};
let settings = {};
let parsed = { meta: {}, body: "" };
let assets = {};
let profileAvatar = "";
let pages = [];
let pageIndex = 0;
let pageTotal = 0;
let section = "style";
let zoom = "fit";
let renderVersion = 0;

const fileName = (path) => String(path || tr("untitled")).replace(/^.*[\\/]/, "");
const titleText = () => parsed.meta.title || core.baseName(documentState.path) || tr("untitled");
const metaFor = (page) => {
  const words = core.countWords(parsed.body);
  const meta = { ...parsed.meta, date: parsed.meta.date || documentState.mtime || "", fileName: fileName(documentState.path), title: titleText(), words, minutes: core.readingMinutes(words), page, pages: pageTotal || 0 };
  meta.sourceLabel = core.sourceLabel(settings.sourceMode, meta);
  return meta;
};

function translatePage() {
  $$('[data-t]').forEach((node) => { node.textContent = tr(node.dataset.t); });
  $$('[data-t-title]').forEach((node) => { node.setAttribute("title", tr(node.dataset.tTitle)); });
  $$('[data-t-label]').forEach((node) => { node.setAttribute("aria-label", tr(node.dataset.tLabel)); });
}

function collectAssetPaths() {
  const set = new Set();
  parsed.body.replace(/!\[[^\]]*\]\(([^)\s]+)(?:\s+".*?")?\)/g, (_, path) => void set.add(path));
  for (const key of ["avatar", "logo"]) if (parsed.meta[key]) set.add(parsed.meta[key]);
  return [...set].filter((path) => !/^(?:data:|https?:)/i.test(path));
}

const pendingAssets = new Map();
function requestAsset(path) {
  return new Promise((resolve) => {
    const requestId = `${Date.now()}-${Math.random()}`;
    pendingAssets.set(requestId, resolve);
    api.postMessage({ type: "asset", requestId, path });
  });
}

async function loadAssets(version) {
  const paths = collectAssetPaths();
  const loaded = await Promise.all(paths.map(async (path) => [path, await requestAsset(path)]));
  if (version !== renderVersion) return;
  for (const [path, value] of loaded) if (value) assets[path] = value;
  render();
}

function cardInput(page) {
  const meta = metaFor(page);
  const pictures = { ...assets };
  if ((!meta.avatar || !pictures[meta.avatar]) && profileAvatar) {
    meta.avatar = "__profile";
    pictures.__profile = profileAvatar;
  }
  return {
    markdown: parsed.body, meta, assets: pictures,
    settings: { ...settings, ratio: settings.mode === "paged" && settings.ratio === "auto" ? "1:1" : settings.ratio },
    labels: { words: tr("words", "{0}"), minutes: tr("minutes", "{0}"), excerpt: tr("excerpt"), logo: tr("logo") },
  };
}

const avatarSource = () => profileAvatar || (parsed.meta.avatar ? assets[parsed.meta.avatar] : "") || "";
const shrinkAvatar = (dataUrl) => new Promise((resolve) => {
  const image = new Image();
  image.onload = () => {
    const scale = Math.min(1, 256 / Math.max(image.width || 1, image.height || 1));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round((image.width || 1) * scale));
    canvas.height = Math.max(1, Math.round((image.height || 1) * scale));
    canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
    resolve(canvas.toDataURL("image/jpeg", 0.86));
  };
  image.onerror = () => resolve("");
  image.src = dataUrl;
});

function decorateCard(card) {
  card.classList.add(`border-${settings.border}`, `font-${settings.font}`, `bg-${settings.background}`, `accent-${settings.accent}`, `paper-${settings.paper}`, `title-rule-${settings.titleRule}`, `align-${settings.align}`, `fill-${settings.bgStyle}`, `texture-${settings.texture}`, `output-${settings.mode}`);
  return card;
}

function makeCard(page) { return decorateCard(renderer.renderCard(document, cardInput(page))); }

function splitCards() {
  if (settings.mode !== "paged") { pageTotal = 1; return [makeCard(1)]; }
  const mount = $("#card-mount");
  mount.style.zoom = "1"; mount.style.transform = "none";
  const measurement = makeCard(1);
  measurement.style.position = "absolute"; measurement.style.visibility = "hidden";
  mount.replaceChildren(measurement);
  const content = $(".card-content", measurement);
  const footer = $("footer", measurement);
  const available = Math.max(405, measurement.clientHeight - $(".card-header", measurement).offsetHeight - (footer?.offsetHeight || 0) - 203);
  const blocks = [...content.children].map((node) => ({ node, type: node.dataset.blockType, level: Number(node.dataset.blockLevel) || 0, protected: node.dataset.protected === "true", height: node.getBoundingClientRect().height + Number(settings.paragraphSpacing || 0) }));
  const groups = core.paginateBlocks(blocks, available, { byHeading: settings.pagination === "heading" });
  pageTotal = groups.length;
  return groups.map((group, index) => {
    const card = makeCard(index + 1); const target = $(".card-content", card); target.replaceChildren(...group.filter((item) => item.type !== "break").map((item) => item.node.cloneNode(true)));
    if (core.isOversizeGroup(group, available)) card.classList.add("is-oversize");
    return card;
  });
}

function applyZoom() {
  const mount = $("#card-mount");
  if (!mount.firstElementChild) return;
  const stage = $("#stage"); const card = mount.firstElementChild;
  mount.style.zoom = "1";
  mount.style.transform = "none";
  let scale = Number(zoom);
  if (zoom === "fit") scale = core.fitScale(stage.clientWidth, stage.clientHeight, card.offsetWidth, card.offsetHeight, 24);
  mount.style.zoom = String(scale);
  mount.style.width = "max-content"; mount.style.height = "max-content";
}

function render() {
  const savedIndex = pageIndex;
  pages = splitCards(); pageIndex = Math.min(savedIndex, pages.length - 1);
  $("#card-mount").replaceChildren(pages[pageIndex]);
  $("#pager").hidden = settings.mode !== "paged";
  $("#page-value").textContent = tr("pageValue", pageIndex + 1, pages.length);
  $("#previous").disabled = pageIndex === 0; $("#next").disabled = pageIndex === pages.length - 1;
  requestAnimationFrame(applyZoom);
  syncSelected();
  api.setState({ settings, section, zoom, pageIndex });
}

function setSetting(key, value, rebuildControls = false) {
  settings = { ...settings, [key]: value };
  if (key === "template") settings = { ...settings, ...core.templateSettings(value), mode: settings.mode, scale: settings.scale };
  if (rebuildControls || key === "template") renderControls();
  syncControlValues(); render();
}

const chipGroup = (label, key, choices) => `<div class="control-group"><span class="control-label">${tr(label)}</span><div class="choice-row" data-choice="${key}">${choices.map(([value, text]) => `<button class="tx-chip" data-value="${value}" aria-selected="${String(settings[key]) === String(value)}">${tr(text)}</button>`).join("")}</div></div>`;
const range = (label, key, min, max, step = 1, suffix = "") => `<label class="control-group"><span class="range-head"><span>${tr(label)}</span><output>${settings[key]}${suffix}</output></span><input class="tx-slider" type="range" data-range="${key}" min="${min}" max="${max}" step="${step}" value="${settings[key]}"></label>`;

function styleControls() {
  return `<div class="control-group"><span class="control-label">${tr("templates")}</span><div class="template-row">${[["memo","memo"],["ruled","ruled"],["bulletin","bulletin"],["magazine","magazine"],["warm","warm"],["grid","grid"]].map(([id,key]) => `<button class="tx-card template-card" data-template="${id}" aria-selected="${settings.template === id}"><span class="template-mini template-${id}"><i></i><i></i><i></i></span><span>${tr(key)}</span></button>`).join("")}</div></div>`;
}

function avatarControls() {
  const source = avatarSource();
  const initial = Array.from(String(parsed.meta.author || "").trim())[0] || "";
  const preview = source ? `<img src="${renderer.escapeHtml(source)}" alt="">` : `<span>${renderer.escapeHtml(initial)}</span>`;
  const note = parsed.meta.avatar && assets[parsed.meta.avatar] ? `<button class="tx-chip" data-avatar="note">${tr("avatarUseNote")}</button>` : "";
  const clear = profileAvatar ? `<button class="tx-chip" data-avatar="clear">${tr("avatarClear")}</button>` : "";
  return `<div class="control-group"><span class="control-label">${tr("avatar")}</span><div class="avatar-row"><span class="avatar-preview">${preview}</span><button class="tx-chip" data-avatar="pick">${tr("avatarPick")}</button>${note}${clear}</div></div>`;
}

function contentControls() {
  const toggles = [["showTitle","title"],["showAuthor","author"],["showAvatar","avatar"],["showDate","date"],["showWords","wordCount"],["showReading","reading"],["showSource","source"],["showLogo","logo"],["showQuote","quote"],["showPage","pageNumber"]];
  return avatarControls() + `<div class="switch-grid">${toggles.map(([key,label]) => `<label class="switch-row" title="${key === "showLogo" && !parsed.meta.logo ? tr("logoUnavailable") : ""}"><span>${tr(label)}</span><input class="tx-switch" role="switch" type="checkbox" data-toggle="${key}" ${settings[key] ? "checked" : ""} ${key === "showLogo" && !parsed.meta.logo ? "disabled" : ""}></label>`).join("")}</div><label class="control-group"><span class="control-label">${tr("watermark")}</span><input class="tx-input" data-text="watermark" value="${renderer.escapeHtml(settings.watermark || "")}" placeholder="${tr("watermarkHint")}"></label>${chipGroup("watermarkPosition","watermarkPosition",[["top-left","topLeft"],["top-right","topRight"],["bottom-left","bottomLeft"],["bottom-right","bottomRight"]])}${range("watermarkOpacity","watermarkOpacity",10,100,5,"%")}${chipGroup("sourceStyle","sourceMode",[["document","sourceDocument"],["book","sourceBook"]])}`;
}

const groupHeading = (key) => `<p class="group-heading">${tr(key)}</p>`;
const pageBreakHint = () => `<p class="ratio-note"><code>${renderer.escapeHtml("<!-- pagebreak -->")}</code> ${tr("pageBreakHint")}</p>`;

function layoutControls() {
  const custom = settings.ratio === "custom" ? `<div class="custom-size"><label class="control-group"><span class="control-label">${tr("width")}</span><input class="tx-input" type="number" data-number="customWidth" min="600" max="2400" value="${settings.customWidth}"></label><label class="control-group"><span class="control-label">${tr("height")}</span><input class="tx-input" type="number" data-number="customHeight" min="600" max="2400" value="${settings.customHeight}"></label></div>` : "";
  return groupHeading("size") + chipGroup("ratio","ratio",[["auto","auto"],["1:1","1:1"],["3:4","3:4"],["4:3","4:3"],["3:2","3:2"],["2:3","2:3"],["3:5","3:5"],["9:16","9:16"],["16:9","16:9"],["custom","custom"]]) + `<p class="ratio-note">3:5 · ${tr("nonNative")}</p>` + custom
    + groupHeading("layoutGroup") + chipGroup("mode","mode",[["long","long"],["paged","paged"]]) + chipGroup("pagination","pagination",[["height","pageByHeight"],["heading","pageByHeading"]]) + chipGroup("pageStyle","pageStyle",[["padded","pagePadded"],["plain","pagePlain"],["of","pageOf"]]) + pageBreakHint()
    + chipGroup("density","padding",[["51","compact"],["74","standard"],["101","spacious"]]) + range("padding","padding",40,121) + range("radius","radius",7,47) + chipGroup("layoutPreset","layout",[["title","titleFirst"],["quote","quoteFirst"],["badge","badgeStyle"]]);
}

function appearanceControls() {
  const swatches = (key, values) => `<div class="control-group"><span class="control-label">${tr(key === "background" ? "background" : "accent")}</span><div class="swatches" data-choice="${key}">${values.map(([value,label,color]) => `<button class="swatch" data-value="${value}" aria-label="${tr(label)}" aria-selected="${settings[key] === value}" style="--swatch:${color}"></button>`).join("")}</div></div>`;
  return swatches("background",[["paper","paper","var(--card-paper)"],["white","white","var(--card-white)"],["warm","warm","var(--card-warm)"],["yellow","yellow","var(--card-yellow)"],["dark","dark","var(--card-dark)"]])
    + chipGroup("bgStyle","bgStyle",[["solid","bgSolid"],["gradient","bgGradient"],["transparent","bgTransparent"]])
    + (settings.bgStyle === "gradient" ? range("bgAngle","bgAngle",0,360,45,"°") : "")
    + chipGroup("texture","texture",[["none","none"],["grain","textureGrain"],["dots","textureDots"],["lines","textureLines"]])
    + (settings.texture !== "none" ? range("textureOpacity","textureOpacity",0,30,5,"%") : "")
    + swatches("accent",[["rust","rust","var(--card-rust)"],["blue","blue","var(--card-blue)"],["green","green","var(--card-green)"],["red","red","var(--card-red)"]])
    + chipGroup("border","border",[["none","none"],["line","line"],["card","card"]])
    + chipGroup("paper","paper",[["plain","paperPlain"],["ruled","paperRuled"],["ringed","paperRinged"]])
    + chipGroup("titleRule","titleRule",[["none","none"],["thin","ruleThin"],["double","ruleDouble"],["thick","ruleThick"]]);
}

function typeControls() { return chipGroup("font","font",[["sans","sans"],["serif","serif"],["mono","mono"]]) + chipGroup("align","align",[["left","alignLeft"],["center","alignCenter"]]) + range("fontSize","fontSize",22,30,1,"px") + range("titleScale","titleScale",120,220,5,"%") + range("lineHeight","lineHeight",140,200,5,"%") + range("letterSpacing","letterSpacing",0,200,10) + range("paragraphSpacing","paragraphSpacing",0,27); }

function renderControls() {
  $("#controls").innerHTML = ({ style: styleControls, content: contentControls, layout: layoutControls, appearance: appearanceControls, type: typeControls })[section]();
  $$('[data-template]').forEach((node) => node.onclick = () => setSetting("template", node.dataset.template, true));
  $$('[data-choice]').forEach((group) => $$('[data-value]', group).forEach((node) => node.onclick = () => setSetting(group.dataset.choice, /^\d+$/.test(node.dataset.value) ? Number(node.dataset.value) : node.dataset.value, ["ratio", "bgStyle", "texture"].includes(group.dataset.choice))));
  $$('[data-toggle]').forEach((node) => node.onchange = () => setSetting(node.dataset.toggle, node.checked));
  $$('[data-avatar]').forEach((node) => node.onclick = async () => {
    if (node.dataset.avatar === "pick") return api.postMessage({ type: "pick-avatar" });
    if (node.dataset.avatar === "clear") return api.postMessage({ type: "set-avatar", dataUrl: "" });
    const source = parsed.meta.avatar ? assets[parsed.meta.avatar] : "";
    const shrunk = source ? await shrinkAvatar(source) : "";
    if (shrunk) api.postMessage({ type: "set-avatar", dataUrl: shrunk });
  });
  $$('[data-range]').forEach((node) => node.oninput = () => setSetting(node.dataset.range, Number(node.value)));
  $$('[data-text]').forEach((node) => node.oninput = () => setSetting(node.dataset.text, node.value));
  $$('[data-number]').forEach((node) => node.oninput = () => setSetting(node.dataset.number, Math.min(2400, Math.max(600, Number(node.value) || 600))));
}

function syncControlValues() {
  $$('[data-template]').forEach((node) => node.setAttribute("aria-selected", String(node.dataset.template === settings.template)));
  $$('[data-choice]').forEach((group) => $$('[data-value]', group).forEach((node) => node.setAttribute("aria-selected", String(String(settings[group.dataset.choice]) === node.dataset.value))));
  $$('[data-toggle]').forEach((node) => { node.checked = Boolean(settings[node.dataset.toggle]); });
  $$('[data-range]').forEach((node) => {
    node.value = settings[node.dataset.range];
    const output = node.closest(".control-group")?.querySelector("output");
    if (output) output.textContent = `${settings[node.dataset.range]}${node.dataset.range === "fontSize" ? "px" : node.dataset.range === "lineHeight" ? "%" : ""}`;
  });
  $$('[data-text]').forEach((node) => { if (node.value !== String(settings[node.dataset.text] || "")) node.value = settings[node.dataset.text] || ""; });
  $$('[data-number]').forEach((node) => { if (node.value !== String(settings[node.dataset.number])) node.value = settings[node.dataset.number]; });
}

function syncSelected() {
  $$('[data-control="section"] .tx-segment').forEach((node) => node.setAttribute("aria-selected", String(node.dataset.value === section)));
  $$('[data-control="mode"] .tx-segment').forEach((node) => node.setAttribute("aria-selected", String(node.dataset.value === settings.mode)));
  $$('[data-control="scale"] .tx-segment').forEach((node) => node.setAttribute("aria-selected", String(Number(node.dataset.value) === Number(settings.scale))));
  $$('[data-control="zoom"] .tx-segment').forEach((node) => node.setAttribute("aria-selected", String(node.dataset.value === zoom)));
}

async function buildOutputs(now, snapshot) {
  const mount = $("#card-mount");
  mount.style.zoom = "1"; mount.style.transform = "none";
  const cards = snapshot.mode === "paged" ? pages : [pages[0]];
  const scale = Number(snapshot.scale) || 1;
  const outputs = [];
  for (let index = 0; index < cards.length; index += 1) {
    mount.replaceChildren(cards[index]);
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const estimatedHeight = Math.ceil(Math.max(cards[index].scrollHeight, cards[index].offsetHeight) * scale);
    if (estimatedHeight > 32000 && snapshot.mode === "long") api.postMessage({ type: "notice", message: tr("longWarning") });
    const result = await raster.toPng(cards[index], scale);
    outputs.push({ name: core.exportFileName(fileName(documentState.path), now, snapshot.mode, index + 1), bytes: result.bytes, width: result.width, height: result.height });
  }
  return outputs;
}

async function exportAll(kind) {
  const buttons = ["save", "save-pdf", "save-zip"].map((id) => $(`#${id}`));
  buttons.forEach((button) => { button.disabled = true; });
  // The page set and the output size are taken once: a settings click during
  // the loop must not change the files that are already being written.
  const snapshot = { mode: settings.mode, scale: settings.scale };
  const controls = $$(".settings-rail button, .settings-rail input, .action-bar button, .zoom-pill button, #reset, #set-default");
  controls.forEach((control) => { control.disabled = true; });
  const mount = $("#card-mount");
  try {
    const now = new Date();
    const outputs = await buildOutputs(now, snapshot);
    if (kind === "zip") {
      api.postMessage({ type: "save", files: [{ name: core.exportBundleName(fileName(documentState.path), now, "zip"), bytes: ShareCardBundle.pngsToZip(outputs) }] });
    } else if (kind === "pdf") {
      api.postMessage({ type: "save", files: [{ name: core.exportBundleName(fileName(documentState.path), now, "pdf"), bytes: await ShareCardBundle.pagesToPdf(outputs) }] });
    } else {
      api.postMessage({ type: "save", files: outputs.map(({ name, bytes }) => ({ name, bytes })) });
    }
  } catch (error) { showError(String(error?.message ?? error)); }
  finally {
    buttons.forEach((button) => { button.disabled = false; });
    controls.forEach((control) => { control.disabled = false; });
    mount.replaceChildren(pages[pageIndex]); applyZoom();
  }
}

function showError(message) { $("#save").disabled = false; $("#save").title = message; }

api.onMessage(async (message) => {
  if (message.type === "init") {
    documentState = message.state; factory = message.factory; profileAvatar = String(message.avatar || "");
    const saved = api.getState() || {}; settings = core.normalizeSettings(saved.settings, message.defaults);
    section = saved.section || "style"; zoom = saved.zoom || "fit"; pageIndex = saved.pageIndex || 0;
    parsed = core.prepareDocument(documentState.markdown, documentState.meta); $("#document-name").textContent = fileName(documentState.path);
    renderControls(); render(); const version = ++renderVersion; void loadAssets(version);
  } else if (message.type === "asset") {
    const resolve = pendingAssets.get(message.requestId); if (resolve) { pendingAssets.delete(message.requestId); resolve(message.bytes ? `data:${message.mime};base64,${bytesToBase64(message.bytes)}` : null); }
  } else if (message.type === "avatar-file") {
    const dataUrl = message.bytes ? `data:${message.mime};base64,${bytesToBase64(message.bytes)}` : "";
    const shrunk = dataUrl ? await shrinkAvatar(dataUrl) : "";
    if (shrunk) api.postMessage({ type: "set-avatar", dataUrl: shrunk });
  } else if (message.type === "avatar-set") {
    profileAvatar = String(message.avatar || "");
    renderControls(); render();
  } else if (message.type === "saved") $("#save").disabled = false;
  else if (message.type === "error") showError(message.message);
});

translatePage();
$$('[data-control="section"] .tx-segment').forEach((node) => node.onclick = () => { section = node.dataset.value; renderControls(); syncSelected(); });
$$('[data-control="mode"] .tx-segment').forEach((node) => node.onclick = () => setSetting("mode", node.dataset.value));
$$('[data-control="scale"] .tx-segment').forEach((node) => node.onclick = () => setSetting("scale", Number(node.dataset.value)));
$$('[data-control="zoom"] .tx-segment').forEach((node) => node.onclick = () => { zoom = node.dataset.value; applyZoom(); syncSelected(); });
$("#previous").onclick = () => { if (pageIndex) { pageIndex -= 1; render(); } }; $("#next").onclick = () => { if (pageIndex < pages.length - 1) { pageIndex += 1; render(); } };
$("#reset").onclick = () => { settings = { ...factory }; renderControls(); render(); };
$("#set-default").onclick = () => api.postMessage({ type: "set-defaults", settings });
$("#save").onclick = () => exportAll("png");
$("#save-pdf").onclick = () => exportAll("pdf");
$("#save-zip").onclick = () => exportAll("zip");
window.addEventListener("resize", applyZoom);
api.postMessage({ type: "ready" });
