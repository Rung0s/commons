import 'server-only';
import { one, q } from './db';
import { addDays, localDate } from './time';

export type RosterRow = {
  booking_id: string; resource_id: string; start_at: string; end_at: string; status: string; headcount: number;
  organizer_id: string; organizer_name: string; join_token: string; people: string[];
};
export type Policy = {
  slot_minutes: number; max_minutes: number; prime_start_min: number; prime_weekend_start_min: number;
  prime_weekly_limit: number; walkup_minutes: number; checkin_grace_minutes: number; version: number;
};

export const roster = (from: Date, to: Date) => q<RosterRow>('select * from day_roster($1, $2)', [from, to]);
export const policyFor = (category: string) => one<Policy>('select * from policy_for($1, app_now())', [category]);

export const firstName = (n: string) => n.replace(/\s*\(demo\)\s*$/i, '').split(' ')[0];

/** "Alice, Bruno +2": named people first, the rest of the declared party as a number */
export function who(people: string[], headcount: number, max = 2): string {
  const names = people.map(firstName);
  const shown = names.slice(0, max);
  const rest = Math.max(headcount, names.length) - shown.length;
  return shown.join(', ') + (rest > 0 ? ` +${rest}` : '');
}

/** [startMin, 1440] of the prime window on a local date */
export function primeRange(date: string, p: Pick<Policy, 'prime_start_min' | 'prime_weekend_start_min'>): [number, number] {
  const dow = new Date(`${date}T12:00:00Z`).getUTCDay(); // 0 Sun .. 6 Sat
  return [dow === 0 || dow === 6 ? p.prime_weekend_start_min : p.prime_start_min, 1440];
}

/** advance prime bookings the person already holds on THIS spot in the local week of `date` */
export async function primeUsed(uid: string, category: string, resourceId: string, date: string): Promise<number> {
  const r = await one<{ n: number }>(
    `select count(*)::int n
     from (select * from policy_for($2, app_now())) p, person_commitments pc
     join bookings bk on bk.id = pc.booking_id
     where pc.profile_id = $1 and pc.resource_id = $4 and pc.counts_quota and pc.role = 'organizer'
       and bk.status in ('confirmed', 'checked_in', 'completed')
       and prime_overlap(lower(pc.during), upper(pc.during), p)
       and lower(pc.during) - bk.created_at > make_interval(mins => p.walkup_minutes)
       and date_trunc('week', lower(pc.during) at time zone 'Europe/Rome') = date_trunc('week', ($3::date)::timestamp)`,
    [uid, category, date, resourceId]);
  return r?.n ?? 0;
}

export const weekDays = (today: string) => Array.from({ length: 7 }, (_, i) => addDays(today, i));
export { localDate };

export type Poll = {
  id: string; kind: 'match' | 'movie'; title: string; start_at: string; end_at: string; status: 'open' | 'booked';
  join_token: string; creator_id: string; booking_id: string | null; resource_name: string; slug: string; min_people: number;
  people: string[]; i_am_in: boolean;
};
export const polls = (uid: string) => q<Poll>(
  `select w.id, w.kind, w.title, w.start_at, w.end_at, w.status, w.join_token, w.creator_id, w.booking_id,
          r.name resource_name, r.slug, r.min_people,
          (select array_agg(p.display_name order by v.joined_at) from watch_poll_votes v join profiles p on p.id = v.profile_id where v.poll_id = w.id) people,
          exists (select 1 from watch_poll_votes v where v.poll_id = w.id and v.profile_id = $1) i_am_in
   from watch_polls w join resources r on r.id = w.resource_id
   where w.status in ('open', 'booked') and w.end_at > app_now() order by w.start_at`, [uid]);

export type Plan = {
  id: string; title: string; details: string; place: string; starts_at: string | null; join_token: string; creator_id: string;
  creator_name: string; people: string[]; i_am_in: boolean;
};
export const plans = (uid: string) => q<Plan>(
  `select w.id, w.title, w.details, w.place, w.starts_at, w.join_token, w.creator_id, o.display_name creator_name,
          (select array_agg(p.display_name order by j.joined_at) from plan_joins j join profiles p on p.id = j.profile_id where j.plan_id = w.id) people,
          exists (select 1 from plan_joins j where j.plan_id = w.id and j.profile_id = $1) i_am_in
   from plans w join profiles o on o.id = w.creator_id
   where w.status = 'active'
     and ((w.starts_at is null and w.created_at > app_now() - interval '7 days') or w.starts_at > app_now() - interval '2 hours')
   order by w.starts_at nulls last, w.created_at desc`, [uid]);

export type QueueRow = { entry_id: string; profile_id: string; display_name: string; phone: string | null; start_at: string; end_at: string };
export const queueFor = (resourceId: string) => q<QueueRow>('select * from spot_queue($1)', [resourceId]);
export const phonesOf = async (ids: string[]) => {
  if (!ids.length) return new Map<string, string>();
  const rows = await q<{ id: string; phone: string | null }>('select id, phone from profiles where id = any($1::uuid[])', [ids]);
  return new Map(rows.filter((r) => r.phone).map((r) => [r.id, r.phone as string]));
};
