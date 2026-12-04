'use client';
import Link from 'next/link';
import { useActionState, useEffect, useMemo, useState } from 'react';
import { bookAction, type BookState } from '@/app/actions';
import { ShareButton } from './ShareButton';
import { durationLabel, minLabel } from '@/lib/time';

type Props = {
  slug: string; name: string; date: string; dateText: string; open: number; close: number;
  busy: [number, number][]; firstStart: number; capacity: number; minPeople: number; maxMinutes: number; slot: number;
  rules: string | null; closedDay: boolean; backPath: string; graceMin: number;
  prime: [number, number] | null; primeLeft: number; primeLimit: number; walkupMin: number; nowMin: number | null;
};

const overlaps = (r: [number, number][], a: number, b: number) => r.some(([s, e]) => s < b && e > a);

export function BookingForm(p: Props) {
  const [state, action, pending] = useActionState<BookState, FormData>(bookAction, null);
  const [idem, setIdem] = useState('');
  useEffect(() => setIdem(crypto.randomUUID()), [state?.ok]);

  const starts = useMemo(() => {
    const out: { m: number; taken: boolean }[] = [];
    for (let m = p.open; m + p.slot <= p.close; m += p.slot) if (m >= p.firstStart) out.push({ m, taken: overlaps(p.busy, m, m + p.slot) });
    return out;
  }, [p]);
  const [start, setStart] = useState(() => starts.find((s) => !s.taken)?.m ?? starts[0]?.m ?? p.open);
  const [dur, setDur] = useState(60);
  const [head, setHead] = useState(p.minPeople);

  const durations = useMemo(() => {
    const out: number[] = [];
    for (let d = p.slot; d <= p.maxMinutes; d += p.slot) if (start + d <= p.close && !overlaps(p.busy, start, start + d) && (d <= 120 || d % 60 === 0)) out.push(d);
    return out;
  }, [p, start]);
  const effDur = durations.includes(dur) ? dur : (durations.includes(60) ? 60 : durations[durations.length - 1] ?? p.slot);
  const end = start + effDur;

  const isPrime = !!p.prime && start < p.prime[1] && end > p.prime[0];
  const walkup = p.nowMin != null && start - p.nowMin <= p.walkupMin;
  const blocked = isPrime && !walkup && p.primeLeft <= 0;
  const primeSlot = (m: number) => !!p.prime && m + p.slot > p.prime[0] && m < p.prime[1];

  if (state?.ok) {
    return (
      <div className="card p-5" role="status" style={{ borderColor: 'var(--color-line-strong)' }}>
        <p className="font-display text-4xl font-extrabold uppercase leading-none">Booked.</p>
        <p className="mt-2 text-lg font-semibold">{p.name} · {p.dateText} · {minLabel(state.start ?? start)}–{minLabel(state.end ?? end)}</p>
        <p className="muted mt-1 text-sm">Send the link to your group. One tap and they are on the board with you.</p>
        <div className="mt-4 grid gap-2 sm:grid-cols-2">
          {state.token && <ShareButton path={`/join/${state.token}`} text={`${p.name} · ${p.dateText} ${minLabel(state.start ?? start)}–${minLabel(state.end ?? end)}. Join:`} className="btn btn-signal" />}
          <Link href={`/bookings/${state.bookingId}`} className="btn btn-ghost">Open booking</Link>
        </div>
      </div>
    );
  }
  if (p.closedDay || starts.length === 0) return <div className="card p-5"><p className="font-semibold">Nothing left to book on this day.</p><p className="muted mt-1 text-sm">Pick another day.</p></div>;

  return (
    <form action={action} className="card grid gap-5 p-5" id="book" style={{ borderColor: 'var(--color-line-strong)' }}>
      <input type="hidden" name="slug" value={p.slug} />
      <input type="hidden" name="date" value={p.date} />
      <input type="hidden" name="idem" value={idem} />
      <input type="hidden" name="back" value={p.backPath} />
      <input type="hidden" name="start" value={start} />
      <input type="hidden" name="duration" value={effDur} />
      <h2 className="font-display text-3xl font-extrabold uppercase leading-none">Book {p.name}</h2>

      <fieldset className="grid gap-2">
        <legend className="mb-1 text-sm font-semibold">Starts · {p.dateText}</legend>
        <div className="grid max-h-56 grid-cols-4 gap-1.5 overflow-y-auto pr-1 sm:grid-cols-5">
          {starts.map((s) => (
            <button key={s.m} type="button" className="slot" aria-pressed={start === s.m} disabled={s.taken} data-prime={primeSlot(s.m) || undefined}
              onClick={() => setStart(s.m)} data-allow-offline>{minLabel(s.m)}</button>
          ))}
        </div>
      </fieldset>

      <fieldset className="grid gap-2">
        <legend className="mb-1 text-sm font-semibold">How long</legend>
        <div className="flex flex-wrap gap-1.5">
          {durations.map((d) => <button key={d} type="button" className="slot !min-w-16 px-3" aria-pressed={effDur === d} onClick={() => setDur(d)} data-allow-offline>{durationLabel(d)}</button>)}
        </div>
      </fieldset>

      <div className="grid gap-2">
        <label htmlFor="head" className="text-sm font-semibold">How many people, including you {p.minPeople > 1 && <span className="muted font-medium">· at least {p.minPeople}</span>}</label>
        <div className="flex items-center gap-2">
          <button type="button" className="slot !w-12" aria-label="One fewer" onClick={() => setHead((h) => Math.max(p.minPeople, h - 1))} disabled={head <= p.minPeople} data-allow-offline>−</button>
          <input id="head" name="headcount" type="number" inputMode="numeric" min={p.minPeople} max={p.capacity} value={head}
            onChange={(e) => setHead(Math.min(p.capacity, Math.max(p.minPeople, Number(e.target.value) || p.minPeople)))} className="input !w-20 text-center text-lg font-bold" />
          <button type="button" className="slot !w-12" aria-label="One more" onClick={() => setHead((h) => Math.min(p.capacity, h + 1))} disabled={head >= p.capacity} data-allow-offline>+</button>
          <span className="muted text-sm">max {p.capacity}</span>
        </div>
      </div>

      {isPrime && (
        walkup ? <p className="notice" data-tone="ok"><b>Walk-up.</b> It starts within {durationLabel(p.walkupMin)} and nobody has it, so it does not use your prime-time limit.</p>
        : blocked ? <p className="notice" data-tone="bad"><b>No prime-time bookings left on {p.name} this week</b> (limit {p.primeLimit} per spot). Pick a daytime slot, or come back {durationLabel(p.walkupMin)} before the start: if nobody has it, you can take it anyway.</p>
        : <p className="notice" data-tone="prime"><b>Prime time.</b> Uses 1 of your {p.primeLimit} advance bookings for {p.name} this week ({p.primeLeft} left). Still free {durationLabel(p.walkupMin)} before the start? Anyone can take it without using one.</p>
      )}
      {p.rules && <p className="muted text-sm">{p.rules}</p>}

      <button className="btn btn-signal w-full !min-h-14 text-lg" disabled={pending || blocked} aria-busy={pending}>
        {pending ? 'Booking…' : `Book ${minLabel(start)}–${minLabel(end)}`}
      </button>
      {state?.error && <p role="alert" className="notice" data-tone="bad">{state.error}</p>}
      <p className="muted -mt-2 text-xs">Cancel any time before it starts. Check in at the room within {p.graceMin} minutes of the start or it is released.</p>
    </form>
  );
}
