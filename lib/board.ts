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
