import { ProjectBrief } from "@mandat/contract";
import { doneItems, projectRules } from "../presenting";
import type { DoneItem, ProjectRules } from "../presenting";
import { asUser } from "./sql";
import type { Db } from "./sql";

// D-850 (night before NETIT, part C): the project's frame as the stage shows it on the project page — what a person
// approved once and every agent and every check then works by: the approved brief, the approved rules (.mandat.yml), the
// approved agent profile and, as the plan, the profile's definition of done with the checks every task must pass.
// Only approved things; a part not approved yet says so.
export interface ProjectFrame {
  brief: ProjectBrief | null;
  rules: ProjectRules | null;
  profile: { version: number; tests: string | null; denied: string[]; roles: { role: string; model: string | null }[] } | null;
  done: { type: string; items: DoneItem[] }[];
}

const asList = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const asObj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** what is shown of a denied tool rule: the command itself ("bash:git push *" → "git push"), or the path no agent may
 * write ("path:write:.github/**" → ".github/**") */
export function deniedName(tool: string): string {
  return tool.replace(/^bash:/, "").replace(/^path:write:/, "").replace(/\s+\*$/, "").trim();
}

export async function projectFrame(db: Db, uid: string, org: string, repo: string): Promise<ProjectFrame> {
  return (await projectFrames(db, uid, org, [repo])).get(repo) ?? frameOf(undefined, null, undefined);
}

/** D-1090: the frames of these projects in one transaction and three statements (before: one transaction per project) */
export async function projectFrames(db: Db, uid: string, org: string, repos: readonly string[]): Promise<Map<string, ProjectFrame>> {
  const ids = [...new Set(repos)];
  if (ids.length === 0) return new Map();
  return asUser(db, uid, async (sql) => {
    const r = new Map((await sql.query<{ id: string; brief: unknown; ok: boolean }>("select id::text as id, brief, (brief_hash is not null and brief_approved_at is not null) as ok from public.repos where id = any($1::uuid[]) and org_id = $2::uuid", [ids, org])).rows.map((x) => [x.id, x]));
    const yaml = new Map((await sql.query<{ repo: string; policy_yaml: string }>("select distinct on (repo_id) repo_id::text as repo, policy_yaml from public.harness_proposals where repo_id = any($1::uuid[]) and status = 'approved' order by repo_id, created_at desc", [ids])).rows.map((x) => [x.repo, x.policy_yaml]));
    const p = new Map((await sql.query<{ repo: string; version: number; layers: unknown }>("select distinct on (repo_id) repo_id::text as repo, version, layers from public.harness_profiles where org_id = $1::uuid and repo_id = any($2::uuid[]) and status = 'approved' order by repo_id, version desc", [org, ids])).rows.map((x) => [x.repo, x]));
    return new Map(ids.map((id) => [id, frameOf(r.get(id), yaml.get(id) ?? null, p.get(id))]));
  });
}

function frameOf(r: { brief: unknown; ok: boolean } | undefined, yaml: string | null, p: { version: number; layers: unknown } | undefined): ProjectFrame {
  const brief = r?.ok ? ProjectBrief.safeParse(r.brief) : null;
  const layers = asObj(p?.layers);
  const b = asObj(layers.b);
  const tests = asObj(b.commands).test;
  const denied = asList(layers.c).map(asObj).filter((x) => x.decision === "deny" && typeof x.tool === "string").map((x) => deniedName(String(x.tool)));
  const roles = asList(asObj(layers.f).roles).map(asObj).filter((x) => typeof x.role === "string").map((x) => ({ role: String(x.role), model: typeof x.model === "string" ? x.model : null }));
  return {
    brief: brief?.success ? brief.data : null,
    rules: projectRules(yaml),
    profile: p ? { version: p.version, tests: typeof tests === "string" && tests !== "none" ? tests : null, denied: [...new Set(denied)], roles } : null,
    done: doneItems(asObj(layers.g).definition_of_done),
  };
}
