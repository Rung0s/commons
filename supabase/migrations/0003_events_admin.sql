-- COMMONS 0003: events, moderation, admin operations, devices, read models.

-- ------------------------------------------------------------------ events
create function propose_event(
  p_user uuid, p_title text, p_description text, p_category text, p_resource uuid,
  p_start timestamptz, p_end timestamptz, p_headcount int, p_visibility text, p_permissions boolean
) returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare res resources; pol booking_policies; now_ timestamptz := app_now(); pid uuid; status_ text; restr restrictions;
begin
  perform require_resident(p_user);
  restr := active_restriction(p_user, now_);
  if restr.id is not null then perform app_fail('ACCOUNT_RESTRICTED', restr.ends_at::text); end if;
  select * into res from resources where id = p_resource;
  if not found or not res.bookable or res.kind = 'seat' or res.status <> 'active' then perform app_fail('RESOURCE_UNAVAILABLE'); end if;
  pol := policy_for(res.category, now_);
  if p_start <= now_ or p_end <= p_start then perform app_fail('INVALID_SLOT'); end if;
  if minutes_between(p_start, p_end) > pol.event_max_minutes then perform app_fail('DURATION_LIMIT', pol.event_max_minutes::text); end if;
  if p_headcount < 1 or p_headcount > res.capacity then perform app_fail('CAPACITY_EXCEEDED', res.capacity::text); end if;
  if p_category in ('match', 'film') and not p_permissions then perform app_fail('PERMISSIONS_NOT_CONFIRMED'); end if;
  -- private birthdays take the separate admin-review path: no public voting
  status_ := case when p_category = 'birthday' and p_visibility = 'invite_only' then 'pending_decision' else 'collecting_support' end;
  insert into event_proposals (organizer_id, title, description, category, resource_id, start_at, end_at, headcount,
                               visibility, status, support_threshold, permissions_confirmed)
  values (p_user, trim(p_title), p_description, p_category, p_resource, p_start, p_end, p_headcount,
          p_visibility, status_, pol.event_threshold, p_permissions)
  returning id into pid;
  insert into event_support (proposal_id, profile_id) values (pid, p_user);
  return pid;
end $$;

create function support_event(p_user uuid, p_proposal uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare e event_proposals; n int;
begin
  perform require_resident(p_user);
  select * into e from event_proposals where id = p_proposal for update;
  if not found then perform app_fail('NOT_FOUND'); end if;
  if e.status <> 'collecting_support' or e.visibility = 'invite_only' then perform app_fail('INVALID_STATE'); end if;
  insert into event_support (proposal_id, profile_id) values (p_proposal, p_user) on conflict do nothing;   -- no duplicate supporters
  select count(*) into n from event_support where proposal_id = p_proposal;
  if n >= e.support_threshold then update event_proposals set status = 'pending_decision' where id = p_proposal; end if;
end $$;

create function withdraw_event(p_user uuid, p_proposal uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare e event_proposals;
begin
  select * into e from event_proposals where id = p_proposal for update;
  if not found or e.organizer_id <> p_user then perform app_fail('NOT_AUTHORIZED'); end if;
  if e.status not in ('collecting_support', 'pending_decision') then perform app_fail('INVALID_STATE'); end if;
  update event_proposals set status = 'withdrawn' where id = p_proposal;
end $$;

-- Approval atomically validates real availability and creates the event reservation.
-- If the slot is taken it FAILS (nothing is displaced); the moderator rejects with an alternate-time note.
create function decide_event(p_actor uuid, p_proposal uuid, p_approve boolean, p_note text) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare e event_proposals; bid uuid;
begin
  if not is_staff(p_actor) then perform app_fail('NOT_AUTHORIZED'); end if;
  select * into e from event_proposals where id = p_proposal for update;
  if not found then perform app_fail('NOT_FOUND'); end if;
  if e.status <> 'pending_decision' then perform app_fail('INVALID_STATE', e.status); end if;
  if not p_approve then
    update event_proposals set status = 'rejected', decided_by = p_actor, decision_note = p_note, decided_at = app_now() where id = p_proposal;
    perform notify(e.organizer_id, 'event_decision', 'Event proposal not approved: ' || e.title, coalesce(p_note, ''), 'ev:' || e.id || ':decision', '/events');
    perform audit(p_actor, 'event.reject', 'event', e.id::text, p_note);
    return null;
  end if;
  bid := _create_booking_core(e.organizer_id, e.resource_id, e.start_at, e.end_at, e.headcount, 'event:' || e.id, 'event', e.id);
  update event_proposals set status = 'approved', decided_by = p_actor, decision_note = p_note, decided_at = app_now(), booking_id = bid where id = p_proposal;
  insert into event_attendees (proposal_id, profile_id, status) values (e.id, e.organizer_id, 'joined') on conflict do nothing;
  perform notify(e.organizer_id, 'event_decision', 'Event approved: ' || e.title, coalesce(p_note, 'Your event is on the calendar.'), 'ev:' || e.id || ':decision', '/events');
  perform audit(p_actor, 'event.approve', 'event', e.id::text, p_note, jsonb_build_object('booking', bid));
  return bid;
end $$;

create function join_event(p_user uuid, p_proposal uuid) returns text
language plpgsql security definer set search_path = public, pg_temp as $$
declare e event_proposals; n int; st text;
begin
  perform require_resident(p_user);
  select * into e from event_proposals where id = p_proposal for update;
  if not found or e.status <> 'approved' then perform app_fail('INVALID_STATE'); end if;
  if e.visibility = 'invite_only' and e.organizer_id <> p_user
     and not exists (select 1 from event_attendees where proposal_id = e.id and profile_id = p_user) then
    perform app_fail('NOT_FOUND');
  end if;
  if exists (select 1 from event_attendees where proposal_id = e.id and profile_id = p_user) then
    return (select status from event_attendees where proposal_id = e.id and profile_id = p_user);
  end if;
  select count(*) into n from event_attendees where proposal_id = e.id and status = 'joined';
  st := case when n < e.headcount then 'joined' else 'waitlisted' end;
  insert into event_attendees (proposal_id, profile_id, status) values (e.id, p_user, st);
  return st;
end $$;

-- invite-only events: the organizer adds residents by exact resident code (non-enumerating)
create function event_add_by_code(p_user uuid, p_proposal uuid, p_code text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare e event_proposals; target uuid; n int;
begin
  select * into e from event_proposals where id = p_proposal for update;
  if not found or e.organizer_id <> p_user or e.status <> 'approved' then perform app_fail('NOT_AUTHORIZED'); end if;
  if (select count(*) from invite_attempts where profile_id = p_user and at > app_now() - interval '1 hour') >= 30 then perform app_fail('RATE_LIMITED'); end if;
  insert into invite_attempts (profile_id) values (p_user);
  select p.id into target from profiles p where p.resident_code = upper(trim(p_code)) and is_active_resident(p.id);
  if target is null then return; end if;
  select count(*) into n from event_attendees where proposal_id = e.id and status = 'joined';
  insert into event_attendees (proposal_id, profile_id, status)
  values (e.id, target, case when n < e.headcount then 'joined' else 'waitlisted' end) on conflict do nothing;
end $$;

create function leave_event(p_user uuid, p_proposal uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare e event_proposals; was text; nxt uuid;
begin
  select * into e from event_proposals where id = p_proposal for update;
  if not found then perform app_fail('NOT_FOUND'); end if;
  delete from event_attendees where proposal_id = p_proposal and profile_id = p_user and profile_id <> e.organizer_id returning status into was;
  if was = 'joined' then
    select profile_id into nxt from event_attendees where proposal_id = p_proposal and status = 'waitlisted' order by created_at limit 1;
    if nxt is not null then
      update event_attendees set status = 'joined' where proposal_id = p_proposal and profile_id = nxt;
      perform notify(nxt, 'event_waitlist', 'You are in: ' || e.title, 'A place opened up.', 'ev:' || e.id || ':promote:' || nxt, '/events');
    end if;
  end if;
end $$;

-- ------------------------------------------------------------------ incidents, appeals, moderation
create function report_incident(p_user uuid, p_resource uuid, p_booking uuid, p_description text) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare id_ uuid;
begin
  perform require_resident(p_user);
  insert into incident_reports (reporter_id, resource_id, booking_id, description) values (p_user, p_resource, p_booking, p_description) returning id into id_;
  return id_;
end $$;

create function file_appeal(p_user uuid, p_restriction uuid, p_message text) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare id_ uuid;
begin
  if not exists (select 1 from restrictions where id = p_restriction and profile_id = p_user) then perform app_fail('NOT_FOUND'); end if;
  begin
    insert into appeals (restriction_id, profile_id, message) values (p_restriction, p_user, p_message) returning id into id_;
  exception when unique_violation then perform app_fail('DUPLICATE_APPEAL');
  end;
  return id_;
end $$;

-- decision is explicit and recorded; reversal lifts the restriction
create function decide_appeal(p_actor uuid, p_appeal uuid, p_reverse boolean, p_note text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare a appeals;
begin
  if not is_staff(p_actor) then perform app_fail('NOT_AUTHORIZED'); end if;
  select * into a from appeals where id = p_appeal for update;
  if not found or a.status <> 'open' then perform app_fail('INVALID_STATE'); end if;
  update appeals set status = case when p_reverse then 'reversed' else 'upheld' end,
    decided_by = p_actor, decision_note = p_note, decided_at = app_now() where id = a.id;
  if p_reverse then
    update restrictions set status = 'reversed', reversed_by = p_actor, reversed_reason = p_note, reversed_at = app_now()
    where id = a.restriction_id;
  end if;
  perform notify(a.profile_id, 'appeal_decision', 'Appeal ' || case when p_reverse then 'accepted' else 'declined' end, coalesce(p_note, ''), 'appeal:' || a.id, '/profile');
  perform audit(p_actor, 'appeal.decide', 'appeal', a.id::text, p_note, jsonb_build_object('reversed', p_reverse));
end $$;

-- manual check-in exception (connectivity/device issues). Reason required and audited.
create function moderator_checkin(p_actor uuid, p_booking uuid, p_reason text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare b bookings; now_ timestamptz := app_now();
begin
  if not is_staff(p_actor) then perform app_fail('NOT_AUTHORIZED'); end if;
  if coalesce(trim(p_reason), '') = '' then perform app_fail('REASON_REQUIRED'); end if;
  select * into b from bookings where id = p_booking for update;
  if not found then perform app_fail('NOT_FOUND'); end if;
  if b.status = 'no_show' then
    -- reinstate: the physical slot must still be free
    begin
      insert into resource_occupancies (resource_id, booking_id, kind, during)
        select l, b.id, case when b.kind = 'event' then 'event' else 'booking' end, tstzrange(b.start_at, b.end_at, '[)')
        from resource_leaves(b.resource_id) l;
    exception when exclusion_violation then perform app_fail('RESOURCE_UNAVAILABLE', 'slot was re-booked');
    end;
    update person_commitments set during = tstzrange(b.start_at, b.end_at, '[)') where booking_id = b.id;
    update restrictions set status = 'reversed', reversed_by = p_actor, reversed_reason = 'manual check-in: ' || p_reason, reversed_at = now_
      where booking_id = b.id and status = 'active';
  elsif b.status <> 'confirmed' then
    perform app_fail('INVALID_STATE', b.status);
  end if;
  update bookings set status = 'checked_in', checked_in_at = now_ where id = b.id;
  insert into checkin_events (booking_id, profile_id, method, actor_id, reason) values (b.id, b.organizer_id, 'manual', p_actor, p_reason);
  perform audit(p_actor, 'checkin.manual', 'booking', b.id::text, p_reason);
end $$;

-- ------------------------------------------------------------------ admin
create function admin_cancel_booking(p_actor uuid, p_booking uuid, p_reason text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare b bookings; now_ timestamptz := app_now(); r record;
begin
  if not is_staff(p_actor) then perform app_fail('NOT_AUTHORIZED'); end if;
  if coalesce(trim(p_reason), '') = '' then perform app_fail('REASON_REQUIRED'); end if;
  select * into b from bookings where id = p_booking for update;
  if not found then perform app_fail('NOT_FOUND'); end if;
  if b.status not in ('confirmed', 'checked_in') then perform app_fail('INVALID_STATE', b.status); end if;
  update bookings set status = 'cancelled', cancelled_at = now_, cancelled_by = p_actor, cancel_reason = p_reason where id = b.id;
  update invitations set status = 'revoked', responded_at = now_ where booking_id = b.id and status = 'pending';
  for r in select profile_id from booking_participants where booking_id = b.id and status = 'accepted' loop
    perform notify(r.profile_id, 'booking_cancelled', 'Booking cancelled by staff', p_reason, 'b:' || b.id || ':admincancel:' || r.profile_id, '/bookings');
  end loop;
  perform _free_booking(b, null);
  perform audit(p_actor, 'booking.cancel', 'booking', b.id::text, p_reason);
end $$;

-- closing a resource/area: blocks all descendants. Existing bookings are never silently dropped.
create function admin_close_resource(p_actor uuid, p_resource uuid, p_start timestamptz, p_end timestamptz,
                                     p_reason text, p_cancel_conflicts boolean) returns uuid
language plpgsql security definer set search_path = public, pg_temp as $$
declare leaves uuid[]; cid uuid; conflicts uuid[]; bid uuid;
begin
  if not has_role(p_actor, 'admin') then perform app_fail('NOT_AUTHORIZED'); end if;
  if coalesce(trim(p_reason), '') = '' then perform app_fail('REASON_REQUIRED'); end if;
  if p_end <= p_start then perform app_fail('INVALID_SLOT'); end if;
  select array_agg(x) into leaves from resource_leaves(p_resource) x;
  perform app_lock(array(select 'r:' || l from unnest(leaves) l));
  perform expire_holds();
  select array_agg(distinct o.booking_id) into conflicts from resource_occupancies o
    where o.resource_id = any(leaves) and o.during && tstzrange(p_start, p_end, '[)') and o.booking_id is not null;
  if conflicts is not null then
    if not p_cancel_conflicts then perform app_fail('CLOSURE_CONFLICTS', array_to_string(conflicts, ',')); end if;
    foreach bid in array conflicts loop
      perform admin_cancel_booking(p_actor, bid, 'Closure: ' || p_reason);
    end loop;
  end if;
  delete from resource_occupancies o where o.resource_id = any(leaves) and o.kind = 'hold' and o.during && tstzrange(p_start, p_end, '[)');
  insert into closures (resource_id, start_at, end_at, reason, created_by) values (p_resource, p_start, p_end, p_reason, p_actor) returning id into cid;
  insert into resource_occupancies (resource_id, kind, during, closure_id)
    select l, 'closure', tstzrange(p_start, p_end, '[)'), cid from unnest(leaves) l;
  perform audit(p_actor, 'resource.close', 'resource', p_resource::text, p_reason, jsonb_build_object('closure', cid, 'cancelled', coalesce(conflicts, '{}')));
  return cid;
end $$;

create function admin_reopen(p_actor uuid, p_closure uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare c closures; leaves uuid[];
begin
  if not has_role(p_actor, 'admin') then perform app_fail('NOT_AUTHORIZED'); end if;
  select * into c from closures where id = p_closure for update;
  if not found then perform app_fail('NOT_FOUND'); end if;
  select array_agg(distinct resource_id) into leaves from resource_occupancies where closure_id = c.id;
  delete from resource_occupancies where closure_id = c.id;
  delete from closures where id = c.id;
  perform audit(p_actor, 'resource.reopen', 'resource', c.resource_id::text, null);
  if leaves is not null then perform process_waitlist(leaves, tstzrange(c.start_at, c.end_at, '[)')); end if;
end $$;

-- roster management; deactivation resolves FUTURE reservations under an explicit policy:
--   future bookings organized by the resident are cancelled, their accepted participations
--   removed, pending invitations revoked. Past records are untouched.
create function admin_set_membership(p_actor uuid, p_email text, p_active boolean, p_reason text, p_room text default null) returns int
language plpgsql security definer set search_path = public, pg_temp as $$
declare uid uuid; b record; n int := 0; now_ timestamptz := app_now(); em text := lower(trim(p_email));
begin
  if not has_role(p_actor, 'admin') then perform app_fail('NOT_AUTHORIZED'); end if;
  if coalesce(trim(p_reason), '') = '' then perform app_fail('REASON_REQUIRED'); end if;
  insert into resident_memberships (email, active, room_label, deactivated_at)
  values (em, p_active, p_room, case when p_active then null else now_ end)
  on conflict (email) do update set active = excluded.active, room_label = coalesce(excluded.room_label, resident_memberships.room_label),
    deactivated_at = case when excluded.active then null else now_ end;
  if not p_active then
    select id into uid from profiles where email = em;
    if uid is not null then
      for b in select id from bookings where organizer_id = uid and status = 'confirmed' and start_at > now_ loop
        perform admin_cancel_booking(p_actor, b.id, 'Residency deactivated: ' || p_reason);
        n := n + 1;
      end loop;
      for b in select bp.booking_id from booking_participants bp join bookings k on k.id = bp.booking_id
               where bp.profile_id = uid and bp.status = 'accepted' and bp.role = 'participant' and k.status = 'confirmed' and k.start_at > now_ loop
        update booking_participants set status = 'removed' where booking_id = b.booking_id and profile_id = uid;
        delete from person_commitments where booking_id = b.booking_id and profile_id = uid;
      end loop;
      update invitations set status = 'revoked', responded_at = now_ where invitee_id = uid and status = 'pending';
      update waitlist_entries set status = 'withdrawn' where profile_id = uid and status in ('waiting', 'offered');
    end if;
  end if;
  perform audit(p_actor, case when p_active then 'membership.activate' else 'membership.deactivate' end, 'membership', em, p_reason);
  return n;
end $$;

create function admin_grant_role(p_actor uuid, p_profile uuid, p_role text, p_grant boolean, p_reason text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not has_role(p_actor, 'admin') then perform app_fail('NOT_AUTHORIZED'); end if;
  if p_grant then
    insert into role_assignments (profile_id, role, granted_by) values (p_profile, p_role, p_actor) on conflict do nothing;
  else
    if p_role = 'admin' and (select count(*) from role_assignments where role = 'admin') <= 1 then perform app_fail('LAST_ADMIN'); end if;
    delete from role_assignments where profile_id = p_profile and role = p_role;
  end if;
  perform audit(p_actor, case when p_grant then 'role.grant' else 'role.revoke' end, 'profile', p_profile::text, p_reason, jsonb_build_object('role', p_role));
end $$;

-- new policy versions apply from an effective date; they never rewrite existing bookings
create function admin_publish_policy(p_actor uuid, p_category text, p_effective timestamptz, p_values jsonb, p_note text) returns int
language plpgsql security definer set search_path = public, pg_temp as $$
declare base booking_policies; v int;
begin
  if not has_role(p_actor, 'admin') then perform app_fail('NOT_AUTHORIZED'); end if;
  if p_effective < app_now() then perform app_fail('EFFECTIVE_DATE_PAST', 'policies take effect in the future'); end if;
  base := policy_for(p_category, app_now());
  select coalesce(max(version), 0) + 1 into v from booking_policies where category is not distinct from p_category;
  insert into booking_policies (version, category, effective_from, slot_minutes, max_minutes, chain_max_count, chain_max_minutes,
    chain_gap_minutes, advance_days, daily_minutes, max_outstanding, checkin_grace_minutes, checkin_early_minutes,
    event_threshold, event_max_minutes, waitlist_hold_minutes, note, created_by)
  values (v, p_category, p_effective,
    coalesce((p_values->>'slot_minutes')::int, base.slot_minutes), coalesce((p_values->>'max_minutes')::int, base.max_minutes),
    coalesce((p_values->>'chain_max_count')::int, base.chain_max_count), coalesce((p_values->>'chain_max_minutes')::int, base.chain_max_minutes),
    coalesce((p_values->>'chain_gap_minutes')::int, base.chain_gap_minutes), coalesce((p_values->>'advance_days')::int, base.advance_days),
    coalesce((p_values->>'daily_minutes')::int, base.daily_minutes), coalesce((p_values->>'max_outstanding')::int, base.max_outstanding),
    coalesce((p_values->>'checkin_grace_minutes')::int, base.checkin_grace_minutes), coalesce((p_values->>'checkin_early_minutes')::int, base.checkin_early_minutes),
    coalesce((p_values->>'event_threshold')::int, base.event_threshold), coalesce((p_values->>'event_max_minutes')::int, base.event_max_minutes),
    coalesce((p_values->>'waitlist_hold_minutes')::int, base.waitlist_hold_minutes), p_note, p_actor);
  perform audit(p_actor, 'policy.publish', 'policy', coalesce(p_category, 'all') || ':v' || v, p_note, p_values);
  return v;
end $$;

create function admin_update_resource(p_actor uuid, p_resource uuid, p_values jsonb, p_reason text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare r resources;
begin
  if not has_role(p_actor, 'admin') then perform app_fail('NOT_AUTHORIZED'); end if;
  if coalesce(trim(p_reason), '') = '' then perform app_fail('REASON_REQUIRED'); end if;
  select * into r from resources where id = p_resource for update;
  if not found then perform app_fail('NOT_FOUND'); end if;
  update resources set
    name = coalesce(p_values->>'name', name),
    capacity = coalesce((p_values->>'capacity')::int, capacity),
    status = coalesce(p_values->>'status', status),
    open_min = coalesce((p_values->>'open_min')::int, open_min),
    close_min = coalesce((p_values->>'close_min')::int, close_min),
    rules = coalesce(p_values->>'rules', rules)
  where id = p_resource;
  perform audit(p_actor, 'resource.update', 'resource', p_resource::text, p_reason, p_values);
end $$;

create function admin_hours_exception(p_actor uuid, p_resource uuid, p_date date, p_closed boolean, p_open int, p_close int, p_reason text) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not has_role(p_actor, 'admin') then perform app_fail('NOT_AUTHORIZED'); end if;
  if coalesce(trim(p_reason), '') = '' then perform app_fail('REASON_REQUIRED'); end if;
  delete from hours_exceptions where on_date = p_date and resource_id is not distinct from p_resource;
  insert into hours_exceptions (resource_id, on_date, closed, open_min, close_min, reason) values (p_resource, p_date, p_closed, p_open, p_close, p_reason);
  perform audit(p_actor, 'hours.exception', 'resource', coalesce(p_resource::text, 'all'), p_reason, jsonb_build_object('date', p_date, 'closed', p_closed));
end $$;

create function admin_set_access(p_actor uuid, p_enabled boolean) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not has_role(p_actor, 'admin') then perform app_fail('NOT_AUTHORIZED'); end if;
  insert into app_settings (key, value) values ('access_enabled', to_jsonb(p_enabled))
    on conflict (key) do update set value = excluded.value, updated_at = now();
  perform audit(p_actor, 'access.set', 'settings', 'access_enabled', null, jsonb_build_object('enabled', p_enabled));
end $$;

create function admin_add_domain(p_actor uuid, p_domain text, p_add boolean) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not has_role(p_actor, 'admin') then perform app_fail('NOT_AUTHORIZED'); end if;
  if p_add then insert into allowed_email_domains values (lower(trim(p_domain))) on conflict do nothing;
  else delete from allowed_email_domains where domain = lower(trim(p_domain)); end if;
  perform audit(p_actor, 'domain.' || case when p_add then 'add' else 'remove' end, 'domain', lower(trim(p_domain)), null);
end $$;

-- ------------------------------------------------------------------ devices (display mode)
create function device_provision(p_actor uuid, p_resource uuid, p_name text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare tok text := encode(gen_random_bytes(24), 'hex'); did uuid;
begin
  if not has_role(p_actor, 'admin') then perform app_fail('NOT_AUTHORIZED'); end if;
  insert into devices (resource_id, name, token_hash, created_by)
  values (p_resource, p_name, encode(digest(tok, 'sha256'), 'hex'), p_actor) returning id into did;
  perform audit(p_actor, 'device.provision', 'device', did::text, null);
  -- the token is shown exactly once; only its hash is stored
  return jsonb_build_object('id', did, 'token', tok);
end $$;

create function device_revoke(p_actor uuid, p_device uuid) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not has_role(p_actor, 'admin') then perform app_fail('NOT_AUTHORIZED'); end if;
  update devices set revoked_at = app_now() where id = p_device and revoked_at is null;
  perform audit(p_actor, 'device.revoke', 'device', p_device::text, null);
end $$;

-- Display payload: room status only. No names, no emails, no account tokens.
create function device_status(p_device uuid, p_token text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare d devices; res resources; now_ timestamptz := app_now(); cur record; nxt jsonb; closed_ boolean; status_ text;
begin
  select * into d from devices where id = p_device and token_hash = encode(digest(p_token, 'sha256'), 'hex') and revoked_at is null;
  if not found then perform app_fail('DEVICE_REJECTED'); end if;
  update devices set last_seen_at = now_ where id = d.id;
  select * into res from resources where id = d.resource_id;
  select b.status, b.start_at, b.end_at, b.checkin_deadline into cur from bookings b
    where b.resource_id = res.id and b.status in ('confirmed', 'checked_in') and b.start_at <= now_ and b.end_at > now_
    order by b.start_at limit 1;
  select exists (select 1 from resource_occupancies o where o.kind = 'closure' and o.resource_id in (select resource_leaves(res.id)) and o.during @> now_) into closed_;
  status_ := case
    when res.status <> 'active' then 'maintenance'
    when closed_ then 'closed'
    when cur.status = 'checked_in' then 'in_use'
    when cur.status = 'confirmed' then 'reserved'
    else 'free' end;
  select coalesce(jsonb_agg(jsonb_build_object('start', b.start_at, 'end', b.end_at, 'status', b.status) order by b.start_at), '[]'::jsonb)
    into nxt from (select * from bookings where resource_id = res.id and status in ('confirmed', 'checked_in') and end_at > now_
                   order by start_at limit 6) b;
  return jsonb_build_object('server_now', now_, 'resource', res.name, 'status', status_,
    'current', case when cur.start_at is null then null else jsonb_build_object('start', cur.start_at, 'end', cur.end_at, 'status', cur.status) end,
    'upcoming', nxt, 'qr_token', res.qr_token);
end $$;

-- ------------------------------------------------------------------ read models (no identities)
-- busy blocks for every bookable resource in a window (physical + closures + holds)
create function busy_blocks(p_from timestamptz, p_to timestamptz)
returns table (resource_id uuid, start_at timestamptz, end_at timestamptz, kind text, booking_status text)
language sql stable security definer set search_path = public, pg_temp as $$
  select m.resource_id, lower(o.during), upper(o.during), o.kind, b.status
  from resource_occupancies o
  join resource_leaf_map m on m.leaf_id = o.resource_id
  join resources r on r.id = m.resource_id and r.bookable
  left join bookings b on b.id = o.booking_id
  where o.during && tstzrange(p_from, p_to, '[)') and (o.kind <> 'hold' or o.hold_until > app_now())
  group by m.resource_id, o.during, o.kind, b.status
$$;

create function utilization(p_from timestamptz, p_to timestamptz)
returns table (resource_id uuid, name text, category text, bookings bigint, booked_hours numeric, checked_in bigint, no_shows bigint, cancelled bigint)
language sql stable security definer set search_path = public, pg_temp as $$
  select r.id, r.name, r.category,
    count(b.id) filter (where b.status in ('confirmed', 'checked_in', 'completed', 'no_show')),
    coalesce(round(sum(minutes_between(b.start_at, coalesce(b.released_at, b.end_at))) filter (where b.status in ('checked_in', 'completed')) / 60.0, 1), 0),
    count(b.id) filter (where b.checked_in_at is not null),
    count(b.id) filter (where b.status = 'no_show'),
    count(b.id) filter (where b.status = 'cancelled')
  from resources r left join bookings b on b.resource_id = r.id and b.start_at >= p_from and b.start_at < p_to
  where r.bookable
  group by r.id, r.name, r.category order by r.category, r.name
$$;

-- minimum-necessary projection for authorized staff / the owner only (never public)
create view booking_overview as
  select b.id, b.resource_id, r.name as resource_name, b.organizer_id, p.display_name as organizer_name,
         b.status, b.kind, b.start_at, b.end_at, b.headcount, b.checkin_deadline, b.checked_in_at
  from bookings b join resources r on r.id = b.resource_id join profiles p on p.id = b.organizer_id;
