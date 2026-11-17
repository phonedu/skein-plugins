// skein.collect - D1's first slice, the collect entry. A command (also
// under the Plugins menu) opens a one-field form; what is typed lands as
// a raw note in the open folder's inbox/, carrying the data model's
// shared front matter minus `type`: an inbox note is not typed yet (the
// E-slice spec, 2026-11-17; ruling 29 keeps the host untouched, so
// everything here is plugin-side).
//
// Every textus.* call is in docs/dev/textus.d.ts in the Textus repository.

const t = (key, ...args) => textus.l10n.t(key, ...args);

const pad = (n) => String(n).padStart(2, "0");

/** `YYYY-MM-DDTHH:MM:SS±HH:MM`, the writer's own offset (§4.2's shape). */
function isoLocal(now) {
  const d = new Date(now);
  const off = -d.getTimezoneOffset();
  const sign = off >= 0 ? "+" : "-";
  return (
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` +
    `T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}` +
    `${sign}${pad(Math.floor(Math.abs(off) / 60))}:${pad(Math.abs(off) % 60)}`
  );
}

/** N-YYYYMMDD-xxxx: N marks an untyped note (tasks and assets take their
 *  own prefixes when promotion types them); `rand` gives 4 hex chars. */
function makeId(now, rand) {
  const d = new Date(now);
  return `N-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${rand()}`;
}

const rand4 = () =>
  Math.floor(Math.random() * 0x10000)
    .toString(16)
    .padStart(4, "0");

/** The note's path: id.md under the folder's inbox/. */
const notePath = (id) => `inbox/${id}.md`;

/** The file: the shared front matter (§4.2) without `type`, then the
 *  text as the body. The title quotes through JSON.stringify - a valid
 *  YAML double-quoted scalar for anything the user types. */
function noteText(raw, id, now) {
  const at = isoLocal(now);
  return [
    "---",
    "schema_version: 1",
    "theory_version: 1",
    `id: ${id}`,
    `title: ${JSON.stringify(raw)}`,
    "status: inbox",
    `created_at: ${at}`,
    `updated_at: ${at}`,
    "revision: 1",
    "created_by: skein.collect",
    "source_ids: []",
    "---",
    "",
    raw,
    "",
  ].join("\n");
}

/** Picks a free id (stat, then a fresh one, five tries) and creates the
 *  note. Paths are the open folder's own - relative, so with no folder
 *  open `create` fails and the caller reports it. `create` fails when
 *  the file is there, so the stat keeps us off collisions without 1.7's
 *  `unique`. */
async function putNote(raw) {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const id = makeId(Date.now(), rand4);
    const path = notePath(id);
    if (await textus.files.stat(path)) continue;
    await textus.files.create(path, noteText(raw, id, Date.now()));
    return id;
  }
  throw new Error(t("failed", "no free id"));
}

exports.activate = function (ctx) {
  ctx.subscriptions.push(
    textus.commands.register("skein.collect.capture", async () => {
      const values = await textus.ui.form({
        title: t("formTitle"),
        okLabel: t("ok"),
        fields: [
          {
            key: "text",
            type: "text",
            label: t("fieldLabel"),
            placeholder: t("placeholder"),
          },
        ],
      });
      if (!values) return; // cancelled
      const raw = String(values.text ?? "").trim();
      if (!raw) {
        await textus.ui.message(t("empty"));
        return;
      }
      try {
        const id = await putNote(raw);
        await textus.ui.notice(t("saved", id));
      } catch (error) {
        await textus.ui.message(t("failed", String(error?.message ?? error)), {
          tone: "danger",
        });
      }
    }),
  );
};

// For tests; Textus reads only activate.
exports.makeId = makeId;
exports.isoLocal = isoLocal;
exports.notePath = notePath;
exports.noteText = noteText;
exports.putNote = putNote;
