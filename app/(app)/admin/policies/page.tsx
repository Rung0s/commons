import { Flash } from '@/components/Flash';
import { SubmitButton } from '@/components/SubmitButton';
import { dbNow, policyList } from '@/lib/data';
import { requireAdmin } from '@/lib/session';
import { addDays, day, localDate, time } from '@/lib/time';
import { publishPolicyAction } from '../../../actions';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Policies' };

const FIELDS: [string, string][] = [
  ['slot_minutes', 'Slot (min)'], ['max_minutes', 'Max booking (min)'], ['chain_max_count', 'Max consecutive'], ['chain_max_minutes', 'Max chain total (min)'],
  ['chain_gap_minutes', 'Gap that resets chain (min)'], ['advance_days', 'Advance window (days)'], ['daily_minutes', 'Daily minutes'], ['max_outstanding', 'Max upcoming'],
  ['checkin_grace_minutes', 'Check-in grace (min)'], ['event_threshold', 'Event supporters'], ['event_max_minutes', 'Event max (min)'], ['waitlist_hold_minutes', 'Waitlist hold (min)'],
];

export default async function Policies({ searchParams }: { searchParams: Promise<{ m?: string; e?: string }> }) {
  await requireAdmin();
  const sp = await searchParams;
  const list = await policyList();
  const tomorrow = addDays(localDate(await dbNow()), 1);
  return (
    <>
      <Flash sp={sp} />
      <h1 className="font-display text-3xl font-extrabold">Booking policies</h1>
      <p className="muted mt-1 max-w-2xl text-sm">Version 1 holds the <b>proposed defaults</b> from the product brief and needs the dormitory&apos;s approval. A new version takes effect from a future date, is shown on each booking confirmation, and never rewrites existing bookings. Leave a field empty to keep the current value.</p>
      <section className="mt-6 card overflow-x-auto"><table className="w-full text-left text-sm"><caption className="sr-only">Policy versions</caption>
        <thead className="muted"><tr><th className="p-3">Version</th><th>Category</th><th>Effective</th>{FIELDS.map(([, l]) => <th key={l} className="px-2">{l}</th>)}</tr></thead>
        <tbody>{list.map((p: any) => <tr key={p.id} className="border-t border-line"><td className="p-3">v{p.version}</td><td>{p.category ?? 'all'}</td><td>{day(p.effective_from)} {time(p.effective_from)}</td>{FIELDS.map(([k]) => <td key={k} className="px-2 tabular-nums">{p[k]}</td>)}</tr>)}</tbody></table></section>
      <section className="mt-8" aria-labelledby="np"><h2 id="np" className="mb-3 text-xl font-bold">Publish a new version</h2>
        <form action={publishPolicyAction} className="card grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-4">
          <label className="field">Applies to<select name="category" className="input"><option value="">All categories</option><option value="study">Study only</option><option value="entertainment">Entertainment only</option><option value="music">Music only</option></select></label>
          <label className="field">Effective from (local date, 00:00)<input type="date" name="effective" required min={tomorrow} defaultValue={tomorrow} className="input" /></label>
          {FIELDS.map(([k, l]) => <label key={k} className="field">{l}<input name={k} type="number" min={1} className="input" /></label>)}
          <label className="field sm:col-span-2">Note<input name="note" className="input" placeholder="Why this change" /></label>
          <div className="flex items-end"><SubmitButton className="btn">Publish</SubmitButton></div>
        </form>
      </section>
    </>
  );
}
