import Link from 'next/link';
import { redirect } from 'next/navigation';
import { Flash } from '@/components/Flash';
import { SubmitButton } from '@/components/SubmitButton';
import { firstName } from '@/lib/board';
import { call, EngineError, one, q } from '@/lib/db';
import { dbNow } from '@/lib/data';
import { getSession } from '@/lib/session';
import { day, range } from '@/lib/time';
import { joinPollAction } from '../../actions';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Watch party' };

export default async function WatchJoin({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ m?: string; e?: string }> }) {
  const { token } = await params;
  const sp = await searchParams;
  const s = await getSession();
  if (!s) redirect(`/login?next=${encodeURIComponent(`/watch/${token}`)}`);
  if (!s.isResident && !s.isMod) redirect('/not-eligible');
  const w = await one<any>(
    `select w.id, w.kind, w.title, w.status, w.start_at, w.end_at, r.name resource_name, o.display_name creator
     from watch_polls w join resources r on r.id = w.resource_id join profiles o on o.id = w.creator_id where w.join_token = $1`, [token]);
  const now = await dbNow();
  const live = w && w.status !== 'cancelled' && +new Date(w.end_at) > +now;
  let failure: string | null = null; let joined = false;
  if (w && live && !sp.e) {
    try { await call('join_watch_poll', [s.id, token]); joined = true; } catch (e) { failure = e instanceof EngineError ? e.code : 'UNKNOWN'; if (!(e instanceof EngineError)) console.error(e); }
  }
  if (joined) redirect(`/?m=${encodeURIComponent(`You are in: ${w.title}`)}`);
  if (failure) redirect(`/watch/${encodeURIComponent(token)}?e=${encodeURIComponent(failure)}`);
  const people = w ? await q<{ display_name: string }>('select p.display_name from watch_poll_votes v join profiles p on p.id = v.profile_id where v.poll_id = $1 order by v.joined_at', [w.id]) : [];
  return (
    <main id="main" className="mx-auto grid min-h-dvh max-w-lg content-center gap-6 px-5 py-10">
      <Link href="/" className="wordmark text-2xl">Commons</Link>
      <Flash sp={sp} />
      {!w || !live ? (
        <div className="card p-6"><h1 className="font-display text-4xl font-extrabold uppercase">Link expired</h1><p className="muted mt-2">That watch party was cancelled or is over.</p><Link href="/" className="btn mt-5">Back to the board</Link></div>
      ) : (
        <div className="card p-6" style={{ borderColor: 'var(--color-line-strong)' }}>
          <p className="muted font-semibold">{firstName(w.creator)} is watching</p>
          <h1 className="font-display mt-1 text-5xl font-extrabold uppercase leading-[.9]">{w.title}</h1>
          <p className="mt-3 text-xl font-bold">{w.resource_name} · {day(w.start_at)} {range(w.start_at, w.end_at)}</p>
          <p className="muted mt-2">In so far: {people.map((p) => firstName(p.display_name)).join(', ')}</p>
          <form action={joinPollAction} className="mt-6"><input type="hidden" name="token" value={token} /><input type="hidden" name="back" value="/" /><SubmitButton className="btn btn-signal w-full !min-h-14 text-lg" pending="Joining…">Try again</SubmitButton></form>
        </div>
      )}
    </main>
  );
}
