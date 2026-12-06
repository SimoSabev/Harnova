import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { cleanGit } from "@mandat/export";
import type { RepoFacts } from "@mandat/memory";

// Round 2: what a project's main has — its files and its package scripts — read from Mandat's mirror on this computer
// (file://), so project memories can be checked against it. Any other remote, or a mirror that cannot be read: null.
const MAX_FILES = 50_000;

/**
 * ML2: `ref` may be a commit (the task's base: a lesson is anchored where it was learned); `blobs` keeps each file's
 * blob id, so a later change to a file a lesson names can be seen.
 */
export async function repoFacts(remoteUrl: string, ref = "refs/heads/main"): Promise<(RepoFacts & { blobs: Map<string, string> }) | null> {
  if (!remoteUrl.startsWith("file://")) return null;
  const mirror = remoteUrl.slice("file://".length);
  const tmp = mkdtempSync(path.join(os.tmpdir(), "mandat-facts-"));
  try {
    const git = cleanGit({ tmpHome: tmp });
    if (!/^(?:refs\/heads\/[\w./-]+|[0-9a-f]{40})$/.test(ref)) return null;
    const ls = await git.run(["ls-tree", "-r", "-z", ref], { cwd: mirror }).catch(() => null);
    if (!ls || ls.code !== 0) return null;
    const blobs = new Map<string, string>();
    for (const row of ls.stdout.toString("utf8").split("\0").filter(Boolean).slice(0, MAX_FILES)) {
      const tab = row.indexOf("\t");
      const meta = row.slice(0, tab).split(" ");
      if (tab > 0 && meta[1] === "blob" && meta[2]) blobs.set(row.slice(tab + 1), meta[2]);
    }
    const files = new Set(blobs.keys());
    let scripts: Record<string, string> | null = null;
    if (files.has("package.json")) {
      const pj = await git.run(["show", `${ref}:package.json`], { cwd: mirror }).catch(() => null); // T3-7: sha or refs/heads/…, checked by the regex above
      try {
        const s: unknown = pj && pj.code === 0 ? (JSON.parse(pj.stdout.toString("utf8")) as { scripts?: unknown }).scripts : undefined;
        scripts = s !== null && typeof s === "object" ? Object.fromEntries(Object.entries(s).filter((e): e is [string, string] => typeof e[1] === "string")) : {};
      } catch {
        scripts = null; // an unreadable package.json: scripts are not checked
      }
    }
    return { files, scripts, blobs };
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}
