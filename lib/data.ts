import 'server-only';
import { one, q } from './db';

export type Resource = {
  id: string; slug: string; name: string; category: 'study' | 'entertainment' | 'music' | 'other';
  kind: string; capacity: number; status: string; equipment: string[]; rules: string | null;
  parent_id: string | null; seat_label: string | null; space_name: string; qr_token: string;
  open_min: number; close_min: number; open_ts: string | null; close_ts: string | null; bookable: boolean;
  fairness_group_id: string; min_people: number; photo_url: string | null;
};
export type Busy = { resource_id: string; start_at: string; end_at: string; kind: string; booking_status: string | null };
export type Availability = {
  state: 'available' | 'reserved' | 'in_use' | 'held' | 'closed' | 'maintenance' | 'after_hours';
  until: string | null;           // when the current state ends (if known)
  nextFree: string | null;        // next moment it can be booked
  laterToday: { start: string; end: string }[]; // free windows later today (>= 30 min)
};

export async function dbNow(): Promise<Date> {
  return (await one<{ n: Date }>('select app_now() n'))!.n;
}

export async function resources(opts: { includeStructural?: boolean } = {}): Promise<Resource[]> {
  return q<Resource>(
    `select r.*, s.name space_name, lower(w) open_ts, upper(w) close_ts
     from resources r join spaces s on s.id = r.space_id
     left join lateral (select service_window(r.id, local_date(app_now())) w) x on true
     where r.status <> 'hidden' ${opts.includeStructural ? '' : 'and r.bookable'}
     order by r.sort_order, r.name`);
}

export async function resourceBySlug(slug: string): Promise<Resource | undefined> {
  return one<Resource>(
    `select r.*, s.name space_name, lower(w) open_ts, upper(w) close_ts
     from resources r join spaces s on s.id = r.space_id
     left join lateral (select service_window(r.id, local_date(app_now())) w) x on true
     where r.slug = $1 and r.status <> 'hidden'`, [slug]);
}

export async function seatsOf(parentId: string): Promise<Resource[]> {
  return q<Resource>(
    `select r.*, s.name space_name, null::timestamptz open_ts, null::timestamptz close_ts
     from resources r join spaces s on s.id = r.space_id
     where r.parent_id in (select id from resources where id = $1 or parent_id = $1) and r.kind = 'seat' and r.bookable
     order by r.seat_label`, [parentId]);
}

export async function busy(from: Date, to: Date): Promise<Busy[]> {
  return q<Busy>('select * from busy_blocks($1, $2)', [from, to]);
}

const MIN30 = 30 * 60_000;

export function availability(r: Resource, blocks: Busy[], now: Date): Availability {
  const mine = blocks.filter((b) => b.resource_id === r.id).map((b) => ({ ...b, s: +new Date(b.start_at), e: +new Date(b.end_at) })).sort((a, b) => a.s - b.s);
  const t = +now;
  const open = r.open_ts ? +new Date(r.open_ts) : null;
  const close = r.close_ts ? +new Date(r.close_ts) : null;
  const cover = mine.find((b) => b.s <= t && b.e > t);

  // free windows in the remainder of today's service window
  const laterToday: { start: string; end: string }[] = [];
  if (open != null && close != null && r.status === 'active') {
    let cursor = Math.max(t, open);
    cursor = Math.ceil(cursor / MIN30) * MIN30;
    for (const b of mine) {
      if (b.e <= cursor) continue;
      if (b.s > cursor && b.s - cursor >= MIN30) laterToday.push({ start: new Date(cursor).toISOString(), end: new Date(Math.min(b.s, close)).toISOString() });
      cursor = Math.max(cursor, Math.ceil(b.e / MIN30) * MIN30);
      if (cursor >= close) break;
    }
    if (cursor < close && close - cursor >= MIN30) laterToday.push({ start: new Date(cursor).toISOString(), end: new Date(close).toISOString() });
  }

  if (r.status === 'maintenance') return { state: 'maintenance', until: null, nextFree: null, laterToday: [] };
  if (cover) {
    // end of the contiguous blocked run
    let end = cover.e;
    for (const b of mine) if (b.s <= end && b.e > end) end = b.e;
    const state = cover.kind === 'closure' ? 'closed' : cover.kind === 'hold' ? 'held' : cover.booking_status === 'checked_in' ? 'in_use' : 'reserved';
    return { state, until: new Date(end).toISOString(), nextFree: new Date(end).toISOString(), laterToday };
  }
  if (open != null && close != null && (t < open || t >= close)) {
    return { state: 'after_hours', until: t < open ? new Date(open).toISOString() : null, nextFree: t < open ? new Date(open).toISOString() : null, laterToday };
  }
  const nextBusy = mine.find((b) => b.s > t);
  return { state: 'available', until: nextBusy ? new Date(nextBusy.s).toISOString() : close ? new Date(close).toISOString() : null, nextFree: now.toISOString(), laterToday };
}

export type BookingRow = {
  id: string; resource_id: string; resource_name: string; resource_slug: string; category: string;
  status: string; kind: string; start_at: string; end_at: string; headcount: number;
  my_role: 'organizer' | 'participant'; organizer_name: string; checkin_deadline: string; checked_in_at: string | null;
  qr_token: string; policy_version: number | null; accepted_count: number; released_at: string | null;
};

export async function myBookings(uid: string): Promise<BookingRow[]> {
  return q<BookingRow>(
    `select b.id, b.resource_id, r.name resource_name, r.slug resource_slug, r.category, b.status, b.kind,
            b.start_at, b.end_at, b.headcount, bp.role my_role, o.display_name organizer_name,
            b.checkin_deadline, b.checked_in_at, r.qr_token, b.policy_version, b.released_at,
            (select count(*)::int from booking_participants x where x.booking_id = b.id and x.status = 'accepted') accepted_count
     from booking_participants bp
     join bookings b on b.id = bp.booking_id
     join resources r on r.id = b.resource_id
     join profiles o on o.id = b.organizer_id
     where bp.profile_id = $1 and bp.status = 'accepted'
     order by b.start_at desc limit 200`, [uid]);
}

export async function bookingForParticipant(uid: string, id: string) {
  const b = (await myBookings(uid)).find((x) => x.id === id);
  if (!b) return undefined;
  const people = await q<{ id: string; display_name: string; role: string }>(
    `select p.id, p.display_name, bp.role from booking_participants bp join profiles p on p.id = bp.profile_id
     where bp.booking_id = $1 and bp.status = 'accepted' order by bp.role desc, p.display_name`, [id]);
  const invites = b.my_role === 'organizer'
    ? await q<{ id: string; display_name: string; status: string }>(
        `select i.id, p.display_name, i.status from invitations i join profiles p on p.id = i.invitee_id where i.booking_id = $1 order by i.created_at`, [id])
    : [];
  const res = await one<{ capacity: number; kind: string }>('select capacity, kind from resources where id = $1', [b.resource_id]);
  return { ...b, people, invites, capacity: res?.capacity ?? 1, resource_kind: res?.kind ?? 'room' };
}

export async function myInvitations(uid: string) {
  return q<{ id: string; booking_id: string; resource_name: string; start_at: string; end_at: string; inviter: string; expires_at: string }>(
    `select i.id, i.booking_id, r.name resource_name, b.start_at, b.end_at, p.display_name inviter, i.expires_at
     from invitations i join bookings b on b.id = i.booking_id join resources r on r.id = b.resource_id
     join profiles p on p.id = i.inviter_id
     where i.invitee_id = $1 and i.status = 'pending' and i.expires_at > app_now() and b.status = 'confirmed'
     order by b.start_at`, [uid]);
}

export async function myWaitlist(uid: string) {
  return q<any>(
    `select w.id, w.status, w.start_at, w.end_at, w.headcount, r.name resource_name, r.slug,
            o.id offer_id, o.hold_until
     from waitlist_entries w join resources r on r.id = w.resource_id
     left join waitlist_offers o on o.entry_id = w.id and o.status = 'offered' and o.hold_until > app_now()
     where w.profile_id = $1 and w.status in ('waiting','offered') and w.end_at > app_now()
     order by w.start_at`, [uid]);
}

export async function myRestrictions(uid: string) {
  return q<any>(
    `select r.id, r.kind, r.starts_at, r.ends_at, r.reason, r.status, r.reversed_reason,
            a.id appeal_id, a.status appeal_status, a.decision_note
     from restrictions r left join lateral (select * from appeals where restriction_id = r.id order by created_at desc limit 1) a on true
     where r.profile_id = $1 order by r.created_at desc limit 20`, [uid]);
}

export async function notifications(uid: string, limit = 50) {
  return q<{ id: string; kind: string; title: string; body: string; link: string | null; read_at: string | null; created_at: string }>(
    'select id, kind, title, body, link, read_at, created_at from notifications where profile_id = $1 order by created_at desc limit $2', [uid, limit]);
}
export async function unreadCount(uid: string): Promise<number> {
  return (await one<{ n: number }>('select count(*)::int n from notifications where profile_id = $1 and read_at is null', [uid]))!.n;
}

export async function events(uid: string) {
  return q<any>(
    `select e.*, r.name resource_name, r.slug resource_slug, o.display_name organizer_name,
            (select count(*)::int from event_support s where s.proposal_id = e.id) support_count,
            exists (select 1 from event_support s where s.proposal_id = e.id and s.profile_id = $1) i_support,
            (select count(*)::int from event_attendees a where a.proposal_id = e.id and a.status = 'joined') joined_count,
            (select a.status from event_attendees a where a.proposal_id = e.id and a.profile_id = $1) my_attendance
     from event_proposals e join resources r on r.id = e.resource_id join profiles o on o.id = e.organizer_id
     where e.status in ('collecting_support','pending_decision','approved','rejected')
       and (e.visibility = 'resident' or e.organizer_id = $1 or exists (select 1 from event_attendees a where a.proposal_id = e.id and a.profile_id = $1))
       and (e.status in ('collecting_support','pending_decision','approved') or e.organizer_id = $1)
       and e.end_at > app_now() - interval '1 day'
     order by e.start_at`, [uid]);
}

export async function upcomingEvents(uid: string, limit = 6) {
  return (await events(uid)).filter((e: any) => e.status === 'approved').slice(0, limit);
}

// ----------------------------------------------------------- admin / staff
export const pendingEvents = () => q<any>(
  `select e.*, r.name resource_name, o.display_name organizer_name,
          (select count(*)::int from event_support s where s.proposal_id = e.id) support_count
   from event_proposals e join resources r on r.id = e.resource_id join profiles o on o.id = e.organizer_id
   where e.status = 'pending_decision' order by e.start_at`);
export const openAppeals = () => q<any>(
  `select a.id, a.message, a.created_at, p.display_name, r.kind, r.reason, r.starts_at, r.ends_at
   from appeals a join restrictions r on r.id = a.restriction_id join profiles p on p.id = a.profile_id
   where a.status = 'open' order by a.created_at`);
export const openIncidents = () => q<any>(
  `select i.id, i.description, i.created_at, i.status, i.photo, r.name resource_name, rep.display_name reporter_name,
          b.start_at, b.end_at,
          (select string_agg(p.display_name, ', ' order by (bp.role = 'organizer') desc) from booking_participants bp
             join profiles p on p.id = bp.profile_id where bp.booking_id = i.booking_id and bp.status = 'accepted') people
   from incident_reports i left join resources r on r.id = i.resource_id left join bookings b on b.id = i.booking_id
   join profiles rep on rep.id = i.reporter_id
   where i.status = 'open' order by i.created_at desc`);
export const recentNoShows = () => q<any>(
  `select b.id, b.start_at, b.end_at, r.name resource_name, p.display_name organizer_name
   from bookings b join resources r on r.id = b.resource_id join profiles p on p.id = b.organizer_id
   where b.status = 'no_show' and b.start_at > app_now() - interval '3 days' order by b.start_at desc`);
export const rosterList = () => q<any>(
  `select m.email, m.active, m.room_label, p.id profile_id, p.display_name,
          coalesce((select array_agg(role order by role) from role_assignments ra where ra.profile_id = p.id), '{}') roles
   from resident_memberships m left join profiles p on p.email = m.email order by m.email`);
export const domainList = () => q<{ domain: string }>('select domain from allowed_email_domains order by domain');
export const auditList = (limit = 200) => q<any>(
  `select a.at, a.action, a.target_type, a.target_id, a.reason, p.email actor
   from audit_log a left join profiles p on p.id = a.actor_id order by a.id desc limit $1`, [limit]);
export const policyList = () => q<any>('select * from booking_policies order by category nulls first, version desc');
export const closureList = () => q<any>(
  `select c.id, c.start_at, c.end_at, c.reason, r.name resource_name from closures c join resources r on r.id = c.resource_id
   where c.end_at > app_now() order by c.start_at`);
export const deviceList = () => q<any>(
  `select d.id, d.name, d.revoked_at, d.last_seen_at, r.name resource_name from devices d join resources r on r.id = d.resource_id order by d.created_at desc`);
export const utilization = (days = 7) => q<any>(
  `select * from utilization(app_now() - make_interval(days => $1), app_now() + interval '1 day')`, [days]);
export const todaysBookings = () => q<any>(
  `select b.id, b.status, b.kind, b.start_at, b.end_at, r.name resource_name, p.display_name organizer_name, b.headcount
   from bookings b join resources r on r.id = b.resource_id join profiles p on p.id = b.organizer_id
   where local_date(b.start_at) = local_date(app_now()) and b.status <> 'cancelled' order by b.start_at`);
export const exceptionsList = () => q<any>(
  `select h.id, h.on_date, h.closed, h.open_min, h.close_min, h.reason, r.name resource_name
   from hours_exceptions h left join resources r on r.id = h.resource_id where h.on_date >= local_date(app_now()) order by h.on_date`);
export async function accessEnabled(): Promise<boolean> {
  return (await one<{ v: boolean }>("select (value)::text = 'true' v from app_settings where key='access_enabled'"))?.v ?? false;
}
