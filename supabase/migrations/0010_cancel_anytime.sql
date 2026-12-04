-- COMMONS 0010: the organizer can cancel until the booking is over (also after it started and nobody checked in).
create or replace function cancel_booking(p_user uuid, p_booking uuid, p_reason text default null)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare b bookings; now_ timestamptz := app_now(); inv record;
begin
  select * into b from bookings where id = p_booking for update;
  if not found then perform app_fail('NOT_FOUND'); end if;
  if b.organizer_id <> p_user then perform app_fail('NOT_AUTHORIZED'); end if;
  if b.status <> 'confirmed' then perform app_fail('INVALID_STATE', b.status); end if;
  if now_ >= b.end_at then perform app_fail('INVALID_STATE', 'already over'); end if;
  update bookings set status = 'cancelled', cancelled_at = now_, cancelled_by = p_user, cancel_reason = p_reason where id = b.id;
  update invitations set status = 'revoked', responded_at = now_ where booking_id = b.id and status = 'pending';
  for inv in select profile_id from booking_participants where booking_id = b.id and profile_id <> p_user and status = 'accepted' loop
    perform notify(inv.profile_id, 'booking_cancelled', 'Booking cancelled', 'The organizer cancelled a booking you had accepted.',
      'b:' || b.id || ':cancel:' || inv.profile_id, '/bookings');
  end loop;
  perform notify(p_user, 'booking_cancelled', 'Booking cancelled', 'Your booking was cancelled.', 'b:' || b.id || ':cancel:self');
  perform _free_booking(b, null);
end $$;
