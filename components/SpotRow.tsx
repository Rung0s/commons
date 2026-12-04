import Link from 'next/link';
import { Strip, type Block } from './Strip';
import { SpotPhoto } from './SpotPhoto';
import type { Card } from '@/lib/catalog';
import { primeRange, who, type Policy, type RosterRow } from '@/lib/board';
import { localDate, localMin, range, time, timeEnd } from '@/lib/time';

export function headline(c: Card, rows: RosterRow[], now: Date): { text: string; free: boolean; sub?: string } {
  const { av } = c;
  const cur = rows.find((r) => +new Date(r.start_at) <= +now && +new Date(r.end_at) > +now);
  const next = rows.find((r) => +new Date(r.start_at) > +now);
  switch (av.state) {
    case 'available':
      return {
        text: av.until ? `Free now · until ${timeEnd(av.until)}` : 'Free now · rest of the day',
        free: true,
        sub: next ? `Then ${range(next.start_at, next.end_at)} · ${who(next.people, next.headcount)}` : undefined,
      };
    case 'reserved': case 'in_use': case 'held':
      return {
        text: `Taken until ${av.nextFree ? timeEnd(av.nextFree) : 'late'}`, free: false,
        sub: cur ? `${who(cur.people, cur.headcount, 3)}${av.nextFree ? ` · free from ${timeEnd(av.nextFree)}` : ''}` : undefined,
      };
    case 'closed': return { text: av.until ? `Closed until ${time(av.until)}` : 'Closed', free: false };
    case 'maintenance': return { text: 'Out of order', free: false };
    case 'after_hours': return { text: av.nextFree ? `Opens ${time(av.nextFree)}` : 'Closed for today', free: false };
  }
}

export function SpotRow({ c, rows, now, policy, mineIds }: { c: Card; rows: RosterRow[]; now: Date; policy: Policy; mineIds: Set<string> }) {
  const { res } = c;
  const today = localDate(now);
  const todays = rows.filter((r) => localDate(r.start_at) === today || (+new Date(r.start_at) <= +now && +new Date(r.end_at) > +now));
  const blocks: Block[] = todays.map((r) => {
    const s = localDate(r.start_at) < today ? 0 : localMin(r.start_at);
    const e = localMin(r.end_at) === 0 ? 1440 : localMin(r.end_at);
    return { s, e: Math.max(e, s + 15), mine: mineIds.has(r.booking_id) };
  });
  const h = headline(c, rows, now);
  const later = todays.filter((r) => +new Date(r.end_at) > +now).slice(0, 3);
  const open = res.open_min, close = res.close_min;
  return (
    <article className="spot rise" aria-label={res.name}>
      <Link href={`/resources/${res.slug}`} className="spot-photo block" tabIndex={-1} aria-hidden="true"><SpotPhoto name={res.name} url={res.photo_url} /></Link>
      <div className="spot-head">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h2 className="spot-name"><Link href={`/resources/${res.slug}`} className="no-underline">{res.name}</Link></h2>
          <span className="muted text-sm font-semibold">{res.min_people > 1 ? `${res.min_people}+ people` : 'solo ok'} · up to {res.capacity}</span>
        </div>
        <p className="spot-state mt-2" data-free={h.free}>
          {h.free && <span className="live-dot mr-2 align-middle" aria-hidden="true" />}{h.text}
        </p>
        {h.sub && <p className="muted text-sm">{h.sub}</p>}
      </div>
      <div className="spot-body">
        <Strip open={open} close={close} blocks={blocks} prime={primeRange(today, policy)} nowMin={localMin(now)} />
        {later.length > 0 && (
          <ul className="mt-1 grid gap-0.5 text-sm">
            {later.map((r) => (
              <li key={r.booking_id} className="flex gap-3"><span className="w-[7.5rem] shrink-0 font-semibold">{range(r.start_at, r.end_at)}</span><span className="min-w-0 truncate">{who(r.people, r.headcount, 3)}</span></li>
            ))}
          </ul>
        )}
      </div>
      <div className="spot-cta"><Link href={`/resources/${res.slug}#book`} className={`btn w-full ${h.free ? 'btn-signal' : 'btn-ghost'}`}>{h.free ? 'Book it' : 'Book later'}</Link></div>
    </article>
  );
}
