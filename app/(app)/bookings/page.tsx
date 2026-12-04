import Link from 'next/link';
import { Flash } from '@/components/Flash';
import { SubmitButton } from '@/components/SubmitButton';
import { dbNow, myBookings, myInvitations, myWaitlist, type BookingRow } from '@/lib/data';
import { requireResident } from '@/lib/session';
import { day, range, time } from '@/lib/time';
import { acceptOfferAction, cancelAction, leaveAction, respondInviteAction, withdrawWaitlistAction } from '../../actions';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'My Bookings' };

export const STATUS: Record<string, { label: string; cls: string; glyph: string }> = {
  confirmed: { label: 'Confirmed', cls: 'chip-info', glyph: '●' },
  checked_in: { label: 'Checked in', cls: 'chip-ok', glyph: '✓' },
  completed: { label: 'Completed', cls: 'chip', glyph: '■' },
  cancelled: { label: 'Cancelled', cls: 'chip', glyph: '✕' },
  no_show: { label: 'No-show', cls: 'chip-bad', glyph: '▲' },
};
export function StatusChip({ status }: { status: string }) {
  const m = STATUS[status] ?? STATUS.confirmed;
  return <span className={`chip ${m.cls}`}><span aria-hidden="true">{m.glyph}</span>{m.label}</span>;
}

function Item({ b, now }: { b: BookingRow; now: number }) {
  const live = b.status === 'confirmed' && +new Date(b.end_at) > now;
  const org = b.my_role === 'organizer';
  const canLeave = !org && live && +new Date(b.start_at) > now;
  return (
    <li className="card flex flex-wrap items-center justify-between gap-3 p-4 hover:border-line-strong">
      <Link href={`/bookings/${b.id}`} className="min-w-0 flex-1 no-underline">
        <p className="font-display text-2xl font-extrabold uppercase leading-none">{b.resource_name}{b.kind === 'event' && <span className="chip ml-2">Event</span>}</p>
        <p className="muted mt-1 text-sm">{day(b.start_at)} · {range(b.start_at, b.end_at)} · {org ? 'organizer' : `joined ${b.organizer_name}`}</p>
      </Link>
      <div className="flex flex-wrap items-center gap-2">
        <StatusChip status={b.status} />
        {live && org && <form action={cancelAction}><input type="hidden" name="id" value={b.id} /><input type="hidden" name="back" value="/bookings" /><SubmitButton className="btn btn-danger btn-sm" pending="Cancelling…">Cancel</SubmitButton></form>}
        {canLeave && <form action={leaveAction}><input type="hidden" name="id" value={b.id} /><input type="hidden" name="back" value="/bookings" /><SubmitButton className="btn btn-ghost btn-sm">Leave</SubmitButton></form>}
      </div>
    </li>
  );
}

function Section({ title, items, id, now }: { title: string; items: BookingRow[]; id: string; now: number }) {
  if (!items.length) return null;
  return (
    <section className="mt-8" aria-labelledby={id}>
      <h2 id={id} className="mb-3 text-xl font-bold">{title}</h2>
      <ul className="grid gap-3">{items.map((b) => <Item key={b.id} b={b} now={now} />)}</ul>
    </section>
  );
}

export default async function Bookings({ searchParams }: { searchParams: Promise<{ m?: string; e?: string }> }) {
  const s = await requireResident();
  const sp = await searchParams;
  const now = await dbNow();
  const [rows, invites, wait] = await Promise.all([myBookings(s.id), myInvitations(s.id), myWaitlist(s.id)]);
  const t = +now;
  const active = rows.filter((b) => b.status === 'checked_in' || (b.status === 'confirmed' && +new Date(b.start_at) <= t && +new Date(b.end_at) > t));
  const upcoming = rows.filter((b) => b.status === 'confirmed' && +new Date(b.start_at) > t).sort((a, b) => +new Date(a.start_at) - +new Date(b.start_at));
  const past = rows.filter((b) => b.status === 'completed');
  const cancelled = rows.filter((b) => b.status === 'cancelled');
  const noshow = rows.filter((b) => b.status === 'no_show');
  const empty = !rows.length && !invites.length && !wait.length;

  return (
    <>
      <Flash sp={sp} />
      <h1 className="font-display text-5xl font-extrabold uppercase leading-[.9] md:text-6xl">My bookings</h1>
      {empty && <div className="card mt-6 p-8 text-center"><p className="font-semibold">Nothing booked yet.</p><Link href="/" className="btn mt-4">See the board</Link></div>}

      {invites.length > 0 && (
        <section className="mt-8" id="invitations" aria-labelledby="inv">
          <h2 id="inv" className="mb-3 text-xl font-bold">Invitations</h2>
          <ul className="grid gap-3">{invites.map((i) => (
            <li key={i.id} className="card flex flex-wrap items-center justify-between gap-3 p-4">
              <div><p className="font-bold">{i.resource_name}</p><p className="muted text-sm">{day(i.start_at)} · {range(i.start_at, i.end_at)} · from {i.inviter}</p></div>
              <div className="flex gap-2">
                <form action={respondInviteAction}><input type="hidden" name="id" value={i.id} /><input type="hidden" name="accept" value="1" /><input type="hidden" name="back" value="/bookings" /><SubmitButton className="btn btn-sm">Accept</SubmitButton></form>
                <form action={respondInviteAction}><input type="hidden" name="id" value={i.id} /><input type="hidden" name="accept" value="0" /><input type="hidden" name="back" value="/bookings" /><SubmitButton className="btn btn-ghost btn-sm">Decline</SubmitButton></form>
              </div>
            </li>))}</ul>
        </section>
      )}

      {wait.length > 0 && (
        <section className="mt-8" id="waitlist" aria-labelledby="wl">
          <h2 id="wl" className="mb-3 text-xl font-bold">In line</h2>
          <ul className="grid gap-3">{wait.map((w: any) => (
            <li key={w.id} className="card flex flex-wrap items-center justify-between gap-3 p-4">
              <div>
                <p className="font-bold">{w.resource_name} <span className={`chip ml-2 ${w.offer_id ? 'chip-ok' : 'chip-info'}`}>{w.offer_id ? '● Offer: accept now' : '◌ In line'}</span></p>
                <p className="muted text-sm">{day(w.start_at)} · {range(w.start_at, w.end_at)}{w.offer_id ? ` · hold ends ${time(w.hold_until)}` : ''}</p>
              </div>
              <div className="flex gap-2">
                {w.offer_id && <form action={acceptOfferAction}><input type="hidden" name="offer" value={w.offer_id} /><SubmitButton className="btn btn-sm">Accept &amp; book</SubmitButton></form>}
                <form action={withdrawWaitlistAction}><input type="hidden" name="id" value={w.id} /><input type="hidden" name="back" value="/bookings" /><SubmitButton className="btn btn-ghost btn-sm">Leave the line</SubmitButton></form>
              </div>
            </li>))}</ul>
        </section>
      )}

      <Section now={t} id="act" title="Active" items={active} />
      <Section now={t} id="up" title="Upcoming" items={upcoming} />
      <Section now={t} id="past" title="Past" items={past} />
      <Section now={t} id="ns" title="No-shows" items={noshow} />
      <Section now={t} id="can" title="Cancelled" items={cancelled} />
    </>
  );
}
