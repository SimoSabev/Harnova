import { describe, expect, it } from "vitest";
import {
  NOVA_STAGE_CONTEXT_BG, TOUR_ASK_TASK, TOUR_BIG_WORDS, TOUR_DEFAULT_PROMPT, TOUR_HEARD_REPLY, TOUR_INTERVIEW_ON, TOUR_LAUNCH_BY_STAGE, TOUR_LAUNCH_HELD,
  TOUR_QUESTION, TOUR_SLATE, TOUR_STEPS, TOUR_TYPED, tourLine, tourLinesAhead,
} from "./stage-tour.js";
import type { StageFeed } from "./stage.js";
import { stageCue, stageLineOf } from "./voice.js";

// D-835 (night plan, Simo 3.12.2026, docs/reports/night-demo.md): Nova's part is about 4:30 — what Harnova is in seven
// dark cards, the task in Simo's own voice, the project's built-in harness, the exam, Simo starts the agent, the proof
// (a task the check caught, then the same shop task VERIFIED), back to the live task, the slate, "Симо, твой ред."
const feed = (o: Partial<StageFeed> = {}): StageFeed => ({ criteria: 9, tests: 1, job: null, ...o });
const data = (o: Partial<{ live: StageFeed }> = {}) => ({ task: "Малък онлайн магазин", project: "", live: feed(), done: feed(), ...o });
const step = (id: string) => TOUR_STEPS.find((s) => s.id === id)!;
const CLICHES = /революцион|представете си|бъдещето е тук|AI-powered|безпроблем|магически|невероятн/i;

describe("Nova's tour (D-835)", () => {
  it("what it is → the task by voice → the project's harness → the exam → Simo starts it → the proof twice → back → slate", () => {
    expect(TOUR_STEPS.map((s) => s.id)).toEqual([
      "idea-goal", "idea-interview", "idea-harness", "idea-exam", "idea-room", "idea-verdict", "idea-ledger",
      "ask", "interview",
      "project-brief", "project-rules", "project-plan",
      "spec", "exam",
      "launch", "working",
      "caught", "done",
      "back", "handover",
    ]);
    expect(step("ask").action).toBe("ask_task");
    expect(step("interview").action).toBe("wait_turn");
    expect(step("launch").action).toBe("launch");
    for (const id of ["caught", "done"]) expect(step(id).action).toBe("proof");
    expect(step("back").action).toBe("back");
    // no research, projects list, memory, models or Home tiles in the tour any more
    expect(TOUR_STEPS.some((s) => /research|memory|models|home/.test(`${s.id} ${s.focus ?? ""}`))).toBe(false);
  });
  it("the seven cards are one thought each, in the order of the story; the phrase on the screen is short", () => {
    const cards = TOUR_STEPS.filter((s) => s.path === "card");
    expect(cards.map((s) => s.id)).toEqual(["idea-goal", "idea-interview", "idea-harness", "idea-exam", "idea-room", "idea-verdict", "idea-ledger"]);
    for (const c of cards) {
      expect(c.card, c.id).toBeTruthy();
      expect(c.card!.split(/\s+/).length, c.id).toBeLessThanOrEqual(5);
      expect(c.focus).toBeNull();
    }
  });
  it("only three big words: ЗАДАЧА, ИЗПИТ, ПРИСЪДА", () => {
    expect(TOUR_BIG_WORDS).toEqual(["ЗАДАЧА", "ИЗПИТ", "ПРИСЪДА"]);
    expect(TOUR_STEPS.filter((s) => s.kicker).map((s) => [s.id, s.kicker])).toEqual([["ask", "ЗАДАЧА"], ["spec", "ИЗПИТ"], ["caught", "ПРИСЪДА"]]);
  });
  it("the project's harness: its brief, rules, profile and plan, with the old fallbacks when a marker is missing", () => {
    expect(step("project-brief").focus).toMatch(/^project-brief\|/);
    expect(step("project-rules").focus).toMatch(/^project-rules\|/);
    expect(step("project-plan").focus).toMatch(/^project-plan\|project-profile\|/);
    for (const id of ["project-brief", "project-rules", "project-plan"]) expect(step(id).focus).toContain("css:");
    expect(step("exam").focus).toMatch(/^oracle-red\|oracle$/);
    expect(step("spec").focus).toBe("spec");
  });
  it("every line is short and spoken, with plain verbs and no clichés or ids", () => {
    const sealed = data({ live: feed({ job: { status: "sealed", verdict: "VERIFIED", gates: [{ id: "D5.hidden", status: "pass" }] } }) });
    for (const s of TOUR_STEPS) {
      if (s.action === "proof") continue;
      for (const d of [data(), sealed]) {
        const line = tourLine(s, d);
        expect(line.length, s.id).toBeGreaterThan(5);
        expect(line.split(/\s+/).length, `${s.id}: ${line}`).toBeLessThanOrEqual(18);
        expect(line, s.id).not.toMatch(/c_[a-z0-9]|t_[a-z0-9]|\bVERIFIED\b/);
        expect(line, s.id).not.toMatch(CLICHES);
      }
    }
    for (const l of [TOUR_ASK_TASK, TOUR_HEARD_REPLY, TOUR_TYPED, TOUR_QUESTION, TOUR_INTERVIEW_ON, TOUR_LAUNCH_BY_STAGE, TOUR_LAUNCH_HELD]) {
      expect(l.split(/\s+/).length, l).toBeLessThanOrEqual(18);
      expect(l).not.toMatch(CLICHES);
    }
  });
  it("the task in Simo's voice: she asks for it, says one short line when she has it, honest when the interview is slow", () => {
    expect(TOUR_ASK_TASK).toBe("Кажи ми задачата.");
    expect(TOUR_QUESTION).toBe("Пита само това, което кодът не казва.");
    expect(TOUR_INTERVIEW_ON).toMatch(/^Интервюто продължава\. Същата задача съм подготвила по-рано\.$/);
    expect(NOVA_STAGE_CONTEXT_BG).toContain(`„${TOUR_HEARD_REPLY}“`);
    expect(NOVA_STAGE_CONTEXT_BG).toContain(`„${TOUR_ASK_TASK}“`);
  });
  it("the exam: the points from the screen, red today, unseen by the agent; a missing number drops out", () => {
    expect(tourLine(step("exam"), data())).toBe("Ето изпита: 9 точки, всички червени днес. Червено значи: кодът още не го прави. Агентът не вижда въпросите.");
    expect(tourLine(step("exam"), data({ live: feed({ criteria: 1 }) }))).toContain("една точка, червена днес");
    expect(tourLine(step("exam"), data({ live: feed({ criteria: 2 }) }))).toContain("две точки");
    expect(tourLine(step("exam"), data({ live: feed({ criteria: 0 }) }))).not.toMatch(/\b0\b/);
  });
  it("Simo starts the agent; if the job already runs she says so; the stage's own press is said as such", () => {
    expect(tourLine(step("launch"), data())).toBe("Симо, пусни го.");
    expect(tourLine(step("launch"), data({ live: feed({ job: { status: "running", verdict: null, gates: [] } }) }))).toBe("Агентът вече работи.");
    expect(TOUR_LAUNCH_BY_STAGE).toBe("Тогава го пускам аз.");
    // D-864: a held start (the second reader's note) is said as such — a person decides over the note, not the stage
    expect(TOUR_LAUNCH_HELD).toBe("Втори модел има бележка към изпита. Решението е на човек: Симо, пусни го.");
  });
  it("back on the live task: its verdict if it is there, otherwise the clock and the verdict after the questions", () => {
    const back = step("back");
    // D-843: nobody started it (the start was held for a person) — said as such, never "still running"
    expect(tourLine(back, data())).toBe("Нашата задача още не е пусната. Ще я пуснем след въпросите.");
    expect(tourLine(back, data({ live: feed({ job: { status: "running", verdict: null, gates: [] } }) }))).toBe("Нашата задача още върви. Ще видим присъдата след въпросите.");
    const v = tourLine(back, data({ live: feed({ job: { status: "sealed", verdict: "VERIFIED", gates: [{ id: "D5.hidden", status: "pass" }, { id: "D1.base_tests", status: "pass" }] } }) }));
    expect(v).toBe("Нашата задача е готова. Проверено: две от две проверки минаха.");
    const f = tourLine(back, data({ live: feed({ job: { status: "sealed", verdict: "FAILED", gates: [{ id: "D5.hidden", status: "pass" }, { id: "D1.base_tests", status: "fail" }] } }) }));
    expect(f).toBe("Нашата задача е готова. Провал: една проверка не мина.");
  });
  it("the slate and the hand-over", () => {
    expect(TOUR_SLATE.line).toBe("Агентите пишат. Harnova доказва.");
    expect(tourLine(step("handover"), data())).toBe("Агентите пишат. Harnova доказва. Симо, твой ред.");
  });
  it("D-824: the default task is the shop of an empty project (the key T types it when the voice fails)", () => {
    expect(TOUR_DEFAULT_PROMPT).toBe("Направи малък онлайн магазин: продукти, търсене и количка с обща сума");
  });
  it("the stage context: lines word for word, no tools while the tour runs, quiet in a silence", () => {
    expect(NOVA_STAGE_CONTEXT_BG).toContain("[СЦЕНА]");
    expect(NOVA_STAGE_CONTEXT_BG).toMatch(/дословно/);
    expect(NOVA_STAGE_CONTEXT_BG).toMatch(/не викаш инструменти/);
    expect(NOVA_STAGE_CONTEXT_BG).toContain("„С удоволствие. Гледайте екрана.“");
    expect(NOVA_STAGE_CONTEXT_BG).toMatch(/не питаш дали някой е там/);
  });
  it("a cue's line comes back out of it whole", () => {
    expect(stageLineOf(stageCue("Кажи ми задачата."))).toBe("Кажи ми задачата.");
  });
  it("every line the tour may say, to be made in her voice ahead (the proof's lines are added by the caller)", () => {
    const lines = tourLinesAhead(data());
    for (const s of TOUR_STEPS) if (s.action !== "proof") expect(lines, s.id).toContain(tourLine(s, data()));
    for (const l of [TOUR_ASK_TASK, TOUR_HEARD_REPLY, TOUR_TYPED, TOUR_QUESTION, TOUR_INTERVIEW_ON, TOUR_LAUNCH_BY_STAGE, TOUR_LAUNCH_HELD]) expect(lines).toContain(l);
    expect(lines).toContain(tourLine(step("back"), data({ live: feed({ job: { status: "running", verdict: null, gates: [] } }) })));
    expect(lines).toContain(tourLine(step("working"), data()));
    expect(tourLinesAhead(data(), ["едно", "две"])).toEqual(expect.arrayContaining(["едно", "две"]));
    expect(new Set(lines).size).toBe(lines.length);
  });
});
