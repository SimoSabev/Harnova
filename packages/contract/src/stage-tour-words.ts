// D-820: a voice reads the digits 1 and 2 in one gender ("две скрити теста"); they are written as words, by the noun.
// Shared by the tour (stage-tour.ts) and the proof's lines (stage-proof.ts).
const WORDS: Record<"m" | "f", readonly [string, string]> = { m: ["един", "два"], f: ["една", "две"] };
export const spokenNumber = (n: number, g: "m" | "f"): string => (n === 1 ? WORDS[g][0] : n === 2 ? WORDS[g][1] : String(n));
/** "една точка" / "9 точки" */
export const counted = (n: number, g: "m" | "f", one: string, many: string): string => `${spokenNumber(n, g)} ${n === 1 ? one : many}`;
