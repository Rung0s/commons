import { Flash } from '@/components/Flash';
import { StatusChip } from '../bookings/page';
import { SubmitButton } from '@/components/SubmitButton';
import { accessEnabled, openAppeals, openIncidents, pendingEvents, todaysBookings, utilization } from '@/lib/data';
import { requireStaff } from '@/lib/session';
import { range } from '@/lib/time';
import { accessAction, adminCancelAction } from '../../actions';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Admin' };

export default async function AdminHome({ searchParams }: { searchParams: Promise<{ m?: string; e?: string }> }) {
  const s = await requireStaff();
  const sp = await searchParams;
  const [open, today, util, ev, ap, inc] = await Promise.all([accessEnabled(), todaysBookings(), utilization(7), pendingEvents(), openAppeals(), openIncidents()]);
  const tiles = [['Bookings today', today.length], ['Events awaiting decision', ev.length], ['Open appeals', ap.length], ['Open incident reports', inc.length]];
  return (
    <>
      <Flash sp={sp} />
      <h1 className="font-display text-3xl font-extrabold">{s.isAdmin ? 'Admin' : 'Moderation'} dashboard</h1>
      {s.isAdmin && (
        <section className={`card mt-5 flex flex-wrap items-center justify-between gap-3 p-4 ${open ? '' : 'border-warn'}`}>
          <p>{open ? '● Resident access is OPEN.' : '▲ Resident access is CLOSED. Residents see “not open yet” until you configure the dorm and open it.'}</p>
          <form action={accessAction}><input type="hidden" name="enabled" value={open ? '0' : '1'} /><SubmitButton className={open ? 'btn btn-ghost btn-sm' : 'btn btn-sm'}>{open ? 'Close access' : 'Open access to residents'}</SubmitButton></form>
        </section>
      )}
      <div className="mt-5 grid grid-cols-2 gap-3 lg:grid-cols-4">{tiles.map(([l, n]) => <div key={String(l)} className="card p-4"><p className="font-display text-3xl font-extrabold">{n}</p><p className="muted text-sm">{l}</p></div>)}</div>

      <section className="mt-8" aria-labelledby="td"><h2 id="td" className="mb-3 text-xl font-bold">Today</h2>
        {today.length === 0 ? <p className="muted">No bookings today.</p> : (
          <div className="card overflow-x-auto"><table className="w-full text-left text-sm"><caption className="sr-only">Today&apos;s bookings</caption>
            <thead className="muted"><tr><th className="p-3">Time</th><th>Space</th><th>Organizer</th><th>People</th><th>Status</th><th><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>{today.map((b: any) => (
              <tr key={b.id} className="border-t border-line"><td className="p-3 tabular-nums">{range(b.start_at, b.end_at)}</td><td>{b.resource_name}</td><td>{b.organizer_name}</td><td>{b.headcount}</td><td><StatusChip status={b.status} /></td>
                <td className="p-2">{['confirmed', 'checked_in'].includes(b.status) && (
                  <form action={adminCancelAction} className="flex gap-2"><input type="hidden" name="id" value={b.id} /><input type="hidden" name="back" value="/admin" /><input name="reason" required placeholder="Reason (audited)" className="input !min-h-9 !w-44 !py-1 text-sm" /><SubmitButton className="btn btn-danger btn-sm">Cancel</SubmitButton></form>)}</td></tr>))}</tbody></table></div>)}
      </section>

      <section className="mt-8" aria-labelledby="ut"><h2 id="ut" className="mb-1 text-xl font-bold">Utilization, last 7 days</h2>
        <p className="muted mb-3 text-sm">Aggregated per space. No resident identities.</p>
        <div className="card overflow-x-auto"><table className="w-full text-left text-sm"><caption className="sr-only">Utilization per space</caption>
          <thead className="muted"><tr><th className="p-3">Space</th><th>Category</th><th>Bookings</th><th>Used (h)</th><th>Checked in</th><th>No-shows</th><th>Cancelled</th></tr></thead>
          <tbody>{util.map((u: any) => <tr key={u.resource_id} className="border-t border-line"><td className="p-3">{u.name}</td><td>{u.category}</td><td>{u.bookings}</td><td>{u.booked_hours}</td><td>{u.checked_in}</td><td>{u.no_shows}</td><td>{u.cancelled}</td></tr>)}</tbody></table></div>
      </section>
    </>
  );
}
