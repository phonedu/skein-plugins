# Skein plugins

Plugins for [Textus](https://github.com/phonedu/Skein), the Skein fork. Each
plugin lives in its own folder, has its own version (starting at `1.0.0`), and
ships as a `.textusplugin` package on this repository's releases.

## Install

1. Open **Settings › Extensions** in Textus.
2. Choose **Install from file…** and pick the plugin's `.textusplugin` from its
   release below.

Every plugin keeps a short README in its folder with what it does, what it
needs, and how to use it.

## skein.collect — the asset loop

One shortcut, one field, and the thought lands in the library's
`asset-library/inbox/` as a raw note. A sidebar tab lists the folder's
`asset-library/` cards — assets, tasks, judgments and collected notes — with
each row's status, date and id; a card opens into its own page.

- Release: [skein.collect 1.7.4](https://github.com/phonedu/skein-plugins/releases/tag/skein-collect-v1.7.4)
- Package: `Skein-collect-1.7.4.textusplugin`
- Requires Textus 1.4.3+; desktop, iOS and Android
- Read more: [skein-collect/README.md](skein-collect/README.md)

## skein.share-card — a note as a picture

Turns the open note into a shareable PNG card, 1080 px wide: memo, ruled
notebook, dark bulletin, magazine, warm paper or grid, with paper and
title-rule settings under them, ratio presets from 1:1 to 16:9 (plus custom
sizes) and 1x or 2x output. Paged output splits by height or at every `##`
heading. **Save to library** writes the card under `附件/卡片/`; **File › Export**
writes one image straight from the document, as PNG or as a vector SVG; the
preview also saves the whole page set as one PDF or one ZIP. Set your own avatar
once under Content and it is kept for every card; a watermark can sit in any of
the four corners at its own opacity. The preview's zoom never changes the
exported size.

| Memo | Dark bulletin |
| --- | --- |
| ![Memo template](docs/screenshots/share-card-memo.jpg) | ![Dark bulletin template](docs/screenshots/share-card-bulletin.jpg) |

- Release: [skein.share-card 1.10.1](https://github.com/phonedu/skein-plugins/releases/tag/skein-share-card-v1.10.1)
- Package: `Skein-share-card-1.10.1.textusplugin`
- Requires Textus 1.4.11+; desktop only
- Read more: [skein-share-card/README.md](skein-share-card/README.md)
