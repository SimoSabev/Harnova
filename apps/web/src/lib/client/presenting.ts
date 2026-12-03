import { useSyncExternalStore } from "react";
import { PRESENTING_ATTR, PRESENTING_EVENT, presentingOn } from "../presenting";

// D-845: whether Harnova is being shown to a room right now. The stage sets data-presenting="1" on <html> and sends
// `harnova:presenting`; this hook follows both (the attribute is the truth, the event only wakes it). On the server and
// before the page runs it is off, so everyday pages render as they always did.
function subscribe(on: () => void): () => void {
  window.addEventListener(PRESENTING_EVENT, on);
  const m = new MutationObserver(on);
  m.observe(document.documentElement, { attributes: true, attributeFilter: [PRESENTING_ATTR] });
  return () => {
    window.removeEventListener(PRESENTING_EVENT, on);
    m.disconnect();
  };
}

export function readPresenting(): boolean {
  return presentingOn(document.documentElement.getAttribute(PRESENTING_ATTR));
}

export function usePresenting(): boolean {
  return useSyncExternalStore(subscribe, readPresenting, () => false);
}
