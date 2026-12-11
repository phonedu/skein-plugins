"use strict";

const core = exports.ShareCardCore;
const renderer = exports.ShareCardRenderer;
const raster = exports.ShareCardRaster;
const VIEW = "skein.share-card.preview";
const DEFAULTS_KEY = "defaults";
const CARD_DIR = "附件/卡片";
const FORMAT_ID = "png";
const SVG_FORMAT_ID = "svg";
const AVATAR_KEY = "avatar";
const t = (key, ...args) => textus.l10n.t(key, ...args);
const factorySettings = () => ({
  ...core.templateSettings("memo"), mode: "paged", scale: 1, customWidth: 1080, customHeight: 1080, sourceMode: "document", watermark: "",
  showTitle: true, showAuthor: true, showAvatar: true, showDate: true, showWords: true,
  showReading: true, showSource: true, showLogo: false, showQuote: true, showPage: true,
});

const safeSettings = (value) => core.normalizeSettings(value, factorySettings());
const mimeOf = (path) => ({ png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", svg: "image/svg+xml", webp: "image/webp" }[String(path).split(".").pop().toLowerCase()] || "application/octet-stream");
const toBytes = (value) => {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  if (Array.isArray(value)) return Uint8Array.from(value);
  return null;
};

function relativeAsset(documentPath, assetPath) {
  const raw = String(assetPath || "");
  // No scheme, drive or UNC name: those name a file directly, not a path
  // relative to the note. The host refuses them too; this says so earlier.
  if (!raw || /^(?:data:|https?:|[A-Za-z]:|[\\/])/i.test(raw)) return null;
  let decoded;
  try { decoded = decodeURIComponent(raw); } catch { return null; }
  if (/^(?:data:|https?:|[A-Za-z]:|[\\/])/i.test(decoded)) return null;
  const base = documentPath ? textus.path.dirname(documentPath) : "";
  const joined = textus.path.normalize(textus.path.join(base, decoded));
  if (joined === ".." || joined.startsWith("../")) return null;
  return joined;
}

async function ensureCardDir() {
  if (!(await textus.files.stat(CARD_DIR).catch(() => null))) await textus.files.createFolder(CARD_DIR);
}

async function freeOutputPath(name) {
  let candidate = `${CARD_DIR}/${name}`;
  for (let number = 2; await textus.files.stat(candidate).catch(() => null); number += 1) candidate = `${CARD_DIR}/${core.numberedName(name, number)}`;
  return candidate;
}

/** File › Export renders one image of the whole note: the host frame's page is
 *  the only place the format runs, and a format returns a single file, so the
 *  paged set stays in the preview's Save to library. */
function exportSettings(stored) {
  return { ...safeSettings(stored), mode: "long" };
}

function assetPathsOf(parsed) {
  const set = new Set();
  parsed.body.replace(/!\[[^\]]*\]\(([^)\s]+)(?:\s+".*?")?\)/g, (_, path) => void set.add(path));
  for (const key of ["avatar", "logo"]) if (parsed.meta[key]) set.add(parsed.meta[key]);
  return [...set].filter((path) => !/^(?:data:|https?:)/i.test(path));
}

const base64 = (bytes) => {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let binary = "";
  for (let offset = 0; offset < view.length; offset += 0x8000) binary += String.fromCharCode(...view.slice(offset, offset + 0x8000));
  return btoa(binary);
};

async function readExportAssets(documentPath, parsed) {
  const assets = {};
  await Promise.all(assetPathsOf(parsed).map(async (path) => {
    const target = relativeAsset(documentPath, path);
    const bytes = target ? await textus.files.read(target).catch(() => null) : null;
    if (bytes && bytes.length) assets[path] = `data:${mimeOf(target)};base64,${base64(bytes)}`;
  }));
  return assets;
}

function exportMeta(parsed, settings, documentPath, mtime) {
  const words = core.countWords(parsed.body);
  const meta = {
    ...parsed.meta,
    date: parsed.meta.date || mtime || "",
    fileName: String(documentPath || "").replace(/^.*[\\/]/, ""),
    title: parsed.meta.title || core.baseName(documentPath) || t("untitled"),
    words,
    minutes: core.readingMinutes(words),
  };
  meta.sourceLabel = core.sourceLabel(settings.sourceMode, meta);
  return meta;
}

/** Mounts the card for File › Export and runs `render` on it; the frame is
 *  the only place a format runs, and both formats share this card. */
async function renderExportCard(input, ctx, render) {
  const markdown = String(input?.markdown ?? "");
  const path = input?.path ?? null;
  const settings = exportSettings(await ctx.storage.global.get(DEFAULTS_KEY));
  const parsed = core.prepareDocument(markdown, path ? await textus.files.frontmatter.get(path).catch(() => ({})) : {});
  const file = path ? await textus.files.stat(path).catch(() => null) : null;
  const meta = exportMeta(parsed, settings, path, file?.modifiedMs ? core.localDate(file.modifiedMs) : "");
  const assets = await readExportAssets(path, parsed);
  const profileAvatar = String((await ctx.storage.global.get(AVATAR_KEY)) || "");
  if (profileAvatar && (!meta.avatar || !assets[meta.avatar])) {
    meta.avatar = "__profile";
    assets.__profile = profileAvatar;
  }
  const style = document.createElement("style");
  style.textContent = await ctx.plugin.readText("page.css");
  const stage = document.createElement("div");
  stage.style.cssText = "position:fixed;left:-12000px;top:0;width:1080px;";
  // The host frame carries no app tokens; these mirror the Slate defaults the
  // preview inherits, so the card keeps its paper, accent and font stacks.
  const tokens = {
    "--doc-bg": "#fbf8f2", "--doc-text": "#241f19", "--doc-accent": "#b0531f",
    "--ui-accent": "#3467d2", "--ui-danger": "#be364b", "--shape-pill": "999px",
    "--font-sans": "Inter, -apple-system, \"Segoe UI\", \"PingFang SC\", \"Microsoft YaHei\", sans-serif",
    "--font-cjk-serif": "\"Songti SC\", \"Noto Serif CJK SC\", SimSun, serif",
    "--font-mono": "\"Cascadia Mono\", Consolas, \"Noto Sans Mono\", monospace",
  };
  for (const [name, value] of Object.entries(tokens)) stage.style.setProperty(name, value);
  document.head.append(style);
  document.body.append(stage);
  try {
    const card = renderer.renderCard(document, {
      markdown: parsed.body, meta, assets, settings,
      labels: { words: t("words", "{0}"), minutes: t("minutes", "{0}"), excerpt: t("excerpt"), logo: t("logo") },
    });
    card.classList.add(`border-${settings.border}`, `font-${settings.font}`, `bg-${settings.background}`, `accent-${settings.accent}`, `paper-${settings.paper}`, `title-rule-${settings.titleRule}`, `align-${settings.align}`, `fill-${settings.bgStyle}`, `texture-${settings.texture}`, `output-${settings.mode}`);
    stage.append(card);
    // A fresh <img> has no intrinsic size until decoded, and the clone copies
    // computed width/height, so an undecoded picture would export at 0×0.
    await Promise.all([...card.querySelectorAll("img")].map((image) => image.decode().catch(() => {})));
    return await render(card, settings);
  } finally {
    stage.remove();
    style.remove();
  }
}

const renderCardPng = (input, ctx) =>
  renderExportCard(input, ctx, (card, settings) =>
    raster.toPng(card, Number(settings.scale) || 1).then((result) => result.bytes),
  );

const renderCardSvg = (input, ctx) =>
  renderExportCard(input, ctx, (card) => Promise.resolve(raster.toSvg(card)));

exports.activate = function (ctx) {
  ctx.subscriptions.push(
    textus.commands.register("skein.share-card.open", async () => {
      const markdown = await textus.editor.getText();
      const path = await textus.editor.getPath();
      if (markdown == null) return textus.ui.message(t("noDocument"));
      await textus.layout.openView(VIEW, { title: t("name"), state: { path, markdown } });
    }),
  );

  // Older hosts have no export API and the plugin test harness rejects
  // namespaces it does not model, so look the method up defensively: without
  // it the preview still works.
  let registerFormat = null;
  try { registerFormat = textus.export.registerFormat; } catch { registerFormat = null; }
  if (typeof registerFormat === "function") {
    for (const [id, labelKey, extension, handler] of [
      [FORMAT_ID, "exportCard", "png", renderCardPng],
      [SVG_FORMAT_ID, "exportSvg", "svg", renderCardSvg],
    ]) {
      ctx.subscriptions.push(registerFormat.call(textus.export, id, {
        label: t(labelKey),
        extension,
        export: (doc) => handler(doc, ctx),
      }));
    }
  }

  ctx.subscriptions.push(textus.views.registerWebview(VIEW, {
    async resolve(view, context) {
      const state = context.state && typeof context.state === "object" ? { ...context.state } : { path: null, markdown: "" };
      const file = state.path ? await textus.files.stat(state.path).catch(() => null) : null;
      state.mtime = core.localDate(file?.modifiedMs);
      state.meta = state.path ? await textus.files.frontmatter.get(state.path).catch(() => ({})) : {};
      await view.setTitle(t("name"));
      view.onDidReceiveMessage(async (message) => {
        try {
          if (message?.type === "ready") {
            await view.postMessage({ type: "init", state, avatar: String((await ctx.storage.global.get(AVATAR_KEY)) || ""), defaults: safeSettings(await ctx.storage.global.get(DEFAULTS_KEY)), factory: factorySettings() });
          } else if (message?.type === "set-defaults") {
            await ctx.storage.global.set(DEFAULTS_KEY, safeSettings(message.settings));
            await view.postMessage({ type: "defaults-set" });
          } else if (message?.type === "asset") {
            const path = relativeAsset(state.path, message.path);
            const bytes = path ? await textus.files.read(path).catch(() => null) : null;
            await view.postMessage({ type: "asset", requestId: message.requestId, path: message.path, ...(bytes ? { bytes, mime: mimeOf(path) } : { error: true }) });
          } else if (message?.type === "pick-avatar") {
            const dir = state.path ? textus.path.dirname(state.path) : "";
            const entries = dir ? await textus.files.list(dir).catch(() => []) : [];
            const images = entries.filter((entry) => !entry.folder && /\.(?:png|jpe?g|webp|gif)$/i.test(entry.name)).map((entry) => entry.name);
            if (!images.length) return textus.ui.notice(t("avatarNone"));
            const picked = await textus.ui.pick(images, { placeholder: t("avatarPick") });
            if (!picked) return;
            const target = textus.path.normalize(textus.path.join(dir, String(picked)));
            const bytes = await textus.files.read(target).catch(() => null);
            if (!bytes) return textus.ui.notice(t("avatarReadFailed"));
            await view.postMessage({ type: "avatar-file", path: String(picked), bytes, mime: mimeOf(target) });
          } else if (message?.type === "set-avatar") {
            const avatar = String(message.dataUrl || "");
            await ctx.storage.global.set(AVATAR_KEY, avatar);
            await view.postMessage({ type: "avatar-set", avatar });
          } else if (message?.type === "notice") {
            await textus.ui.notice(String(message.message || ""));
          } else if (message?.type === "save") {
            const files = Array.isArray(message.files) ? message.files : [];
            await ensureCardDir();
            for (const file of files) {
              const name = String(file.name || "").replace(/[\\/]/g, "-");
              const bytes = toBytes(file.bytes);
              if (!name || !bytes) continue;
              await textus.files.write(await freeOutputPath(name), bytes);
            }
            await textus.ui.notice(t("saved", CARD_DIR));
            await view.postMessage({ type: "saved" });
          }
        } catch (error) {
          const detail = String(error?.message ?? error);
          await view.postMessage({ type: "error", message: t("saveFailed", detail) }).catch(() => {});
        }
      });
      view.html = await ctx.plugin.readText("page.html");
    },
  }));

};

Object.assign(exports, { factorySettings, safeSettings, relativeAsset, toBytes, exportSettings, exportMeta, assetPathsOf, renderCardPng, renderCardSvg });
