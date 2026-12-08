import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hostedProfileName } from "@mandat/contract";
import { claimNext } from "./coordination.js";
import { hostedAccountFor } from "./hosted-logins.js";
import { pgliteDb } from "./pglite-db.test-helper.js";

// D-1074: a task of <cli>@<name> whose team signed that subscription in on the hosted server runs on the worker whose
// storage holds the login — without a connected computer. The task names the account as people typed it; the run uses
// the account's own profile (named from its id), never a profile of another team with the same name.
const A = "c7000000-0000-4000-8000-00000000000a";
const B = "c7000000-0000-4000-8000-00000000000b";
const REPO_A = "c7000000-0000-4000-8000-0000000000a1";
const REPO_B = "c7000000-0000-4000-8000-0000000000b1";
const W1 = "w_vps-1-test";
const W2 = "w_vps-2-test";
let db: Awaited<ReturnType<typeof pgliteDb>>;
let accA = "";

beforeAll(async () => {
  db = await pgliteDb();
  await db.query("insert into public.orgs (id, name) values ($1, 'a'), ($2, 'b')", [A, B]);
  await db.query("insert into public.repos (id, org_id, provider, full_name, remote_url) values ($1, $2, 'local', 'local/a', 'file:///tmp/a.git'), ($3, $4, 'local', 'local/b', 'file:///tmp/b.git')", [REPO_A, A, REPO_B, B]);
  await db.query("insert into private.workers (id, host, storage, version, capacity) values ($1, 'vps-1', 'vps-1', '0.1.0', 2), ($2, 'vps-2', 'vps-2', '0.1.0', 2)", [W1, W2]);
  accA = (await db.query<{ id: string }>("insert into public.subscription_accounts (org_id, cli, name, state, storage) values ($1, 'claude', 'lichno', 'signed_in', 'vps-1') returning id::text as id", [A])).rows[0]!.id;
  await db.query("insert into public.subscription_accounts (org_id, cli, name, state, storage) values ($1, 'claude', 'pending', 'pending', null)", [A]);
});
afterAll(async () => db.end());

describe("a subscription task on the hosted worker (D-1074)", () => {
  it("is claimed by the worker on the login's storage, not by another, and not without the account", async () => {
    await db.query("insert into public.tasks (id, org_id, repo_id, type, agent, text, created_at) values ('t_hr_a', $1, $2, 'bugfix', 'claude@lichno', 'x', now() - interval '2 minutes'), ('t_hr_b', $3, $4, 'bugfix', 'claude@lichno', 'x', now() - interval '1 minute'), ('t_hr_p', $1, $2, 'bugfix', 'claude@pending', 'x', now())", [A, REPO_A, B, REPO_B]);
    expect(await claimNext(db, { worker: W2, storage: "vps-2" }, { runnerGate: true })).toBeNull();
    expect(await claimNext(db, { worker: W1, storage: "vps-1" }, { runnerGate: true })).toBe("t_hr_a");
    // team b has no hosted account and no computer; a pending account runs nowhere
    expect(await claimNext(db, { worker: W1, storage: "vps-1" }, { runnerGate: true })).toBeNull();
  });

  it("the run uses the team's own profile; another team's name, a pending account or another storage → none", async () => {
    expect(await hostedAccountFor(db, { org: A, agent: "claude@lichno", storage: "vps-1" })).toBe(hostedProfileName(accA));
    expect(await hostedAccountFor(db, { org: B, agent: "claude@lichno", storage: "vps-1" })).toBeNull();
    expect(await hostedAccountFor(db, { org: A, agent: "claude@pending", storage: "vps-1" })).toBeNull();
    expect(await hostedAccountFor(db, { org: A, agent: "claude@lichno", storage: "vps-2" })).toBeNull();
    expect(await hostedAccountFor(db, { org: A, agent: "claude", storage: "vps-1" })).toBeNull();
    expect(await hostedAccountFor(db, { org: A, agent: "codex@lichno", storage: "vps-1" })).toBeNull();
  });
});
