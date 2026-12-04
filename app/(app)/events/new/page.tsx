import Link from 'next/link';
import { Flash } from '@/components/Flash';
import { SubmitButton } from '@/components/SubmitButton';
import { dbNow, resources } from '@/lib/data';
import { one } from '@/lib/db';
import { requireResident } from '@/lib/session';
import { addDays, dateLabel, durationLabel, localDate, minLabel } from '@/lib/time';
import { proposeEventAction } from '../../../actions';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Propose an event' };

export default async function NewEvent({ searchParams }: { searchParams: Promise<{ m?: string; e?: string }> }) {
  await requireResident();
  const sp = await searchParams;
  const now = await dbNow();
  const list = (await resources()).filter((r) => r.kind !== 'seat' && r.capacity >= 4);
  const pol = (await one<any>('select * from generic_policy(app_now())'))!;
  const today = localDate(now);
  const days = Array.from({ length: 21 }, (_, i) => addDays(today, i + 1));
  const durations = Array.from({ length: pol.event_max_minutes / 30 }, (_, i) => (i + 1) * 30);
  return (
    <>
      <Flash sp={sp} />
      <Link href="/events" className="link text-sm">← Events</Link>
      <h1 className="font-display mt-2 text-3xl font-extrabold">Propose an event</h1>
      <form action={proposeEventAction} className="card mt-5 grid max-w-2xl gap-4 p-5">
        <label className="field">Name<input name="title" className="input" required minLength={3} maxLength={120} placeholder="e.g. Derby night" /></label>
        <label className="field">Type
          <select name="category" className="input"><option value="match">Match</option><option value="film">Film marathon</option><option value="birthday">Birthday</option><option value="other">Other</option></select>
        </label>
        <label className="field">Space<select name="slug" className="input">{list.map((r) => <option key={r.id} value={r.slug}>{r.name} (up to {r.capacity})</option>)}</select></label>
        <div className="grid gap-4 sm:grid-cols-3">
          <label className="field">Day<select name="date" className="input">{days.map((d) => <option key={d} value={d}>{dateLabel(d)}</option>)}</select></label>
          <label className="field">Start<select name="start" className="input" defaultValue={1200}>{Array.from({ length: 31 }, (_, i) => 480 + i * 30).map((m) => <option key={m} value={m}>{minLabel(m)}</option>)}</select></label>
          <label className="field">Duration<select name="duration" className="input" defaultValue={120}>{durations.map((d) => <option key={d} value={d}>{durationLabel(d)}</option>)}</select></label>
        </div>
        <label className="field">Expected people (including you)<input name="headcount" type="number" min={1} max={40} defaultValue={8} className="input" /></label>
        <label className="field">Who can join
          <select name="visibility" className="input"><option value="resident">All residents (needs {pol.event_threshold} supporters)</option><option value="invite_only">Invite only (private birthdays go straight to admin review)</option></select>
        </label>
        <label className="field">Details (optional)<textarea name="description" rows={3} className="input" maxLength={500} /></label>
        <label className="flex items-start gap-3 text-sm"><input type="checkbox" name="permissions" className="mt-1 size-5 accent-accent" />
          <span>For matches and films: I confirm that showing this content here complies with the relevant permissions and service terms, and that the house rules apply.</span></label>
        <SubmitButton className="btn w-fit">Submit proposal</SubmitButton>
      </form>
    </>
  );
}
