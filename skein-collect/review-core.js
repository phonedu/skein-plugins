// skein.collect - the monthly review (D1f): the metrics and the three
// questions of the theory (§7.3-§7.5), the 30-day and 3-cycle timelines,
// and the review record written to asset-library/_reviews/. Pure: the host
// reads the files, this decides what they mean.
(function () {
  "use strict";

  const REVIEW_DIR = "asset-library/_reviews";
  const DAY = 24 * 60 * 60 * 1000;

  const text = (v) => String(v ?? "").trim();
  const list = (v) => (Array.isArray(v) ? v.filter((x) => text(x)) : []);
  const parseAt = (v) => {
    const ms = Date.parse(text(v));
    return Number.isFinite(ms) ? ms : null;
  };
  const daysBetween = (from, now) => {
    const ms = typeof from === "number" ? from : parseAt(from);
    return ms == null ? null : Math.floor((now - ms) / DAY);
  };
  const monthOf = (now) => {
    const d = new Date(now);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
  };
  const reviewPath = (month) => `${REVIEW_DIR}/${month}.md`;

  /** The last time a card was used: its counter's date or a usage line. */
  function lastUsedAt(card, uses) {
    let latest = parseAt(card?.fm?.last_used_at);
    for (const entry of uses || []) {
      const at = parseAt(entry?.at);
      if (at != null && (latest == null || at > latest)) latest = at;
    }
    return latest;
  }

  const RESULT_SUCCESS = new Set(["better", "same"]);
  const RESULT_FAILED = new Set(["worse"]);

  /** §7.3's metrics over the active assets: reuse, success, ledger. The
   *  denominator leaves out the observation period (active under 30 days). */
  function metrics(cards, usageById, now) {
    const assets = cards.filter(
      (c) => c.type === "asset" && c.status === "active",
    );
    let observed = 0;
    let reused = 0;
    let ledger = 0;
    let successes = 0;
    let decided = 0;
    for (const card of assets) {
      const uses = usageById[card.id] || usageById[card.key] || [];
      // A use's result counts whatever the asset's age: the observation
      // period only holds back the reuse and ledger denominators.
      const withResult = uses.filter((u) => text(u?.result));
      for (const entry of withResult) {
        const result = text(entry.result);
        if (RESULT_SUCCESS.has(result)) successes += 1;
        if (RESULT_SUCCESS.has(result) || RESULT_FAILED.has(result))
          decided += 1;
      }
      const used = lastUsedAt(card, uses);
      const age = daysBetween(card.fm?.created_at, now);
      if (age == null || age < 30) {
        observed += 1;
        continue;
      }
      const usedWithin30 = used != null && now - used < 30 * DAY;
      if (usedWithin30) reused += 1;
      const anyResult = withResult.some((u) => text(u.result) !== "none");
      if (!usedWithin30 && !anyResult) ledger += 1;
    }
    const denominator = assets.length - observed;
    return {
      active: assets.length,
      observed,
      denominator,
      reused,
      reuseRate: denominator ? reused / denominator : null,
      successRate: decided ? successes / decided : null,
      ledger,
      ledgerRate: denominator ? ledger / denominator : null,
    };
  }

  /** Q2: active assets never used, oldest first. */
  function neverUsed(cards, usageById, now) {
    return cards
      .filter((c) => c.type === "asset" && c.status === "active")
      .filter((c) => {
        const uses = usageById[c.id] || usageById[c.key] || [];
        return (
          Number(c.fm?.use_count ?? 0) === 0 && lastUsedAt(c, uses) == null
        );
      })
      .map((c) => ({
        id: c.id,
        title: c.title,
        path: c.path,
        age: daysBetween(c.fm?.created_at, now),
      }))
      .sort((a, b) => (b.age ?? 0) - (a.age ?? 0));
  }

  /** Q1: confirmed judgments a task with a variance cites - candidates
   *  for "was this judgment disproved by the result?". */
  function falsifiedJudgments(cards, now) {
    const byId = new Map(
      cards.filter((c) => c.type === "judgment").map((c) => [c.id, c]),
    );
    const cites = new Map();
    for (const card of cards) {
      if (card.type !== "task") continue;
      const variance = text(card.fm?.variance);
      if (!variance) continue;
      for (const id of list(card.fm?.source_ids)) {
        const judgment = byId.get(id);
        if (!judgment || judgment.status !== "confirmed") continue;
        const run = cites.get(id) || [];
        run.push({
          id: card.id,
          title: card.title,
          variance,
          actualOutcome: text(card.fm?.actual_outcome),
        });
        cites.set(id, run);
      }
    }
    return [...cites.entries()]
      .map(([id, tasks]) => {
        const card = byId.get(id);
        return {
          id,
          title: card.title,
          path: card.path,
          age: daysBetween(card.fm?.updated_at ?? card.fm?.created_at, now),
          tasks,
        };
      })
      .sort((a, b) => (b.age ?? 0) - (a.age ?? 0));
  }

  /** §7.5: a confirmed judgment 90 days unreferenced gets the recheck mark;
   *  it is not downgraded. */
  function recheckJudgments(cards, now) {
    const referenced = new Set();
    // §7.5 asks for tasks citing it: a judgment citing another is not a
    // use, nor an asset that quotes it.
    for (const card of cards) {
      if (card.type !== "task") continue;
      for (const id of list(card.fm?.source_ids)) referenced.add(id);
    }
    return cards
      .filter(
        (c) =>
          c.type === "judgment" &&
          c.status === "confirmed" &&
          !referenced.has(c.id),
      )
      .map((c) => ({
        id: c.id,
        title: c.title,
        path: c.path,
        age: daysBetween(c.fm?.updated_at ?? c.fm?.created_at, now),
      }))
      .filter((row) => row.age != null && row.age >= 90);
  }

  /** How many monthly reviews in a row name this asset as unused. */
  function cyclesUnused(id, reviews) {
    const months = (reviews || [])
      .filter((r) => r && r.month)
      .slice()
      .sort((a, b) => b.month.localeCompare(a.month));
    let count = 0;
    for (const review of months) {
      if (!list(review.unused).includes(id)) break;
      count += 1;
    }
    return count;
  }

  /** §7.5: 30 days unused is a candidate; 3 reviews naming it unused asks
   *  for deprecation through the confirm flow (never automatic). */
  function staleAssets(cards, usageById, reviews, now) {
    return cards
      .filter((c) => c.type === "asset" && c.status === "active")
      .map((c) => {
        const uses = usageById[c.id] || usageById[c.key] || [];
        const used = lastUsedAt(c, uses);
        const age = daysBetween(c.fm?.created_at, now);
        return {
          id: c.id,
          title: c.title,
          path: c.path,
          age,
          daysSinceUse: used == null ? null : Math.floor((now - used) / DAY),
          cycles: cyclesUnused(c.id, reviews),
        };
      })
      .filter(
        (row) =>
          row.age != null &&
          row.age >= 30 &&
          (row.daysSinceUse == null || row.daysSinceUse >= 30),
      )
      .sort((a, b) => b.cycles - a.cycles || (b.age ?? 0) - (a.age ?? 0));
  }

  /** Q3: how empty each field is, over the cards the field applies to. */
  const FIELD_TYPES = {
    source_ids: ["asset", "judgment", "task"],
    boundary: ["asset"],
    trigger: ["asset"],
    reuse_form: ["asset"],
    expected_outcome: ["task"],
    actual_outcome: ["task"],
    variance: ["task"],
  };
  const filled = (value) => {
    if (Array.isArray(value)) return value.length > 0;
    if (value && typeof value === "object")
      return Object.values(value).some((v) => filled(v));
    return text(value).length > 0;
  };
  function emptyFields(cards) {
    const live = cards.filter((c) => c.status !== "archived");
    const rows = [];
    for (const [field, types] of Object.entries(FIELD_TYPES)) {
      const applicable = live.filter((c) => types.includes(c.type));
      if (!applicable.length) continue;
      const empty = applicable.filter((c) => !filled(c.fm?.[field])).length;
      rows.push({
        field,
        empty,
        total: applicable.length,
        ratio: empty / applicable.length,
      });
    }
    return rows.sort((a, b) => b.ratio - a.ratio);
  }

  /** One report: the numbers, the three questions, the lifecycle rows. */
  function buildReport(cards, usageById, reviews, now) {
    return {
      month: monthOf(now),
      metrics: metrics(cards, usageById, now),
      judgments: falsifiedJudgments(cards, now),
      unused: neverUsed(cards, usageById, now),
      fields: emptyFields(cards),
      stale: staleAssets(cards, usageById, reviews, now),
      recheck: recheckJudgments(cards, now),
      done: (reviews || []).some((r) => r.month === monthOf(now)),
    };
  }

  /** The month's record: what the numbers were, what was unused, what was
   *  decided, and the three answers. A markdown card like any other. */
  function reviewRecord(report, options) {
    const opts = options || {};
    const at = opts.at || new Date().toISOString();
    const month = report.month;
    const pct = (v) => (v == null ? "n/a" : `${Math.round(v * 100)}%`);
    const lines = [
      "---",
      "type: review",
      `month: ${month}`,
      `at: ${at}`,
      `reuse_rate: ${report.metrics.reuseRate ?? "null"}`,
      `success_rate: ${report.metrics.successRate ?? "null"}`,
      `ledger_rate: ${report.metrics.ledgerRate ?? "null"}`,
      `judgment_answer: ${JSON.stringify(opts.judgmentAnswer || "")}`,
      `unused_answer: ${JSON.stringify(opts.unusedAnswer || "")}`,
      `field_answer: ${JSON.stringify(opts.fieldAnswer || "")}`,
      "unused:",
      ...(report.stale.length
        ? report.stale.map((row) => `  - ${JSON.stringify(String(row.id))}`)
        : ["  []"]),
      "decided:",
      ...((opts.decided || []).length
        ? opts.decided.map((line) => `  - ${JSON.stringify(line)}`)
        : ["  []"]),
      "---",
      "",
      `# Monthly review ${month}`,
      "",
      `- Reuse ${pct(report.metrics.reuseRate)} (${report.metrics.reused}/${report.metrics.denominator})`,
      `- Reuse success ${pct(report.metrics.successRate)}`,
      `- Ledger ${pct(report.metrics.ledgerRate)} (${report.metrics.ledger}/${report.metrics.denominator})`,
      "",
      "## Which judgment was disproved by a result?",
      "",
      opts.judgmentAnswer || "(not answered)",
      "",
      "## Which asset was never used?",
      "",
      opts.unusedAnswer || "(not answered)",
      "",
      "## Which field is almost never filled?",
      "",
      opts.fieldAnswer || "(not answered)",
      "",
    ];
    return lines.join("\n");
  }

  const api = {
    REVIEW_DIR,
    reviewPath,
    monthOf,
    metrics,
    neverUsed,
    falsifiedJudgments,
    recheckJudgments,
    cyclesUnused,
    staleAssets,
    emptyFields,
    buildReport,
    reviewRecord,
  };
  exports.reviewCore = api;
})();
