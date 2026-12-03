"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Brief, ChatLive, ChatTurn } from "@mandat/contract";
import { ORACLE_NOTE_MAX, ProjectSetupView } from "@mandat/contract";
import { useT } from "../i18n/client";
import { pathOf } from "../lib/task-path";
import { answeringLine, stopOf } from "../lib/chat";
import { setupMode } from "../lib/project-setup";
import { cleanTitle } from "../lib/task-groups";
import { TaskPath } from "./task-path";
import { chatArtifacts } from "../lib/run-artifacts";
import { ArtifactGrid, ModelText, RunNow } from "./artifacts";
import { OracleGrid, OracleTitles, adviceNote } from "./oracle-grid";
import { useAgentName, whenShort } from "./agent-names";
import type { Key, T } from "../i18n/t";
import { isAnswering, isFollowing } from "../lib/conversation-types";
import type { ConversationFeed, ConversationRow, JobView, OracleView } from "../lib/conversation-types";
import type { BringReply } from "@mandat/contract";
import { JobCard } from "./job-card";
import { postJson } from "../lib/client/api";
import { btn, input } from "./ui";
import { useNeedsCode } from "./second-factor";
import { usePresenting } from "../lib/client/presenting";
import { oracleRed, shortCriterion } from "../lib/presenting";

// D-531 (E10a phase 1): the conversation of "Ask first" in the task box. The turns come from the server's feed (SSE) while
// the worker answers; the model can ask, look in memory and propose a brief — the work starts only from "Start work".
// D-533: it also shows what the model read, the task profile with the axes still unclear, and the proposed spec with
// its criteria; a person approves a ready spec here. Kept small: the UI will be redesigned.
// D-534: under an approved spec that needs one, the oracle: building, not ready (why) or ready, red/green per criterion
// on the current code, and Approve oracle. Only statuses, criterion ids and counts reach the page, never the tests.

export interface Chat { row: ConversationRow; turns: ChatTurn[]; oracleRequired?: boolean; oracle?: OracleView | null; job?: JobView | null }

const merge = (a: ChatTurn[], b: ChatTurn[]): ChatTurn[] => {
  const seen = new Set(a.map((x) => x.seq));
  return [...a, ...b.filter((x) => !seen.has(x.seq))].sort((x, y) => x.seq - y.seq);
};

/** the conversation's state and its live feed: follow() opens the stream after the last turn and closes it once answered */
export function useConversation(initial: ConversationFeed | null): { chat: Chat | null; follow: (id: string) => void; reset: () => void } {
  const [chat, setChat] = useState<Chat | null>(initial ? { row: initial.conversation, turns: initial.turns, oracleRequired: initial.oracle_required ?? false, oracle: initial.oracle ?? null, job: initial.job ?? null } : null);
  const es = useRef<EventSource | null>(null);
  const last = useRef(initial?.turns.at(-1)?.seq ?? -1);
  const stop = () => {
    es.current?.close();
    es.current = null;
  };
  const follow = useCallback((id: string) => {
    stop();
    const src = new EventSource(`/api/conversations/${id}/stream?after=${last.current}`);
    es.current = src;
    src.addEventListener("feed", (ev) => {
      const f = JSON.parse((ev as MessageEvent<string>).data) as ConversationFeed;
      last.current = f.turns.at(-1)?.seq ?? last.current;
      setChat((c) => ({ row: f.conversation, turns: merge(c?.row.id === f.conversation.id ? c.turns : [], f.turns), oracleRequired: f.oracle_required ?? false, oracle: f.oracle ?? null, job: f.job ?? null }));
      if (!isFollowing(f)) stop();
    });
  }, []);
  const reset = useCallback(() => {
    stop();
    last.current = -1;
    setChat(null);
  }, []);
  useEffect(() => {
    if (initial && isFollowing(initial)) follow(initial.conversation.id);
    return stop;
  }, [initial, follow]);
  return { chat, follow, reset };
}

function BriefCard({ brief, t }: { brief: Brief; t: T }) {
  const rows: [string, string[]][] = [[t("chat.brief.touches"), brief.touches], [t("chat.brief.avoid"), brief.avoid], [t("chat.brief.done"), brief.done_when]];
  return (
    <section aria-label={t("chat.brief")} className="rounded-[12px] border border-line bg-panel px-5 py-4 text-sm shadow-[0_1px_2px_rgb(0_0_0/0.15)]">
      <p className="text-xs font-medium text-mute">{t("chat.brief")}</p>
      <p className="mt-1 text-[15px] font-medium">{brief.goal}</p>
      <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
        {rows.filter(([, xs]) => xs.length > 0).map(([k, xs]) => (
          <div key={k} className="contents">
            <dt className="text-mute">{k}</dt>
            <dd>{xs.join(" · ")}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-2 text-xs text-mute">{t("chat.briefHint")}</p>
    </section>
  );
}

type ToolTurn = Extract<ChatTurn, { kind: "tool" }>;
type AxesTurn = Extract<ChatTurn, { kind: "axes" }>;
type SpecTurn = Extract<ChatTurn, { kind: "spec" }>;

function ToolLine({ turn, t }: { turn: ToolTurn; t: T }) {
  // D-710: the model's own malformed call goes back to the model (D-590), which fixes it; the person sees a quiet line,
  // not the validator's words ("Too big: expected string to have <=40 characters")
  if (!turn.ok && turn.target === "call") return <p className="text-xs text-faint presenting:hidden">{t("chat.tool.selfFixed")}</p>;
  return (
    <p className="text-xs text-mute">
      {t(`chat.tool.${turn.tool}` as Key, { target: turn.target })}
      {turn.ok ? <span className="ml-2 font-mono presenting:hidden">{turn.note}</span> : <span className="ml-2 text-warn">{t("chat.tool.refused", { note: turn.note })}</span>}
    </p>
  );
}

function AxesCard({ turn, t }: { turn: AxesTurn; t: T }) {
  return (
    <section aria-label={t("chat.profile")} className="rounded-[10px] border border-line bg-panel px-4 py-2.5 text-sm">
      <p className="font-medium">{t("chat.profileName", { name: t(`chat.taskProfile.${turn.profile}` as Key) })}</p>
      <p className={turn.unknown.length > 0 ? "text-warn" : "text-mute"}>
        {turn.unknown.length > 0 ? t("chat.axesOpen", { axes: turn.unknown.map((a) => t(`chat.axis.${a}` as Key)).join(", ") }) : t("chat.axesKnown")}
      </p>
    </section>
  );
}

export interface SpecActions { row: ConversationRow; canApprove: boolean; busy: boolean; onApprove: (hash: string) => void }

const SPEC_SHOWN = 4;
function Criterion({ c, warn, t }: { c: SpecTurn["spec"]["criteria"][number]; warn: boolean; t: T }) {
  return (
    <li className={`flex gap-3 px-3 py-2 ${warn ? "text-warn" : ""}`}>
      <span className="mt-0.5 shrink-0 rounded-[4px] bg-raised px-1.5 font-mono text-[11px] text-mute">{c.id}</span>
      <span className="min-w-0 flex-1 leading-relaxed">{t("chat.spec.criterion", { when: c.when, shall: c.shall })} <span className="text-xs text-mute">· {t("chat.spec.proof", { proof: c.proof })}</span></span>
    </li>
  );
}

/** D-847: while Harnova is shown to a room, the criteria are short lines in large type ("When … → …"); the full text is
 * one click away ("Show all") */
const SHORT_SHOWN = 4;
function ShortCriteria({ criteria, t, onAll }: { criteria: SpecTurn["spec"]["criteria"]; t: T; onAll: () => void }) {
  const more = criteria.length - SHORT_SHOWN;
  return (
    <>
      <ol className="mt-2 divide-y divide-line rounded-[10px] border border-line">
        {criteria.slice(0, SHORT_SHOWN).map((c) => {
          const x = shortCriterion(c);
          return (
            <li key={c.id} className="flex gap-3 px-4 py-3 text-lg leading-snug">
              <span className="mt-1 shrink-0 self-start rounded-[4px] bg-raised px-1.5 font-mono text-xs text-mute">{c.id}</span>
              <span className="min-w-0 flex-1"><span className="font-semibold text-accent-text">{t("presenting.spec.when")}</span> {x.when} <span aria-hidden="true" className="text-accent-text">→</span> {x.shall}</span>
            </li>
          );
        })}
      </ol>
      <p className="mt-2 flex flex-wrap items-center gap-3 text-base">
        {more > 0 && <span className="text-mute">{t("presenting.spec.more", { n: more })}</span>}
        <button type="button" onClick={onAll} className="text-accent-text underline-offset-4 hover:underline">{t("presenting.spec.showAll")}</button>
      </p>
    </>
  );
}

function SpecCard({ turn, t, a }: { turn: SpecTurn; t: T; a: SpecActions }) {
  const s = turn.spec;
  const approved = a.row.approved_spec_hash === turn.hash;
  const current = a.row.spec_hash === turn.hash;
  const lists: [string, string[]][] = [[t("chat.spec.unchanged"), s.unchanged], [t("chat.spec.outOfScope"), s.out_of_scope]];
  const presenting = usePresenting();
  const [all, setAll] = useState(false);
  const short = presenting && !all;
  return (
    <section aria-label={t("chat.spec")} data-stage="spec" className="rounded-[12px] border border-line bg-panel px-5 py-4 text-sm shadow-[0_1px_2px_rgb(0_0_0/0.15)]">
      <p className="flex flex-wrap items-center gap-2 text-xs font-medium text-mute">
        {t("chat.spec")} · {t(`chat.taskProfile.${s.profile}` as Key)}
        {/* D-714: the spec waiting for its person is gate 1 of 2 */}
        {turn.ready && !approved && current && a.canApprove && <GateChip label={t("gate.one")} />}
      </p>
      <p className="mt-1 text-base font-semibold leading-snug presenting:text-2xl">{cleanTitle(s.goal)}</p>
      {s.product.trim() !== "" && !short && <p className="mt-1 whitespace-pre-wrap">{s.product}</p>}
      {/* D-614: the criteria as rows with their id; past four they fold, so a long spec stays readable */}
      <p className="mt-4 text-xs font-medium text-mute presenting:text-sm">{t("chat.spec.criteria")} · {s.criteria.length}</p>
      {short ? <ShortCriteria criteria={s.criteria} t={t} onAll={() => setAll(true)} /> : <>
      {presenting && <button type="button" onClick={() => setAll(false)} className="mt-1 text-base text-accent-text underline-offset-4 hover:underline">{t("presenting.spec.showLess")}</button>}
      <ol className="mt-2 divide-y divide-line rounded-[10px] border border-line">
        {s.criteria.slice(0, SPEC_SHOWN).map((c) => <Criterion key={c.id} c={c} warn={turn.untestable.includes(c.id)} t={t} />)}
      </ol>
      {s.criteria.length > SPEC_SHOWN && (
        <details className="mt-1">
          <summary className="cursor-pointer list-none py-1.5 text-xs text-accent-text hover:underline">{t("chat.spec.more", { n: s.criteria.length - SPEC_SHOWN })}</summary>
          <ol className="divide-y divide-line rounded-[10px] border border-line">
            {s.criteria.slice(SPEC_SHOWN).map((c) => <Criterion key={c.id} c={c} warn={turn.untestable.includes(c.id)} t={t} />)}
          </ol>
        </details>
      )}
      </>}
      {!short && <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
        {lists.filter(([, xs]) => xs.length > 0).map(([k, xs]) => (
          <div key={k} className="contents">
            <dt className="text-mute">{k}</dt>
            <dd>{xs.join(" · ")}</dd>
          </div>
        ))}
      </dl>}
      {!turn.ready && (
        <div className="mt-2 text-xs text-warn">
          <p>{t("chat.spec.notReady")}</p>
          {turn.unknown.length > 0 && <p>{t("chat.axesOpen", { axes: turn.unknown.map((x) => t(`chat.axis.${x}` as Key)).join(", ") })}</p>}
          {turn.untestable.length > 0 && <p>{t("chat.spec.untestable", { ids: turn.untestable.join(", ") })}</p>}
        </div>
      )}
      {turn.ready && approved && <p className="mt-2 text-xs font-medium text-ok">{t("chat.spec.approved")}</p>}
      {turn.ready && !approved && !current && <p className="mt-2 text-xs text-mute">{t("chat.spec.replaced")}</p>}
      {turn.ready && !approved && current && (
        <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-line pt-3">
          <p className="min-w-0 flex-1 text-xs text-mute">{t("chat.spec.ready")}</p>
          {a.canApprove && <button type="button" className={btn.primary} disabled={a.busy} onClick={() => a.onApprove(turn.hash)}>{a.busy ? t("chat.spec.approving") : t("chat.spec.approve")}</button>}
        </div>
      )}
    </section>
  );
}

/** D-714/D-715: which of the two gates waits for the person */
function GateChip({ label }: { label: string }) {
  return <span className="rounded-full bg-warn-soft px-2 py-0.5 text-[11px] font-semibold text-warn">{label}</span>;
}

export interface OracleActions { canApprove: boolean; busy: boolean; onBuild: (note?: string) => void; /** D-731: overAdvice — approving over the second reader's concerns */ onApprove: (hash: string, overAdvice?: boolean) => void; jobParked?: boolean; /** D-710: the job is sealed, approved or merged */ jobDecided?: boolean }

/** D-848: the exam while Harnova is shown to a room — each criterion red on the old code as a large point with a red dot
 * per hidden test (core/oracle.ts: a red criterion's tests all failed there), and the count; only the oracle's own data */
function OracleRed({ oracle, short, t }: { oracle: OracleView; short: readonly { id: string; text: string }[]; t: T }) {
  const r = oracleRed(oracle.red_on_base, oracle.titles, short);
  if (!r) return null;
  return (
    <div data-stage="oracle-red" className="mt-3 rounded-[12px] border border-bad/40 bg-bad-soft/40 px-4 py-3">
      <p className="text-lg font-semibold text-bad">{t("presenting.oracle.title")}</p>
      <p className="mt-0.5 text-base text-ink">{t("presenting.oracle.count", { n: r.red.length, of: r.of })}{r.tests > 0 ? ` · ${t("presenting.oracle.tests", { n: r.tests })}` : ""}</p>
      <ul className="mt-3 space-y-2.5">
        {r.red.map((x, i) => (
          // D-869: the first point is the one the stage outlines when it says what a test is (data-stage="oracle-point")
          <li key={x.id} data-stage={i === 0 ? "oracle-point" : undefined} className="flex items-start gap-3 text-lg leading-snug">
            <span className="mt-1 shrink-0 self-start rounded-[4px] bg-raised px-1.5 font-mono text-xs text-mute">{x.id}</span>
            <span className="min-w-0 flex-1">
              {x.text ?? ""}
              <span className="mt-1 flex flex-wrap items-center gap-1.5 text-sm text-bad">
                {Array.from({ length: Math.max(1, x.tests) }, (_, k) => <span key={k} aria-hidden="true" className="inline-block size-3 rounded-full bg-bad" />)}
                <span className="ml-1">{t("presenting.oracle.point")}</span>
              </span>
            </span>
          </li>
        ))}
      </ul>
      <p className="mt-3 text-lg">{t("presenting.oracle.why")}</p>
    </div>
  );
}

/** D-731 / D-848: the second reader gave no answer — honest, calm (a note, not an error), and what it means */
function ReviewOff({ t }: { t: T }) {
  return (
    <div role="note" className="mt-3 flex items-start gap-3 rounded-[10px] border border-line bg-raised/60 px-4 py-3">
      <span aria-hidden="true" className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full border border-line-strong font-serif text-xs italic text-mute">i</span>
      <p className="text-base text-mute"><span className="font-medium text-ink">{t("presenting.review.title")}.</span> {t("presenting.review.off")}</p>
    </div>
  );
}

function OracleCard({ oracle, criteria, short, t, a }: { oracle: OracleView | null; criteria: readonly { id: string; text: string }[]; /** D-848: the criteria as short lines */ short: readonly { id: string; text: string }[]; t: T; a: OracleActions }) {
  const s = oracle?.status ?? null;
  const presenting = usePresenting();
  // D-572: after a parked job a person may build an approved oracle again; D-730: also a ready one whose titles look wrong
  const canBuild = a.canApprove && (s === null || s === "not_ready" || s === "failed" || s === "ready" || (s === "approved" && a.jobParked === true));
  // D-593: building again, the person may say what the last oracle got wrong (it reaches the oracle agent as their words)
  const [note, setNote] = useState("");
  const again = canBuild && s !== null;
  // D-731: the second reader's concerns hold Approve until the person builds again or approves over them
  const advice = s === "ready" ? (oracle?.advice ?? []) : [];
  const held = advice.length > 0;
  // D-710 (critic 27.11): once the job is decided, the oracle's "red, as it should be" chips above the verdict read as
  // failures; one quiet line instead — the verdict below says how the criteria ended
  if (a.jobDecided && s === "approved" && oracle) return <p className="px-1 text-xs text-mute">{t("chat.oracle.decided", { n: oracle.red_on_base.length })}</p>;
  const noteField = again && (
    <label className="block w-full text-xs text-mute">
      {t("chat.oracle.noteLabel")}
      <textarea className={`${input} mt-1 min-h-16`} rows={3} maxLength={ORACLE_NOTE_MAX} value={note} placeholder={t("chat.oracle.notePlaceholder")} onChange={(e) => setNote(e.target.value)} />
    </label>
  );
  const rebuild = canBuild && <button type="button" className={btn.secondary} disabled={a.busy} onClick={() => a.onBuild(again && note.trim() !== "" ? note.trim() : undefined)}>{t(s === null ? "chat.oracle.build" : "chat.oracle.rebuild")}</button>;
  return (
    <section aria-label={t("chat.oracle")} data-stage="oracle" className="rounded-[12px] border border-line bg-panel px-5 py-4 text-sm shadow-[0_1px_2px_rgb(0_0_0/0.15)]">
      <p className="flex flex-wrap items-center gap-2 text-xs font-medium text-mute">
        {t("chat.oracle")}
        {s === "ready" && a.canApprove && <GateChip label={t("gate.one")} />}
      </p>
      {s === null && <p className="mt-1 text-mute">{t("chat.oracle.none")}</p>}
      {s === "building" && (
        <>
          <p className="mt-1 text-mute">{t("chat.oracle.building")}</p>
          {/* D-714: what comes next, so the person knows the plan is not lost while the tests are written */}
          <p className="mt-1 text-xs text-faint">{t("gate.building")}</p>
        </>
      )}
      {s === "failed" && <p className="mt-1 text-warn">{t("chat.oracle.failed")}</p>}
      {s === "not_ready" && oracle && (
        <div className="mt-1 text-warn">
          <p>{t("chat.oracle.notReady")}</p>
          <ul className="list-disc pl-5 text-xs">{oracle.problems.map((p) => <li key={`${p.kind}:${p.id}`}>{t((p.kind === "no_api" && p.id !== "API.md" ? "chat.oracle.problem.no_api_name" : `chat.oracle.problem.${p.kind}`) as Key, { id: p.id })}</li>)}</ul>
        </div>
      )}
      {s === "ready" && oracle && <p className="mt-1">{t("chat.oracle.ready", { tests: String(oracle.tests) })}</p>}
      {s === "approved" && <p className="mt-1 font-medium text-ok">{t("chat.oracle.approved")}</p>}
      {presenting && oracle && (s === "ready" || s === "approved") && <OracleRed oracle={oracle} short={short} t={t} />}
      {!presenting && oracle && oracle.red_on_base.length > 0 && (s === "ready" || s === "approved" || s === "not_ready") && <OracleGrid cells={oracle.red_on_base} t={t} />}
      {presenting && oracle && s === "not_ready" && oracle.red_on_base.length > 0 && <OracleGrid cells={oracle.red_on_base} t={t} />}
      {!presenting && oracle && (s === "ready" || s === "approved") && <OracleTitles titles={oracle.titles} criteria={criteria} t={t} />}
      {oracle && s === "ready" && oracle.unreadable.length > 0 && <p className="mt-2 text-xs text-warn">{t("chat.oracle.unreadable", { id: oracle.unreadable.join(", ") })}</p>}
      {s === "ready" && (oracle?.review === "queued" || oracle?.review === "running") && <p className="mt-2 text-xs text-faint">{t("chat.oracle.reviewing")}</p>}
      {s === "ready" && oracle?.review === "done" && !held && <p className="mt-2 text-xs text-mute">{t("chat.oracle.reviewClean")}</p>}
      {s === "ready" && oracle?.review === "unavailable" && (presenting ? <ReviewOff t={t} /> : <p className="mt-2 text-xs text-faint">{t("chat.oracle.reviewOff")}</p>)}
      {held && (
        <div role="note" className="mt-3 rounded-[8px] border border-warn bg-warn-soft px-3 py-2 text-xs text-warn">
          <p className="font-medium">{t("chat.oracle.advice")}</p>
          <ul className="mt-1 list-disc pl-5">
            {/* D-731: a model's words, shown as text (never markup) and quoted as its own */}
            {advice.map((x, k) => <li key={`${x.id}:${k}`}><span className="font-mono">{x.id}</span> · {t(`chat.oracle.advice.${x.kind}` as Key)}: “{x.text}”</li>)}
          </ul>
          <p className="mt-1 text-mute">{t("chat.oracle.adviceWho")}</p>
          {a.canApprove && <p className="mt-1">{t("chat.oracle.adviceHeld")}</p>}
        </div>
      )}
      {(canBuild || (s === "ready" && a.canApprove)) && (
        // D-848: a parked job's "build the oracle again" is the person's business, not the room's
        <div className={`mt-2 flex flex-wrap items-center gap-3 ${s === "ready" ? "" : "presenting:hidden"}`}>
          {canBuild && s !== "ready" && <p className="min-w-0 flex-1 text-xs text-mute">{t(s === "approved" ? "chat.oracle.parked" : "chat.oracle.needed")}</p>}
          {s === "ready" ? (
            <details className="w-full text-xs text-mute">
              <summary className="cursor-pointer">{t("chat.oracle.wrong")}</summary>
              <div className="mt-2 flex flex-wrap items-center gap-3">{noteField}{rebuild}</div>
            </details>
          ) : (
            <>{noteField}{rebuild}</>
          )}
          {held && a.canApprove && <button type="button" className={btn.secondary} disabled={a.busy} onClick={() => a.onBuild(adviceNote(advice))}>{t("chat.oracle.adviceRebuild")}</button>}
          {held && a.canApprove && oracle?.oracle_hash && <button type="button" className={btn.secondary} disabled={a.busy} onClick={() => a.onApprove(oracle.oracle_hash as string, true)}>{t("chat.oracle.approveAnyway")}</button>}
          {s === "ready" && oracle?.oracle_hash && <button type="button" data-stage="oracle-start" className={btn.primary} disabled={a.busy || held} onClick={() => a.onApprove(oracle.oracle_hash as string)}>{t("chat.oracle.approve")}</button>}
        </div>
      )}
    </section>
  );
}

/** D-557: the brief of the whole project the model proposed; an approver approves it by its hash. D-826: an owner approves
 * the brief, the project's rules and its agent profile in one step (each by the hash shown, one second factor) */
function ProjectCard({ turn, t, a }: { turn: Extract<ChatTurn, { kind: "project" }>; t: T; a: SpecActions }) {
  const [state, setState] = useState<"idle" | "busy" | "done" | "all" | "error">(a.row.project_approved ? "done" : "idle");
  const [why, setWhy] = useState("");
  const [setup, setSetup] = useState<ProjectSetupView | null>(null);
  const [code, setCode] = useState("");
  const needsCode = useNeedsCode();
  const b = turn.brief;
  const list = (xs: readonly string[]) => (xs.length > 0 ? xs.join(" · ") : "—");
  const open = turn.ready && state !== "done" && state !== "all" && a.canApprove;
  useEffect(() => {
    if (!open) return;
    let live = true;
    void fetch(`/api/conversations/${a.row.id}/setup`, { credentials: "same-origin", cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((j: unknown) => {
        const v = ProjectSetupView.safeParse(j);
        if (live) setSetup(v.success ? v.data : null);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [open, a.row.id, turn.hash]);
  const mode = setupMode(setup);
  const approve = async () => {
    setState("busy");
    if (mode === "all" && setup?.proposal && setup.profile) {
      const r = await postJson(`/api/conversations/${a.row.id}/approve-setup`, { brief_hash: turn.hash, proposal_id: setup.proposal.id, yaml_sha256: setup.proposal.yaml_sha256, profile_id: setup.profile.id, profile_hash: setup.profile.profile_hash, ...(needsCode ? { code } : {}) });
      if (r.status === 200) return setState("all");
      setWhy(typeof r.body.error === "string" ? r.body.error : String(r.status));
      return setState("error");
    }
    const r = await postJson(`/api/conversations/${a.row.id}/approve-project`, { brief_hash: turn.hash });
    setWhy("");
    setState(r.status === 200 ? "done" : "error");
  };
  const rows: [Key, string, string][] = [
    ["project.brief.product", b.product, "product"],
    ["project.brief.users", list(b.users), "users"],
    ["project.brief.works", list(b.works_today), "works_today"],
    ["project.brief.keep", list(b.must_not_break), "must_not_break"],
    ["project.brief.tests", b.commands.test ?? "—", "commands.test"],
    ["project.brief.stack", list(b.stack), "stack"],
    ["project.brief.approver", `${b.approver} · ${b.budget_usd} USD`, "approver"],
  ];
  return (
    <section aria-label={t("project.brief.title")} className="max-w-[46rem] rounded-xl border border-line-strong bg-panel px-4 py-3 text-sm">
      <p className="text-xs font-medium text-mute">{t("project.brief.title")}</p>
      {/* D-599: the brief as tiles (the brand kit's profile tiles); a part the model still lacks is a dashed amber tile */}
      <ul className="mt-2 grid gap-2 sm:grid-cols-2">
        {rows.map(([k, v, field]) => {
          const lacking = turn.missing.includes(field);
          return (
            <li key={k} className={`flex flex-col gap-1 rounded-[10px] border px-3 py-2.5 ${lacking ? "border-dashed border-warn bg-warn-soft" : "border-line bg-canvas"}`}>
              <span className="text-xs font-medium text-mute">{t(k)}</span>
              <span className={`whitespace-pre-wrap ${lacking ? "text-warn" : ""}`}>{lacking ? t("project.brief.lacking") : v}</span>
            </li>
          );
        })}
      </ul>
      {!turn.ready && <p className="mt-2 text-warn">{t("project.brief.missing", { what: turn.missing.join(", ") })}</p>}
      {turn.ready && state === "done" && <p className="mt-2 font-medium text-ok">{t("project.brief.approved")}</p>}
      {turn.ready && state === "all" && <p className="mt-2 font-medium text-ok">{t("project.setup.approved")}</p>}
      {open && mode === "all" && setup?.proposal && setup.profile && (
        <div data-setup="" className="mt-3 flex flex-col gap-2 border-t border-line pt-3">
          <p>{t("project.setup.lead")}</p>
          {setup.proposal.needs_human.length > 0 && <p className="text-warn">{t("project.setup.check", { what: setup.proposal.needs_human.join("; ") })}</p>}
          <details>
            <summary className="cursor-pointer text-mute">{t("project.setup.rules")}</summary>
            <pre className="mt-2 max-h-64 overflow-auto rounded-[10px] border border-line bg-canvas p-3 font-mono text-xs">{setup.proposal.yaml}</pre>
          </details>
          <p className="text-mute">{t("project.setup.profile", { v: setup.profile.version })}</p>
          {needsCode && <input className={input} inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} aria-label={t("harness.code")} placeholder={t("harness.code")} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} />}
        </div>
      )}
      {open && (
        <div className="mt-2 flex flex-wrap items-center gap-3">
          <button type="button" className={btn.primary} disabled={state === "busy" || a.busy || (mode === "all" && needsCode && code.length !== 6)} onClick={() => void approve()}>{t(mode === "all" ? "project.setup.approve" : "project.brief.approve")}</button>
          {state === "error" && <span role="alert" className="text-bad">{why ? t("project.setup.failed", { why }) : t("project.brief.failed")}</span>}
        </div>
      )}
    </section>
  );
}

function Turn({ turn, t, a }: { turn: ChatTurn; t: T; a: SpecActions }) {
  if (turn.kind === "human") {
    return (
      <div className="ml-auto max-w-[80%] rounded-2xl rounded-br-sm bg-raised px-4 py-2.5 text-[15px]">
        <p className="text-[11px] font-medium text-mute">{t("ws.you")}</p>
        <p className="whitespace-pre-wrap">{turn.text}</p>
      </div>
    );
  }
  if (turn.kind === "memory") return <p className="text-xs text-mute">{t("chat.memory", { query: turn.query })}</p>;
  if (turn.kind === "tool") return <ToolLine turn={turn} t={t} />;
  if (turn.kind === "axes") return <AxesCard turn={turn} t={t} />;
  if (turn.kind === "spec") return <SpecCard turn={turn} t={t} a={a} />;
  if (turn.kind === "project") return <ProjectCard turn={turn} t={t} a={a} />;
  // D-599: a note of the interview — the brief beside the conversation writes it; here one quiet line says what was noted
  if (turn.kind === "project_note") {
    return (
      <p className="flex items-center gap-2 font-mono text-[11px] text-mute">
        <span aria-hidden="true" className={`size-1.5 rotate-45 ${turn.from === "code" ? "bg-info" : "bg-accent"}`} />
        {t("project.noted", { parts: Object.keys(turn.parts).join(", ") })} · {t(turn.from === "code" ? "interview.fromCode" : "interview.fromYou")}
      </p>
    );
  }
  return (
    <div className="max-w-[46rem] space-y-3">
      <p className="text-[11px] font-medium text-mute">{t("chat.assistant")}</p>
      {turn.unreadable ? <p className="text-sm text-warn">{t("chat.unreadable")}</p> : turn.text.trim() !== "" && <ModelText src={turn.text} t={t} className="text-[15px]" />}
      {turn.questions.length > 0 && (
        <ol aria-label={t("chat.questions")} data-stage="questions" className="list-decimal space-y-1 pl-5 text-[15px]">
          {turn.questions.map((q) => <li key={q}>{q}</li>)}
        </ol>
      )}
      {turn.brief && <BriefCard brief={turn.brief} t={t} />}
    </div>
  );
}

/** D-591, D-780: the stop's words with its cause; a limit says when it resets (local time) or that the time is unknown */
export function stopText(t: T, status: ConversationRow["status"], error: string | null): string | null {
  const s = stopOf(status, error);
  if (!s) return null;
  return s.at === undefined ? t(s.key) : t(s.key, { time: new Date(s.at).toLocaleString(undefined, { weekday: "short", day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" }) });
}

/** the turns, the "thinking" line while the worker answers, and a clear stop with its way out */
/** D-612: who runs this conversation — the account (its email) and the model, and whether that account is out of its limit */
function Runner({ agent, model, t }: { agent: string; model: string | null; t: T }) {
  const name = useAgentName(t.lang)(agent);
  return (
    <p className="mt-2 flex flex-wrap items-center justify-center gap-x-2 text-xs text-mute">
      <span className="text-ink">{name.label}</span>
      {model && <span className="font-mono presenting:hidden">{model}</span>}
      {name.limitedUntil && <span className="rounded-md bg-warn-soft px-1.5 py-0.5 text-warn">{t("agent.limited", { when: whenShort(name.limitedUntil, t.lang) })}</span>}
    </p>
  );
}

/** D-808: what the model does right now — its thinking (the end of it, fading in from the top), or the words of its
 * answer as they are written, with a caret */
function LiveAnswer({ live, t }: { live: ChatLive; t: T }) {
  if (live.kind === "writing") {
    return (
      <div className="max-w-[46rem] space-y-1.5" aria-live="off">
        <p className="text-[11px] font-medium text-mute">{t("chat.live.writing")}</p>
        {live.text === "" ? <p className="text-sm text-mute">{t("chat.live.writingStart")}</p> : (
          <p className="whitespace-pre-wrap text-[15px] leading-relaxed">{live.text}<span aria-hidden="true" className="ml-0.5 inline-block h-[1.05em] w-[2px] translate-y-[3px] animate-pulse bg-accent" /></p>
        )}
      </div>
    );
  }
  return (
    <div className="max-w-[46rem] rounded-[12px] border border-line bg-panel/60 px-4 py-3" aria-live="off">
      <p className="flex items-center gap-2 text-[11px] font-medium text-mute">
        <span aria-hidden="true" className="relative flex size-2"><span className="absolute inset-0 animate-ping rounded-full bg-accent opacity-50" /><span className="relative size-2 rounded-full bg-accent" /></span>
        {t("chat.live.thinking")}
      </p>
      <div className="mt-1.5 flex max-h-40 flex-col justify-end overflow-hidden [mask-image:linear-gradient(to_bottom,transparent,black_2.5rem)]">
        <p className="whitespace-pre-wrap text-[13px] italic leading-relaxed text-mute">{live.text}</p>
      </div>
    </div>
  );
}

/** D-848: the approved spec's criteria as short lines ("When … → …") for the exam a room sees */
function shortApproved(chat: Chat, t: T): { id: string; text: string }[] {
  const turn = chat.turns.find((x): x is Extract<ChatTurn, { kind: "spec" }> => x.kind === "spec" && x.hash === chat.row.approved_spec_hash);
  return (turn?.spec.criteria ?? []).map((c) => {
    const x = shortCriterion(c);
    return { id: c.id, text: `${t("presenting.spec.when")} ${x.when} → ${x.shall}` };
  });
}

/** D-730: the approved spec's criteria in words, shown next to the titles of their hidden tests */
function approvedCriteria(chat: Chat): { id: string; text: string }[] {
  const turn = chat.turns.find((x): x is Extract<ChatTurn, { kind: "spec" }> => x.kind === "spec" && x.hash === chat.row.approved_spec_hash);
  if (!turn) return [];
  return [...turn.spec.criteria.map((c) => ({ id: c.id, text: `${c.when} → ${c.shall}` })), ...turn.spec.unchanged.map((u, n) => ({ id: `U-${n + 1}`, text: u }))];
}

export function ChatThread({ chat, onRetry, onNew, busy, canApprove = false, onApprove = () => undefined, onBuildOracle = () => undefined, onApproveOracle = () => undefined, onApproveJob = () => undefined, onRecheckJob, onBring, brought = null, localApproval = false }: { chat: Chat; onRetry: () => void; onNew: () => void; busy: boolean; canApprove?: boolean; onApprove?: (hash: string) => void; onBuildOracle?: (note?: string) => void; onApproveOracle?: (hash: string, overAdvice?: boolean) => void; onApproveJob?: (sealHash: string, code?: string) => void; /** a seal whose change is not stored: check it again */ onRecheckJob?: (sealHash: string) => void; onBring?: () => void; brought?: BringReply | null; /** D-710 */ localApproval?: boolean }) {
  const t = useT();
  const end = useRef<HTMLDivElement | null>(null);
  // a block body: newer Chromium returns a Promise from scrollIntoView, and React would call it as the cleanup
  useEffect(() => {
    void end.current?.scrollIntoView({ block: "end" });
  }, [chat.turns.length, chat.row.status]);
  const stop = stopText(t, chat.row.status, chat.row.error);
  // D-900: the seven steps (what is being done now, what comes) and the artifacts the work leaves
  const run = chat.row.purpose === "task" ? chatArtifacts({ conversation: chat.row, turns: chat.turns, oracle_required: chat.oracleRequired ?? false, oracle: chat.oracle ?? null, job: chat.job ?? null }, t) : null;
  const retryable = chat.row.status === "overloaded" || chat.row.status === "failed" || chat.row.status === "limit";
  return (
    // D-715: on a phone the page scrolls, so the thread is no scroll box there — the seal's decision bar sticks to the screen
    <div className="relative min-h-0 flex-1 space-y-4 overflow-y-auto pb-16 pt-5 pr-1 max-lg:overflow-y-visible" aria-live="polite" aria-relevant="additions">
      {/* D-599: the path of the task (the strap), above the conversation; not for the interview of a whole project */}
      {chat.row.purpose === "task" && (
        <div data-stage="path" className="relative z-10 -mt-5 border-b border-line bg-canvas pb-3 pt-5 lg:sticky lg:-top-5">
          <TaskPath stops={pathOf({ conversation: chat.row, turns: chat.turns, oracle_required: chat.oracleRequired ?? false, oracle: chat.oracle ?? null, job: chat.job ?? null })} t={t} />
          <Runner agent={chat.row.agent} model={chat.row.model} t={t} />
          {run && <div className="mt-2"><RunNow run={run} t={t} /></div>}
        </div>
      )}
      {/* D-819: the stage outlines the start of the interview */}
      <div data-stage="interview" className="space-y-4">{chat.turns.slice(0, 2).map((x) => <Turn key={x.seq} turn={x} t={t} a={{ row: chat.row, canApprove, busy, onApprove }} />)}</div>
      {chat.turns.slice(2).map((x) => <Turn key={x.seq} turn={x} t={t} a={{ row: chat.row, canApprove, busy, onApprove }} />)}
      {chat.row.approved_spec_hash !== null && chat.oracleRequired && <OracleCard oracle={chat.oracle ?? null} criteria={approvedCriteria(chat)} short={shortApproved(chat, t)} t={t} a={{ canApprove, busy, onBuild: onBuildOracle, onApprove: onApproveOracle, jobParked: chat.job?.status === "parked", jobDecided: chat.job !== undefined && chat.job !== null && ["sealed", "approved", "delivered"].includes(chat.job.status) }} />}
      {/* D-900: the work's artifacts (red → green, cost, the check map, the verdict) as each step is reached; the oracle card draws its own grid */}
      {run && chat.job && <ArtifactGrid artifacts={run.artifacts.filter((a) => a.step !== "oracle")} t={t} />}
      {chat.job && <JobCard job={chat.job} t={t} conversation={chat.row.id} a={{ canApprove, busy, onApprove: onApproveJob, brought, localApproval, ...(onBring ? { onBring } : {}), ...(onRecheckJob ? { onRecheck: onRecheckJob } : {}) }} />}
      {isAnswering(chat.row.status) && (
        // D-820: the stage outlines the model thinking live
        <div data-stage="thinking" className="space-y-2">
          <p className="flex items-center gap-2 text-sm text-mute">
            <span aria-hidden="true" className="inline-flex gap-1"><span className="size-1.5 animate-bounce rounded-full bg-mute" /><span className="size-1.5 animate-bounce rounded-full bg-mute [animation-delay:150ms]" /><span className="size-1.5 animate-bounce rounded-full bg-mute [animation-delay:300ms]" /></span>
            {/* D-599: what it answers, never only "Thinking…" */}
            {(() => { const l = answeringLine(chat.turns); return t(l.key, l.params); })()}
          </p>
          {chat.row.live && <LiveAnswer live={chat.row.live} t={t} />}
        </div>
      )}
      {stop && (
        <div role="alert" className="flex flex-wrap items-center gap-3 rounded-lg bg-warn-soft px-3 py-2 text-sm text-warn">
          <span className="min-w-0 flex-1">{stop}</span>
          {retryable ? <button type="button" className={btn.secondary} onClick={onRetry} disabled={busy}>{t("chat.retry")}</button> : <button type="button" className={btn.secondary} onClick={onNew}>{t("chat.new")}</button>}
        </div>
      )}
      {/* D-712: on a phone the page scrolls and the box sticks to the bottom; the end stops above the box, not under it */}
      <div ref={end} className="scroll-mb-[calc(var(--composer-h,7.5rem)+1rem)] lg:scroll-mb-0" />
    </div>
  );
}
