// The confirm center's page. It draws what host.js sends and sends back
// what the user chose; it reads no files and decides nothing about the
// state machine. Buttons, fields and lists are Textus's own controls.
const api = acquireTextusApi();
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
const page = el("page");
const listEl = el("list");
const listEmpty = el("list-empty");
const detailEmpty = el("detail-empty");
const detailEmptyText = el("detail-empty-text");
const detailBody = el("detail-body");
const banner = el("banner");

const LABEL_TONE = {
  observation: "teal",
  unverified: "orange",
  recheck: "purple",
};

let state = { folder: true, items: [], counts: { pending: 0 } };
let selectedId = null;
let busy = false;
let bannerTimer = null;
let busyTimer = null;

const saved = (() => {
  try {
    return api.getState() || {};
  } catch {
    return {};
  }
})();
if (typeof saved.selectedId === "string") selectedId = saved.selectedId;

function saveState() {
  try {
    api.setState({ selectedId });
  } catch {
    // A page going out of sight may not keep state; nothing breaks.
  }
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

/** A state message after a change may land while the native dialog still
 *  holds the page; one retry asks again, so the page never keeps showing a
 *  request that is already gone. */
let stateTimer = null;
function awaitState() {
  clearTimeout(stateTimer);
  stateTimer = setTimeout(() => {
    if (busy) api.postMessage({ type: "refresh" });
    clearTimeout(stateTimer);
    stateTimer = setTimeout(clearBusy, 2000);
  }, 1000);
}

function act(message) {
  if (busy) return;
  busy = true;
  renderActions();
  api.postMessage(message);
  clearTimeout(busyTimer);
  busyTimer = setTimeout(clearBusy, 30000);
  awaitState();
}

function button(label, className, onClick) {
  const node = document.createElement("button");
  node.className = className;
  node.textContent = label;
  node.addEventListener("click", onClick);
  return node;
}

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

function sorted() {
  return [...state.items].sort(
    (a, b) =>
      String(a.createdAt).localeCompare(String(b.createdAt)) ||
      String(a.title).localeCompare(String(b.title)),
  );
}

function current() {
  return state.items.find((item) => item.id === selectedId) || null;
}

function select(id, open) {
  selectedId = id;
  saveState();
  render();
  if (open) {
    page.classList.add("show-detail");
    el("back").hidden = false;
  }
}

function renderList() {
  listEl.replaceChildren();
  const items = sorted();
  const narrow = window.matchMedia("(max-width: 720px)").matches;
  for (const item of items) {
    const row = document.createElement("button");
    row.className = "tx-list-row list-row";
    row.setAttribute("role", "option");
    row.setAttribute("aria-selected", item.id === selectedId ? "true" : "false");
    row.dataset.id = item.id;
    if (item.missing) row.classList.add("is-missing");
    row.addEventListener("click", () => select(item.id, narrow));

    const label = document.createElement("span");
    label.className = "tx-list-label";
    label.textContent = item.title;
    row.append(label);

    const meta = document.createElement("span");
    meta.className = "meta-line";
    meta.append(
      badge(item.statusLabel, item.status === "blocked" ? "danger" : "accent"),
    );
    if (item.targetLabel) {
      const arrow = document.createElement("span");
      arrow.textContent = "→";
      meta.append(arrow, badge(item.targetLabel, "warning"));
    }
    if (item.conflict) meta.append(badge(t("panelConflict"), "danger"));
    if (item.missing) meta.append(badge(t("panelMissing"), "danger"));
    if (item.labels.length)
      for (const label of item.labels)
        meta.append(tag(label.text, LABEL_TONE[label.key] || "gray"));
    row.append(meta);

    listEl.append(row);
  }
  const hasItems = items.length > 0;
  listEl.hidden = !hasItems;
  listEmpty.hidden = hasItems;
  if (!hasItems) {
    listEmpty.textContent = state.folder ? t("panelEmpty") : t("panelNoFolder");
  }
}

function renderDiff(item) {
  const pre = el("diff");
  pre.replaceChildren();
  if (item.invalid) {
    const line = document.createElement("span");
    line.className = "line empty-line";
    line.textContent = t("panelInvalid");
    pre.append(line);
    return;
  }
  const ops = item.diff || [];
  const shown = ops.slice(0, 600);
  for (const op of shown) {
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
  if (!shown.length) {
    const line = document.createElement("span");
    line.className = "line empty-line";
    line.textContent = t("panelDiffEmpty");
    pre.append(line);
  } else if (ops.length > shown.length) {
    const line = document.createElement("span");
    line.className = "line empty-line";
    line.textContent = "…";
    pre.append(line);
  }
}

function evidenceNode(item, source) {
  const node = document.createElement("button");
  node.className = "evidence-row";
  if (!source || source.missing) {
    node.classList.add("evidence-missing");
    node.disabled = true;
    node.textContent = item.id;
    return node;
  }
  const title = document.createElement("span");
  title.className = "evidence-title";
  title.textContent = source.title;
  title.append(badge(source.statusLabel, "accent"));
  node.append(title);
  if (source.snippet) {
    const snippet = document.createElement("span");
    snippet.className = "evidence-snippet";
    snippet.textContent = source.snippet;
    node.append(snippet);
  }
  node.addEventListener("click", () =>
    api.postMessage({ type: "open", path: source.path }),
  );
  return node;
}

function renderEvidence(item) {
  const wide = el("evidence-list");
  const inline = el("evidence-inline-list");
  wide.replaceChildren();
  inline.replaceChildren();
  if (!item) return;
  const evidence = item.evidence || [];
  if (!evidence.length) {
    const none = document.createElement("p");
    none.className = "empty-line";
    none.textContent = t("panelNoEvidence");
    wide.append(none);
    inline.append(none.cloneNode(true));
    return;
  }
  for (const source of evidence) {
    wide.append(evidenceNode(item, source));
    inline.append(evidenceNode(item, source));
  }
}

function renderActions() {
  const item = current();
  const actions = el("actions");
  actions.hidden = !item;
  if (!item) return;
  const canAct = !busy && !item.invalid;
  el("snooze").disabled = !canAct || item.missing;
  el("reject").disabled = !canAct;
  el("confirm").disabled = !canAct || item.missing || item.conflict;
  el("open-card-detail").disabled = !!item.missing;
}

function renderDetail() {
  const item = current();
  detailBody.hidden = !item;
  detailEmpty.hidden = !!item;
  if (!item) {
    detailEmptyText.textContent = state.folder
      ? t("panelEmpty")
      : t("panelNoFolder");
    renderEvidence(null);
    return;
  }

  el("card-title").textContent = item.title;
  const meta = el("meta");
  meta.replaceChildren();
  if (item.typeLabel) meta.append(tag(item.typeLabel, "gray"));
  meta.append(
    badge(item.statusLabel, item.status === "blocked" ? "danger" : "accent"),
  );
  if (item.targetLabel) {
    const arrow = document.createElement("span");
    arrow.textContent = "→";
    meta.append(arrow, badge(item.targetLabel, "warning"));
  }
  for (const label of item.labels)
    meta.append(tag(label.text, LABEL_TONE[label.key] || "gray"));
  if (item.conflict) meta.append(badge(t("panelConflict"), "danger"));
  if (item.missing) meta.append(badge(t("panelMissing"), "danger"));
  if (item.expiresAt) {
    const when = new Date(item.expiresAt);
    if (!Number.isNaN(when.getTime())) {
      const expires = document.createElement("span");
      expires.className = "meta-line";
      expires.textContent = t(
        "panelExpires",
        when.toLocaleString(api.language || undefined, {
          month: "short",
          day: "numeric",
          hour: "2-digit",
          minute: "2-digit",
        }),
      );
      meta.append(expires);
    }
  }

  const reason = el("reason");
  reason.hidden = !item.reason;
  reason.textContent = item.reason
    ? `${t("panelReasonLabel")} · ${item.reason}`
    : "";

  renderDiff(item);
  renderEvidence(item);
  renderActions();
}

function render() {
  el("heading").textContent = t("confirmCenter");
  const count = state.items.length;
  el("count").textContent = count ? t("panelCount", count) : "";
  el("back").hidden = !page.classList.contains("show-detail");
  const narrow = window.matchMedia("(max-width: 720px)").matches;
  page.classList.toggle(
    "show-detail",
    narrow && !!current() && page.classList.contains("show-detail"),
  );
  renderList();
  renderDetail();
  if (!state.items.length) {
    selectedId = null;
    saveState();
  } else if (!current()) {
    // A request left the queue: the next one takes its place (ruling 22).
    selectedId = sorted()[0].id;
    saveState();
    renderList();
    renderDetail();
  }
  renderActions();
}

function onKey(event) {
  const mod = event.metaKey || event.ctrlKey;
  if (mod && event.key === "Enter") {
    const confirm = el("confirm");
    if (!confirm.disabled) {
      event.preventDefault();
      confirm.click();
    }
    return;
  }
  if (event.key === "Escape") {
    if (page.classList.contains("show-detail")) {
      event.preventDefault();
      page.classList.remove("show-detail");
      el("back").hidden = true;
      listEl.querySelector(`[data-id="${CSS.escape(selectedId || "")}"]`)?.focus();
    }
    return;
  }
  if (event.key !== "ArrowDown" && event.key !== "ArrowUp" && event.key !== "Home" && event.key !== "End")
    return;
  const rows = [...listEl.querySelectorAll(".tx-list-row")];
  if (!rows.length) return;
  const at = rows.indexOf(document.activeElement);
  let next = at;
  if (event.key === "Home") next = 0;
  else if (event.key === "End") next = rows.length - 1;
  else if (event.key === "ArrowDown") next = at < 0 ? 0 : Math.min(rows.length - 1, at + 1);
  else next = at < 0 ? rows.length - 1 : Math.max(0, at - 1);
  event.preventDefault();
  rows[next].focus();
  select(rows[next].dataset.id, false);
}

el("heading").textContent = t("confirmCenter");
el("refresh").setAttribute("aria-label", t("panelRefresh"));
el("back").setAttribute("aria-label", t("panelBack"));
el("open-card-detail").textContent = t("panelOpen");
el("diff-heading").textContent = t("panelDiffLabel");
el("evidence-heading").textContent = t("panelEvidenceLabel");
el("evidence-heading-inline").textContent = t("panelEvidenceLabel");
el("snooze").textContent = t("panelSnooze");
el("reject").textContent = t("reject");
el("confirm").textContent = t("confirm");
el("detail-empty-text").textContent = t("panelLoading");

el("refresh").addEventListener("click", () => {
  if (!busy) api.postMessage({ type: "refresh" });
});
el("back").addEventListener("click", () => {
  page.classList.remove("show-detail");
  el("back").hidden = true;
});
el("open-card-detail").addEventListener("click", () => {
  const item = current();
  if (item?.path) api.postMessage({ type: "open", path: item.path });
});
el("snooze").addEventListener("click", () => {
  const item = current();
  if (item) act({ type: "snooze", id: item.id });
});
el("reject").addEventListener("click", () => {
  const item = current();
  if (item) act({ type: "reject", id: item.id });
});
el("confirm").addEventListener("click", () => {
  const item = current();
  if (item) act({ type: "confirm", id: item.id });
});
document.addEventListener("keydown", onKey);

// Coming back to the page - its tab chosen again, the window focused - asks
// for the queue as it is: a state may have been sent while the page was out
// of sight, and a page's own question is answered.
function wake() {
  if (!busy) api.postMessage({ type: "refresh" });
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
  } else if (message?.type === "state") {
    applyTokens(message.tokens);
    state = message.state || state;
    busy = false;
    clearTimeout(busyTimer);
    clearTimeout(stateTimer);
    render();
  } else if (message?.type === "error") {
    busy = false;
    clearTimeout(stateTimer);
    renderActions();
    showBanner(String(message.message ?? ""));
  } else if (message?.type === "refresh") {
    if (!busy) api.postMessage({ type: "refresh" });
  }
});
try {
  api.onDidChangeVisibility((visible) => {
    if (!visible) saveState();
  });
} catch {
  // Older API: state keeps while the page lives.
}

window.matchMedia("(max-width: 720px)").addEventListener("change", render);

api.postMessage({ type: "ready" });
