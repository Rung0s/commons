-- COMMONS 0008: watch parties. Someone announces a match or a movie on Cinema or TV, others tap "I'm in".
-- A poll reserves nothing. When enough people are in, the creator books it; everyone who is in joins the booking.
create table watch_polls (
  id uuid primary key default gen_random_uuid(),
  creator_id uuid not null references profiles(id),
  resource_id uuid not null references resources(id),
  kind text not null check (kind in ('match', 'movie')),
  title text not null check (length(title) between 2 and 80),
  start_at timestamptz not null,
  end_at timestamptz not null,
  status text not null default 'open' check (status in ('open', 'booked', 'cancelled')),
  booking_id uuid references bookings(id) on delete set null,
  join_token text not null unique default encode(gen_random_bytes(9), 'hex'),
  created_at timestamptz not null default now(),
  check (end_at > start_at)
);
create index watch_polls_open_idx on watch_polls(status, start_at);
create table watch_poll_votes (
  poll_id uuid not null references watch_polls(id) on delete cascade,
  profile_id uuid not null references profiles(id),
  joined_at timestamptz not null default now(),
  primary key (poll_id, profile_id)
);
alter table watch_polls enable row level security;
alter table watch_poll_votes enable row level security;

create function create_watch_poll(p_user uuid, p_resource uuid, p_kind text, p_title text, p_start timestamptz, p_end timestamptz)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare now_ timestamptz := app_now(); res resources; pol booking_policies; id_ uuid; restr restrictions;
begin
  perform require_resident(p_user);
  restr := active_restriction(p_user, now_);
  if restr.id is not null then perform app_fail('ACCOUNT_RESTRICTED', restr.ends_at::text); end if;
  select * into res from resources where id = p_resource;
  if not found or not res.bookable or res.status <> 'active' or res.category <> 'entertainment' then
    perform app_fail('RESOURCE_UNAVAILABLE', 'watch parties are for Cinema and TV');
  end if;
  pol := policy_for(res.category, now_);
  perform validate_slot(res, p_start, p_end, now_, 'standard', pol);
  if (select count(*) from watch_polls where creator_id = p_user and status = 'open' and end_at > now_) >= 3 then
    perform app_fail('RATE_LIMITED');
  end if;
  insert into watch_polls (creator_id, resource_id, kind, title, start_at, end_at)
  values (p_user, p_resource, p_kind, trim(p_title), p_start, p_end) returning id into id_;
  insert into watch_poll_votes (poll_id, profile_id) values (id_, p_user);
  return id_;
end $$;

-- "I'm in". If the party is already booked this also joins the booking.
create function join_watch_poll(p_user uuid, p_token text) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare w watch_polls; rname text; me text;
begin
  perform require_resident(p_user);
  select * into w from watch_polls where join_token = p_token;
  if not found then perform app_fail('NOT_FOUND'); end if;
  if w.status = 'cancelled' or w.end_at <= app_now() then perform app_fail('INVALID_STATE', w.status); end if;
  if w.status = 'booked' and w.booking_id is not null then
    perform join_by_link(p_user, (select join_token from bookings where id = w.booking_id));
  end if;
  insert into watch_poll_votes (poll_id, profile_id) values (w.id, p_user) on conflict do nothing;
  if found and p_user <> w.creator_id then
    select name into rname from resources where id = w.resource_id;
    select display_name into me from profiles where id = p_user;
    perform notify(w.creator_id, 'watch_in', coalesce(me, 'Someone') || ' is in: ' || w.title, rname,
      'wp:' || w.id || ':' || p_user, '/', false);
  end if;
  return w.id;
end $$;

create function leave_watch_poll(p_user uuid, p_poll uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare w watch_polls;
begin
  select * into w from watch_polls where id = p_poll;
  if not found then perform app_fail('NOT_FOUND'); end if;
  if w.creator_id = p_user then perform app_fail('INVALID_STATE', 'creator cancels instead'); end if;
  if w.status <> 'open' then perform app_fail('INVALID_STATE', w.status); end if;
  delete from watch_poll_votes where poll_id = p_poll and profile_id = p_user;
end $$;

create function cancel_watch_poll(p_user uuid, p_poll uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare w watch_polls; v record;
begin
  select * into w from watch_polls where id = p_poll for update;
  if not found or w.creator_id <> p_user then perform app_fail('NOT_AUTHORIZED'); end if;
  if w.status <> 'open' then perform app_fail('INVALID_STATE', w.status); end if;
  update watch_polls set status = 'cancelled' where id = p_poll;
  for v in select profile_id from watch_poll_votes where poll_id = p_poll and profile_id <> p_user loop
    perform notify(v.profile_id, 'watch_cancelled', 'Cancelled: ' || w.title, 'The watch party will not happen.', 'wpc:' || p_poll || ':' || v.profile_id, '/', false);
  end loop;
end $$;

-- the creator turns the poll into a real booking (same rules as any booking); everyone who is in joins it
create function book_watch_poll(p_user uuid, p_poll uuid) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare w watch_polls; res resources; n int; bid uuid; tok text; v record;
begin
  select * into w from watch_polls where id = p_poll for update;
  if not found or w.creator_id <> p_user then perform app_fail('NOT_AUTHORIZED'); end if;
  if w.status <> 'open' then perform app_fail('INVALID_STATE', w.status); end if;
  select * into res from resources where id = w.resource_id;
  select count(*) into n from watch_poll_votes where poll_id = p_poll;
  if n < res.min_people then perform app_fail('MIN_PEOPLE', res.min_people::text); end if;
  bid := _create_booking_core(p_user, w.resource_id, w.start_at, w.end_at, least(n, res.capacity), 'poll:' || p_poll, 'standard', null);
  select join_token into tok from bookings where id = bid;
  for v in select profile_id from watch_poll_votes where poll_id = p_poll and profile_id <> p_user loop
    begin
      perform join_by_link(v.profile_id, tok);
      perform notify(v.profile_id, 'watch_booked', 'Booked: ' || w.title, res.name || ', you are on the list', 'wpb:' || p_poll || ':' || v.profile_id, '/bookings/' || bid, false);
    exception when sqlstate 'P0001' then
      perform notify(v.profile_id, 'watch_booked', 'Booked, but you could not be added: ' || w.title, 'You have another booking at that time or the room is full.', 'wpb:' || p_poll || ':' || v.profile_id, '/', false);
    end;
  end loop;
  update watch_polls set status = 'booked', booking_id = bid where id = p_poll;
  return bid;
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
