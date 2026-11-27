import { describe, expect, it, vi } from "vitest";
import { copyDiagnostic } from "./desktop-app";
import type { DesktopClient } from "./desktop";

const client = (answer: unknown): DesktopClient => ({ call: vi.fn(() => Promise.resolve(answer)) as unknown as DesktopClient["call"], onCommand: () => () => undefined });

// D-752: "Copy diagnostic report" puts main's anonymous report on the clipboard; the page never builds or sees more.
describe("Copy diagnostic report (D-752)", () => {
  it("the report text → the clipboard → copied", async () => {
    const write = vi.fn(() => Promise.resolve());
    expect(await copyDiagnostic(client({ ok: true, value: { text: '{"format":"harnova-diagnostic/1"}' } }), write)).toBe("copied");
    expect(write).toHaveBeenCalledWith('{"format":"harnova-diagnostic/1"}');
  });
  it("the desktop app failed → failed, nothing written; the clipboard refused → no_clipboard", async () => {
    const write = vi.fn(() => Promise.resolve());
    expect(await copyDiagnostic(client({ ok: false, error: { code: "failed", message: "x" } }), write)).toBe("failed");
    expect(write).not.toHaveBeenCalled();
    expect(await copyDiagnostic(client({ ok: true, value: { text: "{}" } }), () => Promise.reject(new Error("denied")))).toBe("no_clipboard");
  });
});
