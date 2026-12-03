// D-869: the audio of the stage's lines (base64 mp3 from /api/voice/say), kept for the tab. The greeting is made at Arm,
// minutes before the clap, so the first words after it are in the same voice as the rest and come at once; a second
// rehearsal asks the voice for nothing again. A line that could not be made is never kept. Pure but for the fetch it is given.

export interface LineCache {
  get(line: string): Promise<string | null>;
  /** makes the lines one after another (never a burst on a slow link); how many were made before the first failure */
  warm(lines: readonly string[]): Promise<number>;
  has(line: string): boolean;
}

export function lineCache(fetchAudio: (line: string) => Promise<string | null>, max = 80): LineCache {
  const kept = new Map<string, Promise<string | null>>();
  const done = new Set<string>();
  const get = (line: string): Promise<string | null> => {
    const have = kept.get(line);
    if (have) return have;
    const p = fetchAudio(line).catch(() => null).then((a) => {
      if (a) done.add(line);
      else if (kept.get(line) === p) kept.delete(line);
      return a;
    });
    kept.set(line, p);
    while (kept.size > max) {
      const oldest = kept.keys().next().value;
      if (oldest === undefined) break;
      kept.delete(oldest);
      done.delete(oldest);
    }
    return p;
  };
  return {
    get,
    warm: async (lines) => {
      let n = 0;
      for (const l of lines) {
        if (!(await get(l))) break;
        n += 1;
      }
      return n;
    },
    has: (line) => done.has(line),
  };
}
