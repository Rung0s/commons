-- COMMONS 0007: prime-time limit is per spot (2 per spot per week, not in total); walk-up window is
-- 30 minutes; the overall outstanding cap no longer throttles people who use several spots.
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

  -- prime time (evenings, weekends): limited number of ADVANCE bookings per local week, PER SPOT (not in total).
  -- Anything starting within walkup_minutes of "now" is a walk-up booking: free for all, uncounted.
  if prime_overlap(p_start, p_end, pol) and p_start > p_now + make_interval(mins => pol.walkup_minutes) then
    select count(*) into prime_n
    from person_commitments pc join bookings bk on bk.id = pc.booking_id
    where pc.profile_id = p_person and pc.resource_id = p_res.id and pc.counts_quota and pc.role = 'organizer'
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

alter table booking_policies alter column walkup_minutes set default 30;
update booking_policies set walkup_minutes = 30, max_outstanding = 12 where category is null and version = 1;
