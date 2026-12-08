import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { VISUAL_FENCE } from "@mandat/contract";
import type { VisualSpec } from "@mandat/contract";
import { translator } from "../i18n/t";
import type { RunArtifacts } from "../lib/run-artifacts";
import { ArtifactGrid, ModelText, RunDots, RunFlow, RunNow, VisualCard, svgFrameDoc } from "./artifacts";

const t = translator("en");
const html = (el: Parameters<typeof renderToStaticMarkup>[0]): string => renderToStaticMarkup(el);

const run: RunArtifacts = {
  flow: [
    { id: "interview", state: "skip" },
    { id: "spec", state: "done", note: "your words" },
    { id: "oracle", state: "skip" },
    { id: "sandbox", state: "now", note: "4 steps" },
    { id: "recheck", state: "next" },
    { id: "verdict", state: "next" },
    { id: "ledger", state: "next" },
  ],
  now: "sandbox",
  next: "recheck",
  artifacts: [{ id: "cost", step: "sandbox", spec: { kind: "metrics", title: "Cost and tokens", items: [{ label: "Spent", value: "$0.05" }] } }],
};

describe("RunFlow and RunNow (D-900): what is being done now and what comes", () => {
  it("names the step in progress and the next one, and marks it as the current step", () => {
    const h = html(createElement(RunFlow, { run, t }));
    expect(h).toContain("Now: Sandbox");
    expect(h).toContain("Next: Recheck");
    expect(h).toContain('aria-current="step"');
    for (const w of ["Interview", "Spec", "Hidden tests", "Sandbox", "Recheck", "Verdict", "Ledger"]) expect(h).toContain(w);
    expect(h).toContain("not in this run");
  });

  it("a finished run says so; a stopped run names where", () => {
    const done = { ...run, now: null, next: null, flow: run.flow.map((s) => ({ ...s, state: s.state === "skip" ? s.state : ("done" as const) })) };
    expect(html(createElement(RunNow, { run: done, t }))).toContain("Done: every step is behind it");
    const stopped = { ...run, now: null, next: null, flow: run.flow.map((s) => (s.id === "sandbox" ? { ...s, state: "fail" as const } : s)) };
    expect(html(createElement(RunNow, { run: stopped, t }))).toContain("Stopped at: Sandbox");
  });

  it("the board's dots: seven, the current one named for a screen reader", () => {
    const h = html(createElement(RunDots, { run, t }));
    expect(h.match(/data-dot=/g)?.length).toBe(7);
    expect(h).toContain("Now: Sandbox");
  });

  it("the grid draws every artifact once", () => {
    const h = html(createElement(ArtifactGrid, { artifacts: run.artifacts, t }));
    expect(h).toContain("Cost and tokens");
    expect(h).toContain("$0.05");
  });
});

describe("VisualCard (D-900): every kind with the app's own parts", () => {
  it("bars show value of max", () => {
    const h = html(createElement(VisualCard, { spec: { kind: "bars", title: "Tests", bars: [{ label: "Hidden tests", value: 3, max: 4, tone: "warn" }] }, t }));
    expect(h).toContain("Hidden tests");
    expect(h).toContain("3/4");
    expect(h).toContain("width:75%");
  });

  it("a timeline is one svg with a bar per span, its label in a title", () => {
    const spec: VisualSpec = { kind: "timeline", title: "Agent", spans: [{ lane: "Read", label: "src/a.ts", start_s: 0, end_s: 2 }, { lane: "Edit", label: "src/a.ts", start_s: 2, end_s: 5, tone: "info" }] };
    const h = html(createElement(VisualCard, { spec, t }));
    expect(h.match(/<rect /g)?.length).toBe(2);
    expect(h).toContain("<title>Edit · src/a.ts · 3 s</title>");
  });

  it("a grid's cells carry their tone and note", () => {
    const h = html(createElement(VisualCard, { spec: { kind: "grid", title: "Map", cells: [{ label: "D1", tone: "ok", note: "passed" }, { label: "D11", tone: "warn" }] }, t }));
    expect(h).toContain("D1");
    expect(h).toContain("passed");
    expect(h).toContain("border-warn");
  });

  it("an svg is drawn only inside a sandboxed iframe with no scripts and no network", () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><script>alert(1)</script><circle cx="5" cy="5" r="4"/></svg>';
    const h = html(createElement(VisualCard, { spec: { kind: "svg", title: "Sketch", svg }, t }));
    expect(h).toContain('sandbox=""');
    expect(h).not.toContain("<circle");
    expect(h).not.toContain("<script");
    const doc = svgFrameDoc(svg);
    expect(doc).toContain("default-src 'none'");
    // inside the frame the drawing is an image (an svg image runs no script and fetches nothing)
    expect(doc).toContain('<img alt="" src="data:image/svg+xml;charset=utf-8,');
    expect(doc).not.toContain("<script");
  });
});

describe("ModelText (D-900): a model draws by sending data", () => {
  const fence = (body: string): string => "```" + VISUAL_FENCE + "\n" + body + "\n```";
  it("draws a valid fence with the app's parts, between the text", () => {
    const h = html(createElement(ModelText, { src: `Here is the cost.\n${fence('{"kind":"metrics","title":"Cost","items":[{"label":"Tokens","value":"1 200"}]}')}\nThat is all.`, t }));
    expect(h).toContain("Here is the cost.");
    expect(h).toContain("1 200");
    expect(h).toContain("That is all.");
    expect(h).toContain("Drawn from the model&#x27;s data");
  });
  it("says so when a fence cannot be drawn, and draws nothing of it", () => {
    const h = html(createElement(ModelText, { src: fence('{"kind":"video","title":"x","html":"<b>x</b>"}'), t }));
    expect(h).toContain("A visual the model sent could not be drawn");
    expect(h).not.toContain("<b>x</b>");
  });
});

// D-1053: a card lands while it arrives live; on a finished task nothing arrives, so nothing fades in.
describe("ArtifactGrid on a finished task (D-1053)", () => {
  it("still: the cards do not animate in", () => {
    expect(html(createElement(ArtifactGrid, { artifacts: run.artifacts, t }))).toMatch(/class="land /);
    expect(html(createElement(ArtifactGrid, { artifacts: run.artifacts, t, still: true }))).not.toMatch(/\bland\b/);
  });
});
