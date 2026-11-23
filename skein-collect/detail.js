// The card detail's page: content, source chain, uses and versions, drawn
// from what host.js sends. It reads no files itself and writes nothing; the
// two writes it offers go through host.js's D1b request/use paths.
const api = acquireTextusApi();
// The host's look, into this frame: before the first paint of
// the styled page, and again whenever the host's colours change.
/** Lays the host's look on this frame: the variables the styles read, from
 *  the tokens the host stamps its messages with. No
 *  tokens yet (an older host): the styles' own fallbacks stand. */
function applyTokens(vars) {
  if (!vars) return;
  const root = document.documentElement;
  for (const [name, value] of Object.entries(vars)) {
    root.style.setProperty(name, value);
  }
}

const t = (key, ...args) => api.t(key, ...args);

const el = (id) => document.getElementById(id);
const banner = el("banner");

const LABEL_TONE = {
  observation: "teal",
  unverified: "orange",
  recheck: "purple",
};

let state = {
  folder: true,
  card: null,
  sources: [],
  citedBy: [],
  usage: null,
  history: [],
  pending: { count: 0, items: [] },
};
let currentPath = null;
const backStack = [];
let expectPath = null;
let busy = false;
let bannerTimer = null;
let busyTimer = null;

function post(message) {
  api.postMessage(message);
}

function showBanner(text) {
  banner.textContent = text;
  banner.hidden = false;
  clearTimeout(bannerTimer);
  bannerTimer = setTimeout(() => {
    banner.hidden = true;
  }, 6000);
}

function clearBusy() {
  busy = false;
  clearTimeout(busyTimer);
  clearTimeout(stateTimer);
  renderActions();
}

/** A change's new state may land while a native dialog still holds the
 *  page; one retry asks again, so the detail never keeps an old status. */
let stateTimer = null;
function awaitState() {
  clearTimeout(stateTimer);
  stateTimer = setTimeout(() => {
    if (busy) post({ type: "refresh" });
    clearTimeout(stateTimer);
    stateTimer = setTimeout(clearBusy, 2000);
  }, 1000);
}

function act(message) {
  if (busy) return;
  busy = true;
  renderActions();
  post(message);
  clearTimeout(busyTimer);
  busyTimer = setTimeout(clearBusy, 30000);
  awaitState();
}

function updateBack() {
  el("back").hidden = backStack.length === 0;
}

function navigate(path) {
  if (!path || path === currentPath) return;
  if (currentPath) backStack.push(currentPath);
  expectPath = path;
  updateBack();
  post({ type: "show", path });
}

function back() {
  if (!backStack.length) return;
  const path = backStack.pop();
  expectPath = path;
  updateBack();
  post({ type: "show", path });
}

// ---------------------------------------------------------------
// Small pieces: tags, buttons, dates
// ---------------------------------------------------------------

function badge(text, tone) {
  const node = document.createElement("span");
  node.className = "tx-badge";
  node.dataset.tone = tone;
  node.textContent = text;
  return node;
}

function tag(text, tone) {
  const node = document.createElement("span");
  node.className = "tx-tag";
  node.dataset.tone = tone;
  node.textContent = text;
  return node;
}

function textNode(text) {
  return document.createTextNode(text);
}

function button(label, className, onClick) {
  const node = document.createElement("button");
  node.type = "button";
  node.className = className;
  node.textContent = label;
  node.addEventListener("click", onClick);
  return node;
}

function statusTone(status) {
  if (status === "active" || status === "confirmed") return "accent";
  if (status === "blocked") return "danger";
  if (status === "archived" || status === "deprecated") return "muted";
  return "warning";
}

function when(value) {
  const at = Date.parse(value);
  if (!Number.isFinite(at)) return String(value ?? "");
  return new Date(at).toLocaleString(api.language || undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function day(value) {
  const at = Date.parse(value);
  if (!Number.isFinite(at)) return String(value ?? "").slice(0, 10);
  return new Date(at).toLocaleDateString(api.language || undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

function resultLabel(result) {
  if (result === "better") return t("resultBetter");
  if (result === "same") return t("resultSame");
  if (result === "worse") return t("resultWorse");
  return t("resultUnknown");
}

function resultTone(result) {
  if (result === "better") return "teal";
  if (result === "worse") return "orange";
  return "gray";
}

// ---------------------------------------------------------------
// The card's body: a small Markdown reader (headings, lists, quotes,
// fences, emphasis), built as DOM - never as HTML a card could inject.
// ---------------------------------------------------------------

function inlineNodes(value) {
  const out = [];
  const pattern = /(\*\*[^*]+\*\*|`[^`]+`|\*[^*\n]+\*)/;
  let rest = String(value ?? "");
  while (rest) {
    const match = pattern.exec(rest);
    if (!match) {
      out.push(textNode(rest));
      break;
    }
    if (match.index > 0) out.push(textNode(rest.slice(0, match.index)));
    const token = match[0];
    if (token.startsWith("**")) {
      const node = document.createElement("strong");
      node.textContent = token.slice(2, -2);
      out.push(node);
    } else if (token.startsWith("`")) {
      const node = document.createElement("code");
      node.textContent = token.slice(1, -1);
      out.push(node);
    } else {
      const node = document.createElement("em");
      node.textContent = token.slice(1, -1);
      out.push(node);
    }
    rest = rest.slice(match.index + token.length);
  }
  return out;
}

const LIST_ITEM = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;

/** The longest line drawn as one; a body is capped by host.js already, and
 *  one huge line must not stall the page. */
const MAX_LINE = 8000;

function markdown(value) {
  const lines = String(value ?? "")
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((line) => (line.length > MAX_LINE ? `${line.slice(0, MAX_LINE)}…` : line));
  const frag = document.createDocumentFragment();
  let i = 0;
  let paragraph = null;
  let lists = [];

  const flushParagraph = () => {
    if (!paragraph) return;
    const node = document.createElement("p");
    node.append(...inlineNodes(paragraph.join("\n")));
    frag.append(node);
    paragraph = null;
  };
  const flushLists = () => {
    lists = [];
  };
  const flush = () => {
    flushParagraph();
    flushLists();
  };

  function listItem(indent, ordered, text) {
    while (lists.length && lists[lists.length - 1].indent > indent)
      lists.pop();
    let current = lists[lists.length - 1];
    if (current && current.indent === indent && current.ordered !== ordered) {
      lists.pop();
      current = lists[lists.length - 1];
    }
    if (!current || current.indent < indent) {
      const list = document.createElement(ordered ? "ol" : "ul");
      if (current && current.lastItem) current.lastItem.append(list);
      else frag.append(list);
      current = { indent, ordered, list, lastItem: null };
      lists.push(current);
    }
    const item = document.createElement("li");
    item.append(...inlineNodes(text));
    current.list.append(item);
    current.lastItem = item;
  }

  while (i < lines.length) {
    const line = lines[i];
    if (/^```/.test(line)) {
      flush();
      i += 1;
      const code = [];
      while (i < lines.length && !/^```/.test(lines[i])) {
        code.push(lines[i]);
        i += 1;
      }
      i += 1;
      const pre = document.createElement("pre");
      pre.className = "md-code";
      const node = document.createElement("code");
      node.textContent = code.join("\n");
      pre.append(node);
      frag.append(pre);
      continue;
    }
    if (!line.trim()) {
      flush();
      i += 1;
      continue;
    }
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      flush();
      const node = document.createElement(`h${heading[1].length}`);
      node.append(...inlineNodes(heading[2]));
      frag.append(node);
      i += 1;
      continue;
    }
    if (/^\s*([-*_])\s*\1\s*\1[\s\-*_]*$/.test(line)) {
      flush();
      frag.append(document.createElement("hr"));
      i += 1;
      continue;
    }
    const item = LIST_ITEM.exec(line);
    if (item) {
      flushParagraph();
      listItem(
        item[1].replace(/\t/g, "  ").length,
        /\d/.test(item[2]),
        item[3],
      );
      i += 1;
      continue;
    }
    if (/^>\s?/.test(line)) {
      flush();
      const quoted = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) {
        quoted.push(lines[i].replace(/^>\s?/, ""));
        i += 1;
      }
      const quote = document.createElement("blockquote");
      const node = document.createElement("p");
      node.append(...inlineNodes(quoted.join("\n")));
      quote.append(node);
      frag.append(quote);
      continue;
    }
    flushLists();
    if (!paragraph) paragraph = [];
    paragraph.push(line);
    i += 1;
  }
  flush();
  return frag;
}

// ---------------------------------------------------------------
// The page
// ---------------------------------------------------------------

function emptyLine(text) {
  const node = document.createElement("p");
  node.className = "muted empty-line";
  node.textContent = text;
  return node;
}

function emptyValue() {
  const node = document.createElement("span");
  node.className = "muted";
  node.textContent = t("fieldEmpty");
  return node;
}

function field(labelKey, valueNodes) {
  const wrap = document.createElement("div");
  wrap.className = "field";
  const label = document.createElement("div");
  label.className = "field-label";
  label.textContent = t(labelKey);
  const value = document.createElement("div");
  value.className = "field-value";
  value.append(...valueNodes);
  wrap.append(label, value);
  return wrap;
}

function listValue(items) {
  if (!items || !items.length) return [emptyValue()];
  const list = document.createElement("ul");
  for (const item of items) {
    const node = document.createElement("li");
    node.append(...inlineNodes(item));
    list.append(node);
  }
  return [list];
}

function renderFields(card) {
  const fields = el("fields");
  fields.replaceChildren();
  if (card.type === "asset") {
    fields.append(
      field("fieldApplies", listValue(card.boundary?.appliesWhen)),
      field("fieldFails", listValue(card.boundary?.failsWhen)),
      field(
        "fieldCounterexample",
        card.boundary?.counterexample
          ? [textNode(card.boundary.counterexample)]
          : [emptyValue()],
      ),
      field(
        "fieldTrigger",
        card.trigger?.stage || card.trigger?.label
          ? [
              textNode(
                [card.trigger.stageLabel, card.trigger.label]
                  .filter(Boolean)
                  .join(" · "),
              ),
            ]
          : [emptyValue()],
      ),
      field(
        "fieldReuseForm",
        card.reuseForm ? [textNode(card.reuseFormLabel)] : [emptyValue()],
      ),
    );
    fields.hidden = false;
    return;
  }
  if (card.type === "task") {
    fields.append(
      field(
        "fieldExpected",
        card.expectedOutcome
          ? [textNode(card.expectedOutcome)]
          : [emptyValue()],
      ),
      field(
        "fieldActual",
        card.actualOutcome ? [textNode(card.actualOutcome)] : [emptyValue()],
      ),
      field(
        "fieldVariance",
        card.variance ? [textNode(card.variance)] : [emptyValue()],
      ),
    );
    fields.hidden = false;
    return;
  }
  fields.hidden = true;
}

function linkRow(item) {
  const node = document.createElement("button");
  node.type = "button";
  node.className = "row link-row";
  const title = document.createElement("span");
  title.className = "row-title";
  title.textContent = item.missing ? item.id : item.title;
  node.append(title);
  const meta = document.createElement("span");
  meta.className = "row-meta";
  if (item.missing) {
    node.disabled = true;
    node.classList.add("is-missing");
    meta.textContent = t("sourceMissing");
  } else {
    meta.append(
      tag(item.typeLabel, "gray"),
      badge(item.statusLabel, statusTone(item.status)),
    );
    if (item.updated) meta.append(textNode(` · ${day(item.updated)}`));
    node.addEventListener("click", () => navigate(item.path));
  }
  node.append(meta);
  return node;
}

function renderLinks(card) {
  const sources = el("sources");
  sources.replaceChildren();
  if (!state.sources?.length) sources.append(emptyLine(t("sourcesEmpty")));
  else for (const item of state.sources) sources.append(linkRow(item));

  const cited = el("cited");
  cited.replaceChildren();
  if (!state.citedBy?.length) cited.append(emptyLine(t("citedEmpty")));
  else for (const item of state.citedBy) cited.append(linkRow(item));

  el("sources-heading").textContent = t("sourcesHeading");
  el("cited-heading").textContent = t("citedHeading");
}

function renderUsage(card) {
  const summary = el("usage-summary");
  const rows = el("usage");
  // Only an asset has uses; a linked task or judgment shows its versions.
  if (card.type !== "asset") {
    summary.hidden = true;
    rows.hidden = true;
    return;
  }
  summary.hidden = false;
  rows.hidden = false;
  const usage = state.usage || {
    total: 0,
    counts: { better: 0, same: 0, worse: 0, none: 0 },
    rows: [],
    truncated: false,
  };
  summary.replaceChildren();
  summary.append(tag(t("usedTimes", card.useCount), "gray"));
  summary.append(
    tag(
      t("verifiedTimes", card.verifiedCount),
      card.verifiedCount > 0 ? "teal" : "gray",
    ),
  );
  summary.append(
    tag(
      card.lastUsedAt
        ? t("lastUsedAt", day(card.lastUsedAt))
        : t("neverUsed"),
      "gray",
    ),
  );
  const results = document.createElement("span");
  results.className = "results";
  results.append(tag(t("usageResults"), "gray"));
  for (const key of ["better", "same", "worse", "none"]) {
    const count = usage.counts?.[key] ?? 0;
    results.append(tag(`${resultLabel(key)} ${count}`, resultTone(key)));
  }
  summary.append(results);
  const note = document.createElement("span");
  note.className = "muted note";
  note.textContent = t("useNotVerified");
  summary.append(note);

  rows.replaceChildren();
  if (!usage.rows?.length) {
    rows.append(emptyLine(t("usageEmpty")));
  } else {
    for (const use of usage.rows) {
      const node = document.createElement("div");
      node.className = "usage-row";
      const time = document.createElement("span");
      time.className = "usage-time";
      time.textContent = use.at ? when(use.at) : "";
      const context = document.createElement("span");
      context.className = "usage-context";
      context.textContent = use.context || t("usageNoContext");
      node.append(time, context, tag(resultLabel(use.result), resultTone(use.result)));
      if (use.taskId) {
        const task = document.createElement("span");
        task.className = "usage-task";
        task.textContent = t("usageTask", use.taskId);
        node.append(task);
      }
      rows.append(node);
    }
    if (usage.truncated) {
      rows.append(
        emptyLine(t("usageMore", usage.total - usage.rows.length)),
      );
    }
  }
  if (usage.skipped)
    rows.append(emptyLine(t("usageSkipped", usage.skipped)));
}

function renderVersions() {
  el("versions-heading").textContent = t("versionsHeading");
  const rows = el("versions");
  rows.replaceChildren();
  if (!state.history?.length) {
    rows.append(emptyLine(t("versionsEmpty")));
    return;
  }
  for (const version of state.history) {
    const node = document.createElement("div");
    node.className = "row version-row";
    const title = document.createElement("span");
    title.className = "row-title";
    const parts = [
      version.revision > 0
        ? t("versionRevision", version.revision)
        : t("versionSnapshot"),
    ];
    if (version.at) parts.push(when(version.at));
    title.textContent = parts.join(" · ");
    const actions = document.createElement("span");
    actions.className = "row-actions";
    actions.append(
      button(t("versionCompare"), "tx-button", () =>
        post({ type: "diff", card: currentPath, version: version.path }),
      ),
      button(t("versionOpen"), "tx-button", () =>
        post({ type: "open", path: version.path }),
      ),
    );
    node.append(title, actions);
    rows.append(node);
  }
}

function renderDiff(diff) {
  const wrap = el("diff-wrap");
  wrap.hidden = false;
  el("diff-heading").textContent = t("diffHeading");
  const pre = el("diff");
  pre.replaceChildren();
  const ops = diff?.ops || [];
  for (const op of ops) {
    const line = document.createElement("span");
    line.className = `line is-${
      op.op === "add" ? "add" : op.op === "del" ? "del" : "equal"
    }`;
    const mark = document.createElement("span");
    mark.className = "mark";
    mark.textContent = op.op === "add" ? "+" : op.op === "del" ? "-" : " ";
    const body = document.createElement("span");
    body.textContent = op.text === "" ? " " : op.text;
    line.append(mark, body);
    pre.append(line);
  }
  if (!ops.length) {
    const line = document.createElement("span");
    line.className = "line empty-line";
    line.textContent = t("panelDiffEmpty");
    pre.append(line);
  } else if (diff.total > ops.length) {
    const line = document.createElement("span");
    line.className = "line empty-line";
    line.textContent = "…";
    pre.append(line);
  }
  wrap.scrollIntoView({ block: "nearest" });
}

function hideDiff() {
  el("diff-wrap").hidden = true;
}

function renderActions() {
  const card = state.card;
  el("open-card").disabled = !card;
  el("request").disabled = busy || !card?.canRequest;
  el("use").disabled = busy || !card?.canUse;
  el("open-confirm").disabled = busy || !state.pending?.count;
}

function renderHeader(card) {
  el("card-title").textContent = card.title;
  const meta = el("meta");
  meta.replaceChildren();
  meta.append(
    tag(card.typeLabel, "gray"),
    badge(card.statusLabel, statusTone(card.status)),
  );
  for (const label of card.labels || [])
    meta.append(tag(label.text, LABEL_TONE[label.key] || "gray"));
  for (const name of card.tags || []) meta.append(tag(name, "gray"));

  const dates = el("dates");
  const parts = [];
  if (card.createdAt) parts.push(t("createdAt", day(card.createdAt)));
  if (card.updatedAt) parts.push(t("updatedAt", day(card.updatedAt)));
  if (card.revision) parts.push(t("revisionMeta", card.revision));
  dates.textContent = parts.join(" · ");

  const pending = state.pending || { count: 0, items: [] };
  el("pending").hidden = !pending.count;
  el("open-confirm").hidden = !pending.count;
  if (pending.count) {
    const targets = [
      ...new Set(
        (pending.items || [])
          .map((item) => item.targetLabel)
          .filter(Boolean),
      ),
    ];
    el("pending").textContent =
      t("pendingForCard", pending.count) +
      (targets.length ? ` · ${targets.join(" / ")}` : "");
  }
}

function renderCard(card) {
  renderHeader(card);
  renderFields(card);

  const body = el("body");
  body.replaceChildren();
  if (String(card.body ?? "").trim()) body.append(markdown(card.body));
  else body.append(emptyLine(t("bodyEmpty")));
  if (card.bodyTruncated) body.append(emptyLine(t("bodyTruncated")));

  renderLinks(card);
  renderUsage(card);
  renderVersions();
  renderActions();
}

function render() {
  const card = state?.card ?? null;
  el("empty").hidden = !!card;
  el("card").hidden = !card;
  el("crumb").textContent = card?.id || "";
  updateBack();
  if (!card) {
    el("empty").textContent = state?.folder
      ? t("detailEmpty")
      : t("panelNoFolder");
    el("pending").hidden = true;
    el("open-confirm").hidden = true;
    renderActions();
    return;
  }
  renderCard(card);
}

function onDetail(next) {
  clearTimeout(stateTimer);
  const path = next?.card?.path ?? null;
  if (expectPath && path === expectPath) {
    expectPath = null;
  } else if (
    currentPath &&
    path &&
    path !== currentPath &&
    backStack[backStack.length - 1] !== currentPath
  ) {
    // The list opened another card while this page was open.
    backStack.push(currentPath);
    updateBack();
  }
  if (path !== currentPath) {
    hideDiff();
    el("main").scrollTop = 0;
  }
  currentPath = path;
  state = next || state;
  // What this page shows, kept by the window: a page rebuilt when its tab
  // comes back opens the same card, not the one it was first opened on.
  try {
    api.setState({ path: currentPath });
    post({ type: "pin", path: currentPath });
  } catch {
    // A page on its way out may not keep state; nothing breaks.
  }
  busy = false;
  clearTimeout(busyTimer);
  render();
}

el("sources-heading").textContent = t("sourcesHeading");
el("cited-heading").textContent = t("citedHeading");
el("versions-heading").textContent = t("versionsHeading");
el("refresh").setAttribute("aria-label", t("panelRefresh"));
el("back").setAttribute("aria-label", t("panelBack"));
el("empty").textContent = t("panelLoading");

el("refresh").addEventListener("click", () => {
  if (!busy) post({ type: "refresh" });
});
el("back").addEventListener("click", back);
el("open-card").addEventListener("click", () => {
  if (state.card?.path) post({ type: "open", path: state.card.path });
});
el("request").addEventListener("click", () => act({ type: "request" }));
el("use").addEventListener("click", () => act({ type: "use" }));
el("open-confirm").addEventListener("click", () =>
  post({ type: "confirmCenter" }),
);
el("diff-close").addEventListener("click", hideDiff);

document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") return;
  if (!el("diff-wrap").hidden) {
    event.preventDefault();
    hideDiff();
    return;
  }
  if (backStack.length) {
    event.preventDefault();
    back();
  }
});

// Coming back to the page - its tab chosen again, the window focused - asks
// for the card as it is now: a status may have changed while it was away.
function wake() {
  if (!busy) post({ type: "refresh" });
}
window.addEventListener("focus", wake);
if (typeof api.onDidChangeVisibility === "function")
  api.onDidChangeVisibility((visible) => {
    if (visible) wake();
  });

const listen =
  typeof api.onDidReceiveMessage === "function"
    ? api.onDidReceiveMessage.bind(api)
    : api.onMessage.bind(api);
listen((message) => {
  if (message?.type === "tokens") {
    applyTokens(message.vars);
  } else if (message?.type === "detail") {
    applyTokens(message.tokens);
    onDetail(message.state);
  } else if (message?.type === "diff") {
    renderDiff(message.diff);
    busy = false;
    clearTimeout(busyTimer);
    renderActions();
  } else if (message?.type === "error") {
    busy = false;
    clearTimeout(busyTimer);
    clearTimeout(stateTimer);
    renderActions();
    showBanner(message.message || t("errFailed"));
  }
});

render();
post({ type: "ready" });
