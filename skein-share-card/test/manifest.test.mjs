import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const manifest = JSON.parse(await readFile(new URL("../textus-plugin.json", import.meta.url), "utf8"));
const languages = ["en", "zh", "zh-Hant", "ja", "ko", "es", "fr", "de", "ru", "pt"];
const shortLabels = {
  en: ["Style", "Content", "Layout", "Look", "Type"],
  zh: ["样式", "内容", "版面", "外观", "字排"],
  "zh-Hant": ["樣式", "內容", "版面", "外觀", "字排"],
  ja: ["スタイル", "内容", "配置", "外観", "文字"],
  ko: ["스타일", "내용", "배치", "모양", "글자"],
  es: ["Estilo", "Texto", "Diseño", "Aspecto", "Letra"],
  fr: ["Style", "Contenu", "Page", "Aspect", "Police"],
  de: ["Stil", "Inhalt", "Layout", "Optik", "Text"],
  ru: ["Стиль", "Контент", "Макет", "Вид", "Шрифт"],
  pt: ["Estilo", "Texto", "Layout", "Aspeto", "Letra"],
};

test("manifest version invalidates cached page resources", () => {
  assert.equal(manifest.version, "1.10.1");
});

test("manifest has the same complete localization keys for all ten languages", () => {
  assert.deepEqual(Object.keys(manifest.l10n).sort(), [...languages].sort());
  const expected = Object.keys(manifest.l10n.en).sort();
  assert.ok(expected.length > 60);
  for (const language of languages) assert.deepEqual(Object.keys(manifest.l10n[language]).sort(), expected, language);
});

test("manifest declares the required identity, platform, engine and permissions", () => {
  assert.equal(manifest.id, "skein.share-card");
  assert.equal(manifest.publisher, "skein");
  assert.deepEqual(manifest.platforms, ["desktop"]);
  assert.equal(manifest.engines.textus, ">=1.4.11");
  assert.deepEqual(manifest.permissions, ["editor.read", "files.read", "files.write"]);
  assert.deepEqual(manifest.main, ["card-core.js", "render-card.js", "rasterize.js", "host.js"]);
  assert.deepEqual(manifest.activationEvents, ["onStartupFinished"]);
  assert.equal("exportLabel" in manifest.l10n.en, false);
});

test("localization describes the library location and corrects Japanese and Korean metadata", () => {
  for (const messages of Object.values(manifest.l10n)) {
    assert.doesNotMatch(messages.exportHint, /File\s*›|Export\s*›|文件\s*›|导出\s*›|檔案\s*›|匯出\s*›|ファイル\s*›|내보내기\s*›|Archivo\s*›|Exporter\s*›|Datei\s*›|Экспорт\s*›|Ficheiro\s*›/i);
    assert.match(messages.exportHint, /附件\/卡片\//);
  }
  assert.notEqual(manifest.l10n.ja.metaBadge, "Front matter: title · author · date · source");
  assert.notEqual(manifest.l10n.ko.metaBadge, "Front matter: title · author · date · source");
  assert.match(manifest.l10n.ko.rust, /적갈|녹슨/);
});

test("all languages provide compact section labels and a full export hint title", () => {
  const keys = ["styleShort", "contentShort", "layoutShort", "appearanceShort", "typeShort"];
  for (const language of languages) {
    const messages = manifest.l10n[language];
    assert.deepEqual(keys.map((key) => messages[key]), shortLabels[language], language);
    assert.equal(messages.exportHint, "附件/卡片/", language);
    assert.ok(messages.exportHintTitle.length > messages.exportHint.length, language);
  }
});
