import { Flash } from '@/components/Flash';
import { SubmitButton } from '@/components/SubmitButton';
import { closureList, dbNow, exceptionsList, resources } from '@/lib/data';
import { requireAdmin } from '@/lib/session';
import { addDays, day, localDate, minLabel, range } from '@/lib/time';
import { closeResourceAction, hoursExceptionAction, reopenAction, updateResourceAction } from '../../../actions';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Resources' };

const slots = (from: number, to: number) => Array.from({ length: (to - from) / 30 + 1 }, (_, i) => from + i * 30);

export default async function AdminResources({ searchParams }: { searchParams: Promise<{ m?: string; e?: string }> }) {
  await requireAdmin();
  const sp = await searchParams;
  const now = await dbNow();
  const [all, closures, ex] = await Promise.all([resources({ includeStructural: true }), closureList(), exceptionsList()]);
  const today = localDate(now);
  const days = Array.from({ length: 30 }, (_, i) => addDays(today, i));
  return (
    <>
      <Flash sp={sp} />
      <h1 className="font-display text-3xl font-extrabold">Resources</h1>
      <p className="muted mt-1 max-w-2xl text-sm">Seed data is illustrative. Replace names, capacities and hours with the real dormitory values. Every change needs a reason and is written to the audit trail. Changes never rewrite bookings that already exist.</p>

      <section className="mt-6" aria-labelledby="cl"><h2 id="cl" className="mb-3 text-xl font-bold">Close a space or a whole area</h2>
        <form action={closeResourceAction} className="card grid gap-3 p-4 md:grid-cols-6">
          <label className="field md:col-span-2">Resource<select name="id" className="input">{all.map((r) => <option key={r.id} value={r.id}>{r.name}{r.kind === 'area' ? ' (whole area)' : ''}</option>)}</select></label>
          <label className="field">Day<select name="date" className="input">{days.map((d) => <option key={d} value={d}>{day(`${d}T12:00:00Z`)}</option>)}</select></label>
          <label className="field">From<select name="start" className="input" defaultValue={480}>{slots(0, 1410).map((m) => <option key={m} value={m}>{minLabel(m)}</option>)}</select></label>
          <label className="field">To<select name="end" className="input" defaultValue={1440}>{slots(30, 1440).map((m) => <option key={m} value={m}>{minLabel(m)}</option>)}</select></label>
          <label className="field">Reason<input name="reason" required className="input" /></label>
          <label className="flex items-center gap-2 text-sm md:col-span-4"><input type="checkbox" name="cancel" className="size-5 accent-accent" /> Cancel conflicting bookings and notify everyone affected (otherwise the closure is refused while bookings exist)</label>
          <div className="md:col-span-2"><SubmitButton className="btn">Create closure</SubmitButton></div>
        </form>
        {closures.length > 0 && <ul className="mt-3 grid gap-2">{closures.map((c: any) => (
          <li key={c.id} className="card flex flex-wrap items-center justify-between gap-2 p-3 text-sm"><span>{c.resource_name} · {day(c.start_at)} {range(c.start_at, c.end_at)} · {c.reason}</span><form action={reopenAction}><input type="hidden" name="id" value={c.id} /><SubmitButton className="btn btn-ghost btn-sm">Reopen</SubmitButton></form></li>))}</ul>}
      </section>

      <section className="mt-8" aria-labelledby="hx"><h2 id="hx" className="mb-3 text-xl font-bold">Opening-hour exceptions (exams, holidays)</h2>
        <form action={hoursExceptionAction} className="card grid gap-3 p-4 md:grid-cols-6">
          <label className="field md:col-span-2">Applies to<select name="id" className="input"><option value="">All spaces</option>{all.filter((r) => r.bookable).map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></label>
          <label className="field">Date<select name="date" className="input">{days.map((d) => <option key={d} value={d}>{day(`${d}T12:00:00Z`)}</option>)}</select></label>
          <label className="field">Open<select name="open" className="input" defaultValue={480}>{slots(0, 1410).map((m) => <option key={m} value={m}>{minLabel(m)}</option>)}</select></label>
          <label className="field">Close<select name="close" className="input" defaultValue={1440}>{slots(30, 1440).map((m) => <option key={m} value={m}>{minLabel(m)}</option>)}</select></label>
          <label className="field">Reason<input name="reason" required className="input" /></label>
          <label className="flex items-center gap-2 text-sm md:col-span-4"><input type="checkbox" name="closed" className="size-5 accent-accent" /> Closed all day</label>
          <div className="md:col-span-2"><SubmitButton className="btn">Save exception</SubmitButton></div>
        </form>
        {ex.length > 0 && <ul className="mt-3 grid gap-1 text-sm">{ex.map((x: any) => <li key={x.id} className="muted">{x.on_date.toISOString().slice(0, 10)} · {x.resource_name ?? 'All spaces'} · {x.closed ? 'closed' : `${minLabel(x.open_min)}–${minLabel(x.close_min)}`} · {x.reason}</li>)}</ul>}
      </section>

      <section className="mt-8" aria-labelledby="ed"><h2 id="ed" className="mb-3 text-xl font-bold">Edit resources</h2>
        <div className="grid gap-3">{all.map((r) => (
          <details key={r.id} className="card p-4">
            <summary className="cursor-pointer font-semibold">{r.name} <span className="muted text-sm">· {r.kind} · capacity {r.capacity} · {r.status}</span></summary>
            <form action={updateResourceAction} className="mt-4 grid gap-3 md:grid-cols-4"><input type="hidden" name="id" value={r.id} />
              <label className="field">Name<input name="name" defaultValue={r.name} className="input" /></label>
              <label className="field">Capacity<input name="capacity" type="number" min={1} defaultValue={r.capacity} className="input" /></label>
              <label className="field">Status<select name="status" defaultValue={r.status} className="input"><option value="active">Active</option><option value="maintenance">Maintenance</option><option value="hidden">Hidden</option></select></label>
              <span />
              <label className="field">Opens<select name="open_min" defaultValue={r.open_min} className="input">{slots(0, 1410).map((m) => <option key={m} value={m}>{minLabel(m)}</option>)}</select></label>
              <label className="field">Closes<select name="close_min" defaultValue={r.close_min} className="input">{slots(30, 1440).map((m) => <option key={m} value={m}>{minLabel(m)}</option>)}</select></label>
              <label className="field md:col-span-2">Rules shown to residents<input name="rules" defaultValue={r.rules ?? ''} className="input" /></label>
              <label className="field md:col-span-3">Reason for the change (audited)<input name="reason" required className="input" /></label>
              <div className="flex items-end"><SubmitButton className="btn btn-sm">Save</SubmitButton></div>
            </form>
          </details>))}</div>
      </section>
    </>
  );
}
