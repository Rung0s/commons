-- Local/test only: stubs for the parts of Supabase the migrations reference.
-- Do NOT run on a Supabase project (it already provides all of this).
create schema if not exists auth;
create or replace function auth.uid() returns uuid language sql stable as $$ select null::uuid $$;
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin bypassrls; end if;
end $$;

grant usage on schema auth to anon, authenticated, service_role; -- hosted Supabase grants this already
grant execute on function auth.uid() to anon, authenticated, service_role;
