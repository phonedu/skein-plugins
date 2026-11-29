# Skein Collect

The collect entry of the Skein asset loop: one shortcut, one field, and
the thought lands in the library's `asset-library/inbox/` as a raw note
since 0.5.1: a capture is a card of the loop from the moment it is saved.

## Install

Download `Skein-collect-1.7.4.textusplugin` from the
[release](https://github.com/phonedu/skein-plugins/releases/tag/skein-collect-v1.7.4)
and use **Install from file…** in Textus's Extensions page. Needs Textus
1.4.3 or newer; desktop, iOS and Android.

- **Collect a Note**: **Plugins › Collect a Note** (bind a shortcut to
  the command in Settings › Shortcuts). A one-field form opens; what you
  write becomes `asset-library/inbox/N-YYYYMMDD-xxxx.md` with the shared
  front matter (no `type` yet - an inbox note is untyped; promotion types
  it later). Pre-0.5.1 captures under `<folder>/inbox/` are not migrated.
- Notes need an open folder: without one the plugin tells you instead.
- **Assets**: a sidebar tab lists the open folder's `asset-library/` cards,
  grouped as assets, tasks, judgments and collected notes; each row shows
  its status, date and id, and opens the card. The list refreshes when a
  card is created, changed, renamed or deleted. Rows also show the
  read-only labels of ruling 26 - **Observation** while an unused asset is
  younger than the 7-day rule, **Unverified** once it isn't used after
  that, **Recheck** for a confirmed judgment no task has cited in 90 days.

## The host's look (0.6.0)

The confirm center and the card detail are webview pages, so the host's CSS
variables do not reach them by themselves. The plugin asks the host for its
open colours (`appearance.colors()`, no permission, API 1.6+), derives the
in-between inks (muted, border, subtle, hover, surface), maps the document
colours (`--doc-*`, so a page opened as a tab paints the document's paper,
as the official plugin pages do) and lays them plus the contract's static
tiers (type, spacing, radii, bars) as variables on each page;
`appearance.onDidChange` lays them again when the theme or a palette
changes. The pages only set properties - they never pick a colour.

## The confirm flow (D1b)

Confirming a task into `blocked` writes the request's reason to the
card's `blocked_reason` field; leaving `blocked` clears it since 0.5.1.

Changes never happen by clicking them through: a change is *asked for*,
then waits in the confirm center.

- **Ask to change status…**: a row's right-click menu, or **Plugins › Ask
  to change status…**. Pick the card and one of the targets the state
  machine allows (contract §5), pick the evidence an activation or a
  judgment confirmation needs, and write one line of why. The request lands
  in the queue; the card is untouched.
- **Confirm center**: **Plugins › Confirm center** (a page of the plugin's
  own, in a tab). Left: what is waiting; middle: the card and the exact
  change as a diff; right: the evidence. **Confirm** re-reads the card,
  checks its `revision` and the gates, writes the old version to
  `asset-library/_history/<card-id>/`, and changes the file. **Reject**
  asks why and drops the request. **Later** hides it for an hour.
  - A card changed since the request shows a conflict and cannot be
    confirmed; ask again after reading it.
  - A task asked to finish without an `actual_outcome` offers to fill the
    result in the same change, or to become blocked instead (ruling 28).
  - Requests expire after 24 hours; confirming or rejecting one takes the
    next one into focus (ruling 22).
  - At phone width the page is a single column: the list, then the item
    with the evidence under the diff, with Back. The phone entry itself is
    host work (D3).
- **Record a use…**: a row's right-click menu on an active asset (ruling
  27). Counters and `last_used_at` change on the card, one line goes to
  `asset-library/_usage/<card-id>.jsonl`; `verified_count` does not change.
- **No data leaves the Markdown files**: the pending queue lives in the
  folder's `.textus/plugins/skein.collect/` (with an append-only
  `audit.jsonl`), so nothing about a card is stored outside the vault.

## The card detail (D1e)

A row of the Assets tab, or **View details** in its right-click menu,
opens the card's own page instead of the raw Markdown. **Open the card**
there is the old behaviour.

- **Content**: the card's body, and the fields its type has - an asset's
  boundary (where it applies, where it fails, a counterexample), trigger
  and reuse form; a task's expected outcome, actual outcome and variance.
  Missing fields say so; nothing is invented.
- **Evidence, the source chain**: the cards its `source_ids` name (a card
  that is gone is marked as missing), and the cards citing it. A linked
  card opens its own detail; **Back** returns along the chain.
- **History**: `use_count`, `verified_count` and `last_used_at` first, then
  the reuse results (`better` / `same` / `worse` / not rated) counted apart
  from verification, then each `_usage/<card-id>.jsonl` line (`at`,
  context, result, task), newest first. Below them, the `_history/`
  snapshots: **Compare** shows the diff from that version to the card as it
  is now, **Open** opens the snapshot. A snapshot belongs to its own card
  and nothing else can be opened through this page.
- **Writes still ask**: **Ask to change status…** and **Record a use…** run
  the same D1b request/use paths as the list. A request waiting for this
  card is shown with a way into the confirm center. The detail page itself
  writes nothing.
- At phone width the page is the same single column, opened full-screen
  from the plugin launcher; fields stack and the controls reach touch
  height.

## AI tools (D1c)

The plugin offers Textus AI the Agent contract's seven tools, registered
with `textus.ai.registerTool` and declared in the manifest:

- **search_notes**: search the asset library by title, body or tags;
  archived cards are excluded unless asked for.
- **read_note**: the full card, its evidence, its outbound and inbound
  cards, and optionally its `_history/` snapshots.
- **resolve_assets_for_trigger**: active assets whose trigger stage
  matches the current step, with their boundaries and reuse form.
- **create_draft**: one task, judgment or asset draft in the library;
  judgments and assets need a source; it never creates active cards.
- **propose_patch**: field-level changes in the confirm queue, no file
  written; a stale `expectedRevision` is refused.
- **request_confirm**: a pending status change only; it never changes the
  card, and activation/confirmation need evidence.
- **record_use**: one use of an active asset; `use_count` and
  `last_used_at` move, `verified_count` does not.

They return the Agent contract's `ToolResult` envelope as JSON, enforce
the contract's limits and a per-minute rate limit. Writes require a
`requestId`; the same id returns the same result for 24 hours, so a retry
does not create a second draft or count a use twice. Proposals and
transitions share the confirm center's pending queue and audit log.

Part of the Skein fork's notes-agent line (D1's first slices). The raw
notes' shape follows the fork's data model: stable `id`, `revision` for
optimistic concurrency, `source_ids` for provenance. `confirm-core.js`
holds the pure part - the front matter edited as text, the diff, the state
machine and its gates, the labels, the pending rules; `host.js` does the
file I/O and the dialogs; `tools.js` holds the AI tool layer.

## Development

Clone the toolchain beside this repository:

```bash
git clone https://github.com/CatVinci-Studio/textus-plugins.git ../textus-plugins
```

Then:

```bash
node ../textus-plugins/packages/textus-plugin/cli.mjs check .   # manifest/API check
node --test *.test.mjs                                          # unit tests (stand-in Textus)
```

Load it in Textus: **Settings › Extensions › Plugins › Load a plugin
folder…**, and pick this folder.
