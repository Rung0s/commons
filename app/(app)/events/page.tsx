import Link from 'next/link';
import { Flash } from '@/components/Flash';
import { SubmitButton } from '@/components/SubmitButton';
import { events as loadEvents } from '@/lib/data';
import { requireResident } from '@/lib/session';
import { day, range } from '@/lib/time';
import { joinEventAction, leaveEventAction, supportEventAction, withdrawEventAction } from '../../actions';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Events' };

const CAT: Record<string, string> = { match: 'Match', film: 'Film marathon', birthday: 'Birthday', other: 'Event' };

export default async function Events({ searchParams }: { searchParams: Promise<{ m?: string; e?: string }> }) {
  const s = await requireResident();
  const sp = await searchParams;
  const all = await loadEvents(s.id);
  const approved = all.filter((e: any) => e.status === 'approved');
  const open = all.filter((e: any) => e.status === 'collecting_support' && e.visibility === 'resident');
  const mine = all.filter((e: any) => e.organizer_id === s.id && e.status !== 'approved');

  return (
    <>
      <Flash sp={sp} />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-display text-3xl font-extrabold">Events</h1>
        <Link href="/events/new" className="btn">Propose an event</Link>
      </div>
      <p className="muted mt-2 max-w-2xl text-sm">Proposals need support from enough residents and a moderator&apos;s approval. Support is not a booking and does not guarantee a place. Approval reserves the room only if it is still free.</p>

      <section className="mt-8" aria-labelledby="ap"><h2 id="ap" className="mb-3 text-xl font-bold">Approved events</h2>
        {approved.length === 0 ? <p className="muted text-sm">None yet.</p> : (
          <ul className="grid gap-3 md:grid-cols-2">{approved.map((e: any) => (
            <li key={e.id} className="card p-4">
              <p className="muted text-xs">{CAT[e.category]} · {e.visibility === 'invite_only' ? 'invite only' : 'all residents'}</p>
              <h3 className="text-lg font-bold">{e.title}</h3>
              <p>{day(e.start_at)} · {range(e.start_at, e.end_at)} · {e.resource_name}</p>
              <p className="muted text-sm">{e.joined_count} of {e.headcount} places taken · by {e.organizer_name}</p>
              {e.description && <p className="mt-1 text-sm">{e.description}</p>}
              <div className="mt-3">
                {e.my_attendance ? (
                  <form action={leaveEventAction} className="flex flex-wrap items-center gap-3"><input type="hidden" name="id" value={e.id} /><span className="chip chip-ok">{e.my_attendance === 'joined' ? '✓ You are going' : '◌ On the waitlist'}</span>{e.organizer_id !== s.id && <SubmitButton className="btn btn-ghost btn-sm">Leave</SubmitButton>}</form>
                ) : e.visibility === 'resident' ? (
                  <form action={joinEventAction}><input type="hidden" name="id" value={e.id} /><SubmitButton className="btn btn-sm">{e.joined_count >= e.headcount ? 'Join waitlist' : 'Join'}</SubmitButton></form>
                ) : null}
              </div>
            </li>))}</ul>
        )}
      </section>

      <section className="mt-8" aria-labelledby="pr"><h2 id="pr" className="mb-3 text-xl font-bold">Proposals collecting support</h2>
        {open.length === 0 ? <p className="muted text-sm">No open proposals.</p> : (
          <ul className="grid gap-3 md:grid-cols-2">{open.map((e: any) => (
            <li key={e.id} className="card p-4">
              <p className="muted text-xs">{CAT[e.category]}</p>
              <h3 className="text-lg font-bold">{e.title}</h3>
              <p>{day(e.start_at)} · {range(e.start_at, e.end_at)} · {e.resource_name}</p>
              <div className="mt-2" role="progressbar" aria-valuemin={0} aria-valuemax={e.support_threshold} aria-valuenow={e.support_count} aria-label="Supporters">
                <div className="h-2 overflow-hidden rounded bg-surface-2"><div className="h-full bg-accent" style={{ width: `${Math.min(100, (e.support_count / e.support_threshold) * 100)}%` }} /></div>
                <p className="muted mt-1 text-sm">{e.support_count} of {e.support_threshold} supporters needed</p>
              </div>
              <div className="mt-3">
                {e.i_support ? <span className="chip chip-ok">✓ You support this</span> : (
                  <form action={supportEventAction}><input type="hidden" name="id" value={e.id} /><SubmitButton className="btn btn-sm">Support</SubmitButton></form>)}
              </div>
            </li>))}</ul>
        )}
      </section>

      {mine.length > 0 && (
        <section className="mt-8" aria-labelledby="my"><h2 id="my" className="mb-3 text-xl font-bold">My proposals</h2>
          <ul className="grid gap-3">{mine.map((e: any) => (
            <li key={e.id} className="card flex flex-wrap items-center justify-between gap-3 p-4">
              <div><p className="font-bold">{e.title}</p><p className="muted text-sm">{day(e.start_at)} · {range(e.start_at, e.end_at)} · {e.resource_name}</p>{e.decision_note && <p className="mt-1 text-sm">Moderator: {e.decision_note}</p>}</div>
              <div className="flex items-center gap-2"><span className="chip">{e.status.replace('_', ' ')}</span>
                {['collecting_support', 'pending_decision'].includes(e.status) && <form action={withdrawEventAction}><input type="hidden" name="id" value={e.id} /><SubmitButton className="btn btn-ghost btn-sm">Withdraw</SubmitButton></form>}
              </div>
            </li>))}</ul>
        </section>
      )}
    </>
  );
}
