// The monthly review's page (D1f): the metrics, the three questions and
// the lifecycle rows host.js sends, plus the answers typed here. Every
// colour and size is a token the host lays on the frame.
const api = acquireTextusApi();

/** Lays the host's look on this frame: the variables the styles read, from
 *  the tokens the host stamps its messages with. No tokens yet (an older
 *  host): the styles' own fallbacks stand. */
function applyTokens(vars) {
  if (!vars) return;
  const root = document.documentElement;
  for (const [name, value] of Object.entries(vars)) {
    root.style.setProperty(name, value);
  }
}

const t = (key, ...args) => api.t(key, ...args);
const el = (id) => document.getElementById(id);
const body = el("body");
const banner = el("banner");

let state = null;
let busy = false;
/** What this page did, written into the record: "A-1: backfill", ... */
const decided = [];

const node = (tag, className, textValue) => {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (textValue != null) element.textContent = textValue;
  return element;
};

const button = (label, onClick) => {
  const b = node("button", "tx-button small", label);
  b.type = "button";
  b.addEventListener("click", onClick);
  return b;
};

const send = (message) => api.postMessage(message);

function say(textValue, tone) {
  if (!textValue) {
    banner.hidden = true;
    return;
  }
  banner.textContent = textValue;
  banner.dataset.tone = tone || "";
  banner.hidden = false;
}

function percent(value) {
  return value == null ? "—" : `${Math.round(value * 100)}%`;
}

function metric(label, value, detail) {
  const box = node("div", "metric");
  box.append(node("span", "metric-label", label));
  box.append(node("span", "metric-value", value));
  if (detail) box.append(node("span", "metric-detail", detail));
  return box;
}

const FIELD_LABEL = {
  source_ids: "fieldSourceIds",
  boundary: "fieldBoundary",
  trigger: "fieldTrigger",
  reuse_form: "fieldReuseForm",
  expected_outcome: "fieldExpected",
  actual_outcome: "fieldActual",
  variance: "fieldVariance",
};

function emptyLine(what) {
  return node("div", "empty", what);
}

function renderMetrics(m) {
  const box = el("metrics");
  box.replaceChildren(
    metric(
      t("reviewMetricReuse"),
      percent(m.reuseRate),
      `${m.reused}/${m.denominator}`,
    ),
    metric(t("reviewMetricSuccess"), percent(m.successRate)),
    metric(
      t("reviewMetricLedger"),
      percent(m.ledgerRate),
      `${m.ledger}/${m.denominator}`,
    ),
  );
}

function renderJudgments(rows) {
  const box = el("judgments");
  box.replaceChildren();
  if (!rows.length) {
    box.append(emptyLine(t("reviewEmpty")));
    return;
  }
  for (const row of rows) {
    const line = node("div", "row");
    const main = node("div", "row-main");
    main.append(node("span", "row-title", row.title));
    main.append(node("span", "row-meta", row.id));
    for (const task of row.tasks || [])
      main.append(node("span", "row-sub", `${task.id} · ${task.variance}`));
    line.append(main);
    line.append(
      button(t("reviewOpen"), () => send({ type: "open", path: row.path })),
    );
    box.append(line);
  }
}

function renderUnused(rows) {
  const box = el("unused");
  box.replaceChildren();
  if (!rows.length) {
    box.append(emptyLine(t("reviewEmpty")));
    return;
  }
  for (const row of rows) {
    const line = node("div", "row");
    const main = node("div", "row-main");
    main.append(node("span", "row-title", row.title));
    main.append(
      node(
        "span",
        "row-meta",
        row.age == null ? row.id : `${row.id} · ${t("reviewDays", row.age)}`,
      ),
    );
    line.append(main);
    line.append(
      button(t("reviewBackfill"), () => {
        decided.push(`${row.id}: backfill`);
        send({ type: "backfill", path: row.path });
      }),
    );
    box.append(line);
  }
}

function renderStale(rows) {
  const box = el("stale");
  box.replaceChildren();
  if (!rows.length) {
    box.append(emptyLine(t("reviewEmpty")));
    return;
  }
  for (const row of rows) {
    const line = node("div", "row");
    const main = node("div", "row-main");
    main.append(node("span", "row-title", row.title));
    main.append(
      node(
        "span",
        "row-meta",
        `${row.id} · ${t("reviewCycles", row.cycles)}`,
      ),
    );
    line.append(main);
    if (row.cycles >= 3) {
      line.append(
        button(t("reviewDeprecate"), () => {
          decided.push(`${row.id}: deprecate requested`);
          send({ type: "deprecate", path: row.path });
        }),
      );
    }
    box.append(line);
  }
}

function renderRecheck(rows) {
  const box = el("recheck");
  box.replaceChildren();
  if (!rows.length) {
    box.append(emptyLine(t("reviewEmpty")));
    return;
  }
  for (const row of rows) {
    const line = node("div", "row");
    const main = node("div", "row-main");
    main.append(node("span", "row-title", row.title));
    main.append(
      node(
        "span",
        "row-meta",
        `${row.id} · ${t("reviewDays", row.age ?? 0)}`,
      ),
    );
    line.append(main);
    line.append(
      button(t("reviewOpen"), () => send({ type: "open", path: row.path })),
    );
    box.append(line);
  }
}

function renderFields(rows) {
  const box = el("fields");
  box.replaceChildren();
  if (!rows.length) {
    box.append(emptyLine(t("reviewEmpty")));
    return;
  }
  for (const row of rows) {
    const line = node("div", "row field-row");
    const main = node("div", "row-main");
    main.append(node("span", "row-title", t(FIELD_LABEL[row.field] || row.field)));
    main.append(
      node(
        "span",
        "row-meta",
        t("reviewFieldEmpty", row.empty, row.total),
      ),
    );
    line.append(main);
    const meter = node("div", "meter");
    const fill = node("div", "meter-fill");
    fill.style.width = `${Math.round(row.ratio * 100)}%`;
    meter.append(fill);
    line.append(meter);
    box.append(line);
  }
}

function render(stateValue) {
  state = stateValue;
  applyTokens(stateValue.tokens);
  el("heading").textContent = t("reviewTitle");
  el("month").textContent = stateValue.month || "";
  el("q1").textContent = t("reviewQ1");
  el("q1-hint").textContent = t("reviewQ1Hint");
  el("q2").textContent = t("reviewQ2");
  el("stale-title").textContent = t("reviewStale");
  el("recheck-title").textContent = t("reviewRecheck");
  el("q3").textContent = t("reviewQ3");
  el("answers-title").textContent = t("reviewAnswers");
  el("q1-label").textContent = t("reviewQ1");
  el("q2-label").textContent = t("reviewQ2");
  el("q3-label").textContent = t("reviewQ3");
  const complete = el("complete");
  complete.textContent = t("reviewComplete");
  complete.disabled = busy;
  el("saved").hidden = !stateValue.done;
  el("saved").textContent = stateValue.done
    ? t("reviewSaved", stateValue.month)
    : "";
  renderMetrics(stateValue.metrics);
  renderJudgments(stateValue.judgments);
  renderUnused(stateValue.unused);
  renderStale(stateValue.stale);
  renderRecheck(stateValue.recheck);
  renderFields(stateValue.fields);
}

el("refresh").addEventListener("click", () => send({ type: "refresh" }));

el("complete").addEventListener("click", () => {
  busy = true;
  el("complete").disabled = true;
  say("");
  send({
    type: "complete",
    decided: decided.slice(),
    answers: {
      judgment: el("answer-judgment").value,
      unused: el("answer-unused").value,
      fields: el("answer-fields").value,
    },
  });
});

const listen =
  typeof api.onDidReceiveMessage === "function"
    ? api.onDidReceiveMessage.bind(api)
    : api.onMessage.bind(api);
listen((message) => {
  if (message?.type === "tokens") {
    applyTokens(message.vars);
  } else if (message?.type === "review") {
    busy = false;
    applyTokens(message.tokens);
    say("");
    render(message.state);
    decided.length = 0;
  } else if (message?.type === "error") {
    busy = false;
    el("complete").disabled = false;
    say(message.message, "danger");
  }
});

// A page coming back into sight may have missed messages: ask again.
if (api.onDidChangeVisibility) {
  api.onDidChangeVisibility((visible) => {
    if (visible) send({ type: "refresh" });
  });
}
window.addEventListener("focus", () => send({ type: "refresh" }));

send({ type: "ready" });
void body;
