import { VoiceToolCall, voiceToolNames } from "@mandat/contract";
import type { VoiceScreen } from "@mandat/contract";
import { controlBlocked, controlView, promptField } from "./voice-controls";
import type { RawControl } from "./voice-controls";

// D-556: Jarvis acts through the same API as the screens — no new powers. Each client tool of the voice agent is one
// call here; what goes back to the model is short English text, page and task content inside <data>, so it stays data (the model answers the person in Bulgarian).
/** D-582: the page as a person sees it — the browser adapter is voice-dom.ts; ids are data-voice-id */
export interface VoiceUi {
  scan(): RawControl[];
  type(id: string, text: string, mode: "replace" | "append"): Promise<boolean>;
  press(id: string): boolean;
  /** D-818: the app's own dropdowns open, then the option is picked — it may take a moment */
  choose(id: string, option: string): boolean | Promise<boolean>;
}

export interface VoiceDeps {
  get(url: string): Promise<{ status: number; body: Record<string, unknown> }>;
  post(url: string, body: unknown): Promise<{ status: number; body: Record<string, unknown> }>;
  put(url: string, body: unknown): Promise<{ status: number; body: Record<string, unknown> }>;
  /** D-818: resolves once the page of the path is on the screen, so the next step sees it */
  go(path: string): void | Promise<void>;
  /** D-818: the path and query of the screen now */
  where(): string;
  screenText(): string;
  /** the agent and model a new conversation starts with (the person's remembered default) */
  defaults: { agent: string; model: string | null };
  ui: VoiceUi;
}

export const SCREEN_PATH: Record<VoiceScreen, string> = {
  home: "/home", tasks: "/", new_task: "/", projects: "/harness", harness: "/harness", add_project: "/projects/add", research: "/research", memory: "/memory", night: "/night",
  library: "/library", tools: "/tools", agents: "/agents", board: "/board", metrics: "/metrics", overview: "/overview", system: "/system", keys: "/keys",
  settings: "/settings", settings_account: "/settings/account", settings_api_keys: "/settings/api-keys", settings_local: "/settings/local", settings_models: "/settings/models",
  settings_roles: "/settings/roles", accounts: "/settings/subscriptions", settings_tools: "/settings/tools", settings_voice: "/settings/voice", welcome: "/welcome", device: "/account/device",
};
const DATA_MAX = 4000;
/** D-818: the controls of a screen are many; past 4000 characters the screen's own buttons were cut off */
const CONTROLS_MAX = 12000;
const data = (v: unknown, max = DATA_MAX): string => {
  const s = typeof v === "string" ? v : JSON.stringify(v);
  return `<data>${s.length > max ? `${s.slice(0, max)}…` : s}</data>`;
};
/** D-818: a model often sends an empty or null optional argument; it means "not given" */
const loose = (args: unknown): unknown =>
  args && typeof args === "object" && !Array.isArray(args) ? Object.fromEntries(Object.entries(args as Record<string, unknown>).filter(([, v]) => v !== null && v !== "")) : args;
const ITEM_PATH = { task: (id: string) => `/?task=${id}`, conversation: (id: string) => `/?chat=${id}`, research: (id: string) => `/research?q=${id}` } as const;
const failed = (r: { status: number; body: Record<string, unknown> }): string | null =>
  r.status >= 400 ? `Failed: ${typeof r.body.error === "string" ? r.body.error : `HTTP ${r.status}`}.` : null;

/** the control by id, if Jarvis may use it; else the refusal to say */
function usable(d: VoiceDeps, id: string): { c: RawControl } | { refusal: string } {
  const c = d.ui.scan().find((x) => x.id === id);
  if (!c) return { refusal: "Failed: no such control on this screen (call list_controls again)." };
  const why = controlBlocked(c);
  return why === null ? { c } : { refusal: `Refused: this control stays with the person (${why}); tell them where to press it.` };
}

export async function runVoiceTool(tool: string, args: unknown, d: VoiceDeps): Promise<string> {
  const c = VoiceToolCall.safeParse({ tool, args: loose(args ?? {}) });
  if (!c.success) {
    if (!voiceToolNames().includes(tool)) return "Refused: unknown tool.";
    // D-818: which argument and why, so the model can call again right
    const why = c.error.issues.slice(0, 3).map((i) => `${i.path.filter((x) => x !== "args").join(".") || "args"}: ${i.message}`).join("; ");
    return `Refused: bad arguments (${why}).`;
  }
  const call = c.data;
  const chat = (text: string, conversation?: string) => ({ ...(conversation ? { conversation } : {}), text, agent: d.defaults.agent, ...(d.defaults.model ? { model: d.defaults.model } : {}) });
  switch (call.tool) {
    case "open_screen": {
      const base = SCREEN_PATH[call.args.screen];
      await d.go(call.args.project_id && base === "/harness" ? `${base}#profile-${call.args.project_id}` : base);
      return `Opened the ${call.args.screen} screen.`;
    }
    case "open_item": {
      await d.go(ITEM_PATH[call.args.kind](call.args.id));
      return `Opened the ${call.args.kind} ${call.args.id}.`;
    }
    case "where_am_i": {
      const w = d.where();
      const q = new URLSearchParams(w.split("?")[1] ?? "");
      const item = q.get("chat") ? `conversation ${q.get("chat")}` : q.get("task") ? `task ${q.get("task")}` : q.get("q") ? `research ${q.get("q")}` : null;
      return `The screen is ${w}${item ? `; on it: ${item}` : ""}.`;
    }
    case "find_projects": {
      const r = await d.get("/api/folders/found");
      return failed(r) ?? data(r.body);
    }
    case "list_folders": {
      const r = await d.get(call.args.path ? `/api/folders?path=${encodeURIComponent(call.args.path)}` : "/api/folders");
      return failed(r) ?? data(r.body);
    }
    case "add_project": {
      const r = await d.post("/api/repos", { path: call.args.path });
      return failed(r) ?? `Added the project. Its interview comes next (start_project_interview with its id from list_projects).`;
    }
    case "whats_waiting": {
      const r = await d.get("/api/inbox");
      return failed(r) ?? data(r.body);
    }
    case "list_projects": {
      const r = await d.get("/api/repos");
      return failed(r) ?? data(r.body);
    }
    case "task_status": {
      const r = await d.get(call.args.task_id ? `/api/tasks/${call.args.task_id}` : "/api/board");
      return failed(r) ?? data(r.body);
    }
    case "start_conversation": {
      const r = await d.post("/api/conversations", { ...chat(call.args.text), ...(call.args.project_id ? { repo: call.args.project_id } : {}) });
      const id = typeof r.body.id === "string" ? r.body.id : null;
      if (failed(r) || !id) return failed(r) ?? "Failed: no conversation.";
      await d.go(`/?chat=${id}`);
      return `Started conversation ${id}. The harness asks its questions on the screen.`;
    }
    case "start_project_interview": {
      // D-564: the interview of the whole project (D-557); Jarvis starts it, the brief is approved by the person on the screen
      const r = await d.post("/api/conversations", { ...chat(call.args.text), repo: call.args.project_id, purpose: "project" });
      const id = typeof r.body.id === "string" ? r.body.id : null;
      if (failed(r) || !id) return failed(r) ?? "Failed: no conversation.";
      await d.go(`/?chat=${id}`);
      return `Started the project interview ${id}. The harness asks about the project on the screen; the person approves the brief there.`;
    }
    case "send_message": {
      const r = await d.post("/api/conversations", chat(call.args.text, call.args.conversation_id));
      return failed(r) ?? "Sent the answer.";
    }
    case "start_work": {
      const r = await d.post(`/api/conversations/${call.args.conversation_id}/start`, {});
      return failed(r) ?? "The work started.";
    }
    case "steer_agent": {
      const r = await d.post(`/api/tasks/${call.args.task_id}/steer`, { text: call.args.text });
      return failed(r) ?? "Passed the instruction to the agent.";
    }
    case "describe_screen":
      return data(d.screenText().replace(/\n{3,}/g, "\n\n").trim());
    case "start_research": {
      // D-584: a question about the world goes to the research engine, never to a code task
      const r = await d.post("/api/research", { question: call.args.question, depth: call.args.depth ?? "standard", goal: "balanced", instructions: call.args.instructions ?? "" });
      const id = typeof r.body.id === "string" ? r.body.id : null;
      if (failed(r) || !id) return failed(r) ?? "Failed: no research.";
      await d.go(`/research?q=${id}`);
      return `Started research ${id}. It takes a few minutes; read it with research_result.`;
    }
    case "research_result": {
      const r = await d.get(`/api/research/${call.args.research_id}/report?format=json`);
      if (r.status === 404) return "The research is not ready yet.";
      return failed(r) ?? data(r.body);
    }
    case "stop_research": {
      const r = await d.post(`/api/research/${call.args.research_id}/stop`, {});
      return failed(r) ?? "Stopped the research.";
    }
    case "list_models": {
      const r = await d.get("/api/connections");
      return failed(r) ?? data(r.body);
    }
    case "set_defaults": {
      const b = { ...(call.args.agent ? { defaultAgent: call.args.agent } : {}), ...(call.args.model ? { defaultModel: call.args.model } : {}), ...(call.args.task_mode ? { taskMode: call.args.task_mode } : {}) };
      const r = await d.put("/api/preferences", b);
      return failed(r) ?? "Changed the defaults.";
    }
    case "list_controls": {
      // D-818: the screen's own controls first, then the sidebar's
      const all = d.ui.scan();
      const ordered = [...all.filter((x) => x.inMain === true), ...all.filter((x) => x.inMain !== true)];
      return data(ordered.map(controlView).filter((v) => v !== null), CONTROLS_MAX);
    }
    case "write_prompt": {
      const id = promptField(d.ui.scan());
      if (!id) return "Failed: no prompt field on this screen; open the screen with the task box or the conversation first.";
      return (await d.ui.type(id, call.args.text, "replace")) ? `Wrote the prompt into ${id}; not sent. Read it back and press the send button when the person says so.` : "Failed: could not write into the prompt field.";
    }
    case "type_text": {
      const u = usable(d, call.args.control);
      if ("refusal" in u) return u.refusal;
      return (await d.ui.type(u.c.id, call.args.text, call.args.mode ?? "replace")) ? `Typed into ${u.c.id}.` : "Failed: that control does not take text.";
    }
    case "press": {
      const u = usable(d, call.args.control);
      if ("refusal" in u) return u.refusal;
      return d.ui.press(u.c.id) ? `Pressed ${u.c.id} (${u.c.label.slice(0, 60)}).` : "Failed: could not press it.";
    }
    case "choose": {
      const u = usable(d, call.args.control);
      if ("refusal" in u) return u.refusal;
      if (u.c.tag !== "select" || !(u.c.options ?? []).includes(call.args.option)) return "Failed: no such option in that list.";
      return (await d.ui.choose(u.c.id, call.args.option)) ? `Chose ${call.args.option}.` : "Failed: could not choose it.";
    }
  }
}
