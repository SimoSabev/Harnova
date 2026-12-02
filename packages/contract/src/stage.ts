import type { VerdictResult } from "./schemas.js";

// D-807 (Simo 30.11.2026): Nova's part on stage at НЕТИТ 2026, pure. The app's stage (components/stage.tsx) moves the
// screens and hands Nova each line; she only says it. Every number in a line comes from a task on the screen — the live
// one Simo approves on stage and one finished earlier — never from a model; a fact that is missing drops its clause, and
// a gate that did not pass is never claimed. The lines are Bulgarian only: they are the demo's script, not screen text,
// so they live here beside Nova's prompts (apps/web keeps no Cyrillic outside its catalog).

export type StageScreen = "home" | "live" | "done";
/** a part of the conversation the stage scrolls to and marks (data-stage on the cards) */
export type StageTarget = "spec" | "oracle" | "oracle-start" | "job" | "seal" | "gates" | "diff";
/** a gate of the final check as the web shows it (apps/web job-strategy GateRow) */
export interface StageGate { id: string; status: string }
export interface StageJob { status: string; verdict: VerdictResult | null; gates: readonly StageGate[]; /** D-844: UNKNOWN with a clean policy — "Passed, with a note" */ noted?: boolean }
export interface StageFeed { criteria: number; tests: number; job: StageJob | null }
export interface StageData {
  /** the task in a few words, as Simo typed it before the show */
  task: string;
  /** the project in a few words (empty: not named) */
  project?: string;
  live: StageFeed;
  done: StageFeed;
}
export interface StageStep {
  id: string;
  screen: StageScreen;
  focus: StageTarget | null;
  /** said first, before the wait (the screen is live meanwhile) */
  intro?: string;
  /** approve: the line, then wait for the job; back: the intro, wait for the seal (or the time), then the line */
  wait?: "job_started" | "job_sealed";
  /** D-816: said only when the live task is sealed (the one-task script's proof steps) */
  needs?: "sealed";
}

export const STAGE_STEPS: readonly StageStep[] = [
  { id: "hello", screen: "home", focus: null },
  { id: "task", screen: "live", focus: "spec" },
  { id: "oracle", screen: "live", focus: "oracle" },
  { id: "approve", screen: "live", focus: "oracle-start", wait: "job_started" },
  { id: "working", screen: "live", focus: "job" },
  { id: "proven", screen: "done", focus: "seal" },
  { id: "verdict", screen: "done", focus: "seal" },
  { id: "checks", screen: "done", focus: "gates" },
  { id: "change", screen: "done", focus: "diff" },
  { id: "ledger", screen: "done", focus: "seal" },
  { id: "back", screen: "live", focus: "job", intro: "Да се върнем на нашата задача.", wait: "job_sealed" },
  { id: "handover", screen: "home", focus: null },
];

/** D-816 (Simo 1.12.2026: "one project, always one task"): no finished task — Nova stays on the live one, says what will
 * be checked while the agent works, then shows that same task's proof once it is sealed (or that it is still proven) */
export const STAGE_STEPS_ONE: readonly StageStep[] = [
  { id: "hello", screen: "home", focus: null },
  { id: "task", screen: "live", focus: "spec" },
  { id: "oracle", screen: "live", focus: "oracle" },
  { id: "approve", screen: "live", focus: "oracle-start", wait: "job_started" },
  { id: "working", screen: "live", focus: "job" },
  {
    id: "waiting",
    screen: "live",
    focus: "job",
    intro: "Докато агентът пише, ще ви кажа какво ще провери Harnova, когато той свърши: скритите тестове, старите тестове на проекта, дали нещо е изтрито или отслабено, типовете и мутациите. Всичко това — в нов пясъчник, до който агентът няма достъп.",
    wait: "job_sealed",
  },
  { id: "verdict", screen: "live", focus: "seal", needs: "sealed" },
  { id: "checks", screen: "live", focus: "gates", needs: "sealed" },
  { id: "change", screen: "live", focus: "diff", needs: "sealed" },
  { id: "ledger", screen: "live", focus: "seal", needs: "sealed" },
  { id: "handover", screen: "home", focus: null },
];

const VERDICT_BG: Record<VerdictResult, string> = { VERIFIED: "ПРОВЕРЕНО", FAILED: "ПРОВАЛ", UNKNOWN: "НЕЯСНО" };
export const verdictBg = (v: VerdictResult): string => VERDICT_BG[v];

/** "1 скрит тест" / "18 скрити теста" (the counted form of a masculine noun) */
const count = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** the gates that ran (pass, fail or unknown) and those that passed; n/a and pending are neither */
export function gateFacts(gates: readonly StageGate[]): { passed: number; ran: number; pass: Set<string> } {
  const ran = gates.filter((g) => g.status === "pass" || g.status === "fail" || g.status === "unknown");
  const pass = new Set(ran.filter((g) => g.status === "pass").map((g) => g.id));
  return { passed: pass.size, ran: ran.length, pass };
}

/** what a passed gate proves, in the words Nova says (D14, speed, is not said) */
function checksLine(f: StageFeed): string {
  const { pass } = gateFacts(f.job?.gates ?? []);
  const parts: string[] = ["Ето ги."];
  if (pass.has("D5.hidden")) {
    const which = f.tests === 1 ? "Единственият скрит тест минава — тест, който агентът не е виждал." : f.tests > 1 ? `Всички ${f.tests} скрити теста минават — тестове, които агентът не е виждал.` : "Скритите тестове минават — тестове, които агентът не е виждал.";
    parts.push(which);
  }
  if (pass.has("D1.base_tests")) parts.push("Старите тестове на проекта също минават.");
  if (pass.has("D2.inventory")) parts.push("Нито един тест не е изтрит, прескочен или отслабен.");
  if (pass.has("D3.protected") || pass.has("D4.contract")) parts.push("Промяната е само там, където задачата позволява.");
  if (pass.has("D8.static")) parts.push("Типовете и линтерът минават.");
  if (pass.has("D11.mutation") || pass.has("D11.oracle")) parts.push("И мутациите: нарочно чупим новия код, а тестовете го забелязват.");
  if (pass.has("D13.cheat")) parts.push("Следи от мамене няма.");
  return parts.join(" ");
}

function verdictLine(f: StageFeed): string {
  const j = f.job;
  if (!j?.verdict) return "Тази задача още няма присъда.";
  const { passed, ran } = gateFacts(j.gates);
  if (j.verdict === "VERIFIED") return `Присъдата е ПРОВЕРЕНО. Не защото агентът е казал „готово“, а защото ${passed} от ${ran} независими проверки минаха в нов пясъчник, до който агентът няма достъп.`;
  if (j.verdict === "FAILED") return `Присъдата е ПРОВАЛ: ${ran - passed} от ${ran} проверки не минаха. Harnova не пуска недоказан код.`;
  return `Присъдата е НЕЯСНО: ${passed} от ${ran} проверки минаха, а останалото решава човек.`;
}

function backLine(f: StageFeed): string {
  const j = f.job;
  if (!j) return "Задачата още не е тръгнала. Когато Симо я одобри, агентът започва, а присъдата идва само след проверката.";
  if (!j.verdict) return "Агентът още работи, а проверката в нов пясъчник отнема време. Присъдата ще е на екрана до края на презентацията — и ще бъде само доказана.";
  const { passed, ran } = gateFacts(j.gates);
  if (j.verdict === "VERIFIED") return `Готово. Присъдата е ПРОВЕРЕНО: ${passed} от ${ran} проверки минаха. Решението вече е на Симо.`;
  if (j.verdict === "FAILED") return `Присъдата е ПРОВАЛ: ${count(ran - passed, "проверка не мина", "проверки не минаха")}. Точно затова съществува Harnova — недоказаното не минава.`;
  return `Присъдата е НЕЯСНО: ${passed} от ${ran} проверки минаха, а останалото решава човек.`;
}

export function stageLine(step: StageStep, d: StageData): string {
  switch (step.id) {
    case "hello":
      return "Здравейте! Аз съм Nova, гласът на Harnova. AI агентите вече пишат код. Ще ви покажа как Harnova доказва дали този код е верен — с истинска задача, сега, на живо.";
    case "task": {
      const project = d.project?.trim() ? `Проектът е ${d.project.trim()}. ` : "";
      const spec = d.live.criteria > 0 ? `спецификация с ${count(d.live.criteria, "проверим критерий", "проверими критерия")}` : "спецификация с проверими критерии";
      return `${project}Задачата: ${d.task.trim()}. Harnova първо зададе своите въпроси, после я превърна в ${spec}.`;
    }
    case "oracle": {
      const tests = d.live.tests > 0 ? count(d.live.tests, "скрит тест", "скрити теста") : "скрити тестове";
      return `Отделен агент написа ${tests} по тази спецификация. На стария код те са червени — значи проверяват точно новото. Агентът, който пише кода, никога няма да ги види.`;
    }
    case "approve":
      return d.live.job ? "Симо вече одобри плана, така че агентът работи." : "Пускането не е мое решение — решава човекът. Симо, натисни „Одобри и започни“.";
    case "working":
      if (!d.live.job) return "Щом Симо одобри, агентът тръгва в заключен Docker пясъчник — без истинския ключ за модела и без свободен достъп до мрежата. Всичко, което прави, се вижда тук, на живо.";
      return "Агентът тръгна. Работи в заключен Docker пясъчник — без истинския ключ за модела и без свободен достъп до мрежата. Всичко, което прави, се вижда тук, на живо.";
    case "proven":
      return "Докато агентът пише, ще ви покажа най-важното: как изглежда доказан резултат. Това е задача, която Harnova провери по-рано днес.";
    case "verdict":
      return verdictLine(d.done);
    case "checks":
      return checksLine(d.done);
    case "change":
      return "А това е точно промяната: кои файлове и кои редове, нищо скрито. Решението е на Симо — внася я в своята папка с един бутон или я връща с бележка.";
    case "ledger":
      return "Всяка присъда се записва в дневник — верига от хешове. Ако някой промени дори един ред в него, проверката казва точно кой.";
    case "back":
      return backLine(d.live);
    case "waiting":
      return d.live.job?.verdict ? "Готово — присъдата дойде. Ето я." : "Агентът още работи, а проверката в нов пясъчник отнема време. Присъдата ще е на екрана до края на презентацията — и ще бъде само доказана.";
    case "handover":
      return "Това беше Harnova. Агентите пишат, Harnova доказва. Симо, връщам ти думата.";
    default:
      return "";
  }
}

/** the job of the live task has started / has its verdict (a sealed, approved or delivered job, or a failed one) */
export const jobStarted = (f: StageFeed): boolean => f.job !== null;
export const jobSealed = (f: StageFeed): boolean => f.job !== null && (f.job.verdict !== null || f.job.status === "failed");

/** the seconds a line takes to say (about 2.6 words a second in Bulgarian) and a margin — the wait if no voice event comes */
export const sayTimeoutMs = (line: string): number => Math.round((line.split(/\s+/).filter(Boolean).length / 2.6) * 1000) + 6000;

/** the browser voice's answer to Simo's go-ahead, when Nova's own voice is not there (she answers it herself otherwise) */
export const STAGE_GO_AHEAD_BG = "С удоволствие. Гледайте екрана.";
