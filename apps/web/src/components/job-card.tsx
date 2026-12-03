"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import type { Key, T } from "../i18n/t";
import type { BringReply } from "@mandat/contract";
import type { JobUnitView, JobView } from "../lib/conversation-types";
import { JobGates, JobStrategy } from "./job-strategy";
import { SealRing } from "./seal-ring";
import { DiffView } from "./diff-view";
import { gateTally, sealView } from "../lib/seal-view";
import { sealSummary } from "../lib/seal-summary";
import { splitDiff } from "../lib/diff-view";
import { btn, input } from "./ui";
import { usePresenting } from "../lib/client/presenting";
import { parkedReason } from "../lib/presenting";
import type { Parked } from "../lib/presenting";
import { reasonText } from "../lib/verdict-view";

// D-535: the job under the approved spec and oracle. D-710 (night 27.11.2026, three critics): decision first — once
// sealed the card says in one line whether it passed and how many criteria, what is left to the person (the task page's
// own sentences, with the place), the whole change, and one button; the plan, units, gates and hashes are under Details.
// While the job works the units stay in view: they are what is happening.
// D-715: the sealed job is gate 2 of 2 — two tiles (criteria, checks) under the verdict, and the decision in a bar that stays
// in view while the person reads the change. On this computer the one button merges and brings the change into their folder.

// D-540: "Bring into my folder" — the person's click moves their own folder forward to the merged change (or says why not)
export interface JobActions { canApprove: boolean; busy: boolean; onApprove: (sealHash: string, code?: string) => void; onBring?: () => void; brought?: BringReply | null; /** D-710: this computer approves by presence (D-368), no code */ localApproval?: boolean; /** a seal whose change the card cannot show: its final check runs once more */ onRecheck?: (sealHash: string) => void }

const UNIT_TONE: Record<string, string> = { passed: "text-ok", failed: "text-warn", blocked: "text-warn", parked: "text-warn", running: "text-ink", pending: "text-mute" };
const UNIT_STATUSES = ["pending", "running", "passed", "failed", "blocked", "parked"] as const;
const unitStatus = (s: string): (typeof UNIT_STATUSES)[number] => UNIT_STATUSES.find((x) => x === s) ?? "blocked";
/** D-599: each unit's dot — cobalt while it works, cyan when it passed, coral when it failed, amber when it waits */
const UNIT_DOT: Record<(typeof UNIT_STATUSES)[number], string> = { pending: "bg-line-strong", running: "bg-info animate-pulse", passed: "bg-ok", failed: "bg-bad", blocked: "bg-warn", parked: "bg-warn" };
const HEAD_TONE = { verified: "text-ok", noted: "text-ok", unknown: "text-warn", failed: "text-bad" } as const;

export function JobCard({ job, t, a, conversation }: { job: JobView; t: T; a: JobActions; conversation: string }) {
  const s = job.status;
  const decided = job.seal !== null && (s === "sealed" || s === "approved" || s === "delivered");
  const sum = job.seal ? sealSummary(job.seal, t.lang) : null;
  const checks = gateTally(job.gates);
  const change = useChange(conversation, job.id, job.seal?.hash ?? null, decided && a.canApprove);
  // D-848: while Harnova is shown to a room, what was checked is open and large, outside Details
  const presenting = usePresenting();
  const checksOpen = presenting && job.gates.some((g) => g.status !== "pending");
  return (
    <section aria-label={t("chat.job")} data-stage="job" className="rounded-[12px] border border-line bg-panel px-5 py-4 text-sm shadow-[0_1px_2px_rgb(0_0_0/0.15)]">
      <div data-stage="seal" className="flex items-start gap-4">
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-center gap-2 text-xs font-medium text-mute">
            {t("chat.job")}
            {s === "sealed" && a.canApprove && <span className="rounded-full bg-warn-soft px-2 py-0.5 text-[11px] font-semibold text-warn presenting:hidden">{t("gate.two")}</span>}
          </p>
          {decided && sum ? (
            <>
              <p className={`mt-1 text-[15px] font-medium ${HEAD_TONE[sum.headline]}`}>{sum.headline === "noted" ? t(sum.untested.length === 1 ? "job.head.notedOne" : "job.head.noted", { n: sum.untested.length }) : t(`job.head.${sum.headline}`)}</p>
              <p className="mt-0.5 text-xs text-mute">{t("job.criteria", { n: sum.passed, of: sum.of })}{s !== "sealed" ? ` · ${t(`chat.job.status.${s}` as Key)}` : ""}</p>
            </>
          ) : (
            <p className={s === "parked" || s === "failed" ? "mt-1 text-warn" : "mt-1"}>{t(`chat.job.status.${s}` as Key)}</p>
          )}
        </div>
        {(job.seal || job.gates.some((g) => g.status !== "pending")) && (
          // D-599: the seal of the brand kit, small beside the verdict
          <div className="-m-10 shrink-0 scale-50"><SealRing view={sealView(job.gates, job.seal?.verdict ?? null, { noted: sum?.headline === "noted" })} t={t} /></div>
        )}
      </div>
      {decided && sum && (
        <dl className="mt-3 grid max-w-sm grid-cols-2 gap-2">
          <Tile label={t("job.tile.criteria")} value={`${sum.passed}/${sum.of}`} good={sum.passed === sum.of} />
          {checks.of > 0 && <Tile label={t("job.tile.checks")} value={`${checks.pass}/${checks.of}`} good={checks.pass === checks.of} />}
        </dl>
      )}
      {job.question && (
        <div role="alert" data-stage="job-question" className="mt-3 rounded-lg bg-warn-soft px-3 py-2 text-warn">
          <p className="text-xs font-medium">{t("chat.job.question")}</p>
          <JobQuestion q={job.question} t={t} />
        </div>
      )}
      {!decided && job.status !== "planning" && <Units job={job} t={t} stage />}
      {decided && sum && sum.decide.length > 0 && (
        <div className="mt-3">
          <p className="text-xs font-medium text-warn">{t(a.canApprove ? "job.decide.title" : "job.decide.titleViewer")}</p>
          <ul className="mt-1 space-y-1.5">
            {sum.decide.map((d, i) => (
              <li key={i} className="flex gap-2">
                <span aria-hidden="true" className="sig-diamond mt-1.5 inline-block size-2 shrink-0 bg-warn" />
                <span className="min-w-0">
                  {d.where && <span className="mr-1.5 font-mono text-xs text-ink">{d.where}{d.change ? ` (${d.change})` : ""}</span>}
                  <span className="text-mute">{d.text}</span>
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {decided && sum && sum.untested.length > 0 && (
        // D-740: the lines no test checks — a note on the seal, not a question (the decision, if any, is above)
        <div className="mt-3">
          <p className="text-xs font-medium text-mute">{t("job.untested.title")}</p>
          <ul className="mt-1 space-y-1">
            {sum.untested.map((n, i) => (
              <li key={i} className="font-mono text-xs text-ink">{n.where} <span className="text-mute">({n.change})</span></li>
            ))}
          </ul>
          <p className="mt-1 text-xs text-faint">{t("job.untested.hint")}</p>
        </div>
      )}
      {decided && sum && sum.notRun.length > 0 && <p className="mt-2 text-xs text-faint">{t("job.notRun", { list: sum.notRun.join(", ") })}</p>}
      {decided && a.canApprove && job.seal && <div data-stage="diff"><JobChange c={change} t={t} /></div>}
      {s === "delivered" && job.merged_sha && a.canApprove && a.onBring && a.brought?.ok !== true && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <p className="min-w-0 flex-1 text-xs text-mute">{t("chat.job.bringHint")}</p>
          <button type="button" className={btn.secondary} disabled={a.busy} onClick={a.onBring}>{t("chat.job.bring")}</button>
        </div>
      )}
      {s === "delivered" && a.brought && <Brought r={a.brought} t={t} />}
      {checksOpen && <OpenChecks job={job} t={t} />}
      <details data-stage="gates" className="group mt-3 border-t border-line pt-2">
        <summary className="cursor-pointer list-none text-xs text-mute hover:text-ink [&::-webkit-details-marker]:hidden">
          <span aria-hidden="true" className="mr-1 inline-block transition group-open:rotate-90">›</span>{t("job.details")}
        </summary>
        <JobStrategy job={job} t={t} />
        {decided && <Units job={job} t={t} />}
        {!checksOpen && <JobGates job={job} t={t} />}
        {job.seal && <p className="mt-2 font-mono text-[11px] text-faint">{t("job.ref", { ref: job.seal.result_ref.slice(0, 12) })}{job.merged_sha ? ` · ${t("chat.job.merged", { sha: job.merged_sha.slice(0, 12) })}` : ""}</p>}
      </details>
      {/* D-715: the decision last, in a bar that sticks to the bottom while the card is in view */}
      {s === "sealed" && job.seal && a.canApprove && <ApproveSeal hash={job.seal.hash} unknown={job.seal.factor} change={change.state} t={t} a={a} />}
    </section>
  );
}

const CHECK_TONE = { pass: "text-ok", fail: "text-bad", unknown: "text-warn", "n/a": "text-mute", pending: "text-mute" } as const;
const CHECK_MARK = { pass: "sig-tick bg-ok", fail: "sig-cross bg-bad", unknown: "sig-diamond bg-warn", "n/a": "sig-dot bg-line-strong", pending: "sig-dot bg-line-strong" } as const;
/** D-848: the gates of the final check as a large open list (data-stage="checks"), each with its mark and word */
// D-848 (critic): two checks read alike in a room; their plain names say whose tests catch the broken code
const PLAIN: Record<string, Key> = { "D11.mutation": "presenting.gate.mutation", "D11.oracle": "presenting.gate.oracle" };
function OpenChecks({ job, t }: { job: JobView; t: T }) {
  // D-868: the one check the stage outlines when it says why a task was caught — the one that failed, else the first
  // unclear one (the same row lib/stage-tour.ts verdictFacts takes its words from)
  const bad = (job.gates.find((g) => g.status === "fail") ?? job.gates.find((g) => g.status === "unknown"))?.id ?? null;
  return (
    <section aria-label={t("presenting.checks.title")} data-stage="checks" className="mt-4 rounded-[12px] border border-line bg-canvas px-4 py-3">
      <p className="text-lg font-semibold">{t("presenting.checks.title")}</p>
      <p className="text-sm text-mute">{t("presenting.checks.hint")}</p>
      <ul className="mt-3 grid grid-cols-1 gap-x-6 gap-y-2 lg:grid-cols-2">
        {job.gates.map((g) => (
          <li key={g.id} data-stage={g.id === bad ? "check-bad" : undefined} className="flex items-center gap-3 text-base">
            <span aria-hidden="true" className={`inline-block size-3.5 shrink-0 ${CHECK_MARK[g.status]}`} />
            <span className="min-w-0 flex-1">{t((PLAIN[g.id] ?? `job.gate.${g.id}`) as Key)}</span>
            <span className={`shrink-0 font-medium ${CHECK_TONE[g.status]}`}>{t(`job.gateStatus.${g.status === "n/a" ? "na" : g.status}` as Key)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** D-853: the job's stop — the final check's verdict and reasons in the page's words; any other stop as written */
function JobQuestion({ q, t }: { q: string; t: T }) {
  const p: Parked | null = parkedReason(q);
  if (!p) return <p>{q}</p>;
  if ("ids" in p) return <p>{t(p.key, { n: p.n, ids: p.ids })}</p>;
  const verdict = p.result === "FAILED" ? t("verdict.failed") : p.result === "VERIFIED" ? t("verdict.verified") : p.result === "UNKNOWN" ? t("verdict.unknown") : p.result;
  return (
    <>
      <p>{t(p.key, { result: verdict })}</p>
      {p.reasons.length > 0 && (
        <ul className="mt-1 list-disc space-y-0.5 pl-5">
          {p.reasons.map((r, k) => <li key={k}>{"key" in r ? <>{t(r.key, { where: "" })}<span className="font-mono">{r.where}</span></> : reasonText(r.raw, t.lang)}</li>)}
        </ul>
      )}
    </>
  );
}

/** D-715: one number under the verdict — cyan when all of it passed, amber when something is left */
function Tile({ label, value, good }: { label: string; value: string; good: boolean }) {
  return (
    <div className="rounded-[10px] border border-line bg-canvas px-3 py-2">
      <dt className="text-xs text-mute">{label}</dt>
      <dd className={`font-mono text-lg font-semibold ${good ? "text-ok" : "text-warn"}`}>{value}</dd>
    </div>
  );
}

/** the plan's units, one line each, each with a link to its own task (D-710: every unit, not only the current one) */
/** stage: the list the stage outlines as what the agent itself reported (D-868; not the copy inside Details) */
function Units({ job, t, stage }: { job: JobView; t: T; stage?: boolean }) {
  if (job.units.length === 0) return null;
  return (
    <ol data-stage={stage ? "units" : undefined} className="mt-3 space-y-1">
      {job.units.map((u: JobUnitView) => {
        const st = unitStatus(u.status);
        return (
          <li key={u.id} className="flex items-baseline gap-2" aria-current={job.current === u.id ? "step" : undefined}>
            <span aria-hidden="true" className={`inline-block size-2 shrink-0 translate-y-[-1px] rounded-full ${UNIT_DOT[st]}`} />
            <span className="min-w-0 flex-1">
              {u.title}
              {u.failing.length > 0 && <span className="block text-xs text-warn">{t("chat.job.failing", { ids: u.failing.join(", ") })}</span>}
            </span>
            {u.copy && u.copy.attempt > 1 && <span className="text-xs text-faint">{t("job.unit.attempt", { n: u.copy.attempt })}</span>}
            <span className={`text-xs ${UNIT_TONE[st] ?? ""}`}>{t(`chat.job.unit.${st}` as Key)}</span>
            {u.task_id && <Link href={`/?task=${u.task_id}`} className="text-xs text-accent-text underline-offset-4 hover:underline">{t("job.unit.open")}</Link>}
          </li>
        );
      })}
    </ol>
  );
}

type Change = { state: "loading" } | { state: "ok"; diff: string } | { state: "omitted"; bytes: number } | { state: "changed" } | { state: "none" } | { state: "failed" };
export type ChangeState = Change["state"];
const LOADING: Change = { state: "loading" };

/** D-710: the whole change of this card's job, from its own route (approver+), when the card shows a decided job; a new
 * seal (main moved, the job was checked again) is a new change, so it reads as loading until its own answer comes */
function useChange(conversation: string, job: string, seal: string | null, on: boolean): Change {
  const key = `${conversation}|${job}|${seal ?? ""}`;
  const [got, setGot] = useState<{ key: string; c: Change } | null>(null);
  useEffect(() => {
    if (!on) return;
    let live = true;
    const set = (c: Change) => live && setGot({ key, c });
    fetch(`/api/conversations/${conversation}/job/diff?job=${encodeURIComponent(job)}`, { cache: "no-store" })
      .then(async (r) => {
        const b = (await r.json().catch(() => ({}))) as { diff?: unknown; omitted_bytes?: unknown };
        if (r.status === 409) return set({ state: "changed" });
        if (r.status === 404) return set({ state: "none" });
        if (r.status !== 200) return set({ state: "failed" });
        if (typeof b.omitted_bytes === "number") return set({ state: "omitted", bytes: b.omitted_bytes });
        set(typeof b.diff === "string" && b.diff !== "" ? { state: "ok", diff: b.diff } : { state: "none" });
      })
      .catch(() => set({ state: "failed" }));
    return () => {
      live = false;
    };
    // the key holds the conversation, the job and the seal
  }, [key, on]);
  return got?.key === key ? got.c : LOADING;
}

function JobChange({ c, t }: { c: Change; t: T }) {
  return (
    <div className="mt-4">
      <p className="mb-2 text-xs font-medium text-mute">{t("job.change.title")}</p>
      {c.state === "ok" ? <DiffView files={splitDiff(c.diff)} t={t} /> : (
        <p className={`text-xs ${c.state === "changed" || c.state === "failed" ? "text-warn" : "text-mute"}`}>
          {c.state === "loading" ? t("job.change.loading") : c.state === "omitted" ? t("job.change.omitted", { mb: (c.bytes / 1048576).toFixed(1) }) : c.state === "changed" ? t("job.change.changed") : c.state === "failed" ? t("job.change.failed") : t("job.change.none")}
        </p>
      )}
    </div>
  );
}

function Brought({ r, t }: { r: BringReply; t: T }) {
  if (r.ok) return <p role="status" className="mt-2 text-xs text-ok">{r.from === r.to ? t("chat.job.bring.upToDate", { folder: r.folder }) : t("chat.job.bring.done", { folder: r.folder, files: r.files })}</p>;
  return (
    <div role="alert" className="mt-2 rounded-lg bg-warn-soft px-3 py-2 text-xs text-warn">
      <p>{t(`chat.job.bring.no.${r.reason}` as Key, { folder: r.folder ?? "", detail: r.detail ?? "" })}</p>
      {r.command && (
        <>
          <p className="mt-1 text-mute">{t("chat.job.bring.yourself")}</p>
          <code className="mt-0.5 block break-all font-mono text-ink">{r.command}</code>
        </>
      )}
    </div>
  );
}

/** D-710: the approve step, pure — an UNKNOWN seal asks once more after the click: on this computer "Merge anyway?"
 * (presence, D-368), elsewhere the second factor's code (the button waits for six digits). The person merges only the
 * change the card shows: while it loads (or could not load) the button waits; a seal whose change is not stored, or is
 * not the text its final check judged, is not merged from here at all — the one step is to check it again. */
export function approveStep(o: { unknown: boolean; asking: boolean; local: boolean; code: string; change: ChangeState }): { hint: Key; label: Key; input: boolean; ready: boolean; send: "ask" | "approve" | "recheck"; code: string | undefined } {
  if (o.change === "none" || o.change === "changed") return { hint: "job.recheck.hint", label: "job.recheck", input: false, ready: true, send: "recheck", code: undefined };
  const seen = o.change === "ok" || o.change === "omitted";
  // D-715: on this computer the button says what the person gets — the change in their folder (merge, then bring)
  if (!o.asking) return { hint: o.local ? "job.bring.hint" : "chat.job.approveHint", label: o.local ? "job.bring.approve" : "chat.job.approve", input: false, ready: seen, send: o.unknown ? "ask" : "approve", code: undefined };
  if (o.local) return { hint: "job.code.local", label: "job.code.bring", input: false, ready: seen, send: "approve", code: undefined };
  return { hint: "job.code.why", label: "job.code.confirm", input: true, ready: seen && o.code.length === 6, send: "approve", code: o.code.length === 6 ? o.code : undefined };
}

/** D-598: Approve and merge; a seal that needs the second factor (D-740: not a clean one) takes approveStep's extra step */
export function ApproveSeal({ hash, unknown, change, t, a }: { hash: string; unknown: boolean; change: ChangeState; t: T; a: JobActions }) {
  const [code, setCode] = useState("");
  const [asking, setAsking] = useState(false);
  const st = approveStep({ unknown, asking, local: a.localApproval === true, code, change });
  const press = () => (st.send === "recheck" ? a.onRecheck?.(hash) : st.send === "ask" ? setAsking(true) : a.onApprove(hash, st.code));
  return (
    // D-715: the decision stays in view while the change is read — above the box on a phone, at the thread's bottom from lg
    // D-870: data-stage — on stage Nova outlines this bar and asks the person for the press; she never presses it. Only
    // while merging is offered (not over "check it again": then nothing is to be merged from here)
    <div data-stage={st.send === "recheck" ? undefined : "job-approve"} className="sticky bottom-[var(--composer-h,0px)] z-10 -mx-5 -mb-4 mt-4 flex flex-col gap-2 rounded-b-[12px] border-t border-line bg-panel px-5 py-3 sm:flex-row sm:flex-wrap sm:items-center lg:bottom-0">
      <p className="min-w-0 flex-1 text-xs text-mute">{t(st.hint)}</p>
      {st.input && (
        <label className="text-xs text-mute">
          {t("chat.job.code")}
          <input className={`${input} ml-2 w-28 font-mono`} inputMode="numeric" autoComplete="one-time-code" maxLength={6} autoFocus value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} />
        </label>
      )}
      <button type="button" className={btn.primary} disabled={a.busy || !st.ready || (st.send === "recheck" && !a.onRecheck)} onClick={press}>
        {t(st.label)}
      </button>
    </div>
  );
}
