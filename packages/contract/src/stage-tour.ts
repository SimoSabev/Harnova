import { STAGE_CUE_MARK } from "./voice.js";
import { STAGE_GO_AHEAD_BG } from "./stage.js";
import type { StageData, StageFeed } from "./stage.js";

// D-819 (Simo 1.12.2026: "she must show Harnova — Home, where a task starts, she types the prompt and sends it, the real
// interview, research marked and typed, the other pages, then one task to the end, started without waiting for me; blur
// and outline every module; quick, natural, no long explanations"). Pure: the app (components/stage.tsx) opens each
// screen, outlines the module, types and presses like a person, and hands Nova one short line at a time in her own voice.
// The lines are Bulgarian only — the demo's script, not screen text (apps/web keeps no Cyrillic outside its catalog).

/** where a step happens: a path, the conversation the prompt just started, or the prepared demo task */
// D-820: the research form itself (a plain /research opens the latest report when there is one)
export type TourPath = "/home" | "/" | "/research?new=1" | "/harness" | "/memory" | "/settings/models" | "new_chat" | "live";
export type TourAction = "type_prompt" | "send" | "wait_turn" | "type_research" | "approve" | "wait_started" | "wait_sealed";
export interface TourStep {
  id: string;
  path: TourPath;
  /** the module outlined (a data-stage name, or "css:<selector>" for a page's first section; "a|b": the first found); null: none */
  focus: string | null;
  action?: TourAction;
  /** said only when the demo task is sealed */
  needs?: "sealed";
  /** D-821: the big word on the screen for this beat (kinetic caption) */
  kicker?: string;
  /** D-821: shown while the agent works (the agent's clock stays on the screen) */
  meanwhile?: true;
}

export const TOUR_STEPS: readonly TourStep[] = [
  { id: "home", path: "/home", focus: "home-tiles" },
  { id: "home-next", path: "/home", focus: "home-next" },
  { id: "start", path: "/", focus: "composer" },
  { id: "type", path: "/", focus: "composer", action: "type_prompt", kicker: "ЗАДАЧА" },
  { id: "send", path: "/", focus: "composer", action: "send" },
  { id: "interview", path: "new_chat", focus: "path|interview", kicker: "ИНТЕРВЮ" },
  { id: "thinking", path: "new_chat", focus: "thinking|interview", action: "wait_turn" },
  { id: "questions", path: "new_chat", focus: "questions" },
  { id: "final", path: "live", focus: "spec", kicker: "СПЕЦИФИКАЦИЯ" },
  { id: "oracle", path: "live", focus: "oracle", kicker: "СКРИТИ ТЕСТОВЕ" },
  { id: "approve", path: "live", focus: "oracle-start", action: "approve" },
  { id: "working", path: "live", focus: "job", kicker: "ПЯСЪЧНИК" },
  // D-821: the rest of Harnova while the agent works (one story: the task goes on, the clock keeps running)
  { id: "research", path: "/research?new=1", focus: "research-form", kicker: "ПРОУЧВАНЕ", meanwhile: true },
  { id: "research-type", path: "/research?new=1", focus: "research-question", action: "type_research", meanwhile: true },
  { id: "projects", path: "/harness", focus: "css:main section", meanwhile: true },
  { id: "memory", path: "/memory", focus: "memory|css:main section", kicker: "ПАМЕТ", meanwhile: true },
  { id: "models", path: "/settings/models", focus: "models|css:main section", meanwhile: true },
  { id: "waiting", path: "live", focus: "job", action: "wait_sealed" },
  { id: "verdict", path: "live", focus: "seal", needs: "sealed", kicker: "ПРИСЪДА" },
  { id: "change", path: "live", focus: "diff", needs: "sealed" },
  { id: "handover", path: "/home", focus: null },
];

// D-821 (Simo 1.12.2026: "boring — I want it like those AI OS demo videos, one demo"): one story with a hook first and
// a slate last; a big word on the key beats (TourStep.kicker)
export const TOUR_HOOK = "Агентите пишат код. Кой го проверява?";
export const TOUR_SLATE = { title: "Harnova", line: "Агентите пишат. Harnova доказва." } as const;

/** said one by one while the agent works (about every 20 s), so the hall never waits in silence */
export const TOUR_FILLERS: readonly string[] = [
  "Harnova ще пусне скритите и старите тестове и ще види дали нещо е изтрито или отслабено.",
  "Всяка присъда се записва в дневник с хешове — никой не може тихо да я промени.",
  "Падне ли дори една проверка, присъдата е провал.",
];

/** D-821: the live task is not done in time — the same task, run earlier today, shows its verdict (said as such) */
export const TOUR_EARLIER = "Агентът още работи. Ето същата задача, пусната по-рано днес.";

/** when the stage does not start the task itself (autoStart off): the approval is Simo's */
export const TOUR_APPROVE_BY_PERSON = "Пуска човекът, не аз. Симо, натисни „Одобри и започни“.";
/** D-822 (Simo 2.12.2026: "a real task a normal person would do, short, easy, interesting — not the euro nonsense");
 * D-824 (Simo 2.12.2026: "a brand-new project"): what she types — the first task of an empty project (local/online-shop,
 * no code yet), so the agent builds a small shop from nothing */
export const TOUR_DEFAULT_PROMPT = "Направи малък онлайн магазин: продукти, търсене и количка с обща сума";

/** D-820: what "Simo" answers her greeting with in a test run (the silent test Nova, ?nova=fake) */
export const TOUR_TEST_ANSWER = "Да, твой ред е.";

/** the research question she types (not sent: the form is shown, not run) */
export const TOUR_RESEARCH_QUESTION = "Как онлайн магазините показват цените в евро и в лева през 2026 година?";

// D-820: a voice reads the digits 1 and 2 in one gender ("две скрити теста"); they are written as words, by the noun
const WORDS: Record<"m" | "f", readonly [string, string]> = { m: ["един", "два"], f: ["една", "две"] };
export const spokenNumber = (n: number, g: "m" | "f"): string => (n === 1 ? WORDS[g][0] : n === 2 ? WORDS[g][1] : String(n));
const counted = (n: number, g: "m" | "f", one: string, many: string): string => `${spokenNumber(n, g)} ${n === 1 ? one : many}`;
const capital = (t: string): string => t.charAt(0).toUpperCase() + t.slice(1);
const ran = (f: StageFeed) => {
  const gates = (f.job?.gates ?? []).filter((g) => g.status === "pass" || g.status === "fail" || g.status === "unknown");
  return { ran: gates.length, passed: gates.filter((g) => g.status === "pass").length };
};

export function tourLine(step: TourStep, d: StageData): string {
  const live = d.live;
  switch (step.id) {
    case "home":
      return "Това е Harnova. На един екран — какво ви чака, какво върви и какво е готово.";
    case "home-next":
      return "Тук Harnova сама казва коя е следващата стъпка.";
    case "start":
      return "Задачата започва оттук — с едно изречение, като на колега.";
    case "type":
      return "Пиша задачата.";
    case "send":
      return "И я пускам.";
    case "interview":
      return "Harnova не започва с кода. Първо — интервю.";
    case "thinking":
      return "Моделът мисли на живо. Виждате всяка стъпка.";
    case "questions":
      return "Пита само това, което кодът не казва.";
    case "research":
      return "Докато агентът работи — проучването: отговори от мрежата, с източници и цитати.";
    case "research-type":
      return "Например този въпрос.";
    case "projects":
      return "Всеки проект има свое описание и свои правила за агентите.";
    case "memory":
      return "Harnova помни решенията ви и ги предава на всеки следващ агент.";
    case "models":
      return "Моделът може да е с абонамент, с ключ или локален — на този компютър.";
    // D-823: the task shown to the end is the one she just typed, prepared earlier through the same flow (the template)
    case "final":
      return live.criteria > 0
        ? `Тази задача я подготвих по-рано, за да я видим докрай. Спецификацията има ${counted(live.criteria, "m", "проверим критерий", "проверими критерия")}.`
        : "Тази задача я подготвих по-рано, за да я видим докрай. Ето спецификацията с проверимите критерии.";
    case "oracle":
      {
        const it = live.tests === 1 ? "го" : "ги";
        return `Ето ${live.tests > 0 ? counted(live.tests, "m", "скрит тест", "скрити теста") : "скритите тестове"}. Агентът не ${it} вижда, а старият код не ${it} минава.`;
      }
    case "approve":
      return "За демото я пускам аз.";
    case "working":
      return "Агентът работи в затворен пясъчник — без истинския ключ и без свободен интернет.";
    case "waiting":
      return live.job?.verdict ? "Готово." : "Когато свърши, Harnova не вярва на думата му. Проверява всичко наново, в нов пясъчник.";
    case "verdict": {
      const v = live.job?.verdict;
      const r = ran(live);
      if (v === "VERIFIED") return `Присъдата — проверено. ${capital(spokenNumber(r.passed, "f"))} от ${spokenNumber(r.ran, "f")} независими проверки минаха.`;
      if (v === "FAILED") return `Присъдата — провал. ${capital(counted(r.ran - r.passed, "f", "проверка не мина", "проверки не минаха"))}, и това стига.`;
      if (v === "UNKNOWN") return `Присъдата — неясно. ${capital(spokenNumber(r.passed, "f"))} от ${spokenNumber(r.ran, "f")} минаха, останалото решава човек.`;
      return "Агентът още работи. Присъдата ще излезе на екрана, щом всичко е проверено.";
    }
    case "change":
      return "Ето точно какво е променено, ред по ред. Последната дума е на човека.";
    case "handover":
      return "Агентите пишат. Harnova доказва. Симо, връщам ти думата.";
    default:
      return "";
  }
}

/** D-821: every line the tour may say before the verdict (the verdict's own lines are made when it comes) — to make them in
 * her voice while she greets Simo, so each one is ready the moment its screen is */
export function tourLinesAhead(d: StageData): string[] {
  const out = new Set<string>();
  for (const s of TOUR_STEPS) if (s.needs !== "sealed" && s.id !== "waiting") out.add(tourLine(s, d));
  out.add(tourLine({ id: "waiting", path: "live", focus: null }, { ...d, live: { ...d.live, job: null } }));
  out.add(tourLine({ id: "verdict", path: "live", focus: null }, { ...d, live: { ...d.live, job: null } }));
  out.add(tourLine({ id: "change", path: "live", focus: null }, d));
  out.add(TOUR_APPROVE_BY_PERSON);
  out.add(TOUR_EARLIER);
  for (const f of TOUR_FILLERS) out.add(f);
  return [...out].filter((l) => l.trim() !== "");
}

/** D-819: the stage's rules for Nova, given as context after her normal start (no override of her prompt) */
export const NOVA_STAGE_CONTEXT_BG = [
  "РЕЖИМ ДЕМО. Сега си на сцена, на живо, пред жури. Симо е създателят на Harnova. Приложението показва екраните, а ти говориш.",
  `Съобщенията, които започват с „${STAGE_CUE_MARK}“, идват от приложението, не от човек. Ако в тях пише „Кажи:“, казваш текста след него дословно — без да добавяш, махаш или коментираш — с естествена, уверена интонация, и спираш. Не казваш думата „СЦЕНА“.`,
  `Когато Симо отговори на поздрава ти, казваш само: „${STAGE_GO_AHEAD_BG}“ и спираш.`,
  "Докато трае обиколката, не викаш инструменти: екраните ги сменя приложението.",
  "Когато никой не говори, мълчиш и чакаш следващата реплика — не питаш дали някой е там.",
  "Ако Симо те попита нещо, отговаряш кратко, с едно изречение, и чакаш следващата реплика.",
].join("\n");
