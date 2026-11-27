// skein.collect - the collect entry and, since D1b, the confirm flow.
//
// Collect (D1a): a command opens a one-field form; what is typed lands as a
// raw note in the open folder's inbox/, carrying the data model's shared
// front matter minus `type`: an inbox note is not typed yet.
//
// Confirm (D1b): the asset list's rows can ask to change a card's status or
// record a use, and the confirm center (confirm.html, a page of the plugin's)
// shows the pending requests with their diff and evidence. Walking a card
// through the state machine is this file's job: it reads the card, checks the
// contract's gates, writes the old version to `_history/`, and changes the
// file only if its `revision` is still the one the request was made on. The
// rules themselves are pure and live in confirm-core.js.
//
// Every textus.* call is in docs/dev/textus.d.ts in the Textus repository.

const t = (key, ...args) => textus.l10n.t(key, ...args);

const core = exports.confirmCore;
const review = exports.reviewCore;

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

/** The note's path: id.md in the library's inbox - the same folder a
 *  create_draft task lands in (ruling 60), so a capture is a card of the
 *  loop from the moment it is saved. */
const notePath = (id) => `asset-library/inbox/${id}.md`;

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

/** A typed draft's id and folder: tasks start in the library's inbox,
 *  judgments and assets in their own folders. */
const DRAFT_PREFIX = { task: "T", judgment: "J", asset: "A" };
const DRAFT_DIR = { task: "inbox", judgment: "judgments", asset: "assets" };

function draftId(type, now, rand) {
  const d = new Date(now);
  return `${DRAFT_PREFIX[type]}-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${rand()}`;
}

const yamlList = (key, items) =>
  items.length
    ? [`${key}:`, ...items.map((item) => `  - ${JSON.stringify(item)}`)]
    : [`${key}: []`];

/** The new card's Markdown: the shared front matter, its type and draft
 *  status, then the body. `rationale` is kept in the audit log, never here. */
function draftText(input, id, now) {
  const at = isoLocal(now);
  const type = input.type;
  const lines = [
    "---",
    "schema_version: 1",
    "theory_version: 1",
    `id: ${JSON.stringify(id)}`,
    `title: ${JSON.stringify(input.title)}`,
    `type: ${type}`,
    `status: ${type === "task" ? "inbox" : "draft"}`,
    `created_at: ${at}`,
    `updated_at: ${at}`,
    "revision: 1",
    "created_by: agent",
    ...yamlList("source_ids", list(input.sourceIds)),
  ];
  const tags = list(input.tags);
  if (tags.length) lines.push(...yamlList("tags", tags));
  if (text(input.expectedOutcome))
    lines.push(`expected_outcome: ${JSON.stringify(input.expectedOutcome)}`);
  if (type === "asset") {
    if (text(input.reuseForm)) lines.push(`reuse_form: ${input.reuseForm}`);
    const boundary = input.boundary;
    if (boundary && typeof boundary === "object") {
      lines.push("boundary:");
      for (const [key, value] of [
        ["applies_when", boundary.appliesWhen],
        ["fails_when", boundary.failsWhen],
      ]) {
        const items = list(value);
        if (items.length)
          lines.push(`  ${key}:`, ...items.map((item) => `    - ${JSON.stringify(item)}`));
      }
      if (text(boundary.counterexample))
        lines.push(`  counterexample: ${JSON.stringify(boundary.counterexample)}`);
    }
    const trigger = input.trigger;
    if (trigger && typeof trigger === "object" && text(trigger.stage))
      lines.push(
        "trigger:",
        `  stage: ${trigger.stage}`,
        `  label: ${JSON.stringify(text(trigger.label))}`,
      );
  }
  lines.push("---", "", text(input.body), "");
  return lines.join("\n");
}

/** Creates one draft card, validating its type, limits and sources. The
 *  caller (D1c's tool layer) owns the requestId idempotency. */
async function createDraft(input) {
  const type = text(input?.type);
  if (!DRAFT_PREFIX[type])
    throw fail("VALIDATION_FAILED", "type must be task, judgment or asset");
  const title = text(input.title);
  if (!title) throw fail("VALIDATION_FAILED", "title is required");
  if (title.length > 120) throw fail("VALIDATION_FAILED", "title is too long");
  const body = text(input.body);
  if (body.length > 20_000) throw fail("VALIDATION_FAILED", "body is too long");
  const sourceIds = list(input.sourceIds);
  if (sourceIds.length > 20)
    throw fail("VALIDATION_FAILED", "too many source ids");
  const records = await loadRecords();
  if (!records) throw fail("STORAGE_UNAVAILABLE", "no folder is open");
  const known = new Set(records.map((record) => record.key));
  const missing = sourceIds.find((id) => !known.has(id));
  if (missing)
    throw fail("VALIDATION_FAILED", `no card ${missing} in the library`);
  if (type !== "task" && !sourceIds.length)
    throw fail("VALIDATION_FAILED", "a judgment or asset needs a source");

  for (let attempt = 0; attempt < 5; attempt += 1) {
    const id = draftId(type, Date.now(), rand4);
    const path = `asset-library/${DRAFT_DIR[type]}/${id}.md`;
    if (await textus.files.stat(path)) continue;
    await textus.files.create(path, draftText({ ...input, type, title, body, sourceIds }, id, Date.now()));
    await appendAudit({
      kind: "create",
      cardId: id,
      type,
      origin: "agent",
      rationale: text(input.rationale),
    });
    return {
      id,
      type,
      status: type === "task" ? "inbox" : "draft",
      revision: 1,
      path: path.replace(/^asset-library\//, ""),
    };
  }
  throw fail("STORAGE_UNAVAILABLE", "no free draft id");
}

/** `/` in a path, whichever separator the host gave: the containment
 *  checks below name `_history/` and `_usage/` the same way everywhere. */
const norm = (path) => String(path ?? "").replace(/\\/g, "/");

/** The kind a card has: its `type` when written, else the folder it sits in
 *  (an untyped inbox note has no `type` yet). */
function cardKind(path, frontmatter) {
  const type = frontmatter?.type;
  if (["asset", "task", "judgment"].includes(type)) return type;
  const at = norm(path);
  if (at.includes("/assets/")) return "asset";
  if (at.includes("/tasks/")) return "task";
  if (at.includes("/judgments/")) return "judgment";
  return "inbox";
}

const KINDS = ["asset", "task", "judgment", "inbox"];
const KIND_LABEL = {
  asset: "typeAsset",
  task: "typeTask",
  judgment: "typeJudgment",
  inbox: "typeInbox",
};
const KIND_ICON = {
  asset: "star",
  task: "task",
  judgment: "tag",
  inbox: "file",
};
const STATUS_LABEL = {
  inbox: "statusInbox",
  active: "statusActive",
  draft: "statusDraft",
  blocked: "statusBlocked",
  done: "statusDone",
  confirmed: "statusConfirmed",
  deprecated: "statusDeprecated",
  archived: "statusArchived",
};

/** Status labels shown for a request's target. */
const TARGET_LABEL = {
  active: "targetActive",
  blocked: "targetBlocked",
  done: "targetDone",
  archived: "targetArchived",
  confirmed: "targetConfirmed",
  deprecated: "targetDeprecated",
};

const LABEL_TEXT = {
  observation: "labelObservation",
  unverified: "labelUnverified",
  recheck: "labelRecheck",
};

/** The trigger stages and reuse forms, in words (§4.3 of the plan). */
const TRIGGER_LABEL = {
  before_delivery: "triggerBeforeDelivery",
  during_task: "triggerDuringTask",
  after_result: "triggerAfterResult",
  on_demand: "triggerOnDemand",
};
const REUSE_LABEL = {
  checklist: "reuseChecklist",
  template: "reuseTemplate",
  prompt: "reusePrompt",
  script: "reuseScript",
  decision_table: "reuseDecisionTable",
  doc: "reuseDoc",
};

/** The cards `{ path, frontmatter }` a card's own record; an untyped note
 *  stays `inbox`, whose valid targets are none (promotion comes later). */
function cardRecord(card) {
  const fm = card.frontmatter ?? {};
  const type = cardKind(card.path, fm);
  const id = String(fm.id ?? "").trim();
  return {
    path: card.path,
    rel: card.rel || card.path,
    fm,
    type,
    status: String(fm.status ?? (type === "inbox" ? "inbox" : "draft")),
    id,
    key: id || card.path,
    title:
      String(fm.title ?? "").trim() ||
      norm(card.path).split("/").pop().replace(/\.md$/i, ""),
  };
}

const text = (value) => String(value ?? "").trim();
const list = (value) =>
  Array.isArray(value) ? value.filter((x) => text(x)) : [];

/** The list's rows from `{ path, frontmatter }`, groups in workflow order,
 *  newest first inside a group. Pure, so the test does not need Textus.
 *  `options` adds the read-only labels (ruling 26) and the row actions. */
function assetItems(cards, options) {
  const opts = options || {};
  return cards
    .filter(
      (card) =>
        card.path &&
        !norm(card.path).includes("/_history/") &&
        !norm(card.path).includes("/_usage/") &&
        !norm(card.path).includes("/_reviews/"),
    )
    .map((card) => {
      const record = cardRecord(card);
      const labels = core
        ? core.labelsFor(
            { id: record.id, type: record.type, status: record.status, fm: record.fm },
            { now: opts.now ?? Date.now(), referenced: opts.referenced },
          )
        : [];
      const dates = text(record.fm.updated_at).slice(0, 10);
      const description = [dates, ...labels.map((key) => t(LABEL_TEXT[key]))]
        .filter(Boolean)
        .join(" · ");
      const actions = [
        {
          label: t("openDetailAction"),
          command: "skein.collect.openDetail",
          args: [record.path],
        },
      ];
      if (core && core.validTargets(record.type, record.status).length)
        actions.push({
          label: t("requestAction"),
          command: "skein.collect.requestTransition",
          args: [record.path],
        });
      if (record.type === "asset" && record.status === "active")
        actions.push({
          label: t("recordUseAction"),
          command: "skein.collect.recordUse",
          args: [record.path],
        });
      return {
        kind: record.type,
        status: record.status,
        title: record.title,
        id: record.id,
        updated: text(record.fm.updated_at),
        path: record.path,
        labels,
        actions,
        description,
      };
    })
    .sort(
      (a, b) =>
        KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind) ||
        b.updated.localeCompare(a.updated) ||
        a.title.localeCompare(b.title),
    )
    .map((card) => ({
      id: card.path,
      label: card.title,
      description: card.description || undefined,
      detail: card.id || undefined,
      group: t(KIND_LABEL[card.kind]),
      icon: KIND_ICON[card.kind],
      badge: {
        text: t(STATUS_LABEL[card.status] ?? card.status),
        tone:
          card.status === "active" || card.status === "confirmed"
            ? "accent"
            : card.status === "blocked"
              ? "danger"
              : card.status === "archived" || card.status === "deprecated"
                ? "muted"
                : "warning",
      },
      location: { path: card.path, line: 0 },
      actions: card.actions.length ? card.actions : undefined,
      data: card,
    }));
}

/** Reads the asset library's cards. The open folder is Textus's; with no
 *  folder there is nothing to list. A malformed card is still a row.
 *  `_history/` and `_usage/` are the plugin's own copies, not cards. */
async function loadAssetCards() {
  const root = await textus.files.root();
  if (!root) return null;
  const found = await textus.files.find("asset-library/**/*.md").catch(() => []);
  const cards = await Promise.all(
    found
      .filter(({ path }) => {
        const at = norm(path);
        return (
          !at.includes("/_history/") &&
          !at.includes("/_usage/") &&
          !at.includes("/_reviews/")
        );
      })
      .map(async ({ path, rel }) => {
        const frontmatter = await textus.files.frontmatter
          .get(path)
          .catch(() => ({}));
        return { path, rel: rel || path, frontmatter };
      }),
  );
  return cards;
}

// ---------------------------------------------------------------
// The pending queue, its audit log and the files it writes
// ---------------------------------------------------------------

const PENDING_KEY = "pending";
const AUDIT_FILE = "audit.jsonl";

let project = null;

const fail = (code, detail) => {
  const error = new Error(detail || code);
  error.code = code;
  return error;
};

/** The queue as stored: `ctx.storage.project` (`.textus/plugins/<id>/`). */
async function readPending() {
  const value = await project.get(PENDING_KEY);
  return Array.isArray(value) ? value : [];
}

async function writePending(pending) {
  await project.set(PENDING_KEY, pending);
}

/** Append-only, per the contract §7: one JSON line per decision. */
async function appendAudit(entry) {
  let before = "";
  try {
    before = (await project.readText(AUDIT_FILE)) ?? "";
  } catch {
    before = "";
  }
  const line = `${JSON.stringify({ at: new Date().toISOString(), ...entry })}\n`;
  await project.writeText(AUDIT_FILE, before + line);
}

/** The card as it is before a change, under `_history/<card-id>/`. Names
 *  are unique: a retried write leaves two snapshots rather than none. */
async function saveHistory(cardId, textValue) {
  const id = text(cardId) || "card";
  const safe = id.replace(/[^A-Za-z0-9._-]+/g, "_");
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  await textus.files.create(
    `asset-library/_history/${safe}/${stamp}.md`,
    textValue,
    { unique: true },
  );
}

/** The body after the front matter, for an evidence card's one-line gist. */
function snippetOf(textValue) {
  const fm = core.splitFrontMatter(textValue);
  const body = fm.start < 0 ? textValue : fm.lines.slice(fm.bodyStart).join("\n");
  return body.trim().slice(0, 200);
}

/** One use, in `asset-library/_usage/<card-id>.jsonl` - D1e surfaces the
 *  history; the counters on the card stay the truth for the metrics. */
async function appendUsage(cardId, entry) {
  const safe = text(cardId).replace(/[^A-Za-z0-9._-]+/g, "_") || "card";
  const path = `asset-library/_usage/${safe}.jsonl`;
  let before = "";
  try {
    before = (await textus.files.readText(path)) ?? "";
  } catch {
    before = "";
  }
  await textus.files.writeText(path, before + `${JSON.stringify(entry)}\n`);
}

/** The records of every card in the library, or null with no folder. */
async function loadRecords() {
  const cards = await loadAssetCards();
  if (!cards) return null;
  return cards.map(cardRecord);
}

function referencedByTasks(records) {
  return records
    .filter((record) => record.type === "task")
    .flatMap((record) => list(record.fm.source_ids).map(String));
}

// ---------------------------------------------------------------
// A card's detail: its content, its source chain and its history
// (D1e; §7.5 of the plan)
// ---------------------------------------------------------------

const DETAIL_VIEW = "skein.collect.detail";
const HISTORY_LIMIT = 50;
const USAGE_LIMIT = 100;
/** A card body larger than this is shown from its start only; a page is
 *  not a place to draw a whole book. */
const MAX_CARD_BODY = 200_000;

/** The name `saveHistory`/`appendUsage` give a card's own files. */
const safeName = (key) =>
  text(key).replace(/[^A-Za-z0-9._-]+/g, "_") || "card";
const historyDir = (key) => `asset-library/_history/${safeName(key)}/`;
const usagePath = (key) => `asset-library/_usage/${safeName(key)}.jsonl`;

/** The body after the front matter. */
function bodyOf(textValue) {
  const fm = core.splitFrontMatter(textValue);
  return fm.start < 0
    ? textValue
    : fm.lines.slice(fm.bodyStart).join("\n");
}

const listText = (value) =>
  list(value)
    .map((item) => text(item))
    .filter(Boolean);

/** The open detail pages, by view: the card each one shows. `detailWanted`
 *  is the card the page should show even before its frame has connected:
 *  a tab that comes back is rebuilt with the state it saved, which may not
 *  be the card just asked for. */
const detailPages = new Map();
let detailWanted = null;
let pushDetail = async () => {};

/** Whether `path` is one of the card's own `_history/` snapshots: a
 *  vault-relative path directly under that card's folder, never an
 *  absolute path, a `..` climb, another card's folder or a subfolder. The
 *  page sends the path back, so it is checked before a read or an open. */
function inHistory(key, path) {
  const at = norm(path);
  if (!at || at.includes("..") || at.startsWith("/") || /^[A-Za-z]:\//.test(at))
    return false;
  const dir = historyDir(key);
  if (!at.startsWith(dir)) return false;
  const rest = at.slice(dir.length);
  return rest.length > 0 && !rest.includes("/");
}

/** One card's use log: `{ total, counts, rows }`, newest first. A line
 *  that is not JSON is counted and skipped, never shown as a use. */
async function loadUsage(key) {
  let raw = "";
  try {
    raw = (await textus.files.readText(usagePath(key))) ?? "";
  } catch {
    raw = "";
  }
  const entries = [];
  let skipped = 0;
  for (const line of raw.split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      const entry = JSON.parse(line);
      // A line is one use, written by appendUsage: an object with a time.
      // Arrays, null and objects without `at` are not uses.
      if (
        !entry ||
        typeof entry !== "object" ||
        Array.isArray(entry) ||
        typeof entry.at !== "string" ||
        !text(entry.at)
      )
        throw new Error("not a use");
      const result = typeof entry.result === "string" ? entry.result : "";
      entries.push({
        at: text(entry.at),
        context: typeof entry.context === "string" ? entry.context : "",
        result: ["better", "same", "worse"].includes(result) ? result : "",
        taskId: typeof entry.taskId === "string" ? entry.taskId : "",
      });
    } catch {
      skipped += 1;
    }
  }
  const counts = { better: 0, same: 0, worse: 0, none: 0 };
  for (const entry of entries) counts[entry.result || "none"] += 1;
  // Newest first by the use's own time: a backfill appends an older use
  // at the end of the log and still reads below the newer ones.
  entries.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  return {
    total: entries.length,
    skipped,
    counts,
    rows: entries.slice(0, USAGE_LIMIT),
    truncated: entries.length > USAGE_LIMIT,
  };
}

/** The card's `_history/` snapshots, newest first. Only the card's own
 *  folder: `find` may return more than the glob asks for. */
async function loadHistory(key) {
  const dir = historyDir(key);
  const files = await textus.files
    .find(`${dir}*.md`)
    .catch(() => []);
  const own = files
    .map((file) => file.rel || file.path)
    .filter((at) => norm(at).endsWith(".md") && inHistory(key, at))
    .sort((a, b) => norm(b).localeCompare(norm(a)))
    .slice(0, HISTORY_LIMIT);
  const rows = [];
  for (const at of own) {
    const fm = await textus.files.frontmatter
      .get(at)
      .catch(() => ({}));
    rows.push({
      // Vault-relative: the page sends it back for a diff or an open,
      // and the host resolves it inside the vault.
      path: at,
      rel: at,
      at: text(fm.updated_at) || text(fm.created_at),
      revision: Number(fm.revision ?? 0),
      title: text(fm.title),
    });
  }
  return rows;
}

/** The first card a directly opened detail page shows: an asset first,
 *  then a task, a judgment and a collected note, newest first. */
function defaultDetailPath(records) {
  const order = { asset: 0, task: 1, judgment: 2, inbox: 3 };
  return (
    [...records].sort(
      (a, b) =>
        (order[a.type] ?? 9) - (order[b.type] ?? 9) ||
        text(b.fm.updated_at).localeCompare(text(a.fm.updated_at)),
    )[0]?.path ?? null
  );
}

/** Everything the detail page draws: the card's content, its sources and
 *  the cards that cite it, its uses and its `_history/` versions. */
async function cardDetail(cardPath) {
  const records = await loadRecords();
  const empty = {
    folder: records != null,
    now: Date.now(),
    card: null,
    sources: [],
    citedBy: [],
    usage: null,
    history: [],
    pending: { count: 0, items: [] },
  };
  if (!records) return empty;
  const record = records.find(
    (candidate) =>
      candidate.path === cardPath ||
      candidate.rel === cardPath ||
      candidate.key === cardPath ||
      candidate.id === cardPath,
  );
  if (!record) return empty;
  const textValue = await textus.files
    .readText(record.path)
    .catch(() => null);
  if (textValue == null) return empty;

  const now = Date.now();
  const body = bodyOf(textValue);
  const fm = record.fm || {};
  const ref = (source) => ({
    id: source.key,
    title: source.title,
    type: source.type,
    typeLabel: t(KIND_LABEL[source.type]),
    status: source.status,
    statusLabel: t(STATUS_LABEL[source.status] ?? source.status),
    updated: text(source.fm.updated_at),
    path: source.path,
    rel: source.rel || source.path,
  });
  const findRecord = (id) =>
    records.find((candidate) => candidate.key === id || candidate.id === id);
  const sources = listText(fm.source_ids).map((id) => {
    const source = findRecord(id);
    return source ? ref(source) : { id, missing: true };
  });
  const citedBy = records
    .filter(
      (other) =>
        other.key !== record.key &&
        listText(other.fm.source_ids).some(
          (id) => id === record.key || id === record.id,
        ),
    )
    .map(ref);
  const pending = core
    .visiblePending(await readPending().catch(() => []), now)
    .filter((req) => req.cardId === record.key)
    .map((req) => ({
      id: req.id,
      target: req.target,
      targetLabel: req.target ? STATUS_TARGET(req.target) : "",
      createdAt: req.createdAt,
    }));
  const boundary =
    fm.boundary && typeof fm.boundary === "object" ? fm.boundary : {};
  const trigger =
    fm.trigger && typeof fm.trigger === "object" ? fm.trigger : {};
  const stage = text(trigger.stage);
  const reuseForm = text(fm.reuse_form);

  return {
    folder: true,
    now,
    card: {
      path: record.path,
      rel: record.rel || record.path,
      id: record.id,
      key: record.key,
      title: record.title,
      type: record.type,
      typeLabel: t(KIND_LABEL[record.type]),
      status: record.status,
      statusLabel: t(STATUS_LABEL[record.status] ?? record.status),
      labels: core
        .labelsFor(record, { now, referenced: referencedByTasks(records) })
        .map((key) => ({ key, text: t(LABEL_TEXT[key]) })),
      createdAt: text(fm.created_at),
      updatedAt: text(fm.updated_at),
      createdBy: text(fm.created_by),
      revision: Number(fm.revision ?? 0),
      body: body.slice(0, MAX_CARD_BODY),
      bodyTruncated: body.length > MAX_CARD_BODY,
      tags: listText(fm.tags),
      boundary: {
        appliesWhen: listText(boundary.applies_when),
        failsWhen: listText(boundary.fails_when),
        counterexample: text(boundary.counterexample),
      },
      trigger: {
        stage,
        label: text(trigger.label),
        stageLabel: TRIGGER_LABEL[stage] ? t(TRIGGER_LABEL[stage]) : stage,
      },
      reuseForm,
      reuseFormLabel: REUSE_LABEL[reuseForm]
        ? t(REUSE_LABEL[reuseForm])
        : reuseForm,
      expectedOutcome: text(fm.expected_outcome),
      actualOutcome: text(fm.actual_outcome),
      variance: text(fm.variance),
      useCount: Number(fm.use_count ?? 0),
      verifiedCount: Number(fm.verified_count ?? 0),
      lastUsedAt: text(fm.last_used_at),
      canRequest: core.validTargets(record.type, record.status).length > 0,
      canUse: record.type === "asset" && record.status === "active",
    },
    sources,
    citedBy,
    usage: await loadUsage(record.key),
    history: await loadHistory(record.key),
    pending: { count: pending.length, items: pending },
  };
}

/** A snapshot against the card as it is now: the old text first, so added
 *  lines are what the card has gained since. */
async function versionDiff(cardPath, versionPath) {
  const records = await loadRecords();
  if (!records) throw fail("STORAGE_UNAVAILABLE", "no folder open");
  const record = records.find(
    (candidate) =>
      candidate.path === cardPath ||
      candidate.rel === cardPath ||
      candidate.key === cardPath ||
      candidate.id === cardPath,
  );
  if (!record) throw fail("NOT_FOUND", "no such card");
  if (!inHistory(record.key, versionPath))
    throw fail("PERMISSION_DENIED", "not this card's history");
  const current = await textus.files.readText(record.path).catch(() => null);
  const before = await textus.files.readText(versionPath).catch(() => null);
  if (current == null || before == null)
    throw fail("NOT_FOUND", "that version is gone");
  const ops = core.diffLines(before, current);
  return {
    card: record.path,
    version: versionPath,
    total: ops.length,
    ops: ops.slice(0, 600),
  };
}

/** The detail page of a card: brought to the front if open, told which
 *  card to show; opened on it if not. Without a card, the page opens on
 *  its first one (from the plugin launcher). */
async function openDetail(cardPath) {
  if (!cardPath) {
    await textus.layout.openView(DETAIL_VIEW, { title: t("detailTitle") });
    return;
  }
  const records = await loadRecords();
  if (!records) {
    await textus.ui.message(t("assetNoFolder"));
    return;
  }
  const record = records.find(
    (candidate) =>
      candidate.path === cardPath ||
      candidate.rel === cardPath ||
      candidate.key === cardPath ||
      candidate.id === cardPath,
  );
  if (!record) {
    await textus.ui.message(t("errMissing"), { tone: "danger" });
    return;
  }
  const state = await cardDetail(record.path);
  if (!detailPages.size) {
    // No page is connected: the next frame to resolve shows this card, even
    // if its tab kept an older saved state.
    detailWanted = record.path;
    await textus.layout.openView(DETAIL_VIEW, {
      title: t("detailTitle"),
      state: { path: record.path },
    });
    return;
  }
  // The open pages are told and save the card themselves; no wanted card is
  // left for a later remount of a page that has since moved on.
  detailWanted = null;
  await hostTokens();
  for (const page of detailPages.values()) {
    page.path = record.path;
    Promise.resolve(
      page.view.postMessage(withTokens({ type: "detail", state })),
    ).catch(() => {});
  }
  await textus.layout.openView(DETAIL_VIEW, { title: t("detailTitle") });
}

/** A file the detail page asks to open: the card itself, or one of its own
 *  `_history/` snapshots - nothing else. */
async function openDetailFile(cardPath, filePath) {
  const records = await loadRecords();
  if (!records) throw fail("STORAGE_UNAVAILABLE", "no folder open");
  const record = records.find(
    (candidate) =>
      candidate.path === cardPath ||
      candidate.rel === cardPath ||
      candidate.key === cardPath ||
      candidate.id === cardPath,
  );
  if (!record) throw fail("NOT_FOUND", "no such card");
  if (filePath === record.path || filePath === record.rel) {
    // A card is opened by an absolute path (the finder's own), never a
    // relative one: the window's open checks the folder's paths.
    await textus.layout.open(record.path);
    return;
  }
  if (!inHistory(record.key, filePath))
    throw fail("PERMISSION_DENIED", "not this card's file");
  // The page keeps a version vault-relative; the window opens the finder's
  // absolute path for that same file.
  const files = await textus.files
    .find(`${historyDir(record.key)}*.md`)
    .catch(() => []);
  const version = files.find((file) => (file.rel || file.path) === filePath);
  if (!version) throw fail("NOT_FOUND", "that version is gone");
  await textus.layout.open(version.path);
}


// ---------------------------------------------------------------
// The confirm center's state
// ---------------------------------------------------------------

const STATUS_TARGET = (target) => t(TARGET_LABEL[target] ?? "statusDraft");

/** Everything the page needs, computed here: the visible requests, each
 *  one's diff against the card as it is now, its evidence, and whether the
 *  card changed since the request (a conflict). */
async function confirmState() {
  const records = await loadRecords();
  const pending = core.visiblePending(
    await readPending().catch(() => []),
    Date.now(),
  );
  const now = Date.now();
  const referenced = records ? referencedByTasks(records) : [];
  const items = [];
  for (const req of pending) {
    const record = records?.find((r) => r.key === req.cardId);
    const item = {
      id: req.id,
      kind: req.kind,
      target: req.target,
      targetLabel: req.target ? STATUS_TARGET(req.target) : "",
      cardId: req.cardId,
      path: record.rel || record.path,
      title: req.title || record?.title || req.cardId,
      reason: req.reason,
      createdAt: req.createdAt,
      expiresAt: req.expiresAt,
      snoozedUntil: req.snoozedUntil,
      conflict: false,
      missing: false,
      invalid: "",
      type: record?.type ?? "",
      typeLabel: record ? t(KIND_LABEL[record.type]) : "",
      status: record?.status ?? "",
      statusLabel: record ? t(STATUS_LABEL[record.status] ?? record.status) : "",
      labels: [],
      evidence: [],
      diff: [],
    };
    if (!record) {
      item.missing = true;
      items.push(item);
      continue;
    }
    item.labels = core
      .labelsFor(record, { now, referenced })
      .map((key) => ({ key, text: t(LABEL_TEXT[key]) }));
    const textValue = await textus.files.readText(record.path).catch(() => null);
    if (textValue == null) {
      item.missing = true;
      items.push(item);
      continue;
    }
    item.conflict = core.revisionChanged(textValue, req);
    try {
      const proposed = core.proposedText(textValue, req, record.fm, {
        at: isoLocal(Date.parse(req.createdAt)),
      });
      item.diff = core.diffLines(textValue, proposed);
    } catch (error) {
      item.invalid = error.code || String(error?.message ?? error);
    }
    for (const id of req.evidenceIds ?? []) {
      const source = records.find((r) => r.id === id || r.key === id);
      if (!source) {
        item.evidence.push({ id, missing: true });
        continue;
      }
      const evidenceText = await textus.files.readText(source.path).catch(() => "");
      item.evidence.push({
        id,
        title: source.title,
        statusLabel: t(STATUS_LABEL[source.status] ?? source.status),
        typeLabel: t(KIND_LABEL[source.type]),
        path: source.rel || source.path,
        snippet: snippetOf(evidenceText),
      });
    }
    items.push(item);
  }
  return {
    folder: records != null,
    now,
    items,
    counts: {
      pending: items.length,
      conflicts: items.filter((item) => item.conflict || item.missing).length,
    },
  };
}

// The open confirm-center pages, told when the queue or a card changes.
const pages = new Set();

// The host's look for the webview frames: the open
// colours exactly as the window renders them now, the in-betweens the open
// set doesn't carry mixed from the three, the contract's static tiers
// under. Cached; laid again when the host's own look changes. Without the
// API (an older host, a unit test's stub) the messages carry no tokens and
// the pages keep their styles' own fallbacks.
let tokenVars = null;
async function hostTokens() {
  if (tokenVars) return tokenVars;
  try {
    tokenVars = core.hostTokens(await textus.appearance.colors());
  } catch {
    return null;
  }
  return tokenVars;
}

/** Stamps a message for a frame with the current tokens, when there are
 *  any. */
function withTokens(message) {
  if (tokenVars) message.tokens = tokenVars;
  return message;
}

/** Lays the new tokens on every open frame. */
function broadcastTokens() {
  if (!tokenVars) return;
  for (const page of pages)
    Promise.resolve(page.postMessage({ type: "tokens", vars: tokenVars })).catch(
      () => {},
    );
  for (const page of detailPages.values())
    Promise.resolve(
      page.view.postMessage({ type: "tokens", vars: tokenVars }),
    ).catch(() => {});
}

async function refreshTokens() {
  tokenVars = null;
  await hostTokens();
  broadcastTokens();
}

// The host shell's Today reads the plugin's pending count from a status
// item (ui.statusItem): one line, opening the confirm center.
let pendingStatus = null;

function updatePendingStatus(count) {
  try {
    if (!count) {
      if (pendingStatus) pendingStatus.dispose();
      pendingStatus = null;
      return;
    }
    const item = {
      text: t("pendingStatus", count),
      tooltip: t("confirmCenter"),
      command: "skein.collect.confirm",
    };
    if (!pendingStatus) pendingStatus = textus.ui.statusItem("pending", item);
    else pendingStatus.update(item);
  } catch {
    // A host without the status API (a unit test's stub): the queue still
    // works, only the Today line is missing.
  }
}

async function pushState() {
  const state = await confirmState();
  updatePendingStatus(state.pending.length);
  await hostTokens();
  for (const page of pages)
    Promise.resolve(
      page.postMessage(withTokens({ type: "state", state })),
    ).catch(() => {});
}

// The phone shell's Today also carries the way into the library itself:
// one status item, a count and the list's page. Desktop keeps its top bar
// catalogue and Plugins menu, so the item is published on a phone's
// platforms only.
const MOBILE = new Set(["ios", "android"]);
let assetsStatus = null;

function updateAssetsStatus(count) {
  try {
    if (!MOBILE.has(textus.env.platform)) return;
    if (count === null) {
      if (assetsStatus) assetsStatus.dispose();
      assetsStatus = null;
      return;
    }
    const item = {
      text: `${t("assets")} · ${t("assetCount", count)}`,
      tooltip: t("assets"),
      command: "skein.collect.assets",
    };
    if (!assetsStatus) assetsStatus = textus.ui.statusItem("assets", item);
    else assetsStatus.update(item);
  } catch {
    // A host without the status API (a unit test's stub): the list still
    // opens from the plugin's own entry.
  }
}

/** The library line's count, before the list is open: Today needs it at
 *  startup, not only after the page's first visit. */
async function refreshAssetsStatus() {
  if (!MOBILE.has(textus.env.platform)) return;
  try {
    const cards = await loadAssetCards();
    updateAssetsStatus(cards ? cards.length : null);
  } catch {
    updateAssetsStatus(null);
  }
}

/** The Today line alone, without reading every card: cheap enough for the
 *  startup passes while the window is still opening its folder. */
async function refreshPendingStatus() {
  const pending = core.visiblePending(
    await readPending().catch(() => []),
    Date.now(),
  );
  updatePendingStatus(pending.length);
}

// ---------------------------------------------------------------
// Asking for a change: ui.pick / ui.form, then the queue
// ---------------------------------------------------------------

async function pickCard(records, filter, placeholder) {
  const choices = records
    .filter(filter)
    .map((record) => ({
      label: record.title,
      description: `${t(STATUS_LABEL[record.status] ?? record.status)} · ${record.id || record.path}`,
      value: record.path,
    }));
  if (!choices.length) {
    await textus.ui.message(t("noChangeableCards"));
    return null;
  }
  return textus.ui.pick(choices, { placeholder });
}

/** The programmatic half of a transition request: validate the card, its
 *  target, the revision and the evidence, then put one request in the
 *  queue. The UI and D1c's tool both call this; neither writes the card. */
async function requestTransitionFor(
  cardKey,
  target,
  reason,
  evidenceIds,
  expectedRevision,
  origin = "agent",
) {
  const records = await loadRecords();
  if (!records) throw fail("STORAGE_UNAVAILABLE", "no folder open");
  const record = records.find(
    (candidate) =>
      candidate.key === text(cardKey) ||
      candidate.id === text(cardKey) ||
      candidate.path === text(cardKey),
  );
  if (!record) throw fail("NOT_FOUND", "no such card");
  if (Number(expectedRevision) !== Number(record.fm.revision))
    throw fail("REVISION_CONFLICT", "the card changed");
  const targets = core.validTargets(record.type, record.status);
  if (!targets.includes(target))
    throw fail("INVALID_STATE", "that status is not reachable now");

  const needsEvidence =
    (record.type === "asset" && target === "active") ||
    (record.type === "judgment" && target === "confirmed");
  const sources = new Set(list(record.fm.source_ids));
  const evidence = list(evidenceIds);
  if (needsEvidence) {
    if (!sources.size)
      throw fail("VALIDATION_FAILED", "this card has no source evidence");
    const outside = evidence.find((id) => !sources.has(id));
    if (outside)
      throw fail("VALIDATION_FAILED", `evidence ${outside} is not a source`);
    if (!evidence.length)
      throw fail("VALIDATION_FAILED", "pick at least one piece of evidence");
  }
  const gate = core.validateTransition(record, target, {
    evidenceIds: evidence,
    cards: records,
    allowMissingResult: true,
  });
  if (!gate.ok) throw fail("VALIDATION_FAILED", gate.detail);

  const req = core.request({ ...record, id: record.key }, {
    path: record.rel || record.path,
    target,
    revision: record.fm.revision,
    reason: text(reason),
    evidenceIds: evidence,
    origin,
    now: Date.now(),
  });
  await writePending(core.upsertPending(await readPending(), req));
  await appendAudit({
    kind: "request",
    requestId: req.id,
    cardId: req.cardId,
    target,
    origin,
  });
  await refreshAll();
  return {
    requestId: req.id,
    id: record.key,
    target,
    status: "pending",
    expiresAt: req.expiresAt,
  };
}

/** Ask to move one card to one of its valid targets. `path` comes from a
 *  list row's menu; without one the card is picked. */
async function requestTransition(path, forcedTarget) {
  const records = await loadRecords();
  if (!records) {
    await textus.ui.message(t("assetNoFolder"));
    return;
  }
  let record = path ? records.find((r) => r.path === path) : null;
  if (path && !record) {
    await textus.ui.message(t("errMissing"), { tone: "danger" });
    return;
  }
  if (!record) {
    const chosen = await pickCard(
      records,
      (r) => core.validTargets(r.type, r.status).length > 0,
      t("pickCard"),
    );
    if (!chosen) return;
    record = records.find((r) => r.path === chosen);
  }
  const targets = core.validTargets(record.type, record.status);
  if (!targets.length) {
    await textus.ui.message(t("noTargets"));
    return;
  }
  const target =
    typeof forcedTarget === "string" && targets.includes(forcedTarget)
      ? forcedTarget
      : await textus.ui.pick(
          targets.map((value) => ({ label: STATUS_TARGET(value), value })),
          { placeholder: t("pickTarget") },
        );
  if (!target || !targets.includes(target)) return;

  const needsEvidence =
    (record.type === "asset" && target === "active") ||
    (record.type === "judgment" && target === "confirmed");
  let evidenceIds = [];
  if (needsEvidence) {
    const sources = list(record.fm.source_ids);
    if (!sources.length) {
      await textus.ui.message(t("needSources"));
      return;
    }
    const picked = await textus.ui.pick(
      sources.map((id) => {
        const source = records.find((r) => r.id === id || r.key === id);
        return source
          ? {
              label: source.title,
              description: `${t(STATUS_LABEL[source.status] ?? source.status)} · ${id}`,
              value: id,
            }
          : { label: id, value: id };
      }),
      { placeholder: t("pickEvidence"), multiple: true },
    );
    if (!picked || !picked.length) {
      await textus.ui.message(t("needEvidence"));
      return;
    }
    evidenceIds = Array.isArray(picked) ? picked : [picked];
  }

  const gate = core.validateTransition(record, target, {
    evidenceIds,
    cards: records,
    allowMissingResult: true,
  });
  if (!gate.ok) {
    await textus.ui.message(t("gateFailed", gate.detail), { tone: "warning" });
    return;
  }

  const form = await textus.ui.form({
    title: t("requestTitle", record.title, STATUS_TARGET(target)),
    okLabel: t("requestSubmit"),
    fields: [
      {
        key: "reason",
        type: "multiline",
        label: t("reasonLabel"),
        placeholder: t("reasonPlaceholder"),
      },
    ],
  });
  if (!form) return;
  try {
    await requestTransitionFor(
      record.key,
      target,
      form.reason,
      evidenceIds,
      record.fm.revision,
      "user",
    );
    await textus.ui.notice(t("requested", record.title, STATUS_TARGET(target)));
    return record.id || record.key;
  } catch (error) {
    await textus.ui.message(messageOf(error), { tone: "danger" });
  }
}

/** The seam D1c's `propose_patch` tool will call: store a field-level
 *  proposal as a pending patch, no file touched. */
async function proposePatch(input) {
  const records = await loadRecords();
  if (!records) throw fail("STORAGE_UNAVAILABLE", "no folder open");
  const record = records.find(
    (r) => r.id === text(input?.cardId) || r.path === input?.path,
  );
  if (!record) throw fail("NOT_FOUND", "no such card");
  const textValue = await textus.files.readText(record.path);
  const revision = record.fm.revision;
  if (Number(input?.expectedRevision ?? revision) !== Number(revision))
    throw fail("REVISION_CONFLICT", "the card changed");
  // The proposal must be applicable as it is, or it is not offered.
  core.applyPatch(textValue, {
    patches: input?.patches,
    fm: record.fm,
    revision,
    now: isoLocal(Date.now()),
  });
  const req = core.request({ ...record, id: record.key }, {
    kind: "patch",
    path: record.rel || record.path,
    patches: input?.patches,
    revision,
    reason: text(input?.rationale),
    evidenceIds: input?.evidenceIds,
    origin: "agent",
    now: Date.now(),
  });
  const proposed = core.proposedText(textValue, req, record.fm, {});
  const diff = core.formatDiff(core.diffLines(textValue, proposed));
  await writePending(core.upsertPending(await readPending(), req));
  await appendAudit({
    kind: "request",
    requestId: req.id,
    cardId: req.cardId,
    patch: true,
    origin: "agent",
  });
  await refreshAll();
  return {
    requestId: req.id,
    proposalId: req.id,
    id: record.key,
    expectedRevision: revision,
    diff,
    requiresConfirmation: true,
    expiresAt: req.expiresAt,
  };
}

// ---------------------------------------------------------------
// Confirming, rejecting, snoozing
// ---------------------------------------------------------------

function messageOf(error) {
  const code = error?.code;
  if (code === "REVISION_CONFLICT") return t("errConflict");
  if (code === "NOT_FOUND") return t("errMissing");
  if (code === "INVALID_STATE" || code === "VALIDATION_FAILED")
    return t("gateFailed", text(error.detail) || code);
  if (code === "PERMISSION_DENIED") return t("errPermission");
  return t("errFailed", String(error?.message ?? error));
}

async function removeRequest(id) {
  const pending = await readPending();
  await writePending(pending.filter((r) => r.id !== id));
}

/** A done request with no result gets the ruling 28 choice: fill the result
 *  and go on, or turn the request into `blocked`. */
async function doneThreshold(req, record) {
  if (record.type !== "task" || req.target !== "done") return { extra: null, target: req.target };
  if (text(record.fm.actual_outcome)) return { extra: null, target: req.target };
  const choice = await textus.ui.pick(
    [
      { label: t("fillResult"), value: "fill" },
      { label: t("toBlocked"), value: "blocked" },
    ],
    { placeholder: t("doneGate") },
  );
  if (!choice) return null;
  if (choice === "blocked") return { extra: null, target: "blocked" };
  const form = await textus.ui.form({
    title: t("doneGate"),
    okLabel: t("doneSubmit"),
    fields: [
      {
        key: "actual_outcome",
        type: "multiline",
        label: t("actualOutcomeLabel"),
        placeholder: t("actualOutcomePlaceholder"),
      },
      { key: "variance", type: "text", label: t("varianceLabel") },
    ],
  });
  if (!form) return null;
  const outcome = text(form.actual_outcome);
  if (!outcome) {
    await textus.ui.message(t("resultRequired"));
    return null;
  }
  const variance = text(form.variance);
  return { extra: { actual_outcome: outcome, ...(variance ? { variance } : {}) }, target: "done" };
}

async function confirmRequest(id) {
  let pending = await readPending();
  let req = core.findPending(pending, id);
  if (!req) throw fail("NOT_FOUND", "request is gone");
  const records = await loadRecords();
  if (!records) throw fail("STORAGE_UNAVAILABLE", "no folder open");
  const record = records.find((r) => r.key === req.cardId);
  if (!record) {
    await removeRequest(id);
    await textus.ui.message(t("errMissing"), { tone: "danger" });
    await refreshAll();
    return;
  }
  const textValue = await textus.files.readText(record.path).catch(() => null);
  if (textValue == null) {
    await removeRequest(id);
    await textus.ui.message(t("errMissing"), { tone: "danger" });
    await refreshAll();
    return;
  }
  if (core.revisionChanged(textValue, req)) {
    await appendAudit({ kind: "conflict", requestId: req.id, cardId: req.cardId });
    await textus.ui.message(t("errConflict"), { tone: "warning" });
    await refreshAll();
    return;
  }

  let extra = null;
  if (req.kind === "transition") {
    const threshold = await doneThreshold(req, record);
    if (!threshold) return;
    extra = threshold.extra;
    if (threshold.target !== req.target) {
      req = core.request({ ...record, id: record.key }, {
        path: record.path,
        target: threshold.target,
        revision: req.expectedRevision,
        reason: req.reason,
        evidenceIds: req.evidenceIds,
        now: Date.now(),
      });
    }
    // The block's why lives on the card (ruling 61): written entering
    // blocked, cleared leaving it - a stale reason would lie in the
    // review. The reject path keeps its own reason handling.
    if (req.target === "blocked") {
      extra = { ...extra, blocked_reason: text(req.reason) };
    } else if (record.fm.status === "blocked") {
      extra = { ...extra, blocked_reason: "" };
    }
    const gate = core.validateTransition(record, req.target, {
      evidenceIds: req.evidenceIds,
      cards: records,
      actualOutcome: extra?.actual_outcome,
    });
    if (!gate.ok) {
      await textus.ui.message(messageOf(gate), { tone: "warning" });
      return;
    }
  } else {
    try {
      core.applyPatch(textValue, {
        patches: req.patches,
        fm: record.fm,
        revision: req.expectedRevision,
        now: isoLocal(Date.now()),
      });
    } catch (error) {
      await textus.ui.message(messageOf(error), { tone: "warning" });
      return;
    }
  }

  const confirmed = await textus.ui.confirm(
    req.kind === "patch"
      ? t("confirmPatch", record.title)
      : t("confirmTransition", record.title, STATUS_TARGET(req.target)),
    { okLabel: t("confirm"), danger: req.target === "archived" },
  );
  if (!confirmed) return;

  try {
    await textus.files.process(record.path, async (current) => {
      if (core.revisionChanged(current, req))
        throw fail("REVISION_CONFLICT", "the card changed");
      if (req.kind === "patch") {
        // The proposal is applied to the file as it is now; a changed
        // revision is already a conflict above.
        return core.applyPatch(current, {
          patches: req.patches,
          fm: record.fm,
          revision: req.expectedRevision,
          now: isoLocal(Date.now()),
        });
      }
      const gate = core.validateTransition(record, req.target, {
        evidenceIds: req.evidenceIds,
        cards: records,
        actualOutcome: extra?.actual_outcome,
      });
      if (!gate.ok) throw fail(gate.code, gate.detail);
      await saveHistory(req.cardId, current);
      return core.applyTransition(current, {
        target: req.target,
        revision: req.expectedRevision,
        now: isoLocal(Date.now()),
        extra: extra ?? {},
      });
    });
  } catch (error) {
    await textus.ui.message(messageOf(error), { tone: "danger" });
    await refreshAll();
    return;
  }

  await removeRequest(id);
  await appendAudit({
    kind: "confirm",
    requestId: req.id,
    cardId: req.cardId,
    ...(req.kind === "patch" ? { patch: true } : { target: req.target }),
  });
  await textus.ui.notice(
    req.kind === "patch"
      ? t("patchAppliedNotice", record.title)
      : t("confirmedNotice", record.title, STATUS_TARGET(req.target)),
  );
  await refreshAll();
}

async function rejectRequest(id) {
  const req = core.findPending(await readPending(), id);
  if (!req) throw fail("NOT_FOUND", "request is gone");
  const form = await textus.ui.form({
    title: t("rejectTitle", req.title),
    okLabel: t("reject"),
    fields: [
      {
        key: "reason",
        type: "multiline",
        label: t("rejectReasonLabel"),
        placeholder: t("reasonPlaceholder"),
      },
    ],
  });
  if (!form) return;
  await removeRequest(id);
  await appendAudit({
    kind: "reject",
    requestId: req.id,
    cardId: req.cardId,
    reason: text(form.reason),
  });
  await textus.ui.notice(t("rejectedNotice", req.title));
  await refreshAll();
}

async function snoozeRequest(id) {
  const pending = await readPending();
  const req = core.findPending(pending, id);
  if (!req) throw fail("NOT_FOUND", "request is gone");
  const until = new Date(Date.now() + core.SNOOZE).toISOString();
  await writePending(
    pending.map((r) => (r.id === id ? { ...r, snoozedUntil: until } : r)),
  );
  await appendAudit({ kind: "snooze", requestId: id, cardId: req.cardId, until });
  await refreshAll();
}

// ---------------------------------------------------------------
// record_use (ruling 27)
// ---------------------------------------------------------------

/** The programmatic half of record_use: active asset only, counters and
 *  last_used_at on the card, one line in `_usage/`, `verified_count`
 *  untouched. The UI and D1c's tool both call this. */
async function recordUseFor(cardKey, input = {}, origin = "agent") {
  const records = await loadRecords();
  if (!records) throw fail("STORAGE_UNAVAILABLE", "no folder open");
  const record = records.find(
    (candidate) =>
      candidate.key === text(cardKey) ||
      candidate.id === text(cardKey) ||
      candidate.path === text(cardKey),
  );
  if (!record) throw fail("NOT_FOUND", "no such card");
  if (record.type !== "asset" || record.status !== "active")
    throw fail("INVALID_STATE", "not an active asset");
  const context = text(input.context);
  if (context.length > 200)
    throw fail("VALIDATION_FAILED", "context is too long");
  const result = text(input.result);
  if (result && !["better", "same", "worse"].includes(result))
    throw fail("VALIDATION_FAILED", "unknown result");

  const at = isoLocal(Date.now());
  let counts = null;
  await textus.files.process(record.path, async (current) => {
    const status = core.readField(current, "status");
    const type = core.readField(current, "type") || "asset";
    if (type !== "asset" || status !== "active")
      throw fail("INVALID_STATE", "not an active asset");
    await saveHistory(record.key, current);
    const next = core.recordUse(current, { now: at });
    counts = {
      useCount: Number(core.readRawField(next, "use_count") ?? 0),
      verifiedCount: Number(core.readRawField(next, "verified_count") ?? 0),
    };
    return next;
  });
  try {
    await appendUsage(record.key, {
      at: new Date().toISOString(),
      context,
      result: result || undefined,
      taskId: text(input.taskId) || undefined,
    });
  } catch {
    // The counters are on the card; a failed log line does not undo them.
  }
  await appendAudit({
    kind: "use",
    cardId: record.key,
    result: result || null,
    origin,
  });
  await refreshAll();
  return {
    assetId: record.key,
    useCount: counts?.useCount ?? 0,
    verifiedCount: counts?.verifiedCount ?? 0,
    lastUsedAt: at,
  };
}

/** Record one use of an active asset: counters and last_used_at on the card,
 *  one line in `_usage/`. No confirmation - the contract's `record_use` is
 *  not a status change - and `verified_count` stays as it was. */
async function recordUse(path) {
  const records = await loadRecords();
  if (!records) {
    await textus.ui.message(t("assetNoFolder"));
    return;
  }
  let record = path ? records.find((r) => r.path === path) : null;
  if (path && !record) {
    await textus.ui.message(t("errMissing"), { tone: "danger" });
    return;
  }
  if (!record) {
    const chosen = await pickCard(
      records,
      (r) => r.type === "asset" && r.status === "active",
      t("pickAsset"),
    );
    if (!chosen) return;
    record = records.find((r) => r.path === chosen);
  }
  if (record.type !== "asset" || record.status !== "active") {
    await textus.ui.message(t("useOnlyActive"), { tone: "warning" });
    return;
  }
  const result = await textus.ui.pick(
    [
      { label: t("resultBetter"), value: "better" },
      { label: t("resultSame"), value: "same" },
      { label: t("resultWorse"), value: "worse" },
      { label: t("resultUnknown"), value: "none" },
    ],
    { placeholder: t("pickResult") },
  );
  if (!result) return;
  const form = await textus.ui.form({
    title: t("useTitle", record.title),
    okLabel: t("useRecord"),
    fields: [
      {
        key: "context",
        type: "text",
        label: t("useContextLabel"),
        placeholder: t("useContextPlaceholder"),
      },
    ],
  });
  if (!form) return;
  try {
    const used = await recordUseFor(
      record.key,
      {
        context: form.context,
        result: result === "none" ? undefined : result,
      },
      "user",
    );
    await textus.ui.notice(t("usedNotice", record.title, used.useCount));
  } catch (error) {
    await textus.ui.message(messageOf(error), { tone: "danger" });
  }
}

// ---------------------------------------------------------------
// Wiring
// ---------------------------------------------------------------

let refreshAll = async () => {};

exports.activate = function (ctx) {
  project = ctx.storage.project;
  exports.tools?.register({
    loadCards: loadAssetCards,
    recordOf: cardRecord,
    loadRecords,
    createDraft,
    proposePatch,
    requestTransitionFor,
    recordUseFor,
    project: ctx.storage.project,
    subscriptions: ctx.subscriptions,
  });
  const list = textus.views.registerList("skein.collect.assets", {
    filterPlaceholder: t("assetFilter"),
    emptyText: t("assetEmpty"),
    async items() {
      const cards = await loadAssetCards();
      if (!cards) {
        updateAssetsStatus(null);
        list.setMessage(t("assetNoFolder"));
        return [];
      }
      const records = cards.map(cardRecord);
      const pending = core.visiblePending(
        await readPending().catch(() => []),
        Date.now(),
      );
      updatePendingStatus(pending.length);
      const items = assetItems(cards, {
        now: Date.now(),
        referenced: referencedByTasks(records),
      });
      updateAssetsStatus(items.length);
      list.setMessage(
        pending.length
          ? t("assetCountPending", items.length, pending.length)
          : t("assetCount", items.length),
      );
      return items;
    },
    // A row opens its detail: content, source chain and history; the card
    // itself is one button away there.
    async onSelect(item) {
      const path = item?.data?.path || item?.location?.path;
      if (typeof path === "string" && path) await openDetail(path);
    },
  });
  pushDetail = async () => {
    for (const page of detailPages.values()) {
      // A page whose folder changed has no card yet: the first of the new
      // library is what it shows.
      if (!page.path) page.path = defaultDetailPath((await loadRecords()) ?? []);
      const state = await cardDetail(page.path);
      Promise.resolve(
        page.view.postMessage(withTokens({ type: "detail", state })),
      ).catch(
        () => {},
      );
    }
  };
  refreshAll = async () => {
    list.refresh();
    await pushState().catch(() => {});
    await pushDetail().catch(() => {});
    await refreshAssetsStatus().catch(() => {});
  };
  const refresh = () => {
    list.refresh();
    // The confirmations first: Today shows them above the library.
    void (async () => {
      await pushState().catch(() => {});
      await refreshAssetsStatus().catch(() => {});
    })();
    pushDetail().catch(() => {});
  };
  ctx.subscriptions.push(
    list,
    textus.files.onDidCreate(refresh),
    textus.files.onDidChange(refresh),
    textus.files.onDidRename(refresh),
    textus.files.onDidDelete(refresh),
    textus.files.onDidChangeRoot(() => {
      // Another folder: no page keeps the old folder's card.
      detailWanted = null;
      for (const page of detailPages.values()) page.path = null;
      refresh();
    }),
  );
  // The host's look moved (a theme, or another plugin's palette): the
  // frames lay the new answer.
  if (textus.appearance?.onDidChange) {
    ctx.subscriptions.push(textus.appearance.onDidChange(() => void refreshTokens()));
  }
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
        // Show the note that was just written: on the phone, Today would
        // otherwise stay in front and the new capture would be out of reach.
        try {
          const relative = notePath(id);
          const root = await textus.files?.root?.();
          await textus.layout?.open?.(
            root ? `${String(root).replace(/[\\/]$/, "")}/${relative}` : relative,
          );
        } catch {
          // The note is saved whether or not the host can show it.
        }
        await textus.ui.notice(t("saved", id));
      } catch (error) {
        await textus.ui.message(t("failed", String(error?.message ?? error)), {
          tone: "danger",
        });
      }
    }),
  );
  // ---------------------------------------------------------------
  // The monthly review (D1f): the report, its record and the backfill.
  // ---------------------------------------------------------------

  /** The month records, from asset-library/_reviews/, newest last. */
  async function loadReviews() {
    const files = await textus.files
      .find("asset-library/_reviews/*.md")
      .catch(() => []);
    const out = [];
    for (const file of files || []) {
      const fm = await textus.files.frontmatter
        .get(file.path)
        .catch(() => ({}));
      const month = text(fm?.month);
      if (!/^\d{4}-\d{2}$/.test(month)) continue;
      out.push({
        month,
        path: file.path,
        at: text(fm.at),
        unused: (Array.isArray(fm.unused) ? fm.unused : []).map(String),
        answers: {
          judgment: text(fm.judgment_answer),
          unused: text(fm.unused_answer),
          fields: text(fm.field_answer),
        },
      });
    }
    // A copied or renamed record names the same month: the file named for
    // the month wins, so one month never counts twice.
    const byMonth = new Map();
    for (const review of out) {
      const named = review.path.endsWith(`/${review.month}.md`);
      if (!byMonth.has(review.month) || named)
        byMonth.set(review.month, review);
    }
    return [...byMonth.values()].sort((a, b) => a.month.localeCompare(b.month));
  }

  /** Every asset's usage lines, by id. */
  async function usageIndex(records) {
    const index = {};
    for (const record of records) {
      if (record.type !== "asset") continue;
      const rows = (await loadUsage(record.key)).rows;
      index[record.key] = rows;
      if (text(record.id)) index[record.id] = rows;
    }
    return index;
  }

  /** The report the review page draws, plus this month's record when it
   *  has one. */
  async function reviewState() {
    const loaded = await loadRecords();
    const records = loaded ?? [];
    const reviews = await loadReviews();
    const report = review.buildReport(
      records,
      await usageIndex(records),
      reviews,
      Date.now(),
    );
    const record = reviews.find((r) => r.month === report.month);
    return {
      ...report,
      noFolder: !loaded,
      done: Boolean(record),
      answers: record
        ? {
            judgment: record.answers.judgment,
            unused: record.answers.unused,
            fields: record.answers.fields,
          }
        : null,
      recordPath: record ? review.reviewPath(report.month) : null,
      recordAt: record?.at || null,
    };
  }

  /** Writes the month's record; a second completion updates it in place. */
  async function completeReview(message, decided) {
    const state = await reviewState();
    const was = state.answers || {};
    const textValue = review.reviewRecord(state, {
      at: isoLocal(Date.now()),
      decided: (Array.isArray(decided) ? decided : []).map(String),
      judgmentAnswer:
        text(message?.answers?.judgment) || was.judgment || "",
      unusedAnswer: text(message?.answers?.unused) || was.unused || "",
      fieldAnswer: text(message?.answers?.fields) || was.fields || "",
    });
    const path = review.reviewPath(state.month);
    if (await textus.files.stat(path)) await textus.files.writeText(path, textValue);
    else await textus.files.create(path, textValue);
    await appendAudit({
      kind: "review",
      month: state.month,
      unused: state.stale.length,
    });
    await refresh();
    return path;
  }

  /** `YYYY-MM-DD` at local noon, between the card's creation and today;
   *  null when it cannot be one. */
  function backfillAt(day, created) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text(day));
    if (!match) return null;
    const [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])];
    const at = new Date(y, m - 1, d, 12, 0, 0);
    if (
      at.getFullYear() !== y ||
      at.getMonth() !== m - 1 ||
      at.getDate() !== d
    )
      return null;
    // Calendar days: today counts before noon, and the card's own date
    // (as written, in its zone) bounds the day.
    const pad = (n) => String(n).padStart(2, "0");
    const dayText = `${match[1]}-${match[2]}-${match[3]}`;
    const now = new Date();
    const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(
      now.getDate(),
    )}`;
    if (dayText > today) return null;
    const bornDay = text(created).slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(bornDay) && dayText < bornDay)
      return null;
    return isoLocal(at.getTime());
  }

  /** A use the user did outside the tools, recorded later (the review's
   *  fix-up). No confirmation: a use is not a status change. */
  async function backfillUse(cardPath) {
    const records = await loadRecords();
    if (!records) {
      await textus.ui.message(t("assetNoFolder"));
      return;
    }
    const record = records.find(
      (candidate) =>
        candidate.key === text(cardPath) ||
        candidate.id === text(cardPath) ||
        candidate.path === text(cardPath),
    );
    if (!record) {
      await textus.ui.message(t("errMissing"), { tone: "danger" });
      return;
    }
    if (record.type !== "asset" || record.status !== "active") {
      await textus.ui.message(t("errActiveOnly"), { tone: "danger" });
      return;
    }
    const form = await textus.ui.form({
      title: t("backfillTitle", record.title),
      okLabel: t("backfillSubmit"),
      fields: [
        {
          key: "at",
          type: "text",
          label: t("backfillDate"),
          placeholder: "YYYY-MM-DD",
        },
        { key: "context", type: "text", label: t("backfillContext") },
        {
          key: "result",
          type: "text",
          label: t("backfillResult"),
          placeholder: "better / same / worse",
        },
      ],
    });
    if (!form) return;
    const at = backfillAt(form.at, record.fm.created_at);
    if (!at) {
      await textus.ui.message(t("backfillBadDate"), { tone: "warning" });
      return;
    }
    const context = text(form.context);
    if (context.length > 200) {
      await textus.ui.message(t("backfillBadContext"), { tone: "warning" });
      return;
    }
    const result = text(form.result);
    if (result && !["better", "same", "worse"].includes(result)) {
      await textus.ui.message(t("backfillBadResult"), { tone: "warning" });
      return;
    }
    let counts = null;
    await textus.files.process(record.path, async (current) => {
      const status = core.readField(current, "status");
      const type = core.readField(current, "type") || "asset";
      if (type !== "asset" || status !== "active")
        throw fail("INVALID_STATE", "not an active asset");
      await saveHistory(record.key, current);
      const next = core.backfillUse(current, {
        at,
        now: isoLocal(Date.now()),
      });
      counts = {
        useCount: Number(core.readRawField(next, "use_count") ?? 0),
        verifiedCount: Number(core.readRawField(next, "verified_count") ?? 0),
      };
      return next;
    });
    try {
      await appendUsage(record.key, {
        at,
        context: context || undefined,
        result: result || undefined,
      });
    } catch {
      // The counters are on the card; a failed log line does not undo them.
    }
    await appendAudit({
      kind: "use",
      cardId: record.key,
      result: result || null,
      origin: "manual",
      at,
    });
    await refresh();
    await textus.ui.notice(
      t("backfillSaved", record.title, String(counts?.useCount ?? 0)),
    );
    return record.id || record.key;
  }

  ctx.subscriptions.push(
    textus.commands.register("skein.collect.review", async () => {
      await textus.layout.openView("skein.collect.review", {
        title: t("reviewTitle"),
      });
      await pushReview().catch(() => {});
    }),
  );
  ctx.subscriptions.push(
    textus.commands.register("skein.collect.confirm", async () => {
      await textus.layout.openView("skein.collect.confirm", {
        title: t("confirmCenter"),
      });
      // An already-open center only comes to the front; give it the queue
      // as it is now.
      await pushState().catch(() => {});
    }),
  );
  ctx.subscriptions.push(
    textus.commands.register("skein.collect.assets", async () => {
      // The phone's Today line and the launcher's page both come here; the
      // host opens the list where the surface has room for it.
      await textus.layout.showSidebarTab("skein.collect.assets");
    }),
  );
  ctx.subscriptions.push(
    textus.commands.register("skein.collect.requestTransition", async (path) => {
      await requestTransition(typeof path === "string" ? path : undefined);
    }),
  );
  ctx.subscriptions.push(
    textus.commands.register("skein.collect.recordUse", async (path) => {
      await recordUse(typeof path === "string" ? path : undefined);
    }),
  );
  ctx.subscriptions.push(
    textus.commands.register("skein.collect.openDetail", async (path) => {
      await openDetail(typeof path === "string" ? path : undefined);
    }),
  );
  // The review pages open, and what this visit did to the month: the
  // record is the host's account, not the page's memory.
  const reviewPages = new Set();
  let reviewDecisions = [];
  const rememberDecision = (line) => {
    if (!reviewDecisions.includes(line)) reviewDecisions.push(line);
  };
  /** The report to the page asking, or to every open review page. */
  async function pushReview(view) {
    const targets = view ? [view] : [...reviewPages];
    if (!targets.length) return;
    const state = await reviewState();
    for (const page of targets)
      await page
        .postMessage(withTokens({ type: "review", state }))
        .catch(() => {});
  }

  ctx.subscriptions.push(
    textus.views.registerWebview("skein.collect.review", {
      async resolve(view) {
        reviewPages.add(view);
        view.onDidDispose(() => reviewPages.delete(view));
        // The frame's look first: the first reply carries it.
        await hostTokens();
        view.onDidReceiveMessage(async (message) => {
          try {
            switch (message?.type) {
              case "ready":
              case "refresh":
                await pushReview(view);
                break;
              case "open":
                if (typeof message.path === "string")
                  await textus.layout.open(message.path);
                break;
              case "backfill":
                if (typeof message.path === "string") {
                  const id = await backfillUse(message.path);
                  if (id) rememberDecision(`${id}: backfill`);
                }
                await pushReview();
                break;
              case "deprecate":
                if (typeof message.path === "string") {
                  const id = await requestTransition(
                    message.path,
                    "deprecated",
                  );
                  if (id) rememberDecision(`${id}: deprecate requested`);
                }
                await pushReview();
                break;
              case "complete":
                await completeReview(message, reviewDecisions);
                reviewDecisions = [];
                await view.postMessage({ type: "completed" }).catch(() => {});
                await pushReview();
                break;
            }
          } catch (error) {
            await view
              .postMessage({ type: "error", message: messageOf(error) })
              .catch(() => {});
          }
        });
        view.html = await ctx.plugin.readText("review.html");
      },
    }),
  );
  ctx.subscriptions.push(
    textus.views.registerWebview("skein.collect.confirm", {
      async resolve(view) {
        // The frame's look first: the first reply carries it.
        await hostTokens();
        view.onDidReceiveMessage(async (message) => {
          try {
            switch (message?.type) {
              case "ready":
              case "refresh":
                await view.postMessage(
                  withTokens({
                    type: "state",
                    state: await confirmState(),
                  }),
                );
                break;
              case "confirm":
                await confirmRequest(String(message.id));
                await view.postMessage(
                  withTokens({
                    type: "state",
                    state: await confirmState(),
                  }),
                );
                break;
              case "reject":
                await rejectRequest(String(message.id));
                await view.postMessage(
                  withTokens({
                    type: "state",
                    state: await confirmState(),
                  }),
                );
                break;
              case "snooze":
                await snoozeRequest(String(message.id));
                await view.postMessage(
                  withTokens({
                    type: "state",
                    state: await confirmState(),
                  }),
                );
                break;
              case "open":
                if (typeof message.path === "string")
                  await textus.layout.open(message.path);
                break;
              default:
                break;
            }
          } catch (error) {
            await view
              .postMessage({ type: "error", message: messageOf(error) })
              .catch(() => {});
          }
        });
        view.onDidDispose(() => pages.delete(view));
        pages.add(view);
        view.html = await ctx.plugin.readText("confirm.html");
      },
    }),
  );
  // The card's own page: its content, its source chain, its uses and its
  // `_history/` versions. It reads and asks; every write goes through the
  // same `requestTransition` / `recordUse` as D1b.
  ctx.subscriptions.push(
    textus.views.registerWebview(DETAIL_VIEW, {
      async resolve(view, context) {
        // The frame's look first: the first reply carries it.
        await hostTokens();
        const state = context?.state;
        const page = {
          view,
          // A card asked for while no page was connected wins over the
          // state the tab kept; once taken, the tab's own state is what a
          // later remount shows.
          path:
            detailWanted ??
            (typeof state?.path === "string" && state.path
              ? state.path
              : null),
        };
        detailWanted = null;
        detailPages.set(view, page);
        const send = async () => {
          await view.postMessage(
            withTokens({ type: "detail", state: await cardDetail(page.path) }),
          );
        };
        view.onDidReceiveMessage(async (message) => {
          try {
            switch (message?.type) {
              case "ready":
              case "refresh":
                if (!page.path) page.path = defaultDetailPath((await loadRecords()) ?? []);
                await send();
                break;
              case "show":
                if (typeof message.path === "string" && message.path)
                  page.path = message.path;
                await send();
                break;
              case "pin":
                // The page keeps its card in its own saved state; this only
                // says which card this frame now shows.
                if (typeof message.path === "string" && message.path)
                  page.path = message.path;
                break;
              case "openDetail":
                if (typeof message.path === "string") await openDetail(message.path);
                break;
              case "open":
                if (typeof message.path === "string")
                  await openDetailFile(page.path, message.path);
                break;
              case "diff":
                if (typeof message.version === "string")
                  await view.postMessage({
                    type: "diff",
                    diff: await versionDiff(
                      String(message.card ?? page.path ?? ""),
                      message.version,
                    ),
                  });
                break;
              case "request":
                await requestTransition(page.path);
                await send();
                break;
              case "use":
                await recordUse(page.path);
                await send();
                break;
              case "confirmCenter":
                await textus.layout.openView("skein.collect.confirm", {
                  title: t("confirmCenter"),
                });
                await pushState().catch(() => {});
                break;
              default:
                break;
            }
          } catch (error) {
            await view
              .postMessage({ type: "error", message: messageOf(error) })
              .catch(() => {});
          }
        });
        view.onDidDispose(() => {
          detailPages.delete(view);
          // The last detail page closed: a page opened again starts from
          // its own state, not from the card this one was showing.
          if (!detailPages.size) detailWanted = null;
        });
        view.html = await ctx.plugin.readText("detail.html");
      },
    }),
  );
  // The queue as it stands: the Today status and the list's message. A
  // window restored with a folder opens it around this time; the later
  // passes cover one running before the folder was there.
  refreshAll();
  for (const delay of [1500, 3500, 8000]) {
    setTimeout(() => {
      void (async () => {
        await refreshPendingStatus().catch(() => {});
        await refreshAssetsStatus().catch(() => {});
      })();
    }, delay);
  }
  // Coming back to the app, or to another document, is another chance for
  // the status to catch up with the queue.
  ctx.subscriptions.push(
    textus.app.onDidChangeState(() => {
      refreshPendingStatus().catch(() => {});
    }),
    textus.editor.onDidChangeActive(() => {
      refreshPendingStatus().catch(() => {});
    }),
  );
};

// For tests; Textus reads only activate.
exports.makeId = makeId;
exports.isoLocal = isoLocal;
exports.notePath = notePath;
exports.noteText = noteText;
exports.putNote = putNote;
exports.cardKind = cardKind;
exports.assetItems = assetItems;
exports.loadAssetCards = loadAssetCards;
exports.cardRecord = cardRecord;
exports.readPending = readPending;
exports.writePending = writePending;
exports.appendAudit = appendAudit;
exports.saveHistory = saveHistory;
exports.snippetOf = snippetOf;
exports.appendUsage = appendUsage;
exports.loadRecords = loadRecords;
exports.referencedByTasks = referencedByTasks;
exports.confirmState = confirmState;
exports.requestTransition = requestTransition;
exports.requestTransitionFor = requestTransitionFor;
exports.proposePatch = proposePatch;
exports.createDraft = createDraft;
exports.confirmRequest = confirmRequest;
exports.rejectRequest = rejectRequest;
exports.snoozeRequest = snoozeRequest;
exports.recordUse = recordUse;
exports.recordUseFor = recordUseFor;
exports.messageOf = messageOf;
exports.cardDetail = cardDetail;
exports.loadUsage = loadUsage;
exports.loadHistory = loadHistory;
exports.versionDiff = versionDiff;
exports.openDetail = openDetail;
exports.openDetailFile = openDetailFile;
exports.defaultDetailPath = defaultDetailPath;
exports.inHistory = inHistory;
