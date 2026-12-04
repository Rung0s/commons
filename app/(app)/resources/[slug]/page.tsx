import Link from 'next/link';
import { notFound } from 'next/navigation';
import { BookingForm } from '@/components/BookingForm';
import { Flash } from '@/components/Flash';
import { ReportForm } from '@/components/ReportForm';
import { ShareButton } from '@/components/ShareButton';
import { SpotPhoto } from '@/components/SpotPhoto';
import { Strip, type Block } from '@/components/Strip';
import { SubmitButton } from '@/components/SubmitButton';
import { headline } from '@/components/SpotRow';
import { firstName, phonesOf, policyFor, primeRange, primeUsed, queueFor, roster, who } from '@/lib/board';
import { catalog } from '@/lib/catalog';
import { availability, dbNow, myBookings, resourceBySlug } from '@/lib/data';
import { one } from '@/lib/db';
import { requireResident } from '@/lib/session';
import { addDays, clipToDate, dateLabel, day, localDate, localMin, minLabel } from '@/lib/time';
import { cancelAction, joinLinkAction, queueAction, withdrawWaitlistAction } from '../../../actions';

export const dynamic = 'force-dynamic';
type SP = { date?: string; m?: string; e?: string };

export default async function SpotPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<SP> }) {
  const s = await requireResident();
  const { slug } = await params;
  const sp = await searchParams;
  const res = await resourceBySlug(slug);
  if (!res || !res.bookable) notFound();
  const now = await dbNow();
  const today = localDate(now);
  const date = sp.date && /^\d{4}-\d{2}-\d{2}$/.test(sp.date) && sp.date >= today && sp.date <= addDays(today, 6) ? sp.date : today;
  const days = Array.from({ length: 7 }, (_, i) => addDays(today, i));

  const [{ blocks }, policy, all, mineAll] = await Promise.all([
    catalog(now, 8), policyFor(res.category), roster(new Date(+now - 864e5), new Date(+now + 8 * 864e5)), myBookings(s.id),
  ]);
  const pol = policy!;
  const queue = await queueFor(res.id);
  const av = availability(res, blocks, now);
  const rows = all.filter((r) => r.resource_id === res.id);
  const dayRows = rows.filter((r) => clipToDate(date, r.start_at, r.end_at));
  const mineIds = new Set(mineAll.filter((b) => ['confirmed', 'checked_in'].includes(b.status)).map((b) => b.id));

  const stripBlocks: Block[] = [];
  const busyMin: [number, number][] = [];
  for (const b of blocks.filter((x) => x.resource_id === res.id)) {
    const c = clipToDate(date, b.start_at, b.end_at);
    if (!c) continue;
    busyMin.push(c);
    const r = dayRows.find((x) => clipToDate(date, x.start_at, x.end_at)?.[0] === c[0]);
    stripBlocks.push({ s: c[0], e: c[1], kind: b.kind === 'closure' ? 'closure' : 'booking', mine: !!r && mineIds.has(r.booking_id) });
  }
  const windowRow = await one<any>('select lower(w) lo, upper(w) up from (select service_window($1::uuid, $2::date) w) x', [res.id, date]);
  const open = windowRow?.lo ? localMin(windowRow.lo) : res.open_min;
  const close = windowRow?.up ? (localMin(windowRow.up) === 0 ? 1440 : localMin(windowRow.up)) : res.close_min;
  const nowMin = date === today ? localMin(now) : null;
  const firstStart = date === today ? Math.floor((nowMin ?? 0) / pol.slot_minutes) * pol.slot_minutes : 0;
  const prime = primeRange(date, pol);
  const used = await primeUsed(s.id, res.category, res.id, date);
  const phones = await phonesOf([...new Set(dayRows.map((r) => r.organizer_id))]);
  const h = headline({ res, av }, rows, now);

  return (
    <>
      <Flash sp={sp} />
      <Link href="/" className="text-sm font-bold uppercase tracking-wider no-underline hover:underline">← Board</Link>
      <header className="mt-3 grid gap-5 md:grid-cols-[1fr_320px] md:items-end">
        <div>
          <h1 className="font-display text-6xl font-extrabold uppercase leading-[.88] md:text-8xl">{res.name}</h1>
          <p className="spot-state mt-3 text-xl" data-free={h.free}>{h.free && <span className="live-dot mr-2 align-middle" aria-hidden="true" />}{h.text}</p>
          {h.sub && <p className="muted">{h.sub}</p>}
          <p className="muted mt-2 text-sm font-semibold">{res.min_people > 1 ? `${res.min_people}+ people` : 'one person is fine'} · up to {res.capacity}{res.equipment.length ? ` · ${res.equipment.join(', ')}` : ''}</p>
        </div>
        <SpotPhoto name={res.name} url={res.photo_url} className="!aspect-[16/10]" />
      </header>

      <nav aria-label="Choose day" className="mt-8 flex gap-1.5 overflow-x-auto pb-1">
        {days.map((d) => (
          <Link key={d} href={`/resources/${res.slug}?date=${d}`} aria-current={d === date ? 'date' : undefined} data-allow-offline
            className={`btn btn-sm whitespace-nowrap ${d === date ? '' : 'btn-ghost'}`}>{d === today ? 'Today' : day(`${d}T12:00:00Z`)}</Link>
        ))}
      </nav>

      <div className="mt-6 grid gap-8 lg:grid-cols-[1fr_400px]">
        <div className="lg:order-2">
          {res.status !== 'active' ? (
            <div className="card p-5"><p className="font-semibold">Out of order right now.</p></div>
          ) : (
            <div className="lg:sticky lg:top-20">
              <BookingForm key={`${res.id}-${date}`} slug={res.slug} name={res.name} date={date} dateText={date === today ? 'today' : dateLabel(date)}
                open={open} close={close} busy={busyMin} firstStart={firstStart} capacity={res.capacity} minPeople={res.min_people}
                maxMinutes={pol.max_minutes} slot={pol.slot_minutes} rules={res.rules} closedDay={windowRow?.lo == null}
                backPath={`/resources/${res.slug}?date=${date}`} graceMin={pol.checkin_grace_minutes}
                prime={prime} primeLeft={Math.max(0, pol.prime_weekly_limit - used)} primeLimit={pol.prime_weekly_limit} walkupMin={pol.walkup_minutes} nowMin={nowMin} />
            </div>
          )}
        </div>

        <section className="lg:order-1" aria-labelledby="who">
          <h2 id="who" className="font-display text-3xl font-extrabold uppercase">{date === today ? 'Today' : dateLabel(date)}</h2>
          <div className="mt-3"><Strip open={open} close={close} blocks={stripBlocks} prime={prime} nowMin={nowMin} tall /></div>
          <p className="muted mt-1 text-xs">Hatched is prime time. Ink is taken{stripBlocks.some((b) => b.mine) ? ', turquoise is yours' : ''}.</p>

          {dayRows.length === 0 ? (
            <p className="mt-6 text-lg font-semibold">Nobody has it {date === today ? 'yet today' : 'this day'}. {minLabel(open)}–{minLabel(close)} is open.</p>
          ) : (
            <ul className="mt-5 border-t-[1.5px] border-line-strong">
              {dayRows.map((r) => {
                const mine = mineIds.has(r.booking_id);
                const joinable = !mine && +new Date(r.end_at) > +now;
                const c = clipToDate(date, r.start_at, r.end_at)!;
                const line = queue.filter((x) => +new Date(x.start_at) < +new Date(r.end_at) && +new Date(x.end_at) > +new Date(r.start_at));
                const inLine = line.find((x) => x.profile_id === s.id);
                return (
                  <li key={r.booking_id} className="grid gap-2 border-b border-line py-3">
                    <div className="flex flex-wrap items-baseline justify-between gap-x-4">
                      <p className="text-xl font-extrabold">{minLabel(c[0])}–{minLabel(c[1])}</p>
                      <p className="muted text-sm font-semibold">{Math.max(r.headcount, r.people.length)} {Math.max(r.headcount, r.people.length) === 1 ? 'person' : 'people'}{r.status === 'checked_in' ? ' · in the room' : ''}{mine ? ' · you' : ''}</p>
                    </div>
                    <p className="font-semibold">{r.people.map(firstName).join(', ')}{Math.max(r.headcount, r.people.length) > r.people.length ? ` +${Math.max(r.headcount, r.people.length) - r.people.length}` : ''}{phones.get(r.organizer_id) && !mine ? <span className="muted font-medium"> · {firstName(r.organizer_name)}: <a className="link" href={`tel:${phones.get(r.organizer_id)}`}>{phones.get(r.organizer_id)}</a></span> : null}</p>
                    {line.length > 0 && <p className="text-sm"><b>In line:</b> {line.map((x, i) => <span key={x.entry_id}>{i > 0 && ', '}{firstName(x.display_name)}{x.phone ? <> <a className="link" href={`tel:${x.phone}`}>{x.phone}</a></> : null}</span>)}</p>}
                    <div className="flex flex-wrap items-center gap-2">
                      {mine && r.organizer_id === s.id && r.status === 'confirmed' && (
                        <form action={cancelAction}><input type="hidden" name="id" value={r.booking_id} /><input type="hidden" name="back" value={`/resources/${res.slug}?date=${date}`} /><SubmitButton className="btn btn-danger btn-sm" pending="Cancelling…">Cancel my booking</SubmitButton></form>
                      )}
                      {joinable && (
                        <form action={joinLinkAction}><input type="hidden" name="token" value={r.join_token} /><SubmitButton className="btn btn-sm">I am joining</SubmitButton></form>
                      )}
                      {joinable && !inLine && <form action={queueAction}><input type="hidden" name="id" value={r.booking_id} /><input type="hidden" name="back" value={`/resources/${res.slug}?date=${date}`} /><SubmitButton className="btn btn-ghost btn-sm" pending="…">Get in line</SubmitButton></form>}
                      {inLine && <form action={withdrawWaitlistAction}><input type="hidden" name="id" value={inLine.entry_id} /><input type="hidden" name="back" value={`/resources/${res.slug}?date=${date}`} /><SubmitButton className="btn btn-ghost btn-sm" pending="…">Leave the line</SubmitButton></form>}
                      <ShareButton path={`/join/${r.join_token}`} text={`${res.name} ${minLabel(c[0])}–${minLabel(c[1])} (${who(r.people, r.headcount)}). Join:`} label="Share link" />
                    </div>
                    {!mine && <ReportForm booking={r.booking_id} back={`/resources/${res.slug}?date=${date}`} label="Report this booking" />}
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>
    </>
  );
}
