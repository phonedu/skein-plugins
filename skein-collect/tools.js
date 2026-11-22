// D1c's tool layer: the seven tools of the Agent contract. Each answers
// the ToolResult envelope the host serialises to JSON for the model.
//
// Everything reads through host.js's card library (`deps`), so the tools
// and the sidebar list see the same cards and statuses. Drafts create a
// file; proposals and transitions only use the pending queue; record_use
// appends the usage log. None of them changes a status or confirms itself.
//
// Its own scope: the host concatenates this file with host.js into one
// module function, so a second top-level `core`/`text`/`fail` would be a
// SyntaxError there (the unit tests, which load the files separately, would
// not see it).

(function () {
const core = exports.confirmCore;

const RATE = {
  search_notes: 30,
  resolve_assets_for_trigger: 30,
  read_note: 60,
  create_draft: 5,
  propose_patch: 20,
  request_confirm: 5,
  record_use: 30,
};
const RATE_WINDOW = 60_000;
const LEDGER_KEY = "tool-requests";
const LEDGER_TTL = 24 * 60 * 60 * 1000;
const MAX_QUERY = 200;
const MAX_TITLE = 120;
const MAX_BODY = 20_000;
const MAX_SOURCES = 20;
const MAX_SNIPPET = 200;

const WRITE = new Set([
  "create_draft",
  "propose_patch",
  "request_confirm",
  "record_use",
]);
const rates = new Map();
let deps = null;

const text = (value) => String(value ?? "").trim();
const list = (value) =>
  Array.isArray(value) ? value.filter((item) => text(item)) : [];
// A card reference may be an id or a library-relative path. Anything that
// could climb out of the library is refused before it reaches files.
const safeRef = (value, label) => {
  const ref = text(value);
  if (!ref) throw fail("VALIDATION_FAILED", `${label} is required`);
  if (
    ref.includes("..") ||
    ref.includes("\0") ||
    ref.startsWith("/") ||
    ref.startsWith("\\") ||
    /^[A-Za-z]:/.test(ref)
  )
    throw fail("PERMISSION_DENIED", `${label} is outside the asset library`);
  return ref;
};
const fail = (code, detail) => {
  const error = new Error(detail || code);
  error.code = code;
  return error;
};
const retryable = new Set(["STORAGE_UNAVAILABLE", "RATE_LIMITED"]);

const CARD_TYPES = new Set(["task", "judgment", "asset"]);
const STATUSES = new Set([
  "inbox",
  "active",
  "blocked",
  "done",
  "draft",
  "confirmed",
  "deprecated",
  "archived",
]);
const STAGES = new Set([
  "before_delivery",
  "during_task",
  "after_result",
  "on_demand",
]);

function envelopeError(error) {
  const code = text(error?.code) || "STORAGE_UNAVAILABLE";
  return {
    code,
    message: text(error?.message) || code,
    retryable: retryable.has(code),
  };
}

function rateCheck(name) {
  const now = Date.now();
  const slot = rates.get(name);
  if (!slot || now - slot.start >= RATE_WINDOW) {
    rates.set(name, { start: now, count: 1 });
    return;
  }
  slot.count += 1;
  if (slot.count > RATE[name])
    throw fail("RATE_LIMITED", "too many calls this minute");
}

function boundedInt(value, fallback, min, max) {
  if (value === undefined || value === null) return fallback;
  const number = Number(value);
  if (!Number.isInteger(number) || number < min || number > max)
    throw fail("VALIDATION_FAILED", `expected an integer ${min}-${max}`);
  return number;
}

function cardRef(record) {
  return {
    id: record.key,
    type: record.type,
    title: record.title,
    status: record.status,
    revision: Number(record.fm.revision ?? 0),
    updatedAt: text(record.fm.updated_at),
    sourceCount: list(record.fm.source_ids).length,
  };
}

function tagsOf(record) {
  const value = record.fm.tags;
  return Array.isArray(value) ? list(value) : [];
}

function bodyOf(textValue) {
  const split = core.splitFrontMatter(textValue);
  return split.start < 0
    ? textValue
    : split.lines.slice(split.bodyStart).join("\n");
}

function snippetOf(body) {
  return body.replace(/\s+/g, " ").trim().slice(0, MAX_SNIPPET);
}

function boundaryOf(record) {
  const boundary = record.fm.boundary;
  if (!boundary || typeof boundary !== "object") return undefined;
  return {
    appliesWhen: list(boundary.applies_when),
    failsWhen: list(boundary.fails_when),
    counterexample: text(boundary.counterexample) || undefined,
  };
}

function triggerOf(record) {
  const trigger = record.fm.trigger;
  if (!trigger || typeof trigger !== "object" || !text(trigger.stage))
    return undefined;
  return { stage: text(trigger.stage), label: text(trigger.label) };
}

function cardDocument(record, textValue) {
  return {
    ...cardRef(record),
    createdAt: text(record.fm.created_at),
    createdBy: text(record.fm.created_by),
    tags: tagsOf(record),
    sourceIds: list(record.fm.source_ids),
    body: bodyOf(textValue),
    expectedOutcome: text(record.fm.expected_outcome) || undefined,
    actualOutcome: text(record.fm.actual_outcome) || undefined,
    variance: text(record.fm.variance) || undefined,
    boundary: boundaryOf(record),
    trigger: triggerOf(record),
    reuseForm: text(record.fm.reuse_form) || undefined,
    lastUsedAt: text(record.fm.last_used_at) || null,
    path: record.rel,
  };
}

async function loadCards() {
  const cards = await deps.loadCards();
  if (!cards) throw fail("STORAGE_UNAVAILABLE", "no folder is open");
  return cards.map((card) => ({
    record: deps.recordOf(card),
    card,
  }));
}

async function loadCardsWithText() {
  const cards = await loadCards();
  return Promise.all(
    cards.map(async (entry) => {
      let textValue = "";
      try {
        textValue = (await textus.files.readText(entry.card.path)) ?? "";
      } catch {
        // A card that cannot be read is still a title/tags match.
      }
      return { ...entry, text: textValue };
    }),
  );
}

function sourceRef(record, source) {
  return {
    id: source.key,
    kind: "note",
    title: source.title,
    locator: source.rel,
    addedAt: text(source.fm.updated_at) || undefined,
  };
}

async function searchNotes(args = {}) {
  const query = text(args.query);
  if (query.length > MAX_QUERY)
    throw fail("VALIDATION_FAILED", "query is too long");
  const types = list(args.types);
  if (types.some((type) => !CARD_TYPES.has(type)))
    throw fail("VALIDATION_FAILED", "unknown card type");
  const statuses = list(args.statuses);
  if (statuses.some((status) => !STATUSES.has(status)))
    throw fail("VALIDATION_FAILED", "unknown status");
  const limit = boundedInt(args.limit, 20, 1, 50);
  const updatedAfter = text(args.updatedAfter);
  if (updatedAfter && Number.isNaN(Date.parse(updatedAfter)))
    throw fail("VALIDATION_FAILED", "updatedAfter is not a date");

  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const entries = await loadCardsWithText();
  const found = [];
  for (const { record, text: textValue } of entries) {
    if (!statuses.length && record.status === "archived") continue;
    if (types.length && !types.includes(record.type)) continue;
    if (statuses.length && !statuses.includes(record.status)) continue;
    if (updatedAfter && text(record.fm.updated_at) < updatedAfter) continue;
    const body = bodyOf(textValue);
    const matchedFields = [];
    if (words.length) {
      const haystacks = {
        title: record.title.toLowerCase(),
        body: body.toLowerCase(),
        tags: tagsOf(record).join(" ").toLowerCase(),
      };
      if (!words.every((word) => Object.values(haystacks).some((value) => value.includes(word))))
        continue;
      for (const [field, value] of Object.entries(haystacks))
        if (words.every((word) => value.includes(word))) matchedFields.push(field);
    }
    found.push({
      ...cardRef(record),
      snippet: snippetOf(body),
      matchedFields,
    });
  }
  found.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return {
    items: found.slice(0, limit),
    total: found.length,
    truncated: found.length > limit,
  };
}

async function readNote(args = {}) {
  const id = safeRef(args.id, "id");
  const entries = await loadCardsWithText();
  const entry = entries.find(
    ({ record }) => record.key === id || record.id === id || record.path === id,
  );
  if (!entry) throw fail("NOT_FOUND", "no such card");

  const { record, text: textValue } = entry;
  const records = entries.map((item) => item.record);
  const sourceIds = list(record.fm.source_ids);
  const evidence = sourceIds.map((sourceId) => {
    const source = records.find(
      (candidate) => candidate.key === sourceId || candidate.id === sourceId,
    );
    return source
      ? sourceRef(record, source)
      : { id: sourceId, kind: "note", title: sourceId, locator: sourceId };
  });
  const outbound = evidence
    .map((item) => records.find((candidate) => candidate.key === item.id))
    .filter(Boolean)
    .map(cardRef);
  const inbound = records
    .filter(
      (candidate) =>
        candidate.key !== record.key &&
        list(candidate.fm.source_ids).some(
          (sourceId) => sourceId === record.key || sourceId === record.id,
        ),
    )
    .map(cardRef);

  let history;
  if (args.includeHistory) {
    const safe = (record.key || "card").replace(/[^A-Za-z0-9._-]+/g, "_");
    const files = await textus.files
      .find(`asset-library/_history/${safe}/*.md`)
      .catch(() => []);
    history = [];
    for (const file of files.slice(0, 50)) {
      const fm = await textus.files.frontmatter.get(file.path).catch(() => ({}));
      history.push({
        revision: Number(fm.revision ?? 0),
        changedAt: text(fm.updated_at) || text(fm.created_at),
        changedBy: text(fm.created_by),
        summary: "snapshot",
        path: file.rel || file.path,
      });
    }
  }

  return {
    card: cardDocument(record, textValue),
    evidence,
    outbound,
    inbound,
    history,
  };
}

async function resolveAssetsForTrigger(args = {}) {
  const stage = text(args.stage);
  if (!STAGES.has(stage))
    throw fail("VALIDATION_FAILED", "unknown trigger stage");
  const taskType = text(args.taskType);
  const limit = boundedInt(args.limit, 10, 1, 20);
  const entries = await loadCards();
  const found = [];
  for (const { record } of entries) {
    if (record.type !== "asset" || record.status !== "active") continue;
    const trigger = triggerOf(record);
    if (!trigger || trigger.stage !== stage) continue;
    const typeMatch =
      taskType && tagsOf(record).includes(`type:${taskType}`) ? 1 : 0;
    found.push({
      id: record.key,
      title: record.title,
      reuseForm: text(record.fm.reuse_form),
      trigger,
      boundarySummary: {
        appliesWhen: list(record.fm.boundary?.applies_when),
        failsWhen: list(record.fm.boundary?.fails_when),
      },
      lastUsedAt: text(record.fm.last_used_at) || null,
      useCount: Number(record.fm.use_count ?? 0),
      typeMatch,
    });
  }
  found.sort(
    (a, b) =>
      b.typeMatch - a.typeMatch ||
      (b.lastUsedAt || "").localeCompare(a.lastUsedAt || "") ||
      a.title.localeCompare(b.title),
  );
  const items = found.slice(0, limit).map(({ typeMatch, ...item }) => item);
  return { items, total: found.length };
}

async function ledger() {
  if (!deps.project) throw fail("STORAGE_UNAVAILABLE", "no project storage");
  const value = await deps.project.get(LEDGER_KEY);
  return value && typeof value === "object" ? value : {};
}

async function withRequest(name, args, tool) {
  const requestId = text(args.requestId);
  if (!requestId)
    throw fail("VALIDATION_FAILED", "requestId is required for a write");
  if (requestId.length > 120)
    throw fail("VALIDATION_FAILED", "requestId is too long");
  const store = await ledger();
  const seen = store[requestId];
  if (seen && Date.now() - Number(seen.at) < LEDGER_TTL) return seen.data;
  rateCheck(name);
  const data = await tool(args);
  const next = Object.fromEntries(
    Object.entries(store).filter(
      ([, entry]) =>
        entry && Date.now() - Number(entry.at) < LEDGER_TTL,
    ),
  );
  next[requestId] = { at: Date.now(), data };
  await deps.project.set(LEDGER_KEY, next);
  return data;
}

async function createDraftTool(args = {}) {
  const type = text(args.type);
  if (!CARD_TYPES.has(type))
    throw fail("VALIDATION_FAILED", "unknown card type");
  const title = text(args.title);
  if (!title) throw fail("VALIDATION_FAILED", "title is required");
  if (title.length > MAX_TITLE)
    throw fail("VALIDATION_FAILED", "title is too long");
  const body = text(args.body);
  if (body.length > MAX_BODY)
    throw fail("VALIDATION_FAILED", "body is too long");
  const sourceIds = list(args.sourceIds).map((id) => safeRef(id, "sourceId"));
  if (sourceIds.length > MAX_SOURCES)
    throw fail("VALIDATION_FAILED", "too many source ids");
  return deps.createDraft({
    type,
    title,
    body,
    sourceIds,
    tags: list(args.tags),
    rationale: text(args.rationale),
    expectedOutcome: text(args.expectedOutcome),
    boundary: args.boundary,
    trigger: args.trigger,
    reuseForm: text(args.reuseForm),
  });
}

async function proposePatchTool(args = {}) {
  const id = safeRef(args.id, "id");
  if (args.expectedRevision === undefined)
    throw fail("VALIDATION_FAILED", "expectedRevision is required");
  const expectedRevision = boundedInt(args.expectedRevision, 0, 0, 1e9);
  const patches = Array.isArray(args.patches) ? args.patches : null;
  if (!patches || patches.length < 1 || patches.length > 20)
    throw fail("VALIDATION_FAILED", "patches must be 1-20 fields");
  if (!args.patches.every((patch) => patch && typeof patch === "object"))
    throw fail("VALIDATION_FAILED", "each patch must be an object");
  const rationale = text(args.rationale);
  if (!rationale) throw fail("VALIDATION_FAILED", "rationale is required");
  return deps.proposePatch({
    cardId: id,
    expectedRevision,
    patches,
    rationale,
    evidenceIds: list(args.evidenceIds).map((id) => safeRef(id, "evidenceId")),
  });
}

async function requestConfirmTool(args = {}) {
  const id = safeRef(args.id, "id");
  if (args.expectedRevision === undefined)
    throw fail("VALIDATION_FAILED", "expectedRevision is required");
  const expectedRevision = boundedInt(args.expectedRevision, 0, 0, 1e9);
  const target = text(args.target);
  if (
    ![
      "active",
      "blocked",
      "done",
      "archived",
      "confirmed",
      "deprecated",
    ].includes(target)
  )
    throw fail("VALIDATION_FAILED", "unknown target status");
  return deps.requestTransitionFor(
    id,
    target,
    text(args.reason),
    list(args.evidenceIds).map((id) => safeRef(id, "evidenceId")),
    expectedRevision,
    "agent",
  );
}

async function recordUseTool(args = {}) {
  const assetId = safeRef(args.assetId, "assetId");
  const context = text(args.context);
  if (context.length > 200)
    throw fail("VALIDATION_FAILED", "context is too long");
  const result = text(args.result);
  if (result && !["better", "same", "worse"].includes(result))
    throw fail("VALIDATION_FAILED", "unknown result");
  return deps.recordUseFor(
    assetId,
    {
      context,
      result,
      taskId: text(args.taskId) ? safeRef(args.taskId, "taskId") : "",
    },
    "agent",
  );
}

async function run(name, args) {
  try {
    if (!TOOLS[name]) throw fail("VALIDATION_FAILED", "unknown tool");
    if (WRITE.has(name))
      return { ok: true, data: await withRequest(name, args || {}, TOOLS[name]) };
    rateCheck(name);
    return { ok: true, data: await TOOLS[name](args || {}) };
  } catch (error) {
    return { ok: false, error: envelopeError(error) };
  }
}

const TOOLS = {
  search_notes: searchNotes,
  read_note: readNote,
  resolve_assets_for_trigger: resolveAssetsForTrigger,
  create_draft: createDraftTool,
  propose_patch: proposePatchTool,
  request_confirm: requestConfirmTool,
  record_use: recordUseTool,
};

function register(toolDeps) {
  deps = toolDeps;
  for (const name of Object.keys(TOOLS))
    deps.subscriptions?.push(
      textus.ai.registerTool(name, (args) => run(name, args)),
    );
}

exports.tools = { register, searchNotes, readNote, resolveAssetsForTrigger };
})();
