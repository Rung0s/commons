'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { call, EngineError, one, q } from '@/lib/db';
import { errorText } from '@/lib/errors';
import { cleanPhone, emailOk, phoneOk, requireAdmin, requireResident, requireStaff } from '@/lib/session';

// ------------------------------------------------------------------ helpers
type Flash = { m?: string; e?: string };
const sep = (u: string) => (u.includes('?') ? '&' : '?');
const safeBack = (b: FormDataEntryValue | null, fallback: string) => {
  const s = typeof b === 'string' ? b : '';
  return s.startsWith('/') && !s.startsWith('//') ? s : fallback;
};
function go(back: string, f: Flash): never {
  const clean = back.replace(/([?&])(m|e)=[^&]*/g, '$1').replace(/[?&]$/, '');
  redirect(`${clean}${sep(clean)}${f.e ? 'e=' + encodeURIComponent(f.e) : 'm=' + encodeURIComponent(f.m ?? 'Done')}`);
}
const str = (f: FormData, k: string) => String(f.get(k) ?? '').trim();
const num = (f: FormData, k: string) => Number(f.get(k));

/** run an engine call; on engine error flash the code, else flash success */
async function run(back: string, ok: string, fn: () => Promise<unknown>, paths: string[] = []): Promise<never> {
  let failure: string | null = null;
  try {
    await fn();
  } catch (e) {
    if (e instanceof EngineError) failure = e.code;
    else { console.error(e); failure = 'UNKNOWN'; }
  }
  for (const p of paths) revalidatePath(p);
  revalidatePath(back.split('?')[0]);
  if (failure) go(back, { e: failure });
  go(back, { m: ok });
}

const toTs = async (date: string, mins: number) =>
  (await one<{ t: Date }>('select local_ts($1::date, $2::int) t', [date, mins]))!.t;

// ------------------------------------------------------------------ booking flow (useActionState)
export type BookState = { ok?: true; bookingId?: string; token?: string; start?: number; end?: number; error?: string; code?: string; invited?: number; waitlist?: boolean } | null;

export async function bookAction(_prev: BookState, f: FormData): Promise<BookState> {
  const s = await requireResident();
  try {
    const res = await one<{ id: string }>('select id from resources where slug = $1', [str(f, 'slug')]);
    if (!res) return { error: errorText('NOT_FOUND'), code: 'NOT_FOUND' };
    const date = str(f, 'date'), start = num(f, 'start'), dur = num(f, 'duration');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(start) || !Number.isFinite(dur)) return { error: errorText('INVALID_SLOT'), code: 'INVALID_SLOT' };
    const s0 = await toTs(date, start), s1 = await toTs(date, start + dur);
    const head = Math.max(1, num(f, 'headcount') || 1);
    const id = await call<string>('create_booking', [s.id, res.id, s0, s1, head, str(f, 'idem') || null]);
    // the engine has committed: only now do we report success
    const tok = await one<{ join_token: string }>('select join_token from bookings where id = $1', [id]);
    revalidatePath('/bookings'); revalidatePath('/');
    return { ok: true, bookingId: id, token: tok?.join_token, start, end: start + dur };
  } catch (e) {
    if (e instanceof EngineError) return { error: errorText(e.code), code: e.code };
    console.error(e);
    return { error: errorText('UNKNOWN'), code: 'UNKNOWN' };
  }
}

export async function joinWaitlistAction(f: FormData) {
  const s = await requireResident();
  const back = safeBack(f.get('back'), '/bookings');
  await run(back, 'You are on the waitlist. You will be offered the slot if it frees up; nothing is booked automatically.', async () => {
    const res = await one<{ id: string }>('select id from resources where slug = $1', [str(f, 'slug')]);
    if (!res) throw new EngineError('NOT_FOUND');
    const date = str(f, 'date'), start = num(f, 'start'), dur = num(f, 'duration');
    await call('join_waitlist', [s.id, res.id, await toTs(date, start), await toTs(date, start + dur), Math.max(1, num(f, 'headcount') || 1)]);
  }, ['/bookings']);
}
/** get in line for a slot that somebody else holds; everybody in line is told when it frees up */
export async function queueAction(f: FormData) {
  const s = await requireResident();
  const back = safeBack(f.get('back'), '/');
  await run(back, 'You are in line. If this slot frees up you get a notice and an email, and the first to book gets it.', async () => {
    const b = await one<{ resource_id: string; start_at: Date; end_at: Date; min_people: number }>(
      `select b.resource_id, b.start_at, b.end_at, r.min_people from bookings b join resources r on r.id = b.resource_id
       where b.id = $1 and b.status in ('confirmed', 'checked_in')`, [str(f, 'id')]);
    if (!b) throw new EngineError('NOT_FOUND');
    await call('join_waitlist', [s.id, b.resource_id, b.start_at, b.end_at, Math.max(1, b.min_people)]);
  }, ['/']);
}
export async function withdrawWaitlistAction(f: FormData) {
  const s = await requireResident();
  await run(safeBack(f.get('back'), '/bookings'), 'Removed from the waitlist.', () => call('withdraw_waitlist', [s.id, str(f, 'id')]));
}
export async function acceptOfferAction(f: FormData) {
  const s = await requireResident();
  let id: string | null = null;
  let failure: string | null = null;
  try { id = await call<string>('accept_offer', [s.id, str(f, 'offer')]); } catch (e) { failure = e instanceof EngineError ? e.code : 'UNKNOWN'; }
  revalidatePath('/bookings');
  if (failure || !id) go('/bookings', { e: failure ?? 'UNKNOWN' });
  redirect(`/bookings/${id}?m=${encodeURIComponent('Booked from the waitlist offer.')}`);
}

// ------------------------------------------------------------------ booking lifecycle
export async function cancelAction(f: FormData) {
  const s = await requireResident();
  await run(safeBack(f.get('back'), '/bookings'), 'Booking cancelled.', () => call('cancel_booking', [s.id, str(f, 'id'), str(f, 'reason') || null]), ['/']);
}
export async function leaveAction(f: FormData) {
  const s = await requireResident();
  await run(safeBack(f.get('back'), '/bookings'), 'You left the booking.', () => call('leave_booking', [s.id, str(f, 'id')]));
}
export async function checkinAction(f: FormData) {
  const s = await requireResident();
  const id = str(f, 'id');
  await run(safeBack(f.get('back'), `/bookings/${id}`), 'Checked in. Enjoy your session.', () => call('checkin', [s.id, id, str(f, 'qr')]), ['/']);
}
export async function releaseAction(f: FormData) {
  const s = await requireResident();
  await run(safeBack(f.get('back'), '/bookings'), 'Released. The remaining time is available to others.', () => call('release_booking', [s.id, str(f, 'id')]), ['/']);
}
export async function inviteAction(f: FormData) {
  const s = await requireResident();
  const id = str(f, 'id');
  // always the same outcome whether or not the code exists (no resident enumeration)
  await run(safeBack(f.get('back'), `/bookings/${id}`), 'If that code belongs to a resident, they have been invited.', () => call('invite_resident', [s.id, id, str(f, 'code')]));
}
export async function respondInviteAction(f: FormData) {
  const s = await requireResident();
  const accept = str(f, 'accept') === '1';
  await run(safeBack(f.get('back'), '/bookings'), accept ? 'Invitation accepted.' : 'Invitation declined.', () => call('respond_invitation', [s.id, str(f, 'id'), accept]), ['/']);
}
export async function headcountAction(f: FormData) {
  const s = await requireResident();
  const id = str(f, 'id');
  await run(safeBack(f.get('back'), `/bookings/${id}`), 'Headcount updated.', () => call('set_headcount', [s.id, id, num(f, 'headcount')]));
}

// ------------------------------------------------------------------ notifications / profile
export async function markReadAction(f: FormData) {
  const s = await requireResident();
  const id = str(f, 'id');
  if (id) await q('update notifications set read_at = now() where id = $1 and profile_id = $2', [id, s.id]);
  else await q('update notifications set read_at = now() where profile_id = $1 and read_at is null', [s.id]);
  revalidatePath('/notifications');
  redirect('/notifications');
}
export async function profileAction(f: FormData) {
  const s = await requireResident();
  const name = str(f, 'name').slice(0, 60);
  const phone = cleanPhone(str(f, 'phone')); const mail = str(f, 'contact_email').trim().toLowerCase();
  if (phone && !phoneOk(phone)) go('/profile', { e: 'BAD_CONTACT' });
  if (mail && !emailOk(mail)) go('/profile', { e: 'BAD_CONTACT' });
  await q('update profiles set display_name = coalesce(nullif($2, \'\'), display_name), notify_email = $3, directory_opt_in = $4, notify_plans = $5, phone = nullif($6, \'\'), contact_email = nullif($7, \'\') where id = $1',
    [s.id, name, f.get('notify_email') === 'on', f.get('directory') === 'on', f.get('notify_plans') === 'on', phone, mail]);
  go('/profile', { m: 'Settings saved.' });
}
export async function appealAction(f: FormData) {
  const s = await requireResident();
  await run('/profile', 'Appeal sent. A moderator will decide and you will be notified.', () => call('file_appeal', [s.id, str(f, 'id'), str(f, 'message')]));
}
export async function incidentAction(f: FormData) {
  const s = await requireResident();
  const photo = str(f, 'photo');
  await run(safeBack(f.get('back'), '/profile'), 'Report sent to the moderators. It is not visible to other residents.', async () => {
    const slug = str(f, 'slug');
    const res = slug ? await one<{ id: string }>('select id from resources where slug = $1', [slug]) : undefined;
    const booking = str(f, 'booking') || null;
    if (photo && !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(photo)) throw new EngineError('INVALID_STATE');
    await call('report_incident', [s.id, res?.id ?? null, booking, str(f, 'description'), photo || null]);
  });
}

export async function joinLinkAction(f: FormData) {
  const s = await requireResident();
  let id: string | null = null; let failure: string | null = null;
  try { id = await call<string>('join_by_link', [s.id, str(f, 'token')]); } catch (e) { failure = e instanceof EngineError ? e.code : 'UNKNOWN'; if (!(e instanceof EngineError)) console.error(e); }
  revalidatePath('/'); revalidatePath('/bookings');
  if (failure || !id) go(`/join/${encodeURIComponent(str(f, 'token'))}`, { e: failure ?? 'UNKNOWN' });
  redirect(`/bookings/${id}?m=${encodeURIComponent('You are in. You show up on the board with this booking.')}`);
}

// ------------------------------------------------------------------ watch parties
export async function createPollAction(f: FormData) {
  const s = await requireResident();
  let failure: string | null = null;
  try {
    const res = await one<{ id: string }>('select id from resources where slug = $1', [str(f, 'slug')]);
    if (!res) throw new EngineError('NOT_FOUND');
    const date = str(f, 'date'), start = num(f, 'start'), dur = num(f, 'duration');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(start) || !Number.isFinite(dur)) throw new EngineError('INVALID_SLOT');
    await call('create_watch_poll', [s.id, res.id, str(f, 'kind') === 'movie' ? 'movie' : 'match', str(f, 'title'), await toTs(date, start), await toTs(date, start + dur)]);
  } catch (e) { failure = e instanceof EngineError ? e.code : 'UNKNOWN'; if (!(e instanceof EngineError)) console.error(e); }
  revalidatePath('/');
  if (failure) go('/watch/new', { e: failure });
  go('/', { m: 'Watch party posted. Share it so people can tap "I am in".' });
}
export async function joinPollAction(f: FormData) {
  const s = await requireResident();
  await run(safeBack(f.get('back'), '/'), 'You are in.', () => call('join_watch_poll', [s.id, str(f, 'token')]), ['/']);
}
export async function leavePollAction(f: FormData) {
  const s = await requireResident();
  await run(safeBack(f.get('back'), '/'), 'You left the watch party.', () => call('leave_watch_poll', [s.id, str(f, 'id')]), ['/']);
}
export async function cancelPollAction(f: FormData) {
  const s = await requireResident();
  await run(safeBack(f.get('back'), '/'), 'Watch party cancelled.', () => call('cancel_watch_poll', [s.id, str(f, 'id')]), ['/']);
}
export async function bookPollAction(f: FormData) {
  const s = await requireResident();
  await run(safeBack(f.get('back'), '/'), 'Booked. Everyone who was in is on the booking.', () => call('book_watch_poll', [s.id, str(f, 'id')]), ['/', '/bookings']);
}

// ------------------------------------------------------------------ dorm plans
export async function createPlanAction(f: FormData) {
  const s = await requireResident();
  let failure: string | null = null;
  try {
    const date = str(f, 'date'), start = f.get('start') === '' || f.get('start') === null ? null : num(f, 'start');
    const ts = date && start !== null && Number.isFinite(start) && /^\d{4}-\d{2}-\d{2}$/.test(date) ? await toTs(date, start) : null;
    await call('create_plan', [s.id, str(f, 'title'), str(f, 'details').slice(0, 500), str(f, 'place').slice(0, 80), ts]);
  } catch (e) { failure = e instanceof EngineError ? e.code : 'UNKNOWN'; if (!(e instanceof EngineError)) console.error(e); }
  revalidatePath('/');
  if (failure) go('/plans/new', { e: failure });
  go('/#plans', { m: 'Plan posted. Others get a notification; share the link in your group to gather people.' });
}
export async function joinPlanAction(f: FormData) {
  const s = await requireResident();
  await run(safeBack(f.get('back'), '/'), 'You are in.', () => call('join_plan', [s.id, str(f, 'token')]), ['/']);
}
export async function leavePlanAction(f: FormData) {
  const s = await requireResident();
  await run(safeBack(f.get('back'), '/'), 'You are out.', () => call('leave_plan', [s.id, str(f, 'id')]), ['/']);
}
export async function cancelPlanAction(f: FormData) {
  const s = await requireResident();
  await run(safeBack(f.get('back'), '/'), 'Plan cancelled.', () => call('cancel_plan', [s.id, str(f, 'id')]), ['/']);
}

// ------------------------------------------------------------------ events
export async function proposeEventAction(f: FormData) {
  const s = await requireResident();
  let id: string | null = null; let failure: string | null = null;
  try {
    const res = await one<{ id: string }>('select id from resources where slug = $1', [str(f, 'slug')]);
    if (!res) throw new EngineError('NOT_FOUND');
    const date = str(f, 'date'), start = num(f, 'start'), dur = num(f, 'duration');
    id = await call<string>('propose_event', [s.id, str(f, 'title'), str(f, 'description') || null, str(f, 'category'), res.id,
      await toTs(date, start), await toTs(date, start + dur), Math.max(1, num(f, 'headcount') || 1), str(f, 'visibility') || 'resident', f.get('permissions') === 'on']);
  } catch (e) { failure = e instanceof EngineError ? e.code : 'UNKNOWN'; if (!(e instanceof EngineError)) console.error(e); }
  revalidatePath('/events');
  if (failure) go('/events/new', { e: failure });
  go('/events', { m: 'Proposal created. Support is not a booking: nothing is reserved until a moderator approves it.' });
}
export async function supportEventAction(f: FormData) {
  const s = await requireResident();
  await run('/events', 'Thanks, your support was counted once.', () => call('support_event', [s.id, str(f, 'id')]));
}
export async function joinEventAction(f: FormData) {
  const s = await requireResident();
  await run('/events', 'Registered. If the event is full you are on its waitlist.', () => call('join_event', [s.id, str(f, 'id')]));
}
export async function leaveEventAction(f: FormData) {
  const s = await requireResident();
  await run('/events', 'You left the event.', () => call('leave_event', [s.id, str(f, 'id')]));
}
export async function withdrawEventAction(f: FormData) {
  const s = await requireResident();
  await run('/events', 'Proposal withdrawn.', () => call('withdraw_event', [s.id, str(f, 'id')]));
}

// ------------------------------------------------------------------ staff
export async function decideEventAction(f: FormData) {
  const s = await requireStaff();
  const approve = str(f, 'decision') === 'approve';
  await run('/admin/moderation', approve ? 'Approved: the room is now reserved for the event.' : 'Rejected.',
    () => call('decide_event', [s.id, str(f, 'id'), approve, str(f, 'note') || null]), ['/events']);
}
export async function decideAppealAction(f: FormData) {
  const s = await requireStaff();
  const reverse = str(f, 'decision') === 'reverse';
  await run('/admin/moderation', reverse ? 'Restriction reversed.' : 'Appeal declined.', () => call('decide_appeal', [s.id, str(f, 'id'), reverse, str(f, 'note') || null]));
}
export async function manualCheckinAction(f: FormData) {
  const s = await requireStaff();
  await run('/admin/moderation', 'Manual check-in recorded in the audit log.', () => call('moderator_checkin', [s.id, str(f, 'id'), str(f, 'reason')]));
}
export async function incidentHandledAction(f: FormData) {
  const s = await requireStaff();
  await run('/admin/moderation', 'Incident closed.', () =>
    q("update incident_reports set status = 'closed', handled_by = $2, handler_note = $3 where id = $1", [str(f, 'id'), s.id, str(f, 'note') || null]));
}
export async function adminCancelAction(f: FormData) {
  const s = await requireStaff();
  await run(safeBack(f.get('back'), '/admin'), 'Booking cancelled; participants were notified.', () => call('admin_cancel_booking', [s.id, str(f, 'id'), str(f, 'reason')]));
}

// ------------------------------------------------------------------ admin
export async function updateResourceAction(f: FormData) {
  const s = await requireAdmin();
  const vals: Record<string, unknown> = { name: str(f, 'name'), capacity: num(f, 'capacity'), status: str(f, 'status'),
    open_min: num(f, 'open_min'), close_min: num(f, 'close_min'), rules: str(f, 'rules') };
  await run('/admin/resources', 'Resource updated. Existing bookings are untouched.', () => call('admin_update_resource', [s.id, str(f, 'id'), JSON.stringify(vals), str(f, 'reason')]), ['/', '/explore']);
}
export async function closeResourceAction(f: FormData) {
  const s = await requireAdmin();
  await run('/admin/resources', 'Closure created.', async () => {
    const date = str(f, 'date'), a = num(f, 'start'), b = num(f, 'end');
    await call('admin_close_resource', [s.id, str(f, 'id'), await toTs(date, a), await toTs(date, b), str(f, 'reason'), f.get('cancel') === 'on']);
  }, ['/', '/explore']);
}
export async function reopenAction(f: FormData) {
  const s = await requireAdmin();
  await run('/admin/resources', 'Closure removed.', () => call('admin_reopen', [s.id, str(f, 'id')]), ['/', '/explore']);
}
export async function hoursExceptionAction(f: FormData) {
  const s = await requireAdmin();
  const closed = f.get('closed') === 'on';
  await run('/admin/resources', 'Hours exception saved.', () => call('admin_hours_exception',
    [s.id, str(f, 'id') || null, str(f, 'date'), closed, closed ? null : num(f, 'open'), closed ? null : num(f, 'close'), str(f, 'reason')]));
}
export async function publishPolicyAction(f: FormData) {
  const s = await requireAdmin();
  const keys = ['slot_minutes', 'max_minutes', 'chain_max_count', 'chain_max_minutes', 'chain_gap_minutes', 'advance_days', 'daily_minutes',
    'max_outstanding', 'checkin_grace_minutes', 'event_threshold', 'event_max_minutes', 'waitlist_hold_minutes'];
  const vals: Record<string, number> = {};
  for (const k of keys) { const v = str(f, k); if (v !== '') vals[k] = Number(v); }
  const cat = str(f, 'category') || null;
  await run('/admin/policies', 'Policy version published. It applies from its effective time and never rewrites existing bookings.',
    async () => {
      const when = await one<{ t: Date }>('select (($1::date)::timestamp at time zone \'Europe/Rome\') t', [str(f, 'effective')]);
      await call('admin_publish_policy', [s.id, cat, when!.t, JSON.stringify(vals), str(f, 'note') || null]);
    });
}
export async function membershipAction(f: FormData) {
  const s = await requireAdmin();
  const active = str(f, 'active') === '1';
  await run('/admin/residents', active ? 'Resident approved.' : 'Resident deactivated; their future bookings were cancelled.', () =>
    call('admin_set_membership', [s.id, str(f, 'email'), active, str(f, 'reason') || 'admin action', str(f, 'room') || null]));
}
export async function roleAction(f: FormData) {
  const s = await requireAdmin();
  await run('/admin/residents', 'Role updated.', () => call('admin_grant_role', [s.id, str(f, 'profile'), str(f, 'role'), str(f, 'grant') === '1', str(f, 'reason') || 'admin action']));
}
export async function domainAction(f: FormData) {
  const s = await requireAdmin();
  await run('/admin/residents', 'Domain list updated.', () => call('admin_add_domain', [s.id, str(f, 'domain'), str(f, 'add') === '1']));
}
export async function accessAction(f: FormData) {
  const s = await requireAdmin();
  const on = str(f, 'enabled') === '1';
  await run('/admin', on ? 'Resident access is now OPEN.' : 'Resident access is now CLOSED.', () => call('admin_set_access', [s.id, on]), ['/']);
}
export type DeviceState = { link?: string; error?: string } | null;
export async function provisionDeviceAction(_prev: DeviceState, f: FormData): Promise<DeviceState> {
  const s = await requireAdmin();
  try {
    const res = await one<{ id: string }>('select id from resources where slug = $1', [str(f, 'slug')]);
    if (!res) return { error: errorText('NOT_FOUND') };
    const r = await call<{ id: string; token: string }>('device_provision', [s.id, res.id, str(f, 'name') || 'Display']);
    revalidatePath('/admin/devices');
    // shown once, in a URL fragment, so the token never reaches a server log
    return { link: `/display/${r.id}#token=${r.token}` };
  } catch (e) {
    return { error: e instanceof EngineError ? errorText(e.code) : errorText('UNKNOWN') };
  }
}
export async function revokeDeviceAction(f: FormData) {
  const s = await requireAdmin();
  await run('/admin/devices', 'Device revoked.', () => call('device_revoke', [s.id, str(f, 'id')]));
}
