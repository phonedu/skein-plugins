# Skein Share Card

Turn the document in front into a shareable PNG card, a long image, or a set of paged cards. The plugin includes Memo, Ruled Notebook, Dark Bulletin, Magazine, Warm Paper and Grid templates, keeps rendering local to Textus, and every template is a complete set of the same settings you can edit by hand.

![Memo template](https://github.com/phonedu/skein-plugins/raw/master/docs/screenshots/share-card-memo.jpg)

## Install

Download `Skein-share-card-1.10.1.textusplugin` from the
[release](https://github.com/phonedu/skein-plugins/releases/tag/skein-share-card-v1.10.1)
and use **Install from file…** in Textus's Extensions page. Needs Textus 1.4.11
or newer; desktop only.

## Use

Run **Plugins › Share Card** with a document in front. Adjust the five setting groups, choose long or paged output and 1x or 2x, then use **Save to library**. Files are written under `附件/卡片/`.
Move saved files with the file manager when another location is needed.

**Look** offers a solid, gradient or transparent background (with an angle), and a texture — grid, dots or diagonal lines — with its own strength.

**Watermark**: Content › Watermark takes a line of text, Content › Watermark position puts it in one of the four card corners, and Content › Watermark opacity fades it. It sits in the card margin, so it never moves the byline or the page number.

**Paged output** splits by height by default; Layout › Pagination can split at every `##` heading instead. A line holding only `<!-- pagebreak -->` breaks the page wherever you put it. Draw the number as `01`, `1` or `1 / 4` under Layout › Page number style.

**Save PDF** writes the whole page set as one PDF (page images, so no selectable text); **Save ZIP** packs the same PNGs into one file. Both take their pages from the preview, so the count and order are exactly what you see. A transparent background is flattened onto white in the PDF.

**File › Export › PNG card** writes one image of the whole note with the usual save dialog, using the settings saved with **Set as default**. **File › Export › SVG card** writes the same card as a vector file (pictures inlined, text and shapes vector). Both are a single file; for the whole paged set use Save to library, Save PDF or Save ZIP in the preview.

Front matter keys `title`, `author`, `date`, `source`, `source_url`, `book`, `avatar`, and `logo` are recognized.

**Avatar**: Content › Avatar sets a picture once — pick any image in the open folder — and it is stored with the plugin, so every card after that uses it without touching the note. A note's own `avatar:` front matter still wins. Relative images, avatars, and logos must be inside the open folder.

## Tests

Run `node --test test/*.mjs` from this directory. The host tests load the plugin harness from a `textus-plugins` checkout beside this repository; point `TEXTUS_PLUGINS_DIR` at one elsewhere.

## Implementation notes

The rasterizer is implemented in `rasterize.js`: it clones the card, inlines computed styles, serializes it through an SVG `foreignObject`, draws that SVG into a canvas, and returns PNG bytes. It follows the same technique as `html-to-image`, but no third-party package or asset is bundled.

When page resources change, update the plugin version and the matching `?v=1.10.1` values in `page.html` together.

## Known limitations

- Inline and block formulas are shown as monospace text, not rendered with KaTeX.
- There is no phone interface in v1.
- Preview images are limited to files inside the open folder. Unreadable images become alt-text placeholders.
- A heading paired with its following block, protected list, code block, table, or other oversized block that is taller than a page occupies its own page and is reduced slightly; it is not split internally.
- `foreignObject` output is verified for Chromium/WebView2 only; macOS WKWebView still needs device testing.
