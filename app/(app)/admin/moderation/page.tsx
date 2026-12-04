/* eslint-disable @next/next/no-img-element */
import { Flash } from '@/components/Flash';
import { SubmitButton } from '@/components/SubmitButton';
import { openAppeals, openIncidents, pendingEvents, recentNoShows } from '@/lib/data';
import { requireStaff } from '@/lib/session';
import { day, range, time } from '@/lib/time';
import { decideAppealAction, decideEventAction, incidentHandledAction, manualCheckinAction } from '../../../actions';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Moderation' };

export default async function Moderation({ searchParams }: { searchParams: Promise<{ m?: string; e?: string }> }) {
  await requireStaff();
  const sp = await searchParams;
  const [ev, ap, inc, ns] = await Promise.all([pendingEvents(), openAppeals(), openIncidents(), recentNoShows()]);
  return (
    <>
      <Flash sp={sp} />
      <h1 className="font-display text-3xl font-extrabold">Moderation</h1>
      <p className="muted mt-1 text-sm">You see only what a decision needs. Streaming accounts and unrelated personal data are not available here.</p>

      <section className="mt-6" aria-labelledby="e"><h2 id="e" className="mb-3 text-xl font-bold">Event proposals ({ev.length})</h2>
        {ev.length === 0 ? <p className="muted">Nothing waiting.</p> : <ul className="grid gap-3">{ev.map((e: any) => (
          <li key={e.id} className="card p-4">
            <p className="font-bold">{e.title} <span className="chip ml-2">{e.category}</span> <span className="chip ml-1">{e.visibility === 'invite_only' ? 'private' : `${e.support_count} supporters`}</span></p>
            <p className="muted text-sm">{e.resource_name} · {day(e.start_at)} {range(e.start_at, e.end_at)} · {e.headcount} people · by {e.organizer_name}{e.permissions_confirmed ? ' · permissions confirmed' : ''}</p>
            {e.description && <p className="mt-1 text-sm">{e.description}</p>}
            <form action={decideEventAction} className="mt-3 flex flex-wrap items-end gap-2"><input type="hidden" name="id" value={e.id} />
              <label className="field flex-1">Note to organizer (e.g. alternate time)<input name="note" className="input" /></label>
              <button name="decision" value="approve" className="btn btn-sm">Approve &amp; reserve</button>
              <button name="decision" value="reject" className="btn btn-danger btn-sm">Reject</button></form>
            <p className="muted mt-2 text-xs">Approval checks live availability. If the room is taken it fails and nothing is displaced.</p>
          </li>))}</ul>}
      </section>

      <section className="mt-8" aria-labelledby="a"><h2 id="a" className="mb-3 text-xl font-bold">Appeals ({ap.length})</h2>
        {ap.length === 0 ? <p className="muted">No open appeals.</p> : <ul className="grid gap-3">{ap.map((a: any) => (
          <li key={a.id} className="card p-4"><p className="font-bold">{a.display_name}</p><p className="muted text-sm">{a.reason}</p><p className="mt-1">“{a.message}”</p>
            <form action={decideAppealAction} className="mt-3 flex flex-wrap items-end gap-2"><input type="hidden" name="id" value={a.id} />
              <label className="field flex-1">Decision note (recorded)<input name="note" required className="input" /></label>
              <button name="decision" value="reverse" className="btn btn-sm">Reverse restriction</button><button name="decision" value="uphold" className="btn btn-ghost btn-sm">Uphold</button></form></li>))}</ul>}
      </section>

      <section className="mt-8" aria-labelledby="n"><h2 id="n" className="mb-3 text-xl font-bold">Recent no-shows: check-in exceptions</h2>
        {ns.length === 0 ? <p className="muted">None in the last 3 days.</p> : <ul className="grid gap-3">{ns.map((b: any) => (
          <li key={b.id} className="card flex flex-wrap items-end justify-between gap-3 p-4"><div><p className="font-bold">{b.resource_name}</p><p className="muted text-sm">{day(b.start_at)} {range(b.start_at, b.end_at)} · {b.organizer_name}</p></div>
            <form action={manualCheckinAction} className="flex items-end gap-2"><input type="hidden" name="id" value={b.id} /><label className="field">Reason (audited)<input name="reason" required className="input" placeholder="QR missing, phone died…" /></label><SubmitButton className="btn btn-ghost btn-sm">Manual check-in</SubmitButton></form></li>))}</ul>}
      </section>

      <section className="mt-8" aria-labelledby="i"><h2 id="i" className="mb-3 text-xl font-bold">Incident reports ({inc.length})</h2>
        {inc.length === 0 ? <p className="muted">No open reports.</p> : <ul className="grid gap-3">{inc.map((i: any) => (
          <li key={i.id} className="card p-4"><p className="muted text-sm">{i.resource_name ?? 'General'} · reported {day(i.created_at)} {time(i.created_at)} by {i.reporter_name}</p>
            {i.start_at && <p className="mt-1 text-sm font-semibold">Booking {day(i.start_at)} {range(i.start_at, i.end_at)} · {i.people}</p>}
            <p className="mt-1">{i.description}</p>
            {i.photo && (<img src={i.photo} alt="Photo sent with the report" className="mt-3 max-h-72 w-auto rounded-md border-[1.5px] border-line-strong" />)}
            <form action={incidentHandledAction} className="mt-3 flex items-end gap-2"><input type="hidden" name="id" value={i.id} /><label className="field flex-1">Note<input name="note" className="input" /></label><SubmitButton className="btn btn-ghost btn-sm">Close</SubmitButton></form></li>))}</ul>}
      </section>
    </>
  );
}
