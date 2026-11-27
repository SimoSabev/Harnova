import type { DesktopClient } from "./desktop";

// D-752: Settings → Local access → "Copy diagnostic report". Main builds the text (the anonymous doctor report, the app
// facts and the local crash log's tail, all scrubbed); the page only moves it to the clipboard.
export type CopyResult = "copied" | "failed" | "no_clipboard";

export async function copyDiagnostic(b: DesktopClient, writeText: (text: string) => Promise<void>): Promise<CopyResult> {
  const r = await b.call("diagnosticReport", {});
  if (!r.ok) return "failed";
  try {
    await writeText(r.value.text);
    return "copied";
  } catch {
    return "no_clipboard";
  }
}
