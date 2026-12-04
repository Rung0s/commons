import Link from 'next/link';
import { Flash } from '@/components/Flash';
import { SubmitButton } from '@/components/SubmitButton';
import { dbNow } from '@/lib/data';
import { requireResident } from '@/lib/session';
import { addDays, dateLabel, localDate, minLabel } from '@/lib/time';
import { createPlanAction } from '../../../actions';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Post a plan' };

export default async function NewPlan({ searchParams }: { searchParams: Promise<{ m?: string; e?: string }> }) {
  await requireResident();
  const sp = await searchParams;
  const today = localDate(await dbNow());
  const days = Array.from({ length: 14 }, (_, i) => addDays(today, i));
  const starts: number[] = [];
  for (let m = 6 * 60; m < 24 * 60; m += 30) starts.push(m);
  return (
    <div className="max-w-xl">
      <Flash sp={sp} />
      <Link href="/" className="text-sm font-bold uppercase tracking-wider no-underline hover:underline">← Board</Link>
      <h1 className="mt-3 font-display text-5xl font-extrabold uppercase leading-[.9] md:text-7xl">Post a plan</h1>
      <p className="muted mt-3">Something you want to do with other people in the dorm: pizza, a hike, a study session. Nothing to book. Everyone gets a notification; people who allow it get at most one email every 12 hours.</p>
      <form action={createPlanAction} className="card mt-6 grid gap-4 p-5" style={{ borderColor: 'var(--color-line-strong)' }}>
        <label className="field">What<input name="title" required minLength={2} maxLength={80} className="input" placeholder="e.g. Pizza night" autoComplete="off" /></label>
        <label className="field">Details (optional)<textarea name="details" maxLength={500} rows={2} className="input" /></label>
        <label className="field">Where (optional)<input name="place" maxLength={80} className="input" placeholder="e.g. Kitchen, front gate" autoComplete="off" /></label>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="field">Day (optional)<select name="date" className="input" defaultValue=""><option value="">Whenever suits</option>{days.map((d) => <option key={d} value={d}>{d === today ? 'Today' : dateLabel(d)}</option>)}</select></label>
          <label className="field">Time<select name="start" className="input" defaultValue={20 * 60}>{starts.map((m) => <option key={m} value={m}>{minLabel(m)}</option>)}</select></label>
        </div>
        <SubmitButton className="btn btn-signal !min-h-14 text-lg" pending="Posting…">Post plan</SubmitButton>
      </form>
    </div>
  );
}
