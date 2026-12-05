-- D-913: an online profile sets its own code app (TOTP) for the approvals that need a second factor. The web
-- (service_role) only writes through this function; the table itself keeps no grants (D-285).
create or replace function private.online_set_totp(p_user uuid, p_secret text) returns void
  language sql volatile security definer set search_path = '' as $$
  insert into private.dev_totp (user_id, secret_b32) values (p_user, p_secret)
  on conflict (user_id) do update set secret_b32 = excluded.secret_b32, created_at = now()
$$;
revoke execute on function private.online_set_totp(uuid, text) from public, anon, authenticated;
grant execute on function private.online_set_totp(uuid, text) to service_role;
