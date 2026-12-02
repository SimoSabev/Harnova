begin;
select plan(6);
-- D-827: the person's own Home. Each person reads only their own layout; another member and another org see nothing;
-- only the server writes; the layout is a small JSON object.
insert into auth.users (id, email) values ('10000000-0000-4000-8000-000000000002', 'approver@x.invalid'), ('10000000-0000-4000-8000-000000000003', 'viewer@x.invalid'), ('10000000-0000-4000-8000-000000000009', 'other@x.invalid');
insert into public.orgs (id, name) values ('00000000-0000-4000-8000-000000000001', 'demo'), ('00000000-0000-4000-8000-000000000009', 'other');
insert into public.members (org_id, user_id, role) values ('00000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000002', 'approver'), ('00000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000003', 'viewer'), ('00000000-0000-4000-8000-000000000009', '10000000-0000-4000-8000-000000000009', 'owner');

set local role service_role;
insert into public.home_layouts (user_id, org_id, layout) values ('10000000-0000-4000-8000-000000000003', '00000000-0000-4000-8000-000000000001', '{"v":1,"preset":"focus"}');
select throws_ok($$ insert into public.home_layouts (user_id, org_id, layout) values ('10000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000001', '[1]') $$, '23514', null, 'the layout is an object');
reset role;

set local role authenticated;
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-000000000003","role":"authenticated"}';
select is((select layout->>'preset' from public.home_layouts), 'focus', 'the person reads their own layout');
select throws_ok($$ update public.home_layouts set layout = '{}' $$, '42501', null, 'members cannot write directly');
select throws_ok($$ insert into public.home_layouts (user_id, org_id, layout) values ('10000000-0000-4000-8000-000000000003', '00000000-0000-4000-8000-000000000001', '{}') $$, '42501', null, 'members cannot insert directly');
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-000000000002","role":"authenticated"}';
select is((select count(*)::int from public.home_layouts), 0, 'another member does not see it');
set local request.jwt.claims = '{"sub":"10000000-0000-4000-8000-000000000009","role":"authenticated"}';
select is((select count(*)::int from public.home_layouts), 0, 'another org sees nothing');
select * from finish();
rollback;
