import { SOLO_UNIT_ID, SessionSeal, oracleTag } from "@mandat/contract";
import type { PlanProblem, PlanUnit, SealPolicy, Sha256, SiteSkip, Spec, TaskAxes, UntestedLine, VerdictResult } from "@mandat/contract";

/** what the job reads of a verdict's evidence (from the verdict or from its stored rows) */
export interface JobEvidence { detector: string; status: string; data?: unknown }

// D-535 (М1 Х6/Х7 minimum): the pure decisions of a job — is the plan good, which oracle files a unit's tree B gets,
// which criteria a failed check names, and what the seal says was checked and what was not.

/**
 * The planner's units against the spec: ≥ 1 unit, unique ids, only the spec's criterion ids, every criterion in ≥ 1 unit,
 * dependencies only on known and earlier units (so no cycle can run); `taken` ids (units already in the job) are
 * duplicates. Problems carry ids only.
 */
export function validatePlan(spec: Pick<Spec, "criteria">, units: readonly PlanUnit[], taken: readonly string[] = []): PlanProblem[] {
  const out: PlanProblem[] = [];
  if (units.length === 0) return [{ kind: "no_units", id: "-" }];
  const known = new Set(spec.criteria.map((c) => c.id));
  const index = new Map<string, number>();
  // D-720: ids already in the job (the failed one writer's unit) count as taken
  const used = new Set(taken);
  units.forEach((u, n) => {
    if (index.has(u.id) || used.has(u.id)) out.push({ kind: "duplicate_unit", id: u.id });
    else index.set(u.id, n);
  });
  const covered = new Set<string>();
  for (const u of units) {
    for (const c of u.criteria) {
      if (known.has(c)) covered.add(c);
      else out.push({ kind: "unknown_criterion", id: `${u.id}:${c}` });
    }
  }
  for (const c of spec.criteria) if (!covered.has(c.id)) out.push({ kind: "uncovered_criterion", id: c.id });
  units.forEach((u, n) => {
    for (const d of u.depends_on) {
      const at = index.get(d);
      if (at === undefined) out.push({ kind: "unknown_dependency", id: `${u.id}->${d}` });
      else if (at >= n) out.push({ kind: "forward_dependency", id: `${u.id}->${d}` });
    }
  });
  const cyc = cycleOf(units);
  if (cyc) out.push({ kind: "cycle", id: cyc.join("->") });
  return out;
}

function cycleOf(units: readonly PlanUnit[]): string[] | null {
  const deps = new Map(units.map((u) => [u.id, u.depends_on]));
  const state = new Map<string, 1 | 2>();
  const stack: string[] = [];
  const visit = (id: string): string[] | null => {
    if (state.get(id) === 2) return null;
    if (state.get(id) === 1) return [...stack.slice(stack.indexOf(id)), id];
    state.set(id, 1);
    stack.push(id);
    for (const d of deps.get(id) ?? []) {
      if (!deps.has(d)) continue;
      const c = visit(d);
      if (c) return c;
    }
    stack.pop();
    state.set(id, 2);
    return null;
  };
  for (const u of units) {
    const c = visit(u.id);
    if (c) return c;
  }
  return null;
}

/** the test tags a hidden test file names: "AC-n:" / "U-n:" at the start of a test or describe title */
export function fileTags(data: string): string[] {
  const tags = new Set<string>();
  for (const m of data.matchAll(/\b(?:it|test|describe)(?:\.\w+)?\s*\(\s*(["'`])((?:AC|U)-[1-9]\d{0,3}):/g)) {
    const t = oracleTag(`${m[2] ?? ""}:`);
    if (t) tags.add(t);
  }
  return [...tags].sort();
}

/**
 * A unit's tree B: the oracle files whose every tag is a criterion of the units done so far (this one included) or an
 * unchanged behavior (U-n). A file with a later criterion's test waits for that unit (those tests are red by design);
 * a file without a tag waits for the full check at the end. Returns the files and the criteria they leave out now.
 */
export function oracleFilesFor<F extends { path: string; data: Buffer }>(files: readonly F[], allowed: readonly string[]): { files: F[]; deferred: string[] } {
  const ok = new Set(allowed);
  const deferred = new Set<string>();
  const keep: F[] = [];
  for (const f of files) {
    const tags = fileTags(f.data.toString("utf8"));
    const later = tags.filter((t) => t.startsWith("AC-") && !ok.has(t));
    if (tags.length > 0 && later.length === 0) keep.push(f);
    else for (const t of tags.filter((x) => x.startsWith("AC-") && ok.has(x))) deferred.add(t);
  }
  return { files: keep, deferred: [...deferred].sort() };
}

/** D-574 (live test 22.11): the oracle wrote every criterion into one file, so oracleFilesFor kept it back from every
 *  unit but the last and the units ran with no hidden tests; a unit now gets each file with a test of its scope or an
 *  unchanged one, and D5 decides on the scope only (later criteria may fail there) */
export function scopedOracleFiles<F extends { path: string; data: Buffer }>(files: readonly F[], scope: readonly string[]): F[] {
  const ok = new Set(scope);
  return files.filter((f) => fileTags(f.data.toString("utf8")).some((t) => t.startsWith("U-") || ok.has(t)));
}

const byNumber = (a: string, b: string) => Number(a.slice(3)) - Number(b.slice(3));

/** the criteria whose hidden tests failed (from D5.hidden's failed test ids), ids only; the titles for a retry are failingTitles (D-711) */
export function failingCriteria(evidence: readonly JobEvidence[]): string[] {
  const d5 = evidence.find((e) => e.detector === "D5.hidden" && e.status === "fail");
  const failed = (d5?.data as { failed?: unknown } | undefined)?.failed;
  const ids = new Set<string>();
  for (const f of Array.isArray(failed) ? failed : []) {
    const t = typeof f === "string" ? oracleTag(f) : null;
    if (t?.startsWith("AC-")) ids.add(t);
  }
  return [...ids].sort(byNumber);
}

/**
 * D-711: the titles of the failed hidden tests of a unit's own criteria, for its retry note — the sentence of the test
 * (after its last " > "), never its path, describe chain or body; a title with a number or a quote is left out (a
 * literal value invites hardcoding), so is anything outside the scope (D-595). At most six, each cut to 160 chars.
 */
export function failingTitles(evidence: readonly JobEvidence[], scope: readonly string[]): string[] {
  const d5 = evidence.find((e) => e.detector === "D5.hidden" && e.status === "fail");
  const failed = (d5?.data as { failed?: unknown } | undefined)?.failed;
  const inScope = new Set(scope);
  const out: string[] = [];
  for (const f of Array.isArray(failed) ? failed : []) {
    if (typeof f !== "string") continue;
    const tag = oracleTag(f);
    if (!tag?.startsWith("AC-") || !inScope.has(tag)) continue;
    const title = (f.split(" > ").at(-1) ?? "").trim();
    if (!title.startsWith(`${tag}:`) || /[0-9"'`]/.test(title.slice(tag.length + 1))) continue;
    const line = title.length > 160 ? `${title.slice(0, 159)}…` : title;
    if (!out.includes(line)) out.push(line);
    if (out.length === 6) break;
  }
  return out;
}

/** what the final check left unchecked: criteria a person must prove, and every check that did not run or decide.
 *  D-740: surviving mutants are not here — they are the seal's note (untestedOf) */
export function uncheckedOf(spec: Pick<Spec, "criteria">, evidence: readonly JobEvidence[], sites: readonly { file: string; category: string }[] = []): string[] {
  const human = spec.criteria.filter((c) => c.proof === "human").map((c) => `${c.id}: proof by a person`);
  // D-546: a migration's sites left for a person are not done by the job
  const bySomeone = sites.filter((x) => x.category === "human").map((x) => `${x.file}: a migration site for a person`);
  // D-598: the oracle's mutant grade is named, so a person sees what they decide on
  const notRun = evidence.filter((e) => (e.status === "unknown" || e.status === "n/a") && !isNote(e)).flatMap((e) => decidedBy(e) ?? [`${e.detector}: not run`]);
  return [...human, ...bySomeone, ...notRun].slice(0, 100);
}

/** D-598: what an undecided D11.oracle leaves to a person, in words (null: the generic "not run") */
function decidedBy(e: JobEvidence): string[] | null {
  const d = (e.data ?? {}) as { killed?: unknown; total?: unknown };
  if (e.detector === "D11.oracle" && e.status === "unknown" && typeof d.killed === "number" && typeof d.total === "number") return [`D11.oracle: the hidden tests caught ${d.killed}/${d.total} mutants; a person decides`];
  return null;
}

/** D-740: the most mutants a seal's note carries (the contract's cap) */
export const UNTESTED_MAX = 20;

/** D-740: the changed lines no test checks — the surviving mutants of an undecided D11.mutation, cut to the contract */
export function untestedOf(evidence: readonly JobEvidence[]): UntestedLine[] {
  const out: UntestedLine[] = [];
  for (const e of evidence) {
    if (e.detector !== "D11.mutation" || e.status !== "unknown") continue;
    const survived = (e.data as { survived?: unknown } | undefined)?.survived;
    for (const m of Array.isArray(survived) ? survived : []) {
      const x = m as { path?: unknown; line?: unknown; from?: unknown; to?: unknown };
      if (typeof x.path !== "string" || x.path.trim() === "" || typeof x.line !== "number" || !Number.isInteger(x.line) || x.line < 1) continue;
      out.push({ path: x.path.trim().slice(0, 200), line: x.line, from: String(x.from ?? "").slice(0, 40), to: String(x.to ?? "").slice(0, 40) });
    }
  }
  return out.slice(0, UNTESTED_MAX);
}

/** an undecided D11.mutation with survivors is the note, not an unchecked line */
const isNote = (e: JobEvidence): boolean => e.detector === "D11.mutation" && e.status === "unknown" && untestedOf([e]).length > 0;

/**
 * D-740 (Симо 27.11.2026, replaces D-598): the seal policy of a final check.
 * - clean: VERIFIED, or UNKNOWN whose every reason is a surviving mutant (`D11:survived:`). An equivalent mutant can never
 *   be killed, so it must not keep a good job from its seal; the verdict word stays UNKNOWN and the mutants are its note;
 * - decide: UNKNOWN whose reasons are surviving mutants, the oracle's weak grade (`D11:oracle_too_weak:`) or slower tests
 *   (`D14:slower:`), at least one of the last two: the whole check is weaker or the product may be slower — a person
 *   decides with a second factor (D-598 stays for these);
 * - null: anything else (FAILED, another UNKNOWN, no reason) is not sealed.
 */
const CLEAN_UNKNOWN = ["D11:survived:"];
const DECIDE_UNKNOWN = ["D11:survived:", "D11:oracle_too_weak:", "D14:slower:"];
const all = (reasons: readonly string[], of: readonly string[]) => reasons.length > 0 && reasons.every((r) => of.some((p) => r.startsWith(p)));
export function sealPolicy(result: VerdictResult, reasons: readonly string[]): SealPolicy | null {
  if (result === "VERIFIED") return "clean";
  if (result !== "UNKNOWN") return null;
  if (all(reasons, CLEAN_UNKNOWN)) return "clean";
  return all(reasons, DECIDE_UNKNOWN) ? "decide" : null;
}

/** D-740: whether approving this seal needs the person's second factor. Only VERIFIED, or a clean UNKNOWN that shows at
 *  least one note, goes through on a tap; an older seal without a policy needs it exactly when it is UNKNOWN */
export function sealNeedsFactor(seal: { verdict: VerdictResult; policy?: SealPolicy | undefined; untested?: readonly unknown[] | undefined }): boolean {
  if (seal.verdict === "VERIFIED") return false;
  if (seal.verdict === "FAILED") return true;
  return !(seal.policy === "clean" && (seal.untested?.length ?? 0) > 0);
}

/** the seal of a job (SessionSeal, D-532); result_ref is the job branch head that was checked; D-740: its policy and note */
export function sealFor(o: { spec: Spec; specHash: Sha256; oracleHash: Sha256; verdict: VerdictResult; policy: SealPolicy; head: string; evidence: readonly JobEvidence[]; ledgerHead: Sha256 | null; sites?: readonly { file: string; category: string }[]; base?: string | null }): SessionSeal {
  const untested = untestedOf(o.evidence);
  // a clean UNKNOWN must show what is open; without a single note it is a decision
  const policy: SealPolicy = o.verdict === "UNKNOWN" && untested.length === 0 ? "decide" : o.policy;
  return SessionSeal.parse({
    spec_hash: o.specHash, oracle_hash: o.oracleHash, profile: o.spec.profile, verdict: o.verdict, result_ref: o.head,
    unchecked: uncheckedOf(o.spec, o.evidence, o.sites ?? []), ...(o.ledgerHead ? { ledger_head: o.ledgerHead } : {}), ...(o.base ? { base_ref: o.base } : {}),
    policy, ...(untested.length > 0 ? { untested } : {}),
  });
}

// D-541 (М2 Х5/Х6, docs/prd/heavy-process.md §4–§6): a team only where the work divides. The fable system card (§8.12)
// and Kim et al. show a team is no better than one writer on work that does not split; so only axes that say
// "divisible: yes" make a job run in waves. Everything else keeps the one writer of М1.

export type JobMode = "single" | "waves";

/** waves only when the person's task was understood as divisible; unknown or missing axes stay single */
export function jobMode(axes: Pick<TaskAxes, "divisible"> | null | undefined): JobMode {
  return axes?.divisible === "yes" ? "waves" : "single";
}

/** the wave of each unit: 0 without dependencies, else one more than its latest dependency (the plan has no cycle) */
export function unitWaves(units: readonly Pick<PlanUnit, "id" | "depends_on">[]): Record<string, number> {
  const deps = new Map(units.map((x) => [x.id, x.depends_on]));
  const wave: Record<string, number> = {};
  const of = (id: string, seen: Set<string>): number => {
    const known = wave[id];
    if (known !== undefined) return known;
    if (seen.has(id)) return 0;
    seen.add(id);
    const w = Math.max(-1, ...(deps.get(id) ?? []).filter((d) => deps.has(d)).map((d) => of(d, seen))) + 1;
    wave[id] = w;
    return w;
  };
  for (const x of units) of(x.id, new Set());
  return wave;
}

export interface UnitState { unit_id: string; ord: number; status: string; task_id: string | null; depends_on: readonly string[]; pilot?: boolean }

/**
 * The units to start now. single: the first unit that has not passed, only when it has no task yet (one at a time, in
 * order, like М1). waves: every pending unit without a task whose dependencies all passed, in plan order, up to the
 * slots left by the units still running. pilotOnly (D-545): while the pilot runs, only its units.
 */
export function unitsToStart(units: readonly UnitState[], mode: JobMode, limit: number, o: { pilotOnly?: boolean } = {}): string[] {
  // D-720: the one writer's unit set aside when the planner split the job is not next and not busy
  const sorted = [...units].filter((x) => x.status !== "split").sort((a, b) => a.ord - b.ord);
  const allowed = (x: UnitState) => !o.pilotOnly || x.pilot === true;
  if (mode === "single") {
    const next = sorted.find((x) => x.status !== "passed");
    return next && !next.task_id && allowed(next) ? [next.unit_id] : [];
  }
  const passed = new Set(sorted.filter((x) => x.status === "passed").map((x) => x.unit_id));
  const busy = sorted.filter((x) => x.task_id !== null && x.status !== "passed").length;
  const free = Math.max(0, limit - busy);
  return sorted
    .filter((x) => x.status === "pending" && !x.task_id && allowed(x) && x.depends_on.every((d) => passed.has(d)))
    .slice(0, free)
    .map((x) => x.unit_id);
}

// D-720 (critic 27.11.2026; M4 runs 5–10 on "Пекарна": 11 of 30 units VERIFIED on the first try, the one-agent arm
// 22/22 and 30/30): one writer with every criterion is the default. The planner splits the job into units only on a
// deterministic signal of a large scope, or after the one writer failed. divisible (D-541) then picks waves or single
// for the split units; it no longer splits a small job by itself.

/** a job with more criteria than this is split by the planner (Пекарна had 11 and one writer won) */
export const SOLO_CRITERIA_MAX = 15;
export type SplitWhy = "small" | "size_axis" | "many_criteria" | "migration" | "solo_failed";

/**
 * split or one writer: the one writer failed → split; a migration → split (its sites table comes from the planner,
 * D-546); the approved size axis l or xl → split; more than SOLO_CRITERIA_MAX criteria → split; else one writer
 */
export function jobSplit(o: { criteria: number; size?: TaskAxes["size"] | null; migration: boolean; soloFailed: boolean }): { split: boolean; why: SplitWhy } {
  if (o.soloFailed) return { split: true, why: "solo_failed" };
  if (o.migration) return { split: true, why: "migration" };
  if (o.size === "l" || o.size === "xl") return { split: true, why: "size_axis" };
  if (o.criteria > SOLO_CRITERIA_MAX) return { split: true, why: "many_criteria" };
  return { split: false, why: "small" };
}

/** the plan of the one writer: one unit, named after the goal (its commit's subject, D-540), with every criterion of the spec */
export function soloPlan(spec: Pick<Spec, "criteria" | "goal">): PlanUnit[] {
  return [{ id: SOLO_UNIT_ID, title: spec.goal.trim().slice(0, 200) || "The whole job", criteria: spec.criteria.map((c) => c.id), depends_on: [] }];
}

/** the one writer failed after its attempts: with ≥ 2 criteria the planner splits the job; with one there is nothing to split, so it is rescued (D-542) */
export function soloFailMove(criteria: readonly string[]): "split" | "rescue" {
  return criteria.length >= 2 ? "split" : "rescue";
}

// D-545 (М2 Х5, docs/prd/heavy-process.md §5: „винаги пилот на 3–10 единици → настройка → пълно минаване“; Airbnb: 75%
// in 4 hours, 97% in 4 days after tuning on a pilot). Large work (size l or xl) with more than PILOT_MIN units runs a
// pilot first; its lessons become a playbook for the rest.
export const PILOT_MIN = 3;
export const PILOT_MAX = 10;

/** how many units the pilot has: none for a plan of PILOT_MIN units or fewer; else 10%, from PILOT_MIN to PILOT_MAX */
export function pilotSize(units: number): number {
  if (units <= PILOT_MIN) return 0;
  return Math.min(PILOT_MAX, Math.max(PILOT_MIN, Math.ceil(units / 10)));
}

/** the pilot: the first units in plan order whose dependencies are all in the pilot, up to size */
export function pilotUnits(units: readonly Pick<PlanUnit, "id" | "depends_on">[], size: number): string[] {
  const chosen = new Set<string>();
  const out: string[] = [];
  for (const x of units) {
    if (out.length >= size) break;
    if (x.depends_on.every((d) => chosen.has(d))) {
      chosen.add(x.id);
      out.push(x.id);
    }
  }
  return out;
}

// D-546 (М2 Х5): the sites of a migration. The server found `found` (git grep over the code, with surplus); every found
// file is in exactly one unit's files or skipped with a category. Files a unit names that were not found are new files.
export type SiteCategory = "unit" | "new" | "done" | "irrelevant" | "human";
export interface SiteRow { file: string; category: SiteCategory; unit?: string }

export function validateSites(found: readonly string[], units: readonly Pick<PlanUnit, "id" | "files">[], skip: readonly SiteSkip[]): PlanProblem[] {
  const owners = new Map<string, number>();
  for (const x of units) for (const f of new Set(x.files ?? [])) owners.set(f, (owners.get(f) ?? 0) + 1);
  for (const k of skip) owners.set(k.file, (owners.get(k.file) ?? 0) + 1);
  const out: PlanProblem[] = [];
  for (const f of [...new Set(found)].sort()) {
    const n = owners.get(f) ?? 0;
    if (n === 0) out.push({ kind: "uncovered_site", id: f });
    else if (n > 1) out.push({ kind: "site_twice", id: f });
  }
  return out;
}

export function siteTable(found: readonly string[], units: readonly Pick<PlanUnit, "id" | "files">[], skip: readonly SiteSkip[]): SiteRow[] {
  const seen = new Set(found);
  const rows = new Map<string, SiteRow>();
  for (const x of units) for (const f of x.files ?? []) if (!rows.has(f)) rows.set(f, { file: f, category: seen.has(f) ? "unit" : "new", unit: x.id });
  for (const k of skip) if (!rows.has(k.file)) rows.set(k.file, { file: k.file, category: k.why });
  return [...rows.values()].sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0));
}

// live test 20.11 (demo 4.12): a unit is checked against only the oracle files of its own criteria, so a mutant that
// survives them, or a test that got slower, is a question the final check answers anyway: it grades the mutants
// against the whole hidden oracle (D11.oracle) and runs D14 on the whole branch. Such a unit lands; any other UNKNOWN
// still parks it for a person.
const DEFERRED_TO_FINAL = ["D11:survived:", "D14:slower:"];

export function unitLands(result: VerdictResult, reasons: readonly string[]): boolean {
  if (result === "VERIFIED") return true;
  return result === "UNKNOWN" && reasons.length > 0 && reasons.every((r) => DEFERRED_TO_FINAL.some((p) => r.startsWith(p)));
}
