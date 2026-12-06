-- D-920: the online web (Better Auth profiles). Every profile gets its own org on sign-up (private.online_provision),
-- so the RLS that already scopes every org table (teams_rls.test.sql) is also what keeps two profiles apart. Here:
-- the tenant key holds for EVERY public table (a new table with neither org_id nor user_id fails), sign-up makes one
-- personal org, a second profile sees nothing of the first, and Better Auth's own tables are out of reach.
begin;
select plan(14);

-- 1. every public table is scoped: org_id, user_id, or the org itself — a new unscoped table fails here, whatever its name
select is(
  (select array_agg(c.relname::text order by c.relname) from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r' and c.relname <> 'orgs'
      and not exists (select 1 from pg_attribute a where a.attrelid = c.oid and a.attname in ('org_id', 'user_id') and not a.attisdropped)
      and not exists (select 1 from pg_depend d where d.objid = c.oid and d.deptype = 'e')),
  null, 'every public table has org_id or user_id (the tenant key)');
-- 2. and every one of them is under forced RLS
select is(
  (select array_agg(c.relname::text order by c.relname) from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r' and not (c.relrowsecurity and c.relforcerowsecurity)
      and not exists (select 1 from pg_depend d where d.objid = c.oid and d.deptype = 'e')),
  null, 'every public table has RLS enabled and forced');

-- 3–4. Better Auth's tables exist and no user role can touch them (only the web server's own connection does)
select has_table('better_auth', 'user', 'better_auth.user exists');
select ok(not has_schema_privilege('authenticated', 'better_auth', 'usage') and not has_schema_privilege('anon', 'better_auth', 'usage'), 'better_auth: no usage for anon or authenticated');

-- 5–9. sign-up provisions: auth.users row, one personal org, owner membership, the two default channels; idempotent
select private.online_provision('c1000000-0000-4000-8000-000000000001', 'ana@online.invalid', 'Ана');
select private.online_provision('c1000000-0000-4000-8000-000000000002', 'boris@online.invalid', 'Борис');
select is((select email from auth.users where id = 'c1000000-0000-4000-8000-000000000001'), 'ana@online.invalid', 'provision: the auth.users row has the same id as the profile');
select is((select count(*)::int from public.members where user_id = 'c1000000-0000-4000-8000-000000000001' and role_id = 'builtin:owner'), 1, 'provision: owner of exactly one org');
select is((select count(*)::int from public.model_channels m join public.members x on x.org_id = m.org_id where x.user_id = 'c1000000-0000-4000-8000-000000000001'), 2, 'provision: the org gets the anthropic and openai channels');
select is(private.online_provision('c1000000-0000-4000-8000-000000000001', 'ana@online.invalid', 'Ана'),
  (select org_id from public.members where user_id = 'c1000000-0000-4000-8000-000000000001'), 'provision twice: the same org, no second one');
select is((select count(*)::int from public.orgs o join public.members x on x.org_id = o.id where x.user_id::text like 'c1000000%'), 2, 'two profiles, two orgs');

-- data of Ana: a project and a task in her org
insert into public.repos (id, org_id, provider, full_name, remote_url)
  select 'c2000000-0000-4000-8000-000000000001', org_id, 'github', 'ana/shop', 'https://github.com/ana/shop.git' from public.members where user_id = 'c1000000-0000-4000-8000-000000000001';
insert into public.task_types (org_id, repo_id, name, risk_class)
  select org_id, 'c2000000-0000-4000-8000-000000000001', 'bugfix', 'low' from public.members where user_id = 'c1000000-0000-4000-8000-000000000001';
insert into public.tasks (id, org_id, repo_id, type, agent, text)
  select 't_online_ana', org_id, 'c2000000-0000-4000-8000-000000000001', 'bugfix', 'claude', 'Ana''s task' from public.members where user_id = 'c1000000-0000-4000-8000-000000000001';

-- 10–14. as Boris: nothing of Ana, in any table; as Ana: her own
set local role authenticated;
set local request.jwt.claims = '{"sub":"c1000000-0000-4000-8000-000000000002","role":"authenticated"}';
select is((select count(*)::int from public.orgs), 1, 'Boris sees one org: his own');
select is((select count(*)::int from public.repos where full_name = 'ana/shop'), 0, 'Boris: not Ana''s project');
select is((select count(*)::int from public.tasks where id = 't_online_ana'), 0, 'Boris: not Ana''s task');
select is((select count(*)::int from public.model_channels), 2, 'Boris: only his own two channels');
set local request.jwt.claims = '{"sub":"c1000000-0000-4000-8000-000000000001","role":"authenticated"}';
select is((select count(*)::int from public.tasks where id = 't_online_ana'), 1, 'Ana sees her own task');

select * from finish();
rollback;
