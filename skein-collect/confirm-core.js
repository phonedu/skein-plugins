// skein.collect - D1b's confirm flow, the part that needs no Textus.
//
// The card is edited as text: front matter keys are found and replaced where
// they are, so a change keeps every other byte (and a diff can be shown
// before anything is written). The state machine, its gates, the read-only
// labels of ruling 26 and the pending queue's rules live here too; host.js
// does the I/O. Every function is pure, which is how host.test.mjs tests it.
//
// Contract: docs/skein/02-方案/Textus-Agent工具契约.md (v0.3.1) §3.5, §5, §6.
(function () {
  "use strict";

  // ---------------------------------------------------------------
  // Front matter as text
  // ---------------------------------------------------------------

  const KEY = /^([A-Za-z_][A-Za-z0-9_-]*):(.*)$/;

  /** `{ eol, lines, start, end, bodyStart }`; `start` is -1 without front
   *  matter. `end` is the closing `---`, `bodyStart` the first body line. */
  function splitFrontMatter(text) {
    const eol = text.includes("\r\n") ? "\r\n" : "\n";
    const lines = String(text ?? "").split("\n");
    const first = (lines[0] ?? "").replace(/\r$/, "").trim();
    if (first !== "---") return { eol, lines, start: -1, end: -1, bodyStart: 0 };
    for (let i = 1; i < lines.length; i += 1) {
      if (lines[i].replace(/\r$/, "").trim() === "---")
        return { eol, lines, start: 0, end: i, bodyStart: i + 1 };
    }
    return { eol, lines, start: -1, end: -1, bodyStart: 0 };
  }

  /** The top-level key's line and the end of its indented block. A blank
   *  line ends the block: the plugin writes no blank lines inside one. */
  function findField(lines, start, end, key) {
    for (let i = start + 1; i < end; i += 1) {
      const m = KEY.exec(lines[i].replace(/\r$/, ""));
      if (!m || m[1] !== key) continue;
      let last = i;
      for (let j = i + 1; j < end; j += 1) {
        const line = lines[j].replace(/\r$/, "");
        if (!/^[ \t]/.test(line)) break;
        last = j;
      }
      return { index: i, last, value: m[2] };
    }
    return null;
  }

  /** Keys written bare (tokens, timestamps), not as a quoted scalar. */
  const PLAIN = new Set([
    "schema_version",
    "theory_version",
    "type",
    "status",
    "revision",
    "use_count",
    "verified_count",
    "reuse_form",
    "stage",
    "created_at",
    "updated_at",
    "last_used_at",
    "created_by",
  ]);
  const TOKEN = /^[A-Za-z0-9_][A-Za-z0-9_.:+ -]*$/;
  const ISO = /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2})?(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})?)?$/;

  function scalar(key, value) {
    if (value === null) return "null";
    if (typeof value === "number" || typeof value === "boolean")
      return String(value);
    const text = String(value);
    if (PLAIN.has(key) && (TOKEN.test(text) || ISO.test(text))) return text;
    // JSON.stringify is a valid YAML double-quoted scalar for anything.
    return JSON.stringify(text);
  }

  /** The lines one key takes, a list as a block sequence and a map one
   *  level deep (boundary, trigger) - the shapes §4.3 writes. */
  function renderField(key, value) {
    if (Array.isArray(value)) {
      if (!value.length) return [`${key}: []`];
      return [`${key}:`, ...value.map((v) => `  - ${scalar(key, v)}`)];
    }
    if (value && typeof value === "object") {
      const out = [`${key}:`];
      for (const [child, v] of Object.entries(value)) {
        if (v === undefined) continue;
        if (Array.isArray(v)) {
          if (!v.length) out.push(`  ${child}: []`);
          else
            out.push(
              `  ${child}:`,
              ...v.map((x) => `    - ${scalar(child, x)}`),
            );
        } else if (v && typeof v === "object") {
          out.push(`  ${child}: ${JSON.stringify(v)}`);
        } else {
          out.push(`  ${child}: ${scalar(child, v)}`);
        }
      }
      return out;
    }
    return [`${key}: ${scalar(key, value)}`];
  }

  /** `text` with one front matter key set, the rest of the file as it was.
   *  A file without front matter gets one. */
  function setFieldText(text, key, value) {
    const fm = splitFrontMatter(text);
    const rendered = renderField(key, value);
    if (fm.start < 0) {
      const body = String(text ?? "").replace(/^[\r\n]+/, "");
      const head = ["---", ...rendered, "---"].join(fm.eol);
      return body ? `${head}${fm.eol}${fm.eol}${body}` : `${head}${fm.eol}`;
    }
    const lines = fm.lines.slice();
    const eol = fm.eol === "\r\n";
    const insert = rendered.map((line) => (eol ? `${line}\r` : line));
    const found = findField(lines, fm.start, fm.end, key);
    if (found) lines.splice(found.index, found.last - found.index + 1, ...insert);
    else lines.splice(fm.end, 0, ...insert);
    return lines.join("\n");
  }

  function setFields(text, values) {
    let next = text;
    for (const [key, value] of Object.entries(values))
      if (value !== undefined) next = setFieldText(next, key, value);
    return next;
  }

  /** `text` with its body replaced (the front matter and its line break
   *  stay). */
  function replaceBody(text, body) {
    const fm = splitFrontMatter(text);
    const clean = String(body ?? "").replace(/^[\r\n]+/, "");
    if (fm.start < 0) return clean;
    const head = fm.lines
      .slice(0, fm.bodyStart)
      .map((line) => line.replace(/\r$/, ""))
      .join(fm.eol);
    return clean ? `${head}${fm.eol}${clean}` : `${head}${fm.eol}`;
  }

  /** A raw scalar as written, quotes removed; null when the key is absent. */
  function readRawField(text, key) {
    const fm = splitFrontMatter(text);
    if (fm.start < 0) return null;
    const found = findField(fm.lines, fm.start, fm.end, key);
    return found ? found.value.trim() : null;
  }

  function unquote(raw) {
    if (raw == null) return raw;
    if (raw.length >= 2 && raw.startsWith('"') && raw.endsWith('"')) {
      try {
        return JSON.parse(raw);
      } catch {
        return raw.slice(1, -1);
      }
    }
    if (raw.length >= 2 && raw.startsWith("'") && raw.endsWith("'"))
      return raw.slice(1, -1).replace(/''/g, "'");
    return raw;
  }

  function readField(text, key) {
    return unquote(readRawField(text, key));
  }

  // ---------------------------------------------------------------
  // Diff
  // ---------------------------------------------------------------

  const DIFF_CAP = 1200; // lines per side before the middle is coarse

  /** Line operations `{ op: "equal" | "del" | "add", text }` from LCS. */
  function diffLines(before, after) {
    const a = String(before ?? "").replace(/\r\n/g, "\n").split("\n");
    const b = String(after ?? "").replace(/\r\n/g, "\n").split("\n");
    let pre = 0;
    while (pre < a.length && pre < b.length && a[pre] === b[pre]) pre += 1;
    let endA = a.length;
    let endB = b.length;
    while (endA > pre && endB > pre && a[endA - 1] === b[endB - 1]) {
      endA -= 1;
      endB -= 1;
    }
    const ops = [];
    for (let i = 0; i < pre; i += 1) ops.push({ op: "equal", text: a[i] });
    const midA = a.slice(pre, endA);
    const midB = b.slice(pre, endB);
    if (midA.length && midB.length && midA.length * midB.length > DIFF_CAP * DIFF_CAP) {
      for (const text of midA) ops.push({ op: "del", text });
      for (const text of midB) ops.push({ op: "add", text });
    } else {
      const n = midA.length;
      const m = midB.length;
      const dp = Array.from({ length: n + 1 }, () => new Int32Array(m + 1));
      for (let i = n - 1; i >= 0; i -= 1)
        for (let j = m - 1; j >= 0; j -= 1)
          dp[i][j] =
            midA[i] === midB[j]
              ? dp[i + 1][j + 1] + 1
              : Math.max(dp[i + 1][j], dp[i][j + 1]);
      let i = 0;
      let j = 0;
      while (i < n && j < m) {
        if (midA[i] === midB[j]) {
          ops.push({ op: "equal", text: midA[i] });
          i += 1;
          j += 1;
        } else if (dp[i + 1][j] >= dp[i][j + 1]) {
          ops.push({ op: "del", text: midA[i] });
          i += 1;
        } else {
          ops.push({ op: "add", text: midB[j] });
          j += 1;
        }
      }
      while (i < n) ops.push({ op: "del", text: midA[i++] });
      while (j < m) ops.push({ op: "add", text: midB[j++] });
    }
    for (let k = endA; k < a.length; k += 1) ops.push({ op: "equal", text: a[k] });
    return ops;
  }

  /** The operations as the usual prefixed text. */
  function formatDiff(ops) {
    return ops
      .map(
        (o) =>
          `${o.op === "add" ? "+" : o.op === "del" ? "-" : " "}${o.text}`,
      )
      .join("\n");
  }

  // ---------------------------------------------------------------
  // The state machine (§5 of the contract)
  // ---------------------------------------------------------------

  const TARGETS = {
    task: {
      inbox: ["active", "archived"],
      active: ["blocked", "done", "archived"],
      blocked: ["active", "archived"],
      done: ["archived"],
    },
    judgment: {
      draft: ["confirmed"],
      confirmed: ["archived"],
    },
    asset: {
      draft: ["active", "archived"],
      active: ["deprecated", "archived"],
      deprecated: ["archived"],
    },
  };

  /** The targets a card can be requested into, the matrix above. */
  function validTargets(type, status) {
    return [...((TARGETS[type] || {})[status] || [])];
  }

  const list = (value) =>
    Array.isArray(value) ? value.filter((x) => String(x ?? "").trim()) : [];
  const text = (value) => String(value ?? "").trim();

  const bad = (code, detail) => ({ ok: false, code, detail });

  /** Whether `card` may go to `target`, gates included (§5). `card` =
   *  `{ type, status, id, fm }`; `cards` (all library cards) is needed for
   *  the judgment gate, `referenced` for labels. */
  function validateTransition(card, target, options) {
    const opts = options || {};
    const type = card?.type;
    const status = card?.status;
    if (!validTargets(type, status).includes(target))
      return bad(
        "INVALID_STATE",
        `a ${type} in ${status} cannot be ${target}`,
      );
    const fm = card.fm || {};
    const evidence = list(opts.evidenceIds);
    if (
      (type === "asset" && target === "active") ||
      (type === "judgment" && target === "confirmed")
    ) {
      if (!evidence.length) return bad("VALIDATION_FAILED", "evidence required");
    }
    if (type === "asset" && status === "draft" && target === "active") {
      const boundary = fm.boundary || {};
      const trigger = fm.trigger || {};
      if (!list(boundary.applies_when).length)
        return bad("VALIDATION_FAILED", "boundary.applies_when required");
      if (!list(boundary.fails_when).length)
        return bad("VALIDATION_FAILED", "boundary.fails_when required");
      if (!text(boundary.counterexample))
        return bad("VALIDATION_FAILED", "boundary.counterexample required");
      if (!text(trigger.stage) || !text(trigger.label))
        return bad("VALIDATION_FAILED", "trigger.stage and label required");
      if (!text(fm.reuse_form))
        return bad("VALIDATION_FAILED", "reuse_form required");
    }
    if (type === "judgment" && status === "draft" && target === "confirmed") {
      const id = text(card.id || fm.id);
      const sources = list(fm.source_ids);
      const recorded = (opts.cards || []).some((other) => {
        if (other.type !== "task") return false;
        if (!text(other.fm?.actual_outcome)) return false;
        const otherId = text(other.id || other.fm?.id);
        const otherSources = list(other.fm?.source_ids);
        return sources.includes(otherId) || otherSources.includes(id);
      });
      if (!recorded)
        return bad(
          "VALIDATION_FAILED",
          "judgment needs a task with an actual outcome",
        );
    }
    if (type === "task" && target === "done") {
      if (opts.allowMissingResult === true) return { ok: true };
      const outcome = text(opts.actualOutcome ?? fm.actual_outcome);
      if (!outcome) return bad("VALIDATION_FAILED", "actual_outcome required");
    }
    return { ok: true };
  }

  /** The card after a transition: status, revision + 1, updated_at, and any
   *  extra field written in the same change (a task's result before done). */
  function applyTransition(textValue, options) {
    const opts = options || {};
    const revision = Number(
      opts.revision ?? readRawField(textValue, "revision") ?? 0,
    );
    const extra = opts.extra && typeof opts.extra === "object" ? opts.extra : {};
    return setFields(textValue, {
      ...extra,
      status: opts.target,
      revision: revision + 1,
      updated_at: opts.now,
    });
  }

  // ---------------------------------------------------------------
  // Patches (§3.4)
  // ---------------------------------------------------------------

  const PATCH_FIELDS = {
    title: ["title"],
    tags: ["tags"],
    sourceIds: ["source_ids"],
    expectedOutcome: ["expected_outcome"],
    actualOutcome: ["actual_outcome"],
    variance: ["variance"],
    boundary_applies: ["boundary", "applies_when"],
    boundary_fails: ["boundary", "fails_when"],
    boundary_counterexample: ["boundary", "counterexample"],
    trigger_stage: ["trigger", "stage"],
    trigger_label: ["trigger", "label"],
    reuseForm: ["reuse_form"],
  };
  const LIMITS = { title: 120, body: 20000, sourceIds: 20, patches: 20 };

  function deepCopy(value) {
    return value == null ? value : JSON.parse(JSON.stringify(value));
  }

  /** Whether `after` only appends to `before` (sourceIds, §3.4). */
  function appendedOnly(before, after) {
    const was = list(before);
    const next = list(after);
    return was.every((item, i) => next[i] === item);
  }

  /** The card after a patch set: allowed fields, append-only source ids,
   *  a body replaced, revision + 1, updated_at. Throws `{ code, detail }`
   *  when a patch breaks §3.4. */
  function applyPatch(textValue, options) {
    const opts = options || {};
    const patches = Array.isArray(opts.patches) ? opts.patches : [];
    if (patches.length > LIMITS.patches)
      throw { code: "VALIDATION_FAILED", detail: "too many patches" };
    const fm = deepCopy(opts.fm || {});
    const values = {};
    let body;
    for (const patch of patches) {
      const field = patch?.field;
      if (field === "body") {
        const after = String(patch.after ?? "");
        if (after.length > LIMITS.body)
          throw { code: "VALIDATION_FAILED", detail: "body too long" };
        body = after;
        continue;
      }
      const path = PATCH_FIELDS[field];
      if (!path)
        throw { code: "VALIDATION_FAILED", detail: `field ${field} not allowed` };
      if (field === "title") {
        const after = String(patch.after ?? "").trim();
        if (!after || after.length > LIMITS.title)
          throw { code: "VALIDATION_FAILED", detail: "title invalid" };
        fm.title = after;
        values.title = after;
      } else if (field === "sourceIds") {
        const after = list(patch.after);
        if (after.length > LIMITS.sourceIds)
          throw { code: "VALIDATION_FAILED", detail: "source ids too many" };
        if (!appendedOnly(fm.source_ids, after))
          throw { code: "VALIDATION_FAILED", detail: "source ids only append" };
        fm.source_ids = after;
        values.source_ids = after;
      } else if (path.length === 1) {
        const after = Array.isArray(patch.after)
          ? list(patch.after)
          : String(patch.after ?? "");
        fm[path[0]] = after;
        values[path[0]] = after;
      } else {
        const [parent, child] = path;
        const next = fm[parent] && typeof fm[parent] === "object"
          ? { ...fm[parent] }
          : {};
        next[child] = Array.isArray(patch.after)
          ? list(patch.after)
          : String(patch.after ?? "");
        fm[parent] = next;
        values[parent] = next;
      }
    }
    let next = setFields(textValue, values);
    if (body !== undefined) next = replaceBody(next, body);
    const revision = Number(
      opts.revision ?? readRawField(textValue, "revision") ?? 0,
    );
    return setFields(next, {
      revision: revision + 1,
      updated_at: opts.now,
    });
  }

  // ---------------------------------------------------------------
  // record_use (§3.6)
  // ---------------------------------------------------------------

  /** The card after one recorded use: use_count + 1, last_used_at now,
   *  verified_count untouched. */
  function recordUse(textValue, options) {
    const opts = options || {};
    const count = Number(readRawField(textValue, "use_count") ?? 0) + 1;
    return setFields(textValue, {
      use_count: count,
      last_used_at: opts.now,
      updated_at: opts.now,
    });
  }

  /** A use recorded by hand later (the review's fix-up): the counter moves,
   *  and `last_used_at` stays the later of the two - a backdated use never
   *  pulls the date back over a newer one. */
  function backfillUse(textValue, options) {
    const opts = options || {};
    const at = opts.at || opts.now;
    const count = Number(readRawField(textValue, "use_count") ?? 0) + 1;
    const previous = readField(textValue, "last_used_at");
    const keep =
      previous && Date.parse(previous) > Date.parse(at) ? previous : at;
    return setFields(textValue, {
      use_count: count,
      last_used_at: keep,
      updated_at: opts.now,
    });
  }

  // ---------------------------------------------------------------
  // Labels (ruling 26; theory §4 and §7.5)
  // ---------------------------------------------------------------

  const DAY = 24 * 60 * 60 * 1000;

  function daysSince(value, now) {
    const at = value instanceof Date ? value.getTime() : Date.parse(value);
    if (!Number.isFinite(at)) return null;
    return Math.floor((now - at) / DAY);
  }

  /** The read-only labels a card's meta line may show: `observation` while
   *  an asset is younger than the 7-day rule, `unverified` when it has not
   *  been used since then, `recheck` for a confirmed judgment no task has
   *  cited in 90 days. Never a card field. */
  function labelsFor(card, options) {
    const opts = options || {};
    const now = opts.now ?? Date.now();
    const fm = card?.fm || {};
    const labels = [];
    const type = card?.type;
    const status = card?.status;
    if (type === "asset" && status === "active") {
      const used = Number(fm.use_count ?? 0) > 0 || text(fm.last_used_at);
      if (!used) {
        const age = daysSince(fm.created_at, now);
        if (age != null && age >= 7) labels.push("unverified");
        else if (age != null) labels.push("observation");
      }
    }
    if (type === "judgment" && status === "confirmed") {
      const id = text(card.id || fm.id);
      const cited = new Set(opts.referenced || []);
      const age = daysSince(fm.updated_at ?? fm.created_at, now);
      if (age != null && age >= 90 && !cited.has(id)) labels.push("recheck");
    }
    return labels;
  }

  // ---------------------------------------------------------------
  // The pending queue
  // ---------------------------------------------------------------

  const PENDING_TTL = 24 * 60 * 60 * 1000; // §3.5: 24 hours
  const SNOOZE = 60 * 60 * 1000; // "later": back within the day

  const pad = (n) => String(n).padStart(2, "0");

  function makeRequestId(now, rand) {
    const d = new Date(now);
    return (
      `REQ-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}` +
      `-${pad(d.getHours())}${pad(d.getMinutes())}-${rand()}`
    );
  }

  function request(card, options) {
    const opts = options || {};
    const now = opts.now ?? Date.now();
    const rand =
      opts.rand ??
      (() => Math.floor(Math.random() * 0x10000).toString(16).padStart(4, "0"));
    return {
      id: makeRequestId(now, rand),
      kind: opts.kind ?? "transition",
      cardId: text(card?.id || card?.fm?.id),
      path: opts.path,
      title: text(card?.fm?.title) || text(card?.id || card?.fm?.id),
      target: opts.target,
      expectedRevision: Number(opts.revision ?? card?.fm?.revision ?? 0),
      reason: text(opts.reason),
      evidenceIds: list(opts.evidenceIds),
      patches: opts.patches,
      createdAt: new Date(now).toISOString(),
      expiresAt: new Date(now + PENDING_TTL).toISOString(),
      snoozedUntil: null,
      origin: opts.origin ?? "manual",
    };
  }

  const expired = (req, now) => now >= Date.parse(req.expiresAt ?? 0);
  const snoozed = (req, now) => !!req.snoozedUntil && now < Date.parse(req.snoozedUntil);

  /** Requests still worth showing: not expired, not snoozed further. */
  function visiblePending(pending, now) {
    return (pending || []).filter((r) => !expired(r, now) && !snoozed(r, now));
  }

  /** The queue without expired requests. */
  function dropExpired(pending, now) {
    return (pending || []).filter((r) => !expired(r, now));
  }

  /** One pending per card and target (transition) or per card (patch). */
  function upsertPending(pending, req) {
    const same = (other) =>
      other.cardId === req.cardId &&
      (req.kind === "patch"
        ? other.kind === "patch"
        : other.kind === "transition" && other.target === req.target);
    return [...(pending || []).filter((r) => !same(r)), req];
  }

  function findPending(pending, id) {
    return (pending || []).find((r) => r.id === id) || null;
  }

  /** A request's card has moved on since it was made: it must be read
   *  again before it is confirmed (§3.5). */
  function revisionChanged(textValue, req) {
    return Number(readRawField(textValue, "revision") ?? -1) !== Number(req.expectedRevision);
  }

  // ---------------------------------------------------------------
  // Change from the old to the new text, for the confirm center's diff
  // ---------------------------------------------------------------

  /** `text` as the request would leave it: the transition, or the patches
   *  applied. `now` is the request's own time, so the diff does not move. */
  function proposedText(textValue, req, fm, options) {
    const opts = options || {};
    const now = opts.now ?? new Date(req.createdAt).getTime();
    const at = opts.at ?? req.createdAt;
    if (req.kind === "patch")
      return applyPatch(textValue, {
        patches: req.patches,
        fm,
        revision: req.expectedRevision,
        now: at,
      });
    return applyTransition(textValue, {
      target: req.target,
      revision: req.expectedRevision,
      now: at,
      extra: opts.extra,
    });
  }

  // ---------------------------------------------------------------
  // The host's look, for a webview frame: the open colours
  // the host answers with become the frame's variables; the in-betweens
  // the open set doesn't carry are mixed from the three it does.
  // ---------------------------------------------------------------

  /** `ink` over `paper` at `weight`, as rgb() - answers parse rgb strings. */
  function mixColor(ink, paper, weight) {
    const parse = (v) =>
      (String(v || "").match(/\d+/g) || []).slice(0, 3).map(Number);
    const a = parse(ink);
    const b = parse(paper);
    const out = a.map((n, i) => Math.round(n * weight + b[i] * (1 - weight)));
    return `rgb(${out[0]}, ${out[1]}, ${out[2]})`;
  }

  /** The static tiers a frame lays under the colours: the contract's
   *  desktop values, the plugin's own, not scaled by the host. */
  const TOKEN_TIERS = {
    "--font-sans":
      'system-ui, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif',
    "--font-mono": 'ui-monospace, "Cascadia Mono", Consolas, monospace',
    "--text-caption": "12px",
    "--text-footnote": "13px",
    "--text-secondary": "15px",
    "--text-body": "15px",
    "--text-title": "17px",
    "--space-1": "4px",
    "--space-2": "8px",
    "--space-3": "12px",
    "--space-4": "16px",
    "--space-5": "20px",
    "--space-6": "24px",
    "--shape-xs": "4px",
    "--shape-s": "8px",
    "--bar-height": "40px",
    "--control-height": "34px",
  };

  /** The frame's variables from the host's `colors()` answer: the open
   *  three straight, the in-betweens mixed, danger from the red tone. */
  function tokenVars(colors) {
    const c = colors || {};
    const bg = c["--ui-bg"] || "#ffffff";
    const text = c["--ui-text"] || "#1f1b16";
    const muted = mixColor(text, bg, 0.62);
    return {
      "--ui-bg": bg,
      "--ui-text": text,
      "--ui-surface": bg,
      "--ui-muted": muted,
      "--ui-border": mixColor(text, bg, 0.16),
      "--ui-subtle": mixColor(text, bg, 0.06),
      "--ui-hover": mixColor(text, bg, 0.08),
      "--ui-accent": c["--ui-accent"] || mixColor(text, bg, 0.7),
      "--ui-danger": c["--tone-red"] || "#b3261e",
      // A plugin page opened as a tab is a page, not a frame panel: the
      // official plugin pages (kanban, canvas) paint the document's paper.
      "--doc-bg": c["--doc-bg"] || bg,
      "--doc-text": c["--doc-text"] || text,
      "--doc-muted": c["--doc-muted"] || muted,
      "--doc-accent": c["--doc-accent"] || c["--ui-accent"] || mixColor(text, bg, 0.7),
    };
  }

  /** Everything a frame's root needs: colours plus the static tiers. */
  function hostTokens(colors) {
    return { ...tokenVars(colors), ...TOKEN_TIERS };
  }

  exports.confirmCore = {
    splitFrontMatter,
    findField,
    renderField,
    setFieldText,
    setFields,
    replaceBody,
    readRawField,
    readField,
    diffLines,
    formatDiff,
    TARGETS,
    validTargets,
    validateTransition,
    applyTransition,
    PATCH_FIELDS,
    LIMITS,
    applyPatch,
    recordUse,
    backfillUse,
    daysSince,
    labelsFor,
    PENDING_TTL,
    SNOOZE,
    makeRequestId,
    request,
    expired,
    snoozed,
    visiblePending,
    dropExpired,
    upsertPending,
    findPending,
    revisionChanged,
    proposedText,
    mixColor,
    tokenVars,
    hostTokens,
    TOKEN_TIERS,
  };
})();
