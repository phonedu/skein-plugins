// The monthly review's rules (D1f): the metrics of §7.3, the three
// questions of §7.4, the 30-day and 3-cycle timelines of §7.5. Pure.
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const review = require("./review-core.js").reviewCore;
void fileURLToPath;

const NOW = Date.parse("2026-11-23T10:00:00+08:00");
const card = (id, type, status, fm) => ({
  key: id,
  id,
  type,
  status,
  title: id,
  path: `asset-library/${type}s/${id}.md`,
  fm: fm || {},
});
const asset = (id, fm) => card(id, "asset", "active", fm);

test("review: metrics leave the observation period out of the denominator", () => {
  const cards = [
    // 83 days old, never used: ledger.
    asset("A-1", { created_at: "2026-09-01T09:00:00+08:00", use_count: 0 }),
    // used 3 days ago: reused.
    asset("A-2", {
      created_at: "2026-09-01T09:00:00+08:00",
      use_count: 2,
      last_used_at: "2026-11-20T09:00:00+08:00",
    }),
    // 10 days old: observation, not in the denominator.
    asset("A-3", { created_at: "2026-11-13T09:00:00+08:00", use_count: 0 }),
  ];
  const usage = {
    "A-2": [
      { at: "2026-11-20T09:00:00+08:00", result: "better" },
      { at: "2026-10-01T09:00:00+08:00", result: "none" },
    ],
  };
  const m = review.metrics(cards, usage, NOW);
  assert.equal(m.active, 3);
  assert.equal(m.observed, 1);
  assert.equal(m.denominator, 2);
  assert.equal(m.reused, 1);
  assert.equal(m.reuseRate, 0.5);
  assert.equal(m.ledger, 1);
  assert.equal(m.ledgerRate, 0.5);
  // "none" is a result recorded, not a judgment passed: it counts as neither.
  assert.equal(m.successRate, 1);
});

test("review: a use with result worse lowers the success rate", () => {
  const cards = [
    asset("A-1", {
      created_at: "2026-09-01T09:00:00+08:00",
      use_count: 2,
      last_used_at: "2026-11-20T09:00:00+08:00",
    }),
  ];
  const usage = {
    "A-1": [
      { at: "2026-11-20T09:00:00+08:00", result: "same" },
      { at: "2026-11-19T09:00:00+08:00", result: "worse" },
    ],
  };
  assert.equal(review.metrics(cards, usage, NOW).successRate, 0.5);
});

test("review: the three questions name the rows", () => {
  const cards = [
    asset("A-1", { created_at: "2026-09-01T09:00:00+08:00", use_count: 0 }),
    asset("A-2", {
      created_at: "2026-09-01T09:00:00+08:00",
      use_count: 1,
      last_used_at: "2026-11-20T09:00:00+08:00",
    }),
    card("T-1", "task", "done", {
      created_at: "2026-10-01T09:00:00+08:00",
      source_ids: ["J-1"],
      variance: "低估了确认时间",
      actual_outcome: "20 天",
    }),
    card("T-2", "task", "done", {
      created_at: "2026-10-01T09:00:00+08:00",
      source_ids: ["J-2"],
    }),
    card("J-1", "judgment", "confirmed", {
      created_at: "2026-01-01T09:00:00+08:00",
      source_ids: ["N-1"],
    }),
    card("J-2", "judgment", "confirmed", {
      created_at: "2026-01-01T09:00:00+08:00",
      source_ids: ["N-1"],
    }),
  ];
  const report = review.buildReport(cards, {}, [], NOW);
  assert.deepEqual(report.unused.map((r) => r.id), ["A-1"]);
  // Only the judgment whose citing task carries a variance is a candidate.
  assert.deepEqual(report.judgments.map((r) => r.id), ["J-1"]);
  // A field with nothing filled in tops the list; the shared ones are all there.
  assert.equal(report.fields[0].ratio, 1);
  assert.ok(report.fields.some((f) => f.field === "variance"));
});

test("review: 90 days unreferenced confirmed judgments ask for a recheck", () => {
  const cards = [
    card("J-1", "judgment", "confirmed", {
      created_at: "2026-01-01T09:00:00+08:00",
    }),
    card("T-1", "task", "done", {
      created_at: "2026-10-01T09:00:00+08:00",
      source_ids: ["J-2"],
    }),
    card("J-2", "judgment", "confirmed", {
      created_at: "2026-01-01T09:00:00+08:00",
    }),
  ];
  assert.deepEqual(review.recheckJudgments(cards, NOW).map((r) => r.id), ["J-1"]);
});

test("review: 30 days unused is a candidate; 3 reviews name it for deprecation", () => {
  const cards = [asset("A-1", { created_at: "2026-09-01T09:00:00+08:00" })];
  const two = [
    { month: "2026-10", unused: ["A-1"] },
    { month: "2026-09", unused: ["A-1"] },
  ];
  let stale = review.staleAssets(cards, {}, two, NOW);
  assert.equal(stale.length, 1);
  assert.equal(stale[0].cycles, 2);
  assert.equal(stale[0].daysSinceUse, null);
  const three = [{ month: "2026-11", unused: ["A-1"] }, ...two];
  assert.equal(review.cyclesUnused("A-1", three), 3);
  assert.equal(review.cyclesUnused("A-1", [{ month: "2026-11", unused: [] }]), 0);
  // A used asset drops out, however old the last use: not a candidate.
  const used = [
    asset("A-2", {
      created_at: "2026-08-01T09:00:00+08:00",
      use_count: 1,
      last_used_at: "2026-11-01T09:00:00+08:00",
    }),
  ];
  assert.equal(review.staleAssets(used, {}, three, NOW).length, 0);
});

test("review: the record is a markdown card the list can skip", () => {
  const cards = [asset("A-1", { created_at: "2026-09-01T09:00:00+08:00" })];
  const report = review.buildReport(cards, {}, [], NOW);
  const text = review.reviewRecord(report, {
    at: "2026-11-23T10:05:00+08:00",
    decided: ["A-1: deprecated"],
    unusedAnswer: "A-1",
  });
  assert.match(text, /^---\ntype: review\nmonth: 2026-11\n/);
  assert.match(text, /\nreuse_rate: 0\n/);
  assert.match(text, /\n  - "A-1"\n/);
  assert.match(text, /\n  - "A-1: deprecated"\n/);
  assert.match(text, /\n# Monthly review 2026-11\n/);
  assert.match(text, /\nA-1\n/);
  assert.equal(review.reviewPath("2026-11"), "asset-library/_reviews/2026-11.md");
  assert.equal(review.monthOf(NOW), "2026-11");
});
