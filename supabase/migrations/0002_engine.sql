-- COMMONS 0002: reservation engine.
-- Conventions
--  * Every function takes the acting user id explicitly and is executable by the
--    server (service) role only; the app resolves the user from the verified session.
--  * Errors are raised as  RAISE EXCEPTION '<CODE>'  (SQLSTATE P0001); DETAIL carries context.
--  * Time: app_now() is the single server clock. Intervals are half-open [start,end).
--  * Local service day = Europe/Rome. 24:00 == next local midnight.

-- ------------------------------------------------------------------ helpers
create function app_now() returns timestamptz language sql volatile as $$
  -- app.test_now exists ONLY so automated tests can move the clock. Functions are
  -- not exposed to clients, so no client can set it. Unset in production.
  select coalesce(nullif(current_setting('app.test_now', true), '')::timestamptz, clock_timestamp())
$$;

create function app_fail(p_code text, p_detail text default null) returns void
language plpgsql as $$
begin
  raise exception '%', p_code using errcode = 'P0001', detail = coalesce(p_detail, '');
end $$;

-- local calendar helpers (Europe/Rome)
create function local_date(p_ts timestamptz) returns date language sql stable as $$
  select (p_ts at time zone 'Europe/Rome')::date $$;

create function local_ts(p_date date, p_mins int) returns timestamptz language sql stable as $$
  select ((p_date::timestamp + make_interval(mins => p_mins)) at time zone 'Europe/Rome') $$;

create function minutes_between(p_a timestamptz, p_b timestamptz) returns numeric language sql immutable as $$
  select extract(epoch from (p_b - p_a)) / 60.0 $$;

-- advisory locks, always acquired in sorted key order (deadlock avoidance)
create function app_lock(p_keys text[]) returns void language plpgsql as $$
declare k text;
begin
  for k in select q.x from (select distinct x from unnest(p_keys) x) q order by q.x collate "C" loop
    perform pg_advisory_xact_lock(hashtextextended(k, 0));
  end loop;
end $$;

-- leaves of a resource subtree (itself when it has no children)
create function resource_leaves(p_resource uuid) returns setof uuid language sql stable as $$
  with recursive d(id) as (
    select id from resources where id = p_resource
    union all
    select c.id from resources c join d on c.parent_id = d.id
  )
  select d.id from d where not exists (select 1 from resources x where x.parent_id = d.id)
$$;

create view resource_leaf_map as
  with recursive d(root_id, id) as (
    select id, id from resources
    union all
    select d.root_id, c.id from resources c join d on c.parent_id = d.id
  )
  select d.root_id as resource_id, d.id as leaf_id
  from d where not exists (select 1 from resources x where x.parent_id = d.id);

create function has_role(p_user uuid, p_role text) returns boolean language sql stable as $$
  select exists (select 1 from role_assignments where profile_id = p_user and role = p_role)
$$;

create function is_staff(p_user uuid) returns boolean language sql stable as $$
  select exists (select 1 from role_assignments where profile_id = p_user and role in ('admin', 'moderator'))
$$;

create function is_active_resident(p_user uuid) returns boolean language sql stable as $$
  select exists (
    select 1 from profiles p
    join resident_memberships m on m.email = p.email and m.active
    join allowed_email_domains d on d.domain = split_part(p.email, '@', 2)
    where p.id = p_user)
$$;

create function require_resident(p_user uuid) returns void language plpgsql stable as $$
begin
  if not is_active_resident(p_user) then perform app_fail('NOT_A_RESIDENT'); end if;
end $$;

create function active_restriction(p_user uuid, p_at timestamptz) returns restrictions
language sql stable as $$
  select r.* from restrictions r
  where r.profile_id = p_user and r.kind = 'booking_ban' and r.status = 'active'
    and r.starts_at <= p_at and r.ends_at > p_at
  order by r.ends_at desc limit 1
$$;

create function audit(p_actor uuid, p_action text, p_type text, p_id text, p_reason text, p_data jsonb default '{}')
returns void language sql as $$
  insert into audit_log (actor_id, action, target_type, target_id, reason, data)
  values (p_actor, p_action, p_type, p_id, p_reason, coalesce(p_data, '{}'::jsonb))
$$;

create function notify(p_profile uuid, p_kind text, p_title text, p_body text, p_dedupe text,
                       p_link text default null, p_email boolean default true)
returns void language plpgsql as $$
begin
  insert into notifications (profile_id, kind, title, body, link, dedupe_key)
  values (p_profile, p_kind, p_title, p_body, p_link, p_dedupe)
  on conflict (dedupe_key) do nothing;
  if p_email and exists (select 1 from profiles where id = p_profile and notify_email) then
    insert into notification_outbox (profile_id, kind, subject, body, dedupe_key)
    values (p_profile, p_kind, p_title, p_body, p_dedupe)
    on conflict (dedupe_key) do nothing;
  end if;
end $$;

-- ------------------------------------------------------------------ policy / hours
create function policy_for(p_category text, p_at timestamptz) returns booking_policies
language sql stable as $$
  select * from booking_policies
  where (category = p_category or category is null) and effective_from <= p_at
  order by (category is not null) desc, effective_from desc, version desc
  limit 1
$$;

create function generic_policy(p_at timestamptz) returns booking_policies language sql stable as $$
  select * from booking_policies where category is null and effective_from <= p_at
  order by effective_from desc, version desc limit 1
$$;

-- service window for a resource on a local calendar date (null = closed)
create function service_window(p_resource uuid, p_date date) returns tstzrange
language plpgsql stable as $$
declare ex hours_exceptions; r resources;
begin
  select * into ex from hours_exceptions where on_date = p_date and resource_id = p_resource;
  if not found then
    select * into ex from hours_exceptions where on_date = p_date and resource_id is null;
  end if;
  if found then
    if ex.closed then return null; end if;
    return tstzrange(local_ts(p_date, ex.open_min), local_ts(p_date, ex.close_min), '[)');
  end if;
  select * into r from resources where id = p_resource;
  return tstzrange(local_ts(p_date, r.open_min), local_ts(p_date, r.close_min), '[)');
end $$;

-- longest contiguous stretch (minutes) inside [p_from,p_to) with no commitment of the person
create function max_free_minutes(p_person uuid, p_from timestamptz, p_to timestamptz) returns numeric
language plpgsql stable as $$
declare cur timestamptz := p_from; best numeric := 0; r record;
begin
  for r in
    select greatest(lower(during), p_from) s, least(upper(during), p_to) e
    from person_commitments
    where profile_id = p_person and during && tstzrange(p_from, p_to, '[)')
    order by lower(during)
  loop
    if r.s > cur then best := greatest(best, minutes_between(cur, r.s)); end if;
    cur := greatest(cur, r.e);
  end loop;
  return greatest(best, minutes_between(cur, p_to));
end $$;

-- ------------------------------------------------------------------ fairness engine
-- Validates one person (organizer or accepted participant) for [p_start,p_end) on p_res.
-- Does NOT lock; callers lock first (app_lock) so the recomputation is race-free.
create function check_person_rules(
  p_person uuid, p_res resources, p_start timestamptz, p_end timestamptz,
  p_now timestamptz, p_enforce_quota boolean
) returns void language plpgsql as $$
declare
  pol booking_policies; gpol booking_policies;
  cand_minutes numeric := minutes_between(p_start, p_end);
  d date := local_date(p_start);
  chain_count int := 0; chain_minutes numeric := 0; cand_chain_count int; cand_chain_minutes numeric;
  items record; prev_end timestamptz; cur_count int := 0; cur_minutes numeric := 0; has_cand boolean := false;
  day_total numeric; day_cat numeric; outstanding_total int; outstanding_cat int;
  r record;
begin
  -- personal overlap across ALL spaces
  if exists (select 1 from person_commitments where profile_id = p_person
             and during && tstzrange(p_start, p_end, '[)')) then
    perform app_fail('PERSON_OVERLAP');
  end if;
  if not p_enforce_quota then return; end if;

  pol := policy_for(p_res.category, p_now);
  gpol := generic_policy(p_now);

  -- chain: connected run of allocations in the fairness group; a >= gap of genuinely
  -- unreserved time (no commitment anywhere) resets it. Checks predecessor AND successor.
  for items in
    select s, e, cand from (
      select lower(during) s, upper(during) e, false as cand
      from person_commitments
      where profile_id = p_person and fairness_group_id = p_res.fairness_group_id and counts_quota
        and upper(during) > p_start - interval '1 day' and lower(during) < p_end + interval '1 day'
      union all select p_start, p_end, true
    ) q order by s, e
  loop
    if prev_end is not null and items.s >= prev_end
       and max_free_minutes(p_person, prev_end, items.s) >= pol.chain_gap_minutes
       and items.s - prev_end >= make_interval(mins => pol.chain_gap_minutes) then
      -- chain boundary: evaluate the finished chain only if it held the candidate
      if has_cand then exit; end if;
      cur_count := 0; cur_minutes := 0;
    end if;
    cur_count := cur_count + 1;
    cur_minutes := cur_minutes + minutes_between(items.s, items.e);
    if items.cand then has_cand := true; end if;
    prev_end := items.e;
  end loop;
  if cur_count > pol.chain_max_count then perform app_fail('CHAIN_LIMIT'); end if;
  if cur_minutes > pol.chain_max_minutes then perform app_fail('CHAIN_DURATION_LIMIT'); end if;

  -- daily reserved minutes (local calendar day), across all resources + per category override
  select coalesce(sum(minutes_between(lower(during), upper(during))), 0),
         coalesce(sum(minutes_between(lower(during), upper(during))) filter (where category = p_res.category), 0)
    into day_total, day_cat
  from person_commitments
  where profile_id = p_person and counts_quota and local_date(lower(during)) = d;
  if day_total + cand_minutes > gpol.daily_minutes then perform app_fail('DAILY_QUOTA', 'all'); end if;
  if pol.category is not null and day_cat + cand_minutes > pol.daily_minutes then
    perform app_fail('DAILY_QUOTA', p_res.category);
  end if;

  -- outstanding future reservations (organizer or accepted participant)
  select count(*), count(*) filter (where category = p_res.category)
    into outstanding_total, outstanding_cat
  from person_commitments
  where profile_id = p_person and counts_quota and lower(during) > p_now;
  if p_start > p_now and outstanding_total + 1 > gpol.max_outstanding then perform app_fail('OUTSTANDING_LIMIT', 'all'); end if;
  if p_start > p_now and pol.category is not null and outstanding_cat + 1 > pol.max_outstanding then
    perform app_fail('OUTSTANDING_LIMIT', p_res.category);
  end if;
end $$;

-- non-raising wrapper (used by waitlist offering)
create function person_can_book(p_person uuid, p_res resources, p_start timestamptz, p_end timestamptz, p_now timestamptz)
returns boolean language plpgsql as $$
begin
  if not is_active_resident(p_person) then return false; end if;
  if active_restriction(p_person, p_now) is not null then return false; end if;
  perform check_person_rules(p_person, p_res, p_start, p_end, p_now, true);
  return true;
exception when sqlstate 'P0001' then return false;
end $$;

-- ------------------------------------------------------------------ time-rule validation
create function validate_slot(p_res resources, p_start timestamptz, p_end timestamptz, p_now timestamptz,
                              p_kind text, p_policy booking_policies) returns void
language plpgsql stable as $$
declare
  dur numeric := minutes_between(p_start, p_end);
  d date := local_date(p_start);
  win tstzrange;
  max_m int := case when p_kind = 'event' then p_policy.event_max_minutes else p_policy.max_minutes end;
  grid_start timestamptz;
begin
  if p_end <= p_start then perform app_fail('INVALID_SLOT'); end if;
  -- grid alignment (local wall clock; Rome offsets are whole hours)
  if extract(second from p_start) <> 0 or extract(second from p_end) <> 0
     or mod(extract(minute from (p_start at time zone 'Europe/Rome'))::int, p_policy.slot_minutes) <> 0
     or mod(extract(minute from (p_end at time zone 'Europe/Rome'))::int, p_policy.slot_minutes) <> 0
     or mod(dur::int, p_policy.slot_minutes) <> 0 then
    perform app_fail('INVALID_SLOT', 'must align to ' || p_policy.slot_minutes || ' min grid');
  end if;
  if dur > max_m then perform app_fail('DURATION_LIMIT', max_m::text); end if;
  -- no booking in the past; the CURRENT grid-aligned slot may be started "now"
  grid_start := to_timestamp(floor(extract(epoch from p_now) / (p_policy.slot_minutes * 60)) * (p_policy.slot_minutes * 60));
  if p_start < grid_start then perform app_fail('PAST_START'); end if;
  -- advance window: today + (advance_days - 1) local days
  if d > local_date(p_now) + (p_policy.advance_days - 1) then perform app_fail('OUTSIDE_WINDOW'); end if;
  -- single local service day; ending exactly at next local midnight is valid
  if p_end > local_ts(d + 1, 0) then perform app_fail('OUTSIDE_HOURS', 'crosses midnight'); end if;
  win := service_window(p_res.id, d);
  if win is null or p_start < lower(win) or p_end > upper(win) then perform app_fail('OUTSIDE_HOURS'); end if;
end $$;

-- ------------------------------------------------------------------ waitlist helpers
create function expire_holds() returns int language plpgsql as $$
declare n int;
begin
  with gone as (
    delete from resource_occupancies where kind = 'hold' and hold_until <= app_now() returning offer_id
  ), up as (
    update waitlist_offers set status = 'expired' where id in (select offer_id from gone) and status = 'offered'
    returning entry_id
  )
  update waitlist_entries set status = 'expired' where id in (select entry_id from up);
  get diagnostics n = row_count;
  return n;
end $$;

-- offer freed time to the earliest eligible waiting entry (hold = real occupancy row)
create function process_waitlist(p_leaves uuid[], p_range tstzrange) returns int
language plpgsql as $$
declare e record; res resources; leaves uuid[]; n int := 0; now_ timestamptz := app_now();
        pol booking_policies; offer uuid;
begin
  perform expire_holds();
  for e in
    select w.* from waitlist_entries w
    where w.status = 'waiting' and w.start_at > now_
      and tstzrange(w.start_at, w.end_at, '[)') && p_range
      and exists (select 1 from resource_leaf_map m where m.resource_id = w.resource_id and m.leaf_id = any(p_leaves))
    order by w.created_at, w.id
    for update skip locked
  loop
    select * into res from resources where id = e.resource_id;
    select array_agg(x) into leaves from resource_leaves(e.resource_id) x;
    -- still fully free and within current opening hours?
    if res.status <> 'active' then continue; end if;
    if exists (select 1 from resource_occupancies o
               where o.resource_id = any(leaves) and o.during && tstzrange(e.start_at, e.end_at, '[)')) then continue; end if;
    if not person_can_book(e.profile_id, res, e.start_at, e.end_at, now_) then continue; end if;
    pol := policy_for(res.category, now_);
    insert into waitlist_offers (entry_id, profile_id, hold_until)
      values (e.id, e.profile_id, now_ + make_interval(mins => pol.waitlist_hold_minutes)) returning id into offer;
    insert into resource_occupancies (resource_id, kind, during, hold_until, offer_id)
      select l, 'hold', tstzrange(e.start_at, e.end_at, '[)'), now_ + make_interval(mins => pol.waitlist_hold_minutes), offer
      from unnest(leaves) l;
    update waitlist_entries set status = 'offered' where id = e.id;
    perform notify(e.profile_id, 'waitlist_offer', 'A slot opened up: ' || res.name,
      'Accept within ' || pol.waitlist_hold_minutes || ' minutes to book it. Nothing is booked automatically.',
      'offer:' || offer, '/bookings#waitlist');
    n := n + 1;
  end loop;
  return n;
end $$;

-- ------------------------------------------------------------------ create booking
create function _create_booking_core(
  p_user uuid, p_resource uuid, p_start timestamptz, p_end timestamptz, p_headcount int,
  p_idem text, p_kind text, p_event_id uuid
) returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare
  now_ timestamptz := app_now();
  res resources; pol booking_policies; leaves uuid[]; keys text[]; bid uuid; con text;
  existing uuid; deadline timestamptz; anc_bad boolean; restr restrictions;
begin
  if p_idem is not null then
    select id into existing from bookings where organizer_id = p_user and idempotency_key = p_idem;
    if found then return existing; end if;
  end if;
  perform require_resident(p_user);

  select * into res from resources where id = p_resource;
  if not found or not res.bookable or res.status <> 'active' then perform app_fail('RESOURCE_UNAVAILABLE', 'not bookable'); end if;
  with recursive up(id, parent_id, status) as (
    select id, parent_id, status from resources where id = res.parent_id
    union all select r.id, r.parent_id, r.status from resources r join up on r.id = up.parent_id
  ) select exists (select 1 from up where status <> 'active') into anc_bad;
  if anc_bad then perform app_fail('RESOURCE_UNAVAILABLE', 'parent closed'); end if;

  restr := active_restriction(p_user, now_);
  if restr.id is not null then perform app_fail('ACCOUNT_RESTRICTED', restr.ends_at::text); end if;

  pol := policy_for(res.category, now_);
  perform validate_slot(res, p_start, p_end, now_, p_kind, pol);

  if p_headcount < 1 or p_headcount > res.capacity then perform app_fail('CAPACITY_EXCEEDED', res.capacity::text); end if;
  if res.kind = 'seat' and p_headcount <> 1 then perform app_fail('CAPACITY_EXCEEDED', '1'); end if;

  select array_agg(x) into leaves from resource_leaves(p_resource) x;
  keys := array['p:' || p_user, 'g:' || res.fairness_group_id] || array(select 'r:' || l from unnest(leaves) l);
  perform app_lock(keys);
  perform expire_holds();

  perform check_person_rules(p_user, res, p_start, p_end, now_, p_kind = 'standard');

  deadline := least(greatest(p_start, now_) + make_interval(mins => pol.checkin_grace_minutes), p_end);

  begin
    insert into bookings (resource_id, organizer_id, kind, start_at, end_at, headcount, policy_id, policy_version,
                          checkin_deadline, event_id, idempotency_key)
    values (p_resource, p_user, p_kind, p_start, p_end, p_headcount, pol.id, pol.version, deadline, p_event_id, p_idem)
    returning id into bid;
    insert into booking_participants (booking_id, profile_id, role) values (bid, p_user, 'organizer');
    insert into person_commitments (booking_id, profile_id, resource_id, fairness_group_id, category, counts_quota, role, during)
    values (bid, p_user, p_resource, res.fairness_group_id, res.category, p_kind = 'standard', 'organizer',
            tstzrange(p_start, p_end, '[)'));
    insert into resource_occupancies (resource_id, booking_id, kind, during)
      select l, bid, case when p_kind = 'event' then 'event' else 'booking' end, tstzrange(p_start, p_end, '[)')
      from unnest(leaves) l;
  exception
    when exclusion_violation then
      get stacked diagnostics con = constraint_name;
      if con = 'person_no_overlap' then perform app_fail('PERSON_OVERLAP'); end if;
      perform app_fail('RESOURCE_UNAVAILABLE');
    when unique_violation then
      select id into existing from bookings where organizer_id = p_user and idempotency_key = p_idem;
      if found then return existing; end if;
      raise;
  end;

  perform notify(p_user, 'booking_confirmed', 'Booking confirmed: ' || res.name,
    to_char(p_start at time zone 'Europe/Rome', 'Dy DD Mon HH24:MI') || '–' || to_char(p_end at time zone 'Europe/Rome', 'HH24:MI') ||
    ' (policy v' || pol.version || ')', 'b:' || bid || ':confirmed', '/bookings/' || bid);
  return bid;
end $$;

create function create_booking(p_user uuid, p_resource uuid, p_start timestamptz, p_end timestamptz,
                               p_headcount int default 1, p_idem text default null)
returns uuid language sql security definer set search_path = public, pg_temp as $$
  select _create_booking_core(p_user, p_resource, p_start, p_end, p_headcount, p_idem, 'standard', null)
$$;

-- ------------------------------------------------------------------ release / cancel
-- remove physical + personal hold of a booking and re-offer freed time
create function _free_booking(p_booking bookings, p_new_end timestamptz) returns void
language plpgsql as $$
declare leaves uuid[]; freed tstzrange;
begin
  select array_agg(distinct resource_id) into leaves from resource_occupancies where booking_id = p_booking.id;
  if p_new_end is null or p_new_end <= p_booking.start_at then
    delete from resource_occupancies where booking_id = p_booking.id;
    delete from person_commitments where booking_id = p_booking.id;
    freed := tstzrange(p_booking.start_at, p_booking.end_at, '[)');
  else
    update resource_occupancies set during = tstzrange(lower(during), p_new_end, '[)') where booking_id = p_booking.id;
    update person_commitments set during = tstzrange(lower(during), p_new_end, '[)') where booking_id = p_booking.id;
    freed := tstzrange(p_new_end, p_booking.end_at, '[)');
  end if;
  if leaves is not null and not isempty(freed) then perform process_waitlist(leaves, freed); end if;
end $$;

create function cancel_booking(p_user uuid, p_booking uuid, p_reason text default null)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare b bookings; now_ timestamptz := app_now(); inv record;
begin
  select * into b from bookings where id = p_booking for update;
  if not found then perform app_fail('NOT_FOUND'); end if;
  if b.organizer_id <> p_user then perform app_fail('NOT_AUTHORIZED'); end if;
  if b.status <> 'confirmed' then perform app_fail('INVALID_STATE', b.status); end if;
  if now_ >= b.start_at then perform app_fail('LATE_CANCEL', 'moderator resolution required'); end if;
  update bookings set status = 'cancelled', cancelled_at = now_, cancelled_by = p_user, cancel_reason = p_reason where id = b.id;
  update invitations set status = 'revoked', responded_at = now_ where booking_id = b.id and status = 'pending';
  for inv in select profile_id from booking_participants where booking_id = b.id and profile_id <> p_user and status = 'accepted' loop
    perform notify(inv.profile_id, 'booking_cancelled', 'Booking cancelled', 'The organizer cancelled a booking you had accepted.',
      'b:' || b.id || ':cancel:' || inv.profile_id, '/bookings');
  end loop;
  perform notify(p_user, 'booking_cancelled', 'Booking cancelled', 'Your booking was cancelled.', 'b:' || b.id || ':cancel:self');
  perform _free_booking(b, null);
end $$;

-- an accepted participant leaves (frees only their own commitment)
create function leave_booking(p_user uuid, p_booking uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare b bookings;
begin
  select * into b from bookings where id = p_booking for update;
  if not found then perform app_fail('NOT_FOUND'); end if;
  if b.organizer_id = p_user then perform app_fail('NOT_AUTHORIZED', 'organizer must cancel'); end if;
  if b.status <> 'confirmed' or app_now() >= b.start_at then perform app_fail('INVALID_STATE'); end if;
  update booking_participants set status = 'left' where booking_id = b.id and profile_id = p_user and status = 'accepted';
  if not found then perform app_fail('NOT_FOUND'); end if;
  delete from person_commitments where booking_id = b.id and profile_id = p_user;
end $$;

-- ------------------------------------------------------------------ check-in / out
create function checkin(p_user uuid, p_booking uuid, p_qr text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare b bookings; now_ timestamptz := app_now(); pol booking_policies; ok boolean;
begin
  -- lock the booking first: serialises against the no-show job
  select * into b from bookings where id = p_booking for update;
  if not found then perform app_fail('NOT_FOUND'); end if;
  if not exists (select 1 from booking_participants where booking_id = b.id and profile_id = p_user and status = 'accepted') then
    perform app_fail('NOT_AUTHORIZED');
  end if;
  if b.status = 'checked_in' then return; end if;      -- idempotent
  if b.status <> 'confirmed' then perform app_fail('INVALID_STATE', b.status); end if;
  select exists (
    with recursive up(id, parent_id, qr_token) as (
      select id, parent_id, qr_token from resources where id = b.resource_id
      union all select r.id, r.parent_id, r.qr_token from resources r join up on r.id = up.parent_id)
    select 1 from up where qr_token = p_qr) into ok;
  if not ok then perform app_fail('INVALID_QR'); end if;
  pol := (select p from booking_policies p where p.id = b.policy_id);
  if now_ < b.start_at - make_interval(mins => pol.checkin_early_minutes) then perform app_fail('CHECKIN_TOO_EARLY'); end if;
  if now_ >= b.checkin_deadline then perform app_fail('CHECKIN_WINDOW_CLOSED'); end if;
  update bookings set status = 'checked_in', checked_in_at = now_ where id = b.id;
  insert into checkin_events (booking_id, profile_id, method) values (b.id, p_user, 'qr');
end $$;

-- early checkout: release the remaining time
create function release_booking(p_user uuid, p_booking uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare b bookings; now_ timestamptz := app_now();
begin
  select * into b from bookings where id = p_booking for update;
  if not found then perform app_fail('NOT_FOUND'); end if;
  if b.organizer_id <> p_user then perform app_fail('NOT_AUTHORIZED'); end if;
  if b.status <> 'checked_in' then perform app_fail('INVALID_STATE', b.status); end if;
  if now_ >= b.end_at then
    update bookings set status = 'completed' where id = b.id;
    return;
  end if;
  update bookings set status = 'completed', released_at = now_ where id = b.id;
  perform _free_booking(b, now_);   -- elapsed time still counts toward same-day fairness
end $$;

-- ------------------------------------------------------------------ invitations
create function invite_resident(p_user uuid, p_booking uuid, p_code text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare b bookings; res resources; target uuid; now_ timestamptz := app_now(); pending int;
begin
  perform require_resident(p_user);
  select count(*) into pending from invite_attempts where profile_id = p_user and at > now_ - interval '1 hour';
  if pending >= 30 then perform app_fail('RATE_LIMITED'); end if;
  insert into invite_attempts (profile_id, at) values (p_user, now_);

  select * into b from bookings where id = p_booking for update;
  if not found or b.organizer_id <> p_user then perform app_fail('NOT_AUTHORIZED'); end if;
  if b.status <> 'confirmed' or now_ >= b.start_at then perform app_fail('INVALID_STATE'); end if;
  select * into res from resources where id = b.resource_id;
  if res.kind = 'seat' then perform app_fail('INVITES_NOT_SUPPORTED', 'seat bookings are single-person in the MVP'); end if;
  if (select count(*) from invitations where booking_id = b.id and status in ('pending', 'accepted')) >= res.capacity - 1 then
    perform app_fail('CAPACITY_EXCEEDED');
  end if;

  -- non-enumerating: identical outcome whether or not the code matches a resident
  select p.id into target from profiles p where p.resident_code = upper(trim(p_code)) and is_active_resident(p.id);
  if target is null or target = p_user then return; end if;
  insert into invitations (booking_id, inviter_id, invitee_id, expires_at)
  values (b.id, p_user, target, b.start_at)
  on conflict (booking_id, invitee_id) do update
    set status = 'pending', expires_at = excluded.expires_at, responded_at = null
    where invitations.status in ('declined', 'expired', 'revoked');
  perform notify(target, 'invitation', 'You were invited to ' || res.name,
    'Respond before the booking starts.', 'inv:' || b.id || ':' || target, '/bookings#invitations');
end $$;

create function respond_invitation(p_user uuid, p_invitation uuid, p_accept boolean) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare inv invitations; b bookings; res resources; now_ timestamptz := app_now(); restr restrictions; accepted_n int;
begin
  select * into inv from invitations where id = p_invitation;
  if not found or inv.invitee_id <> p_user then perform app_fail('NOT_FOUND'); end if;
  select * into b from bookings where id = inv.booking_id;
  select * into res from resources where id = b.resource_id;
  perform app_lock(array['p:' || p_user, 'g:' || res.fairness_group_id, 'b:' || b.id]);
  select * into inv from invitations where id = p_invitation for update;
  select * into b from bookings where id = b.id for update;
  if inv.status <> 'pending' then perform app_fail('INVALID_STATE', inv.status); end if;
  if not p_accept then
    update invitations set status = 'declined', responded_at = now_ where id = inv.id;
    return;
  end if;
  if now_ >= inv.expires_at or b.status <> 'confirmed' or now_ >= b.start_at then
    update invitations set status = 'expired', responded_at = now_ where id = inv.id and status = 'pending';
    perform app_fail('INVITE_EXPIRED');
  end if;
  perform require_resident(p_user);
  restr := active_restriction(p_user, now_);
  if restr.id is not null then perform app_fail('ACCOUNT_RESTRICTED', restr.ends_at::text); end if;
  select count(*) into accepted_n from booking_participants where booking_id = b.id and status = 'accepted';
  if accepted_n + 1 > b.headcount then perform app_fail('CAPACITY_EXCEEDED', b.headcount::text); end if;
  -- same fairness rules as for the organizer
  perform check_person_rules(p_user, res, b.start_at, b.end_at, now_, b.kind = 'standard');
  begin
    insert into person_commitments (booking_id, profile_id, resource_id, fairness_group_id, category, counts_quota, role, during)
    values (b.id, p_user, b.resource_id, res.fairness_group_id, res.category, b.kind = 'standard', 'participant',
            tstzrange(b.start_at, b.end_at, '[)'));
  exception when exclusion_violation then perform app_fail('PERSON_OVERLAP');
  end;
  insert into booking_participants (booking_id, profile_id, role) values (b.id, p_user, 'participant')
    on conflict (booking_id, profile_id) do update set status = 'accepted';
  update invitations set status = 'accepted', responded_at = now_ where id = inv.id;
  perform notify(b.organizer_id, 'invite_accepted', 'An invitation was accepted', res.name,
    'inv:' || inv.id || ':accepted', '/bookings/' || b.id);
end $$;

create function set_headcount(p_user uuid, p_booking uuid, p_headcount int) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare b bookings; res resources; accepted_n int;
begin
  select * into b from bookings where id = p_booking for update;
  if not found or b.organizer_id <> p_user then perform app_fail('NOT_AUTHORIZED'); end if;
  if b.status not in ('confirmed') then perform app_fail('INVALID_STATE'); end if;
  select * into res from resources where id = b.resource_id;
  select count(*) into accepted_n from booking_participants where booking_id = b.id and status = 'accepted';
  if p_headcount < accepted_n or p_headcount > res.capacity then perform app_fail('CAPACITY_EXCEEDED', res.capacity::text); end if;
  update bookings set headcount = p_headcount where id = b.id;
end $$;

-- ------------------------------------------------------------------ waitlist (resident side)
create function join_waitlist(p_user uuid, p_resource uuid, p_start timestamptz, p_end timestamptz, p_headcount int)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare res resources; now_ timestamptz := app_now(); pol booking_policies; new_id uuid; leaves uuid[];
begin
  perform require_resident(p_user);
  select * into res from resources where id = p_resource;
  if not found or not res.bookable or res.status <> 'active' then perform app_fail('RESOURCE_UNAVAILABLE'); end if;
  pol := policy_for(res.category, now_);
  perform validate_slot(res, p_start, p_end, now_, 'standard', pol);
  if p_headcount < 1 or p_headcount > res.capacity then perform app_fail('CAPACITY_EXCEEDED'); end if;
  perform expire_holds();
  select array_agg(x) into leaves from resource_leaves(p_resource) x;
  if not exists (select 1 from resource_occupancies o where o.resource_id = any(leaves)
                 and o.during && tstzrange(p_start, p_end, '[)')) then
    perform app_fail('SLOT_FREE', 'the slot is free: book it directly');
  end if;
  begin
    insert into waitlist_entries (profile_id, resource_id, start_at, end_at, headcount)
    values (p_user, p_resource, p_start, p_end, p_headcount) returning waitlist_entries.id into new_id;
  exception when unique_violation then perform app_fail('DUPLICATE_WAITLIST');
  end;
  return new_id;
end $$;

create function withdraw_waitlist(p_user uuid, p_entry uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare w waitlist_entries;
begin
  select * into w from waitlist_entries where id = p_entry and profile_id = p_user for update;
  if not found then perform app_fail('NOT_FOUND'); end if;
  if w.status not in ('waiting', 'offered') then perform app_fail('INVALID_STATE'); end if;
  -- release a live hold and pass it on
  delete from resource_occupancies where kind = 'hold'
    and offer_id in (select o.id from waitlist_offers o where o.entry_id = w.id and o.status = 'offered');
  update waitlist_offers set status = 'declined' where entry_id = w.id and status = 'offered';
  update waitlist_entries set status = 'withdrawn' where id = w.id;
  perform process_waitlist(array(select resource_leaves(w.resource_id)), tstzrange(w.start_at, w.end_at, '[)'));
end $$;

create function accept_offer(p_user uuid, p_offer uuid) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare o waitlist_offers; e waitlist_entries; bid uuid; now_ timestamptz := app_now();
begin
  select * into o from waitlist_offers where id = p_offer and profile_id = p_user for update;
  if not found then perform app_fail('NOT_FOUND'); end if;
  if o.status <> 'offered' or o.hold_until <= now_ then
    perform expire_holds();
    perform app_fail('OFFER_EXPIRED');
  end if;
  select * into e from waitlist_entries where id = o.entry_id for update;
  delete from resource_occupancies where kind = 'hold' and offer_id = o.id;
  -- normal capacity / eligibility / fairness checks, atomically, in this transaction
  bid := _create_booking_core(p_user, e.resource_id, e.start_at, e.end_at, e.headcount, 'offer:' || o.id, 'standard', null);
  update waitlist_offers set status = 'accepted', booking_id = bid where id = o.id;
  update waitlist_entries set status = 'accepted' where id = e.id;
  return bid;
end $$;

-- ------------------------------------------------------------------ lifecycle jobs (idempotent)
create function run_lifecycle_jobs() returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  now_ timestamptz := app_now(); b bookings; n_noshow int := 0; n_done int := 0; n_inv int := 0; n_hold int := 0;
  n_events int := 0; prior int; r record;
begin
  n_hold := expire_holds();
  -- re-offer ranges whose hold just expired
  for r in select w.* from waitlist_entries w where w.status = 'waiting' and w.start_at > now_ loop
    perform process_waitlist(array(select resource_leaves(r.resource_id)), tstzrange(r.start_at, r.end_at, '[)'));
  end loop;

  -- no-show: unclaimed confirmed bookings past their check-in deadline
  for b in select * from bookings where status = 'confirmed' and checkin_deadline <= now_
           order by checkin_deadline for update skip locked loop
    update bookings set status = 'no_show' where id = b.id;
    -- physical occupancy is released now; the elapsed [start, deadline) interval keeps
    -- counting toward same-day fairness (anti-abuse) via the truncated commitment
    delete from resource_occupancies where booking_id = b.id;
    update person_commitments set during = tstzrange(lower(during), b.checkin_deadline, '[)') where booking_id = b.id;
    update invitations set status = 'expired', responded_at = now_ where booking_id = b.id and status = 'pending';
    perform process_waitlist(array(select resource_leaves(b.resource_id)), tstzrange(b.start_at, b.end_at, '[)'));
    n_noshow := n_noshow + 1;
    select count(*) into prior from bookings
      where organizer_id = b.organizer_id and status = 'no_show' and kind = 'standard'
        and start_at > now_ - interval '30 days';
    if b.kind = 'standard' then
      if prior = 1 then
        insert into restrictions (profile_id, kind, starts_at, ends_at, reason, booking_id)
        values (b.organizer_id, 'warning', now_, now_ + interval '30 days', 'First no-show in 30 days: warning', b.id)
        on conflict (booking_id) do nothing;
      elsif prior = 2 then
        insert into restrictions (profile_id, kind, starts_at, ends_at, reason, booking_id)
        values (b.organizer_id, 'booking_ban', now_, now_ + interval '48 hours', 'Second no-show in 30 days: 48-hour booking restriction', b.id)
        on conflict (booking_id) do nothing;
      else
        insert into restrictions (profile_id, kind, starts_at, ends_at, reason, booking_id)
        values (b.organizer_id, 'booking_ban', now_, now_ + interval '7 days', 'Repeated no-shows in 30 days: 7-day booking restriction', b.id)
        on conflict (booking_id) do nothing;
      end if;
    end if;
    perform notify(b.organizer_id, 'no_show', 'Booking marked as no-show',
      'Nobody checked in within the grace period. You can appeal from your profile.', 'b:' || b.id || ':noshow', '/profile');
  end loop;

  -- complete finished sessions
  for b in select * from bookings where status = 'checked_in' and end_at <= now_ for update skip locked loop
    update bookings set status = 'completed' where id = b.id and status = 'checked_in';
    n_done := n_done + 1;
  end loop;

  -- expire stale invitations
  update invitations set status = 'expired', responded_at = now_ where status = 'pending' and expires_at <= now_;
  get diagnostics n_inv = row_count;

  -- approved events that finished
  update event_proposals set status = 'completed' where status = 'approved' and end_at <= now_;
  get diagnostics n_events = row_count;

  perform enqueue_reminders();
  return jsonb_build_object('no_show', n_noshow, 'completed', n_done, 'invitations_expired', n_inv,
                            'holds_expired', n_hold, 'events_completed', n_events);
end $$;

create function enqueue_reminders() returns int language plpgsql as $$
declare now_ timestamptz := app_now(); r record; n int := 0;
begin
  for r in
    select b.id, bp.profile_id, b.start_at, b.end_at, b.status, res.name,
           (b.start_at - now_) <= interval '30 minutes' and b.start_at > now_ and b.status = 'confirmed' as r30,
           b.start_at <= now_ and b.status = 'confirmed' as at_start,
           b.status = 'checked_in' and (b.end_at - now_) <= interval '10 minutes' and b.end_at > now_ as end10
    from bookings b join booking_participants bp on bp.booking_id = b.id and bp.status = 'accepted'
    join resources res on res.id = b.resource_id
    where b.status in ('confirmed', 'checked_in') and b.start_at < now_ + interval '31 minutes' and b.end_at > now_
  loop
    if r.r30 then
      perform notify(r.profile_id, 'reminder', 'Starts in under 30 minutes: ' || r.name, 'Remember to check in.', 'b:' || r.id || ':r30:' || r.profile_id, '/bookings/' || r.id);
      n := n + 1;
    end if;
    if r.at_start then
      perform notify(r.profile_id, 'reminder', 'Your booking has started: ' || r.name, 'Check in within the grace period.', 'b:' || r.id || ':start:' || r.profile_id, '/bookings/' || r.id);
      n := n + 1;
    end if;
    if r.end10 then
      perform notify(r.profile_id, 'reminder', '10 minutes left: ' || r.name, 'Your booking ends soon.', 'b:' || r.id || ':end10:' || r.profile_id, '/bookings/' || r.id);
      n := n + 1;
    end if;
  end loop;
  return n;
end $$;
