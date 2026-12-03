"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import type { Key, Params } from "../i18n/t";
import type { ProofRow, ProofView } from "../lib/stage-proof";

// D-836 (night plan, Simo 3.12.2026: "the hall must understand how the check really works"): the stage's "Proof" view, on
// the whole screen. Left — what the agent says: its units, each "passed". Right — Harnova checks, again, from scratch, in a
// new sandbox: the same checks as "What was checked", lit one by one by the director (shown); a check that did not pass
// turns red (amber when not proven) and grows, with its plain words; then the verdict's stamp. A portal on <body> above
// the app (and above Nova's caption); nothing here takes a click.

type T = (key: Key, params?: Params) => string;

function Row({ row, lit, t }: { row: ProofRow; lit: boolean; t: T }) {
  const bad = row.status !== "pass";
  const tone = !lit ? "text-faint" : row.status === "pass" ? "text-[#7ee2a8]" : row.status === "fail" ? "text-[#ff6b6b]" : "text-[#ffc861]";
  const sign = !lit ? "·" : row.status === "pass" ? "✓" : row.status === "fail" ? "✕" : "?";
  return (
    <li
      data-proof-row={row.id}
      data-proof-lit={lit ? "1" : "0"}
      data-proof-status={row.status}
      className={`rounded-xl border px-4 transition-all duration-500 ${lit && bad ? `${row.status === "fail" ? "border-[#ff6b6b]/70 bg-[#ff6b6b]/12" : "border-[#ffc861]/70 bg-[#ffc861]/10"} py-3` : "border-transparent py-1.5"}`}
      style={{ opacity: lit ? 1 : 0.28 }}
    >
      <div className="flex items-baseline gap-3">
        <span aria-hidden="true" className={`w-6 shrink-0 text-center font-bold ${tone}`} style={{ fontSize: lit && bad ? "clamp(26px, 2.4vw, 44px)" : "clamp(18px, 1.5vw, 28px)" }}>{sign}</span>
        <span className={`${lit && bad ? "font-semibold text-white" : "text-white/85"} transition-all duration-500`} style={{ fontSize: lit && bad ? "clamp(24px, 2.2vw, 40px)" : "clamp(16px, 1.35vw, 25px)" }}>{t(`job.gate.${row.id}` as Key)}</span>
        {lit && bad && <span className={`ml-auto shrink-0 font-bold uppercase tracking-wide ${tone}`} style={{ fontSize: "clamp(15px, 1.3vw, 24px)" }}>{t(row.status === "fail" ? "stage.proof.fail" : "stage.proof.unknown")}</span>}
      </div>
      {lit && row.why && <p className="stage-rise mt-1 pl-9 text-white" style={{ fontSize: "clamp(18px, 1.6vw, 30px)" }}>{t(row.why)}</p>}
    </li>
  );
}

function Stamp({ verdict, noted, t }: { verdict: ProofView["verdict"]; noted: boolean; t: T }) {
  const [down, setDown] = useState(false);
  useEffect(() => {
    const id = window.requestAnimationFrame(() => setDown(true));
    return () => window.cancelAnimationFrame(id);
  }, []);
  const color = verdict === "VERIFIED" ? "#36d07e" : verdict === "FAILED" ? "#ff4d4d" : "#ffb020";
  return (
    <div
      data-proof-stamp={noted ? "NOTED" : verdict}
      className="pointer-events-none ml-[2%] mt-[10vh] inline-block origin-left rounded-2xl border-[6px] px-8 py-3 font-display font-black uppercase tracking-wider"
      style={{
        color,
        borderColor: color,
        background: "rgb(6 9 11 / 0.82)",
        fontSize: noted ? "clamp(34px, 3.6vw, 72px)" : "clamp(48px, 5.6vw, 112px)",
        transform: `rotate(-8deg) scale(${down ? 1 : 1.5})`,
        opacity: down ? 1 : 0,
        transition: "transform 380ms cubic-bezier(.2,1.4,.4,1), opacity 200ms ease-out",
        boxShadow: `0 0 60px ${color}55`,
      }}
    >
      {t(verdict === "VERIFIED" ? "verdict.verified" : verdict === "FAILED" ? "verdict.failed" : noted ? "status.noted.label" : "verdict.unknown")}
    </div>
  );
}

export function StageProof({ view, shown, stamp, t }: { view: ProofView | null; shown: number; stamp: boolean; t: T }) {
  if (!view) return null;
  // the critic (a viewer, 3.12): "nothing joins the two halves" — under a FAILED stamp the agent's "passed" is struck
  const struck = stamp && view.verdict === "FAILED";
  return createPortal(
    <div aria-hidden="true" data-stage-proof={view.kind} className="stage-card pointer-events-none fixed inset-0 z-[55] flex flex-col bg-[#06090b] px-[5vw] pb-[7vh] pt-[9vh] text-white">
      <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-[4vw]">
        <section className="relative min-h-0">
          <p className="text-white/60 uppercase tracking-[0.18em]" style={{ fontSize: "clamp(14px, 1.2vw, 22px)" }}>{t("stage.proof.agentSays")}</p>
          <ul className="mt-[2.5vh] space-y-[1.4vh]">
            {view.units.map((u) => (
              <li key={u.id} data-proof-unit={u.status} className="flex items-baseline gap-3 transition-opacity duration-700" style={{ opacity: struck ? 0.45 : 1, textDecoration: struck ? "line-through" : "none", textDecorationColor: "#ff6b6b", textDecorationThickness: "2px" }}>
                <span className={`shrink-0 rounded-md px-2 py-0.5 font-mono font-semibold ${u.status === "passed" ? "bg-[#36d07e]/15 text-[#7ee2a8]" : "bg-white/10 text-white/70"}`} style={{ fontSize: "clamp(14px, 1.2vw, 22px)" }}>
                  {u.status === "passed" ? `✓ ${t("stage.proof.passed")}` : t("stage.proof.notPassed")}
                </span>
                <span className="line-clamp-1 text-white/80" style={{ fontSize: "clamp(15px, 1.3vw, 24px)" }}>{u.title}</span>
              </li>
            ))}
          </ul>
          {/* the stamp lands under what the agent claimed (above the clock in the corner) */}
          {stamp && <Stamp verdict={view.verdict} noted={view.noted} t={t} />}
        </section>
        <section className="min-h-0">
          <p className="text-white/60 uppercase tracking-[0.18em]" style={{ fontSize: "clamp(14px, 1.2vw, 22px)" }}>
            {t("stage.proof.harnovaChecks")} <span className="normal-case tracking-normal text-white/45">· {t("stage.proof.freshRoom")}</span>
          </p>
          <ul className="mt-[2vh] space-y-[0.6vh]">
            {view.rows.map((r, i) => <Row key={r.id} row={r} lit={i < shown} t={t} />)}
          </ul>
        </section>
      </div>
    </div>,
    document.body,
  );
}
