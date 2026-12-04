-- COMMONS 0009: dorm plans. "I want to do X, who is in?" Not tied to a room, no booking.
-- Everyone gets an in-app notification; email goes only to residents who allow it, at most one plan email
-- per person per 12 hours, and one person can post at most 2 plans a day.
alter table profiles add column notify_plans boolean not null default true;

create table plans (
  id uuid primary key default gen_random_uuid(),
  creator_id uuid not null references profiles(id),
  title text not null check (length(title) between 2 and 80),
  details text not null default '' check (length(details) <= 500),
  place text not null default '' check (length(place) <= 80),
  starts_at timestamptz,
  status text not null default 'active' check (status in ('active', 'cancelled')),
  join_token text not null unique default encode(gen_random_bytes(9), 'hex'),
  created_at timestamptz not null default now()
);
create index plans_active_idx on plans(status, starts_at);
create table plan_joins (
  plan_id uuid not null references plans(id) on delete cascade,
  profile_id uuid not null references profiles(id),
  joined_at timestamptz not null default now(),
  primary key (plan_id, profile_id)
);
alter table plans enable row level security;
alter table plan_joins enable row level security;

create function create_plan(p_user uuid, p_title text, p_details text, p_place text, p_start timestamptz)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare now_ timestamptz := app_now(); id_ uuid; me text; r record; when_txt text; body_ text;
begin
  perform require_resident(p_user);
  if active_restriction(p_user, now_) is not null then perform app_fail('ACCOUNT_RESTRICTED'); end if;
  if p_start is not null and p_start < now_ - interval '1 hour' then perform app_fail('PAST_START'); end if;
  if (select count(*) from plans where creator_id = p_user and created_at > now() - interval '1 day') >= 2 then perform app_fail('RATE_LIMITED'); end if;
  insert into plans (creator_id, title, details, place, starts_at)
  values (p_user, trim(p_title), coalesce(trim(p_details), ''), coalesce(trim(p_place), ''), p_start) returning id into id_;
  insert into plan_joins (plan_id, profile_id) values (id_, p_user);

  select display_name into me from profiles where id = p_user;
  when_txt := case when p_start is null then '' else ' · ' || to_char(p_start at time zone 'Europe/Rome', 'Dy DD Mon HH24:MI') end;
  body_ := p_title || when_txt || case when coalesce(trim(p_place), '') <> '' then ' · ' || trim(p_place) else '' end;
  for r in select p.id, p.notify_plans from profiles p where p.id <> p_user and is_active_resident(p.id) loop
    perform notify(r.id, 'plan_new', coalesce(me, 'Someone') || ' wants to: ' || p_title, body_, 'plan:' || id_ || ':' || r.id, '/#plans', false);
    -- email: opted in, and not more than one plan email per 12 hours
    if r.notify_plans and not exists (select 1 from notification_outbox where profile_id = r.id and kind = 'plan_new' and created_at > now() - interval '12 hours') then
      insert into notification_outbox (profile_id, kind, subject, body, dedupe_key)
      values (r.id, 'plan_new', coalesce(me, 'Someone') || ' wants to: ' || p_title,
              body_ || E'\n\nWould you like to join? Open COMMONS and tap "I am in". You can switch these emails off in your profile.', 'planmail:' || id_ || ':' || r.id)
      on conflict (dedupe_key) do nothing;
    end if;
  end loop;
  return id_;
end $$;

create function join_plan(p_user uuid, p_token text) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare w plans; me text;
begin
  perform require_resident(p_user);
  select * into w from plans where join_token = p_token;
  if not found then perform app_fail('NOT_FOUND'); end if;
  if w.status <> 'active' or (w.starts_at is not null and w.starts_at < app_now() - interval '2 hours') then perform app_fail('INVALID_STATE', w.status); end if;
  insert into plan_joins (plan_id, profile_id) values (w.id, p_user) on conflict do nothing;
  if found and p_user <> w.creator_id then
    select display_name into me from profiles where id = p_user;
    perform notify(w.creator_id, 'plan_in', coalesce(me, 'Someone') || ' is in: ' || w.title, '', 'planin:' || w.id || ':' || p_user, '/#plans', false);
  end if;
  return w.id;
end $$;

create function leave_plan(p_user uuid, p_plan uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare w plans;
begin
  select * into w from plans where id = p_plan;
  if not found then perform app_fail('NOT_FOUND'); end if;
  if w.creator_id = p_user then perform app_fail('INVALID_STATE', 'creator cancels instead'); end if;
  delete from plan_joins where plan_id = p_plan and profile_id = p_user;
end $$;

create function cancel_plan(p_user uuid, p_plan uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare w plans; v record;
begin
  select * into w from plans where id = p_plan for update;
  if not found or w.creator_id <> p_user then perform app_fail('NOT_AUTHORIZED'); end if;
  if w.status <> 'active' then perform app_fail('INVALID_STATE', w.status); end if;
  update plans set status = 'cancelled' where id = p_plan;
  for v in select profile_id from plan_joins where plan_id = p_plan and profile_id <> p_user loop
    perform notify(v.profile_id, 'plan_cancelled', 'Cancelled: ' || w.title, '', 'plancx:' || p_plan || ':' || v.profile_id, '/#plans', false);
  end loop;
end $$;

revoke execute on all functions in schema public from public;
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on all functions in schema public from anon, authenticated;
    if to_regprocedure('public.app_uid()') is not null then grant execute on function public.app_uid() to anon, authenticated; end if;
  end if;
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant execute on all functions in schema public to service_role;
  end if;
end $$;
