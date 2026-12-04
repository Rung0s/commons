-- COMMONS 0005: lock down. Only the server (service role / table owner) may execute
-- engine functions or read engine views. Re-run this statement block after adding functions.
alter default privileges revoke execute on functions from public;
revoke execute on all functions in schema public from public;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on all functions in schema public from anon, authenticated;
    revoke all on booking_overview, resource_leaf_map from anon, authenticated;
    grant execute on function public.app_uid() to anon, authenticated; -- used by RLS policies
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant usage on schema public to service_role;
    grant all on all tables in schema public to service_role;
    grant execute on all functions in schema public to service_role;
  end if;
end $$;
