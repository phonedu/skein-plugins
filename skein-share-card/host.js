"use strict";

const core = exports.ShareCardCore;
const VIEW = "skein.share-card.preview";
const DEFAULTS_KEY = "defaults";
const CARD_DIR = "附件/卡片";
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
  if (!raw || /^(?:data:|https?:|[A-Za-z]:|\/)/i.test(raw)) return null;
  const base = documentPath ? textus.path.dirname(documentPath) : "";
  const joined = textus.path.normalize(textus.path.join(base, decodeURIComponent(raw)));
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

exports.activate = function (ctx) {
  ctx.subscriptions.push(
    textus.commands.register("skein.share-card.open", async () => {
      const markdown = await textus.editor.getText();
      const path = await textus.editor.getPath();
      if (markdown == null) return textus.ui.message(t("noDocument"));
      await textus.layout.openView(VIEW, { title: t("name"), state: { path, markdown } });
    }),
  );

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
            await view.postMessage({ type: "init", state, defaults: safeSettings(await ctx.storage.global.get(DEFAULTS_KEY)), factory: factorySettings() });
          } else if (message?.type === "set-defaults") {
            await ctx.storage.global.set(DEFAULTS_KEY, safeSettings(message.settings));
            await view.postMessage({ type: "defaults-set" });
          } else if (message?.type === "asset") {
            const path = relativeAsset(state.path, message.path);
            const bytes = path ? await textus.files.read(path).catch(() => null) : null;
            await view.postMessage({ type: "asset", requestId: message.requestId, path: message.path, ...(bytes ? { bytes, mime: mimeOf(path) } : { error: true }) });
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

Object.assign(exports, { factorySettings, safeSettings, relativeAsset, toBytes });
