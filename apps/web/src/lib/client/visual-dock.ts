import type { VisualSpec } from "@mandat/contract";

// D-901: the one visual opened large in the side panel (like an artifact beside the conversation). A tiny store, so a
// card anywhere in the page opens it and the panel mounted once in the shell draws it.
let current: VisualSpec | null = null;
const subs = new Set<() => void>();

export function openVisual(spec: VisualSpec | null): void {
  current = spec;
  for (const f of subs) f();
}
export function subscribeVisual(f: () => void): () => void {
  subs.add(f);
  return () => {
    subs.delete(f);
  };
}
export const visualNow = (): VisualSpec | null => current;
export const noVisual = (): VisualSpec | null => null;
