# Skein Collect

The collect entry of the Skein asset loop: one shortcut, one field, and
the thought lands in the open folder's `inbox/` as a raw note.

- **Collect a Note**: **Plugins › Collect a Note** (bind a shortcut to
  the command in Settings › Shortcuts). A one-field form opens; what you
  write becomes `inbox/N-YYYYMMDD-xxxx.md` with the shared front matter
  (no `type` yet - an inbox note is untyped; promotion types it later).
- Notes need an open folder: without one the plugin tells you instead.
- **Assets**: a sidebar tab lists the open folder's `asset-library/` cards,
  grouped as assets, tasks, judgments and collected notes; each row shows
  its status, date and id, and opens the card. The list refreshes when a
  card is created, changed, renamed or deleted. Rows also show the
  read-only labels of ruling 26 - **Observation** while an unused asset is
  younger than the 7-day rule, **Unverified** once it isn't used after
  that, **Recheck** for a confirmed judgment no task has cited in 90 days.

## The confirm flow (D1b)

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
