import { STAGE_CUE_MARK } from "./voice.js";
import { STAGE_GO_AHEAD_BG, gateFacts } from "./stage.js";
import type { StageData } from "./stage.js";
import { counted, spokenNumber } from "./stage-tour-words.js";

export { counted, spokenNumber } from "./stage-tour-words.js";
export * from "./stage-proof.js";

// D-819 → D-835 (night plan, Simo 3.12.2026, docs/reports/night-demo.md): Nova's part of the talk, about 4:30, pure.
// The app (components/stage.tsx) moves the screens, outlines a module, types and presses like a person and hands Nova one
// short line at a time. The story: what Harnova is (seven dark cards, one thought each) → Simo tells her the task with
// his voice and she starts it → the interview's first question → the project's built-in harness → the exam → Simo starts
// the agent → the proof: a task the check caught, then the same task as the live one, VERIFIED → back to the live task →
// the slate → "Симо, твой ред." Lines up to ~18 words, plain verbs, no clichés; every number comes from the screen.
// The lines are Bulgarian only — the demo's script, not screen text (apps/web keeps no Cyrillic outside its catalog).

/** where a step happens: a dark card, the new-task box (the live task's project), the conversation Simo's task just
 * started, the live task's project page, the live task, the caught task, the finished task, the closing slate */
export type TourPath = "card" | "start" | "new_chat" | "project" | "live" | "caught" | "done" | "slate";
export type TourAction = "ask_task" | "wait_turn" | "launch" | "proof" | "back";
/** D-835: only three big words in the whole tour */
export const TOUR_BIG_WORDS = ["ЗАДАЧА", "ИЗПИТ", "ПРИСЪДА"] as const;
export type TourKicker = (typeof TOUR_BIG_WORDS)[number];
export interface TourStep {
  id: string;
  path: TourPath;
  /** the module outlined (a data-stage name, or "css:<selector>"; "a|b": the first found; "{repo}" is the live task's project); null: none */
  focus: string | null;
  action?: TourAction;
  /** the big word on the screen for this beat (kinetic caption) */
  kicker?: TourKicker;
  /** a dark card's phrase (one thought, a few words) */
  card?: string;
}

// the project's own section on the projects page, when the page has no stage markers of its own
const PROJECT = "css:section[aria-labelledby='r-{repo}']";

export const TOUR_STEPS: readonly TourStep[] = [
  // what Harnova is: Apple style, one thought per shot
  { id: "idea-goal", path: "card", focus: null, card: "Даваш цел." },
  { id: "idea-interview", path: "card", focus: null, card: "Първо пита." },
  { id: "idea-harness", path: "card", focus: null, card: "Правила за проекта." },
  { id: "idea-exam", path: "card", focus: null, card: "Изпит, който агентът не вижда." },
  { id: "idea-room", path: "card", focus: null, card: "Затворена стая." },
  { id: "idea-verdict", path: "card", focus: null, card: "Присъда от доказателства." },
  { id: "idea-ledger", path: "card", focus: null, card: "Всичко се записва." },
  // the task, in Simo's own voice
  { id: "ask", path: "start", focus: "composer", action: "ask_task", kicker: "ЗАДАЧА" },
  { id: "interview", path: "new_chat", focus: "path|interview", action: "wait_turn" },
  // the project's built-in harness
  { id: "project-brief", path: "project", focus: `project-brief|${PROJECT}|css:main section` },
  { id: "project-rules", path: "project", focus: `project-rules|${PROJECT}|css:main section` },
  { id: "project-plan", path: "project", focus: `project-plan|project-profile|${PROJECT}|css:main section` },
  // the exam
  { id: "spec", path: "live", focus: "spec", kicker: "ИЗПИТ" },
  { id: "exam", path: "live", focus: "oracle-red|oracle" },
  // Simo starts the agent
  { id: "launch", path: "live", focus: "oracle-start", action: "launch" },
  { id: "working", path: "live", focus: "job" },
  // the proof, while the agent works: the caught task, then the same task run earlier
  { id: "caught", path: "caught", focus: null, action: "proof", kicker: "ПРИСЪДА" },
  { id: "done", path: "done", focus: null, action: "proof" },
  { id: "back", path: "live", focus: "seal|job", action: "back" },
  { id: "handover", path: "slate", focus: null },
];

export const TOUR_SLATE = { title: "Harnova", line: "Агентите пишат. Harnova доказва." } as const;

/** D-835: she asks Simo for the task; the microphone opens only for his answer */
export const TOUR_ASK_TASK = "Кажи ми задачата.";
/** her own answer when she has heard it (the stage says it only if she is silent) */
export const TOUR_HEARD_REPLY = "Пускам я.";
/** the voice did not bring it (the key T, or no words in time): the stage types the prepared task, said as such */
export const TOUR_TYPED = "Ето задачата. Пиша я и я пускам.";
/** the interview's first real question came in time */
export const TOUR_QUESTION = "Пита само това, което кодът не казва.";
/** it did not: said at once, honestly */
export const TOUR_INTERVIEW_ON = "Интервюто продължава. Същата задача съм подготвила по-рано.";
/** Simo did not press in time: the stage presses (said as such) */
export const TOUR_LAUNCH_BY_STAGE = "Тогава го пускам аз.";
/** D-864: the start is held by the second reader's note — said as such: a person decides over it, never the stage */
export const TOUR_LAUNCH_HELD = "Втори модел има бележка към изпита. Решението е на човек: Симо, пусни го.";
/** D-822/D-824: the task the key T types (the first task of an empty project: a small shop from nothing) */
export const TOUR_DEFAULT_PROMPT = "Направи малък онлайн магазин: продукти, търсене и количка с обща сума";
/** D-820: what "Simo" answers her greeting with in a test run (the silent test Nova, ?nova=fake) */
export const TOUR_TEST_ANSWER = "Давай.";
/** D-835: what "Simo" says when she asks for the task in a test run */
export const TOUR_TEST_TASK = TOUR_DEFAULT_PROMPT;

const IDEAS: Readonly<Record<string, string>> = {
  "idea-goal": "Започва се от целта. Казваш какво искаш — с едно изречение, като на колега.",
  "idea-interview": "Преди да пише код, Harnova пита. Само това, което кодът не казва.",
  "idea-harness": "Всеки проект има свой харнес: какво се пипа и какво никога.",
  "idea-exam": "От целта Harnova прави изпит. Агентът не вижда въпросите.",
  "idea-room": "Агентът работи в затворена стая — без истинския ключ и без свободен интернет.",
  "idea-verdict": "Когато каже „готово“, Harnova не му вярва. Пуска всичко наново, в нова стая.",
  "idea-ledger": "Всяка присъда се записва. Ако някой я пипне после, проверката го показва.",
};

export function tourLine(step: TourStep, d: StageData): string {
  const live = d.live;
  if (step.path === "card" && IDEAS[step.id]) return IDEAS[step.id] ?? "";
  switch (step.id) {
    case "ask":
      return TOUR_ASK_TASK;
    case "interview":
      return "Harnova не започва с кода. Първо пита.";
    case "project-brief":
      return "Това е вграденият харнес на проекта: описание, правила, профил и план.";
    case "project-rules":
      return "Правилата казват какво агентът пипа — и какво никога.";
    case "project-plan":
      return "Одобрени веднъж от човек. Важат за всеки агент и за проверката.";
    case "spec":
      return "Тази задача е подготвена по-рано. Целта е превърната в точки, които се проверяват.";
    case "exam": {
      const n = live.criteria;
      const points = n > 0 ? `${counted(n, "f", "точка", "точки")}, ${n === 1 ? "червена" : "всички червени"} днес` : "точките са червени днес";
      return `Ето изпита: ${points}. Червено значи: кодът още не го прави. Агентът не вижда въпросите.`;
    }
    case "launch":
      return live.job ? "Агентът вече работи." : "Симо, пусни го.";
    case "working":
      return "Агентът тръгна — в затворена стая. Часовникът показва истинското му време, нищо не е ускорено.";
    case "back": {
      const j = live.job;
      // D-843: nobody started it (the start was held for a person): said as such
      if (!j) return "Нашата задача още не е пусната. Ще я пуснем след въпросите.";
      if (!j.verdict) return "Нашата задача още върви. Ще видим присъдата след въпросите.";
      const { passed, ran } = gateFacts(j.gates);
      if (j.verdict === "VERIFIED") return `Нашата задача е готова. Проверено: ${spokenNumber(passed, "f")} от ${spokenNumber(ran, "f")} проверки минаха.`;
      if (j.verdict === "FAILED") return `Нашата задача е готова. Провал: ${counted(ran - passed, "f", "проверка не мина", "проверки не минаха")}.`;
      return `Нашата задача е готова. Неясно: ${spokenNumber(passed, "f")} от ${spokenNumber(ran, "f")} минаха, решава човек.`;
    }
    case "handover":
      return `${TOUR_SLATE.line} Симо, твой ред.`;
    default:
      return "";
  }
}

/** every line the tour may say (the live verdict's own lines are made when it comes), and the caller's proof lines — to
 * make them in her voice while she greets Simo, so each one is ready the moment its screen is */
export function tourLinesAhead(d: StageData, extra: readonly string[] = []): string[] {
  const out = new Set<string>();
  const working = { ...d, live: { ...d.live, job: null } };
  for (const s of TOUR_STEPS) if (s.action !== "proof") out.add(tourLine(s, working));
  out.add(tourLine({ id: "back", path: "live", focus: null, action: "back" }, { ...d, live: { ...d.live, job: { status: "running", verdict: null, gates: [] } } }));
  for (const l of [TOUR_ASK_TASK, TOUR_HEARD_REPLY, TOUR_TYPED, TOUR_QUESTION, TOUR_INTERVIEW_ON, TOUR_LAUNCH_BY_STAGE, TOUR_LAUNCH_HELD, "Агентът вече работи.", ...extra]) out.add(l);
  return [...out].filter((l) => l.trim() !== "");
}

/** D-819 / D-835: the stage's rules for Nova, given as context after her normal start (no override of her prompt) */
export const NOVA_STAGE_CONTEXT_BG = [
  "РЕЖИМ ДЕМО. Сега си на сцена, на живо, пред жури. Симо е създателят на Harnova. Приложението показва екраните, а ти говориш.",
  `Съобщенията, които започват с „${STAGE_CUE_MARK}“, идват от приложението, не от човек. Ако в тях пише „Кажи:“, казваш текста след него дословно — без да добавяш, махаш или коментираш — с естествена, уверена интонация, и спираш. Не казваш думата „СЦЕНА“.`,
  `Когато Симо отговори на поздрава ти, казваш само: „${STAGE_GO_AHEAD_BG}“ и спираш.`,
  `Когато кажеш „${TOUR_ASK_TASK}“ и Симо ти каже задачата, казваш само: „${TOUR_HEARD_REPLY}“ и спираш. Приложението само я пише и пуска.`,
  "Докато трае обиколката, не викаш инструменти: екраните ги сменя приложението.",
  "Когато никой не говори, мълчиш и чакаш следващата реплика — не питаш дали някой е там.",
  "Ако Симо те попита нещо, отговаряш кратко, с едно изречение, и чакаш следващата реплика.",
].join("\n");
