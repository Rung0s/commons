import Link from 'next/link';
import { Flash } from '@/components/Flash';
import { SubmitButton } from '@/components/SubmitButton';
import { dbNow } from '@/lib/data';
import { requireResident } from '@/lib/session';
import { addDays, dateLabel, durationLabel, localDate, minLabel } from '@/lib/time';
import { createPollAction } from '../../../actions';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Start a watch party' };

export default async function NewWatch({ searchParams }: { searchParams: Promise<{ m?: string; e?: string; slug?: string }> }) {
  await requireResident();
  const sp = await searchParams;
  const today = localDate(await dbNow());
  const days = Array.from({ length: 7 }, (_, i) => addDays(today, i));
  const starts: number[] = [];
  for (let m = 8 * 60; m < 24 * 60; m += 30) starts.push(m);
  return (
    <div className="max-w-xl">
      <Flash sp={sp} />
      <Link href="/" className="text-sm font-bold uppercase tracking-wider no-underline hover:underline">← Board</Link>
      <h1 className="mt-3 font-display text-5xl font-extrabold uppercase leading-[.9] md:text-7xl">Watch party</h1>
      <p className="muted mt-3">A match or a movie on the Cinema or the TV. Post it, people tap &quot;I am in&quot;, and when enough are in you book it. Nothing is reserved until you book.</p>
      <form action={createPollAction} className="card mt-6 grid gap-4 p-5" style={{ borderColor: 'var(--color-line-strong)' }}>
        <fieldset className="grid gap-2">
          <legend className="mb-1 text-sm font-semibold">What</legend>
          <div className="flex gap-2">
            <label className="slot flex flex-1 items-center justify-center gap-2"><input type="radio" name="kind" value="match" defaultChecked /> Match</label>
            <label className="slot flex flex-1 items-center justify-center gap-2"><input type="radio" name="kind" value="movie" /> Movie</label>
          </div>
        </fieldset>
        <label className="field">Title<input name="title" required minLength={2} maxLength={80} className="input" placeholder="e.g. Galatasaray – Fenerbahçe" autoComplete="off" /></label>
        <label className="field">Where
          <select name="slug" className="input" defaultValue={sp.slug === 'tv' ? 'tv' : 'cinema'}><option value="cinema">Cinema</option><option value="tv">TV</option></select>
        </label>
        <div className="grid gap-4 sm:grid-cols-3">
          <label className="field">Day<select name="date" className="input">{days.map((d) => <option key={d} value={d}>{d === today ? 'Today' : dateLabel(d)}</option>)}</select></label>
          <label className="field">Starts<select name="start" className="input" defaultValue={21 * 60}>{starts.map((m) => <option key={m} value={m}>{minLabel(m)}</option>)}</select></label>
          <label className="field">Length<select name="duration" className="input" defaultValue={120}>{[60, 90, 120, 150, 180].map((d) => <option key={d} value={d}>{durationLabel(d)}</option>)}</select></label>
        </div>
        <SubmitButton className="btn btn-signal !min-h-14 text-lg" pending="Posting…">Post watch party</SubmitButton>
      </form>
    </div>
  );
}
