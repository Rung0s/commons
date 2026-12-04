-- COMMONS 0011: a line for taken slots, and contact details.
-- People can get in line for a booked slot. When it frees up, everybody in line is told at once (no hold,
-- no auto-booking: first to book wins). Residents may store a phone number and a real email for notices.

alter table profiles add column if not exists phone text check (phone is null or char_length(phone) between 7 and 24);
alter table profiles add column if not exists contact_email text check (contact_email is null or (char_length(contact_email) <= 120 and contact_email = lower(contact_email)));

alter table waitlist_entries drop constraint if exists waitlist_entries_status_check;
alter table waitlist_entries add constraint waitlist_entries_status_check
  check (status in ('waiting', 'offered', 'accepted', 'expired', 'withdrawn', 'notified'));

create or replace function process_waitlist(p_leaves uuid[], p_range tstzrange) returns int
language plpgsql as $$
declare e record; res resources; leaves uuid[]; n int := 0; now_ timestamptz := app_now(); others text;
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
    if res.status <> 'active' then continue; end if;
    if exists (select 1 from resource_occupancies o
               where o.resource_id = any(leaves) and o.during && tstzrange(e.start_at, e.end_at, '[)')) then continue; end if;
    if not person_can_book(e.profile_id, res, e.start_at, e.end_at, now_) then continue; end if;
    select string_agg(split_part(p.display_name, ' ', 1), ', ' order by w2.created_at) into others
      from waitlist_entries w2 join profiles p on p.id = w2.profile_id
      where w2.resource_id = e.resource_id and w2.status = 'waiting' and w2.id <> e.id
        and tstzrange(w2.start_at, w2.end_at, '[)') && tstzrange(e.start_at, e.end_at, '[)');
    update waitlist_entries set status = 'notified' where id = e.id;
    perform notify(e.profile_id, 'waitlist_offer', res.name || ' just freed up',
      'The slot you queued for is free. First to book gets it, nothing is held for you.'
        || coalesce(' Also in line: ' || others || '. Share the room?', ''),
      'q:' || e.id, '/resources/' || res.slug || '?date=' || local_date(e.start_at));
    n := n + 1;
  end loop;
  return n;
end $$;

-- the queue for one spot, with phone numbers (people in line can coordinate; numbers stay inside the signed-in dorm)
create or replace function spot_queue(p_resource uuid)
returns table (entry_id uuid, profile_id uuid, display_name text, phone text, start_at timestamptz, end_at timestamptz)
language sql stable security definer set search_path = public, pg_temp as $$
  select w.id, w.profile_id, p.display_name, p.phone, w.start_at, w.end_at
  from waitlist_entries w join profiles p on p.id = w.profile_id
  where w.resource_id = p_resource and w.status = 'waiting' and w.end_at > app_now()
  order by w.created_at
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
