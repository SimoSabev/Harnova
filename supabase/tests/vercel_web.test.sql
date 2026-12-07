-- D-921, D-922: the online web without a disk of its own (Vercel). A project from its git address is cloned by the
-- worker: the web leaves a request in private.project_adds and reads its answer there (D-921). Better Auth's sign-in
-- limit lives in better_auth."rateLimit", so every copy of the web counts the same attempts (D-922).
begin;
select plan(13);

-- D-921: the requests
select has_table('private', 'project_adds', 'private.project_adds exists');
select ok(not has_table_privilege('authenticated', 'private.project_adds', 'select') and not has_table_privilege('anon', 'private.project_adds', 'select'), 'no user role reads the requests (a sealed token may be in one)');
select ok(has_table_privilege('service_role', 'private.project_adds', 'select') and has_table_privilege('service_role', 'private.project_adds', 'insert') and has_table_privilege('service_role', 'private.project_adds', 'update'), 'the service role (web and worker) writes and reads them');

insert into public.orgs (id, name) values ('e1000000-0000-4000-8000-000000000001', 'A');
select lives_ok($$ insert into private.project_adds (org_id, url) values ('e1000000-0000-4000-8000-000000000001', 'https://github.com/octocat/Hello-World') $$, 'a request: an org and an address');
select is((select state from private.project_adds limit 1), 'pending', 'a request starts pending');
select throws_ok($$ insert into private.project_adds (org_id, url, state) values ('e1000000-0000-4000-8000-000000000001', 'https://github.com/a/b', 'odd') $$, '23514', null, 'only pending, working, done, failed');
select throws_ok($$ insert into private.project_adds (org_id, url, token_ciphertext) values ('e1000000-0000-4000-8000-000000000001', 'https://github.com/a/b', 'x') $$, '23514', null, 'a token is sealed: ciphertext, nonce and kek id together');
select throws_ok($$ update private.project_adds set state = 'done' $$, '23514', null, 'a done request carries its answer');

-- D-922: the sign-in limit
select has_table('better_auth', 'rateLimit', 'better_auth."rateLimit" exists');
set local role mandat_web;
select lives_ok($$ insert into better_auth."rateLimit" (id, key, count, "lastRequest") values ('r1', '203.0.113.7/sign-in/email', 1, 1764950400000) $$, 'the web writes the limit');
select throws_ok($$ insert into better_auth."rateLimit" (id, key, count, "lastRequest") values ('r2', '203.0.113.7/sign-in/email', 1, 1764950400000) $$, '23505', null, 'one row per address and path');
reset role;
select ok(not has_table_privilege('authenticated', 'better_auth."rateLimit"', 'select') and not has_table_privilege('anon', 'better_auth."rateLimit"', 'select'), 'no user role reads the limit');

-- D-923: Better Auth finds its tables through mandat_web's own search_path, not a connection option a pooler may drop
select ok(exists (select 1 from pg_db_role_setting s join pg_roles r on r.oid = s.setrole where r.rolname = 'mandat_web' and s.setdatabase = 0 and 'search_path=better_auth, public, extensions' = any (s.setconfig)), 'mandat_web starts with better_auth first on its search_path');

select * from finish();
rollback;
