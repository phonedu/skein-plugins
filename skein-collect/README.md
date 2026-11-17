# Skein Collect

The collect entry of the Skein asset loop: one shortcut, one field, and
the thought lands in the open folder's `inbox/` as a raw note.

- **Collect a Note**: **Plugins › Collect a Note** (bind a shortcut to
  the command in Settings › Shortcuts). A one-field form opens; what you
  write becomes `inbox/N-YYYYMMDD-xxxx.md` with the shared front matter
  (no `type` yet - an inbox note is untyped; promotion types it later).
- Notes need an open folder: without one the plugin tells you instead.

Part of the Skein fork's notes-agent line (D1's first slice). The raw
notes' shape follows the fork's data model: stable `id`, `revision` for
optimistic concurrency, `source_ids` for provenance - so the later
promotion, confirm and asset slices can pick these files up as they are.

## Development

Clone the toolchain beside this repository:

```bash
git clone https://github.com/CatVinci-Studio/textus-plugins.git ../textus-plugins
```

Then:

```bash
node ../textus-plugins/packages/textus-plugin/cli.mjs check .   # manifest/API check
node --test host.test.mjs                                       # unit tests (stand-in Textus)
```

Load it in Textus: **Settings › Extensions › Plugins › Load a plugin
folder…**, and pick this folder. For the fork's plugin e2e
(e2e/collect-plugin.spec.ts), copy this folder into the checkout as
plugins/skein.collect.
