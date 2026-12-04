-- COMMONS 0006: a short list of walk-up spots. Minimum people per spot, prime-time fairness,
-- join-by-link, photo evidence on reports.
alter table resources add column min_people int not null default 1 check (min_people >= 1);

alter table booking_policies
  add column prime_start_min int not null default 1080 check (prime_start_min between 0 and 1439),
  add column prime_weekend_start_min int not null default 600 check (prime_weekend_start_min between 0 and 1439),
  add column prime_weekly_limit int not null default 2 check (prime_weekly_limit >= 0),
  add column walkup_minutes int not null default 180 check (walkup_minutes >= 0);

alter table bookings add column join_token text not null default encode(gen_random_bytes(9), 'hex');
create unique index bookings_join_token_idx on bookings(join_token);

alter table incident_reports add column photo text check (photo is null or (photo like 'data:image/%' and length(photo) < 1500000));

-- does [p_start,p_end) touch the prime window of its local start date? Weekdays from prime_start,
-- Saturday and Sunday from prime_weekend_start, until local midnight.
create function prime_overlap(p_start timestamptz, p_end timestamptz, pol booking_policies) returns boolean
language sql stable as $$
  select tstzrange(p_start, p_end, '[)') && tstzrange(
    local_ts(local_date(p_start), case when extract(isodow from local_date(p_start)) >= 6 then pol.prime_weekend_start_min else pol.prime_start_min end),
    local_ts(local_date(p_start) + 1, 0), '[)')
$$;

-- check_person_rules: adds the prime-time weekly limit
create or replace function check_person_rules(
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
  r record; prime_n int;
begin
  -- personal overlap across ALL spaces
  if exists (select 1 from person_commitments where profile_id = p_person
             and during && tstzrange(p_start, p_end, '[)')) then
    perform app_fail('PERSON_OVERLAP');
  end if;
  if not p_enforce_quota then return; end if;

  pol := policy_for(p_res.category, p_now);
  gpol := generic_policy(p_now);

  -- prime time (evenings, weekends): limited number of ADVANCE bookings per local week.
  -- Anything starting within walkup_minutes of "now" is a walk-up booking: free for all, uncounted.
  if prime_overlap(p_start, p_end, pol) and p_start > p_now + make_interval(mins => pol.walkup_minutes) then
    select count(*) into prime_n
    from person_commitments pc join bookings bk on bk.id = pc.booking_id
    where pc.profile_id = p_person and pc.counts_quota and pc.role = 'organizer'
      and bk.status in ('confirmed', 'checked_in', 'completed')
      and prime_overlap(lower(pc.during), upper(pc.during), pol)
      and lower(pc.during) - bk.created_at > make_interval(mins => pol.walkup_minutes)
      and date_trunc('week', lower(pc.during) at time zone 'Europe/Rome') = date_trunc('week', p_start at time zone 'Europe/Rome');
    if prime_n >= pol.prime_weekly_limit then perform app_fail('PRIME_LIMIT', pol.prime_weekly_limit::text); end if;
  end if;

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

-- _create_booking_core: enforce the minimum number of people
create or replace function _create_booking_core(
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
  if p_kind = 'standard' and p_headcount < res.min_people then perform app_fail('MIN_PEOPLE', res.min_people::text); end if;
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

-- set_headcount: cannot drop below the minimum
create or replace function set_headcount(p_user uuid, p_booking uuid, p_headcount int) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare b bookings; res resources; accepted_n int;
begin
  select * into b from bookings where id = p_booking for update;
  if not found or b.organizer_id <> p_user then perform app_fail('NOT_AUTHORIZED'); end if;
  if b.status not in ('confirmed') then perform app_fail('INVALID_STATE'); end if;
  select * into res from resources where id = b.resource_id;
  select count(*) into accepted_n from booking_participants where booking_id = b.id and status = 'accepted';
  if b.kind = 'standard' and p_headcount < res.min_people then perform app_fail('MIN_PEOPLE', res.min_people::text); end if;
  if p_headcount < accepted_n or p_headcount > res.capacity then perform app_fail('CAPACITY_EXCEEDED', res.capacity::text); end if;
  update bookings set headcount = p_headcount where id = b.id;
end $$;

-- join a booking through its share link: no quota, only the personal-overlap rule
create function join_by_link(p_user uuid, p_token text) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare b bookings; res resources; now_ timestamptz := app_now(); restr restrictions; n int; me text;
begin
  perform require_resident(p_user);
  select * into b from bookings where join_token = p_token;
  if not found then perform app_fail('NOT_FOUND'); end if;
  select * into res from resources where id = b.resource_id;
  perform app_lock(array['p:' || p_user, 'b:' || b.id]);
  select * into b from bookings where id = b.id for update;
  if exists (select 1 from booking_participants where booking_id = b.id and profile_id = p_user and status = 'accepted') then return b.id; end if;
  if b.status not in ('confirmed', 'checked_in') or b.end_at <= now_ then perform app_fail('INVALID_STATE', b.status); end if;
  restr := active_restriction(p_user, now_);
  if restr.id is not null then perform app_fail('ACCOUNT_RESTRICTED', restr.ends_at::text); end if;
  select count(*) into n from booking_participants where booking_id = b.id and status = 'accepted';
  if n + 1 > b.headcount then
    if b.headcount < res.capacity then update bookings set headcount = headcount + 1 where id = b.id;
    else perform app_fail('CAPACITY_EXCEEDED', res.capacity::text); end if;
  end if;
  perform check_person_rules(p_user, res, b.start_at, b.end_at, now_, false);
  begin
    insert into person_commitments (booking_id, profile_id, resource_id, fairness_group_id, category, counts_quota, role, during)
    values (b.id, p_user, b.resource_id, res.fairness_group_id, res.category, false, 'participant', tstzrange(b.start_at, b.end_at, '[)'));
  exception when exclusion_violation then perform app_fail('PERSON_OVERLAP');
  end;
  insert into booking_participants (booking_id, profile_id, role) values (b.id, p_user, 'participant')
    on conflict (booking_id, profile_id) do update set status = 'accepted';
  select display_name into me from profiles where id = p_user;
  perform notify(b.organizer_id, 'invite_accepted', coalesce(me, 'Someone') || ' joined ' || res.name, 'via your link',
    'join:' || b.id || ':' || p_user, '/bookings/' || b.id);
  return b.id;
end $$;

-- reports can carry one photo (client-side downscaled JPEG data URL)
drop function report_incident(uuid, uuid, uuid, text);
create function report_incident(p_user uuid, p_resource uuid, p_booking uuid, p_description text, p_photo text default null) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare id_ uuid; res_ uuid := p_resource;
begin
  perform require_resident(p_user);
  if p_booking is not null then select resource_id into res_ from bookings where id = p_booking; end if;
  insert into incident_reports (reporter_id, resource_id, booking_id, description, photo)
  values (p_user, res_, p_booking, p_description, nullif(p_photo, '')) returning id into id_;
  return id_;
end $$;

-- who is booked when (names are public inside the dorm: that is the point of this version)
create function day_roster(p_from timestamptz, p_to timestamptz)
returns table (booking_id uuid, resource_id uuid, start_at timestamptz, end_at timestamptz, status text, headcount int,
               organizer_id uuid, organizer_name text, join_token text, people text[])
language sql stable security definer set search_path = public, pg_temp as $$
  select b.id, b.resource_id, b.start_at, b.end_at, b.status, b.headcount, b.organizer_id, o.display_name, b.join_token,
         (select array_agg(p.display_name order by (bp.role = 'organizer') desc, bp.joined_at) from booking_participants bp
            join profiles p on p.id = bp.profile_id where bp.booking_id = b.id and bp.status = 'accepted')
  from bookings b join profiles o on o.id = b.organizer_id
  where b.status in ('confirmed', 'checked_in') and b.start_at < p_to and b.end_at > p_from
  order by b.start_at
$$;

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
