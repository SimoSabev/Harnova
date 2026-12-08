import { describe, expect, it } from "vitest";
import { WELCOME_GROUPS, initialModels, keyFieldOf, needsComputer, welcomeGroups, wizardSteps } from "./connections-ui";
import { welcomeCopy } from "../lib/welcome-copy";

// D-393 (found in the browser check): a local server offers what it has installed, never a catalog name it lacks.
describe("initialModels (D-393)", () => {
  it("Ollama: the installed model that matches the recommended one, else the first installed", () => {
    expect(initialModels("ollama", ["llama3.2:3b", "qwen3-coder:30b"])).toEqual({ models: ["qwen3-coder:30b"], defaultModel: "qwen3-coder:30b" });
    expect(initialModels("ollama", ["llama3.2:3b"])).toEqual({ models: ["llama3.2:3b"], defaultModel: "llama3.2:3b" });
    expect(initialModels("ollama", [])).toEqual({ models: ["qwen3-coder"], defaultModel: "qwen3-coder" });
  });
  it("a key provider: the recommended catalog model", () => {
    expect(initialModels("deepseek", [])).toEqual({ models: ["deepseek-v4-pro"], defaultModel: "deepseek-v4-pro" });
  });
});

// D-804: llama.cpp's llama-server — the GGUF models Ollama cannot run (Qwen3.6); its key only if it was started with one
describe("llama.cpp on the first-run page (D-804)", () => {
  it("a card among the local servers; the model it serves (its --alias) or one the person types", () => {
    expect(WELCOME_GROUPS.find((g) => g.title === "conn.group.local")?.ids).toEqual(["ollama", "lmstudio", "llamacpp"]);
    expect(initialModels("llamacpp", ["qwen3.6-35b-a3b"])).toEqual({ models: ["qwen3.6-35b-a3b"], defaultModel: "qwen3.6-35b-a3b" });
    expect(initialModels("llamacpp", [])).toEqual({ models: [], defaultModel: "" });
  });
  it("the key field: none for Ollama, optional for llama.cpp and a custom address, required for a provider key", () => {
    expect(keyFieldOf("ollama")).toBe("none");
    expect(keyFieldOf("llamacpp")).toBe("optional");
    expect(keyFieldOf("custom")).toBe("optional");
    expect(keyFieldOf("deepseek")).toBe("required");
  });
});

// D-921 (found in the browser check of the online web): the first-run page offers only what the server can use
describe("the first-run page online (D-921)", () => {
  it("online: the API keys, and a subscription or local model through your own computer (D-1051)", () => {
    expect(welcomeGroups(true)).toEqual([
      { title: "conn.group.key", ids: ["anthropic", "openai"] },
      // D-1051: a subscription or a local model runs on the person's own computer, connected to the online web
      { title: "welcome.group.computer", ids: ["claude-sub", "chatgpt-sub", "ollama", "lmstudio"] },
    ]);
  });
  it("on the desktop: every group as before", () => {
    expect(welcomeGroups(false)).toEqual(WELCOME_GROUPS);
  });
});

describe("the online onboarding (D-1051)", () => {
  it("a subscription or a local model needs the person's computer online; an API key does not", () => {
    for (const id of ["claude-sub", "chatgpt-sub", "ollama", "lmstudio", "llamacpp"] as const) expect(needsComputer(id, true)).toBe(true);
    for (const id of ["anthropic", "openai"] as const) expect(needsComputer(id, true)).toBe(false);
    expect(needsComputer("claude-sub", false)).toBe(false);
  });
  it("D-1075: with Claude hosted on the server, Claude Pro/Max connects in place; ChatGPT and local models still need the computer", () => {
    expect(welcomeGroups(true, ["claude"])).toEqual([
      { title: "conn.group.key", ids: ["anthropic", "openai"] },
      { title: "welcome.group.hosted", ids: ["claude-sub"] },
      { title: "welcome.group.computer", ids: ["chatgpt-sub", "ollama", "lmstudio"] },
    ]);
    expect(needsComputer("claude-sub", true, ["claude"])).toBe(false);
    for (const id of ["chatgpt-sub", "ollama", "lmstudio"] as const) expect(needsComputer(id, true, ["claude"])).toBe(true);
    expect(welcomeGroups(false, ["claude"])).toEqual(WELCOME_GROUPS);
  });
  it("D-1075: with Claude hosted, no line says Claude signs in on your computer", () => {
    expect(welcomeCopy(true, ["claude"])).toEqual({
      intro: "welcome.introHosted", tour: "welcome.tour.keysHosted", pick: "welcome.pick.hintHosted", connect: "welcome.connect.hintHosted", claudeHint: "conn.p.claude-sub.hintHosted",
    });
    expect(welcomeCopy(true, [])).toEqual({
      intro: "welcome.introOnline", tour: "welcome.tour.keysOnline", pick: "welcome.pick.hintOnline", connect: "welcome.connect.hintOnline", claudeHint: "conn.p.claude-sub.hint",
    });
    expect(welcomeCopy(false, ["claude"])).toEqual({
      intro: "welcome.intro", tour: "welcome.tour.keys", pick: "welcome.pick.hint", connect: "welcome.connect.hint", claudeHint: "conn.p.claude-sub.hint",
    });
  });
  it("the first run starts with a short tour; adding a connection later or jumping to the default skips it", () => {
    expect(wizardSteps({ tour: true })).toEqual(["tour", "pick", "connect", "default"]);
    expect(wizardSteps({ tour: false })).toEqual(["pick", "connect", "default"]);
  });
});
