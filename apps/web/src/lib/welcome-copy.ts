import type { Key } from "../i18n/t";

/** D-1075: the wizard's lines for this site — on the computer, online through a computer, or Claude signed in here */
export function welcomeCopy(online: boolean, hosted: readonly string[] = []): { intro: Key; tour: Key; pick: Key; connect: Key; claudeHint: Key } {
  if (online && hosted.includes("claude")) {
    return { intro: "welcome.introHosted", tour: "welcome.tour.keysHosted", pick: "welcome.pick.hintHosted", connect: "welcome.connect.hintHosted", claudeHint: "conn.p.claude-sub.hintHosted" };
  }
  if (online) return { intro: "welcome.introOnline", tour: "welcome.tour.keysOnline", pick: "welcome.pick.hintOnline", connect: "welcome.connect.hintOnline", claudeHint: "conn.p.claude-sub.hint" };
  return { intro: "welcome.intro", tour: "welcome.tour.keys", pick: "welcome.pick.hint", connect: "welcome.connect.hint", claudeHint: "conn.p.claude-sub.hint" };
}
