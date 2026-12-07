import { describe, expect, it } from "vitest";
import { HARNOVA_DEFAULT, HARNOVA_SAYINGS, HARNOVA_TRY_LINE, HarnovaSaying, NOVA_STRESS, harnovaRules, withStress } from "./voice.js";
import { NOVA_FIRST_MESSAGE_BG, NOVA_PROMPT_BG, VOICE_TOOLS, VoiceProviderId, VoiceToolCall, voiceToolNames, NOVA_DEMO_CUE, NOVA_STAGE_FIRST_MESSAGE_BG, STAGE_CUE_MARK, novaDemoBrief, VoiceScreen, VOICE_PERSON_ONLY } from "./voice.js";

// D-556 (Simo 20.11.2026): Jarvis — a voice that listens, speaks Bulgarian and acts through the same actions as the
// screens. The tools are one list in the contract; every voice engine gets the same list.
describe("the voice's tools (D-556)", () => {
  it("has the actions Simo asked for: screens, what waits, projects, tasks, conversations, steering a running agent", () => {
    expect(voiceToolNames()).toEqual([
      "open_screen", "whats_waiting", "list_projects", "task_status", "start_conversation", "start_project_interview", "send_message", "start_work", "steer_agent", "describe_screen",
      "list_controls", "write_prompt", "type_text", "press", "choose",
      "start_research", "research_result", "stop_research", "list_models", "set_defaults",
      "open_item", "where_am_i", "find_projects", "list_folders", "add_project",
    ]);
  });

  it("never approves, merges or signs: those stay with the person and the second factor", () => {
    for (const t of VOICE_TOOLS) expect(`${t.name} ${t.description}`).not.toMatch(/approve|merge|totp|одобр(и|ява)\b/i);
  });

  it("every tool has a Bulgarian description and typed parameters", () => {
    for (const t of VOICE_TOOLS) {
      expect(t.description.length).toBeGreaterThan(20);
      for (const p of t.params) expect(["string", "number", "boolean"]).toContain(p.type);
    }
  });

  it("parses a call by its tool's own arguments; unknown tools and bad arguments are refused", () => {
    expect(VoiceToolCall.parse({ tool: "open_screen", args: { screen: "projects" } })).toEqual({ tool: "open_screen", args: { screen: "projects" } });
    expect(VoiceToolCall.safeParse({ tool: "open_screen", args: { screen: "/etc/passwd" } }).success).toBe(false);
    expect(VoiceToolCall.safeParse({ tool: "approve_change", args: {} }).success).toBe(false);
    expect(VoiceToolCall.safeParse({ tool: "start_conversation", args: { text: "" } }).success).toBe(false);
    expect(VoiceToolCall.safeParse({ tool: "steer_agent", args: { task_id: "t_abc", text: "ползвай zod" } }).success).toBe(true);
    expect(VoiceToolCall.safeParse({ tool: "steer_agent", args: { task_id: "../x", text: "a" } }).success).toBe(false);
  });

  it("knows the engines: ElevenLabs first, OpenAI Realtime and the browser's own voice as fallbacks", () => {
    expect(VoiceProviderId.options).toEqual(["elevenlabs", "openai_realtime", "browser"]);
  });

  it("D-582: the screen itself — controls by the id list_controls gave, text as said; nothing else gets through", () => {
    expect(VoiceToolCall.safeParse({ tool: "list_controls", args: {} }).success).toBe(true);
    expect(VoiceToolCall.safeParse({ tool: "write_prompt", args: { text: "Добави лоялност" } }).success).toBe(true);
    expect(VoiceToolCall.safeParse({ tool: "write_prompt", args: { text: "" } }).success).toBe(false);
    expect(VoiceToolCall.safeParse({ tool: "type_text", args: { control: "v12", text: "5", mode: "append" } }).success).toBe(true);
    expect(VoiceToolCall.safeParse({ tool: "type_text", args: { control: "v12", text: "5", mode: "erase_all" } }).success).toBe(false);
    expect(VoiceToolCall.safeParse({ tool: "press", args: { control: "v3" } }).success).toBe(true);
    expect(VoiceToolCall.safeParse({ tool: "press", args: { control: "#approve" } }).success).toBe(false);
    expect(VoiceToolCall.safeParse({ tool: "press", args: { control: "v3", force: true } }).success).toBe(false);
    expect(VoiceToolCall.safeParse({ tool: "choose", args: { control: "v4", option: "claude-sonnet-5-5" } }).success).toBe(true);
  });

  it("D-596: the voice is Nova, the assistant of Harnova; tool descriptions never name the old names", () => {
    expect(NOVA_PROMPT_BG).toMatch(/^Ти си Nova, асистентът на Harnova/);
    expect(NOVA_PROMPT_BG).not.toMatch(/Jarvis|Мандат|Mandat|харнес/i);
    for (const t of VOICE_TOOLS) expect(`${t.description} ${t.params.map((p) => p.description).join(" ")}`, t.name).not.toMatch(/Jarvis|Мандат|харнес/i);
  });

  it("D-582: the prompt says what stays with the person, whatever the screen shows", () => {
    expect(NOVA_PROMPT_BG).toMatch(/write_prompt/);
    expect(NOVA_PROMPT_BG).toMatch(/прати/);
    expect(NOVA_PROMPT_BG).toMatch(/Никога не одобряваш, не сливаш и не подписваш/);
    expect(NOVA_PROMPT_BG).toMatch(/ключове/);
  });

  it("D-584: research, models and defaults by their own tools; arguments typed", () => {
    expect(VoiceToolCall.safeParse({ tool: "start_research", args: { question: "Кои български университети са най-силни в софтуерното инженерство?", depth: "standard" } }).success).toBe(true);
    expect(VoiceToolCall.safeParse({ tool: "start_research", args: { question: "x", depth: "infinite" } }).success).toBe(false);
    expect(VoiceToolCall.safeParse({ tool: "research_result", args: { research_id: "q_mx1abc" } }).success).toBe(true);
    expect(VoiceToolCall.safeParse({ tool: "research_result", args: { research_id: "../q" } }).success).toBe(false);
    expect(VoiceToolCall.safeParse({ tool: "set_defaults", args: { model: "claude-opus-5-5", task_mode: "work_now" } }).success).toBe(true);
    expect(VoiceToolCall.safeParse({ tool: "set_defaults", args: {} }).success).toBe(false);
    expect(VoiceToolCall.safeParse({ tool: "set_defaults", args: { task_mode: "yolo" } }).success).toBe(false);
  });

  it("D-584: like a real assistant — short, stops when cut off, says only what a tool confirmed; research is research, not a code task", () => {
    expect(NOVA_PROMPT_BG).toMatch(/кратк/i);
    expect(NOVA_PROMPT_BG).toMatch(/прекъсне/);
    expect(NOVA_PROMPT_BG).toMatch(/start_research/);
    expect(NOVA_PROMPT_BG).toMatch(/само каквото инструментът/);
    expect(NOVA_PROMPT_BG).toMatch(/критерии/);
    expect(NOVA_FIRST_MESSAGE_BG.length).toBeLessThan(40);
  });

  it("D-585: interviews before a task or research — one short question at a time — and skips it only on „направо“; writes into the screen's form", () => {
    expect(NOVA_PROMPT_BG).toMatch(/интервю/i);
    expect(NOVA_PROMPT_BG).toMatch(/по един кратък въпрос/);
    expect(NOVA_PROMPT_BG).toMatch(/направо/);
    expect(NOVA_PROMPT_BG).toMatch(/open_screen research/);
  });

  it("D-586: knows it can write in every field of every screen and tab", () => {
    expect(NOVA_PROMPT_BG).toMatch(/всяко поле на всеки екран/);
  });
});


// D-600: every project goes through its interview before its first task; Nova starts it when a task is refused for that
describe("Nova and the mandatory interview (D-600)", () => {
  it("the prompt names the refusal and the way out", async () => {
    const { NOVA_PROMPT_BG } = await import("./index.js");
    expect(NOVA_PROMPT_BG).toContain("project_interview_required");
    expect(NOVA_PROMPT_BG).toContain("start_project_interview");
  });
});

// D-807 (Simo 30.11.2026): Nova on stage at НЕТИТ. The app's stage script moves the screens and hands her each line;
// she greets Simo, answers his go-ahead in one sentence, then says only the lines the script hands her.
describe("Nova on stage (D-807)", () => {
  it("greets Simo and asks if it is her turn", async () => {
    const { NOVA_STAGE_FIRST_MESSAGE_BG } = await import("./index.js");
    expect(NOVA_STAGE_FIRST_MESSAGE_BG).toBe("Здравей, Симо! На демото ли сме? Мой ред ли е вече?");
  });

  it("the stage prompt: one confident sentence after the go-ahead, then the script's lines word for word, no tools", async () => {
    const { NOVA_STAGE_PROMPT_BG } = await import("./index.js");
    expect(NOVA_STAGE_PROMPT_BG).toMatch(/^Ти си Nova, асистентът на Harnova/);
    expect(NOVA_STAGE_PROMPT_BG).toContain("[СЦЕНА]");
    expect(NOVA_STAGE_PROMPT_BG).toMatch(/дословно/);
    expect(NOVA_STAGE_PROMPT_BG).toMatch(/не викаш инструменти/);
    expect(NOVA_STAGE_PROMPT_BG).toMatch(/Никога не одобряваш, не сливаш и не подписваш/);
    expect(NOVA_STAGE_PROMPT_BG).not.toMatch(/Jarvis|Мандат|Mandat|харнес/i);
  });

  it("a cue is the marker and the line; a line is never empty and stays short enough to say", async () => {
    const { stageCue, STAGE_LINE_MAX } = await import("./index.js");
    expect(stageCue("Агентът тръгна.")).toBe("[СЦЕНА] Кажи: Агентът тръгна.");
    expect(stageCue("  Готово.  ")).toBe("[СЦЕНА] Кажи: Готово.");
    expect(() => stageCue("   ")).toThrow();
    expect(() => stageCue("а".repeat(STAGE_LINE_MAX + 1))).toThrow();
  });
});

// D-817 (Simo 1.12.2026: "the clap wakes the real Nova, in a demo mode, prepared and tested"): no scripted director and
// no other voice — the same Nova as "Talk to Nova" (her voice, her tools) gets the demo plan as context and a cue to greet
describe("Nova's demo mode (D-817)", () => {
  const d = { task: "Двойно обозначаване на цените в евро и лева", project: "„Пекарна“ — онлайн магазин", criteria: 5, tests: 1, waitSec: 180 };
  it("the plan has the prepared facts, every step, and the rules", () => {
    const b = novaDemoBrief(d);
    expect(b).toContain("РЕЖИМ ДЕМО");
    expect(b).toContain("„Двойно обозначаване на цените в евро и лева“");
    expect(b).toContain("5 проверими критерия");
    expect(b).toContain("1 скрит тест");
    expect(b).toContain(NOVA_STAGE_FIRST_MESSAGE_BG);
    expect(b).toMatch(/Одобри и започни/);
    expect(b).toMatch(/task_status/);
    expect(b).toMatch(/180 секунди/);
    expect(b).toMatch(/връщам ти думата/);
    expect(b).toMatch(/не одобряваш/);
    expect(b).not.toMatch(/c_[a-z0-9]/);
  });
  it("a missing project or count drops its clause, never a zero", () => {
    const b = novaDemoBrief({ ...d, project: "", criteria: 0, tests: 0 });
    expect(b).not.toMatch(/ 0 /);
    expect(b).not.toContain("Проектът:");
  });
  it("the cue is the app's, not a person's, and starts the greeting", () => {
    expect(NOVA_DEMO_CUE.startsWith(STAGE_CUE_MARK)).toBe(true);
    expect(NOVA_DEMO_CUE).toMatch(/поздрави/i);
  });
});


// D-818 (Simo 1.12.2026, live test: "slow, the tools seem not to work; list every action and be sure it works"): the gaps
// the audit found — Home, a task/conversation/research by its id, where the person is, folders and adding a project — and
// the person-only filter no longer hides „Включи/Изключи“ (the word „ключ“ inside them)
describe("everything by voice (D-818)", () => {
  it("has the screens and tools for every action Simo listed", () => {
    expect(VoiceScreen.options).toContain("home");
    for (const t of ["open_item", "where_am_i", "find_projects", "list_folders", "add_project"]) expect(voiceToolNames()).toContain(t);
  });
  it("open_item takes a kind and its id; add_project a path", () => {
    expect(VoiceToolCall.safeParse({ tool: "open_item", args: { kind: "task", id: "t_mx0wv1g54c28f563" } }).success).toBe(true);
    expect(VoiceToolCall.safeParse({ tool: "open_item", args: { kind: "research", id: "q_abc" } }).success).toBe(true);
    expect(VoiceToolCall.safeParse({ tool: "open_item", args: { kind: "folder", id: "x" } }).success).toBe(false);
    expect(VoiceToolCall.safeParse({ tool: "open_item", args: { kind: "task", id: "../x" } }).success).toBe(false);
    expect(VoiceToolCall.safeParse({ tool: "add_project", args: { path: "/Users/simo/Desktop/bakery-shop" } }).success).toBe(true);
    expect(VoiceToolCall.safeParse({ tool: "list_folders", args: {} }).success).toBe(true);
  });
  it("switching a setting on or off is not person-only; keys, approvals and deleting still are", () => {
    for (const l of ["Включи", "Изключи правилото", "Включено", "Turn on"]) expect(VOICE_PERSON_ONLY.test(l)).toBe(false);
    for (const l of ["Ключ за API", "ключа", "Одобри", "Delete", "Изтрий", "API keys"]) expect(VOICE_PERSON_ONLY.test(l)).toBe(true);
  });
  it("adding a project gives Harnova a folder: only after the person said yes", () => {
    const t = VOICE_TOOLS.find((x) => x.name === "add_project");
    expect(t?.description).toMatch(/да/);
    expect(NOVA_PROMPT_BG).toMatch(/add_project/);
  });
  it("acts first and talks after; a prompt the person asked for is sent, not only written", () => {
    expect(NOVA_PROMPT_BG).toMatch(/Действаш веднага/);
    expect(NOVA_PROMPT_BG).toMatch(/пращаш го/);
  });
});

describe("how Nova says Harnova — the variants to hear (D-821)", () => {
  it("each variant is one rule for the Latin and the Cyrillic name: IPA with the first syllable stressed, or a Bulgarian respelling", () => {
    expect(HARNOVA_SAYINGS.map((s) => s.id)).toEqual(["cyrillic", "ipa_reduced", "schwa_spelling", "ipa_schwa", "accent_mark", "ipa_full"]);
    for (const s of HARNOVA_SAYINGS) {
      if (s.kind === "phoneme") expect(s.value.startsWith("ˈxar")).toBe(true);
      else expect(s.value).toMatch(/^Ха/);
    }
    // D-822: the plain Bulgarian word by default — Latin "Harnova" is read as "Харнова"
    expect(HARNOVA_DEFAULT).toBe("cyrillic");
    expect(harnovaRules("cyrillic")).toEqual([{ string_to_replace: "Harnova", type: "alias", alias: "Харнова", case_sensitive: false, word_boundaries: true }]);
    expect(HarnovaSaying.safeParse("schwa_spelling").success).toBe(true);
    expect(HarnovaSaying.safeParse("x").success).toBe(false);
  });
  it("the sentence she says each variant in, and its rules: case does not matter, whole words only", () => {
    expect(HARNOVA_TRY_LINE).toContain("Harnova");
    const r = harnovaRules("schwa_spelling");
    expect(r).toEqual([
      { string_to_replace: "Harnova", type: "alias", alias: "Харнъва", case_sensitive: false, word_boundaries: true },
      { string_to_replace: "Харнова", type: "alias", alias: "Харнъва", case_sensitive: false, word_boundaries: true },
    ]);
    expect(harnovaRules("ipa_reduced")[0]).toEqual({ string_to_replace: "Harnova", type: "phoneme", phoneme: "ˈxarnovɐ", alphabet: "ipa", case_sensitive: false, word_boundaries: true });
  });
});

// D-907 (Simo 4.12.2026: the stage voice stresses "правила" and other words wrong): the ready-made lines get the
// Bulgarian stress as a combining acute (U+0301) after the stressed vowel — only in the text the voice reads.
describe("Nova's stress (D-907)", () => {
  const A = "́";
  it("puts the Bulgarian stress on the words the voice reads the Russian way", () => {
    expect(withStress("Проекти: всеки има описание и правила, по които работят агентите.")).toBe(`Проекти: всеки има описание и правила${A}, по които работят агентите.`);
    expect(withStress("Първо пита, докато целта стане ясна.")).toBe(`Първо пита, докато целта стане я${A}сна.`);
    expect(withStress("Сега са червени — работата още я няма.")).toBe(`Сега са червени — ра${A}ботата още я няма.`);
    expect(withStress("Симо, одобри и пускам.")).toBe(`Симо, одобри и пу${A}скам.`);
  });
  it("keeps a capital letter and touches only whole words", () => {
    expect(withStress("Работата е готова.")).toBe(`Ра${A}ботата е готова.`);
    expect(withStress("по които работят агентите")).toBe("по които работят агентите");
    expect(withStress("неясна цел")).toBe("неясна цел");
  });
  it("is the same when said twice, and leaves other text as it is", () => {
    const once = withStress("описание и правила");
    expect(withStress(once)).toBe(once);
    expect(withStress("Това е Harnova.")).toBe("Това е Harnova.");
  });
  it("each stressed form is its word with one mark", () => {
    for (const [w, s] of NOVA_STRESS) expect(s.replace(A, "")).toBe(w);
  });
});
