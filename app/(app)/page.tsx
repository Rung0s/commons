import Link from 'next/link';
import { Flash } from '@/components/Flash';
import { SpotRow } from '@/components/SpotRow';
import { catalog } from '@/lib/catalog';
import { policyFor, roster } from '@/lib/board';
import { dbNow, myBookings } from '@/lib/data';
import { requireResident } from '@/lib/session';
import { dayLong, durationLabel, range, time } from '@/lib/time';

export const dynamic = 'force-dynamic';

export default async function Home({ searchParams }: { searchParams: Promise<{ m?: string; e?: string }> }) {
  const s = await requireResident();
  const sp = await searchParams;
  const now = await dbNow();
  const [{ cards, blocks }, rows, mine, policy] = await Promise.all([
    catalog(now),
    roster(new Date(+now - 864e5), new Date(+now + 2 * 864e5)),
    myBookings(s.id),
    policyFor('other'),
  ]);
  const spots = cards.filter((c) => c.res.status !== 'hidden');
  const mineIds = new Set(mine.filter((b) => ['confirmed', 'checked_in'].includes(b.status)).map((b) => b.id));
  const next = mine.filter((b) => ['confirmed', 'checked_in'].includes(b.status) && +new Date(b.end_at) > +now)
    .sort((a, b) => +new Date(a.start_at) - +new Date(b.start_at))[0];
  const freeNow = spots.filter((c) => c.av.state === 'available').length;
  void blocks;

  return (
    <>
      <Flash sp={sp} />
      <header className="mb-6 flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
        <div>
          <h1 className="font-display text-5xl font-extrabold uppercase leading-[.9] md:text-7xl">Right now</h1>
          <p className="muted mt-2 font-semibold">{dayLong(now)} · {time(now)} · <span className="text-accent">{freeNow} of {spots.length} free</span></p>
        </div>
        {next && (
          <Link href={`/bookings/${next.id}`} className="notice no-underline" data-tone="ok">
            <span className="block text-xs font-bold uppercase tracking-wider">{next.status === 'checked_in' ? 'You are in' : 'Your next'}</span>
            <span className="font-bold">{next.resource_name} · {range(next.start_at, next.end_at)}</span>
          </Link>
        )}
      </header>

      <p className="muted mb-4 max-w-2xl text-sm">
        <span className="mr-1 inline-block h-3 w-5 translate-y-0.5 border border-line-strong bg-[repeating-linear-gradient(135deg,rgb(233_162_59/.55)_0_4px,rgb(233_162_59/.15)_4px_8px)]" aria-hidden="true" />
        Hatched is prime time (evenings, weekends). Booking it ahead is limited to {policy?.prime_weekly_limit ?? 2} a week per spot. Free {durationLabel(policy?.walkup_minutes ?? 30)} before the start? Take it, no limit.
      </p>

      <div>
        {spots.map((c) => (
          <SpotRow key={c.res.id} c={c} rows={rows.filter((r) => r.resource_id === c.res.id)} now={now} policy={policy!} mineIds={mineIds} />
        ))}
      </div>
    </>
  );
}
