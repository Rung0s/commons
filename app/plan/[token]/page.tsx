import Link from 'next/link';
import { redirect } from 'next/navigation';
import { Flash } from '@/components/Flash';
import { SubmitButton } from '@/components/SubmitButton';
import { firstName } from '@/lib/board';
import { call, EngineError, one, q } from '@/lib/db';
import { getSession } from '@/lib/session';
import { day, time } from '@/lib/time';
import { joinPlanAction } from '../../actions';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Plan' };

export default async function PlanJoin({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ m?: string; e?: string }> }) {
  const { token } = await params;
  const sp = await searchParams;
  const s = await getSession();
  if (!s) redirect(`/login?next=${encodeURIComponent(`/plan/${token}`)}`);
  if (!s.isResident && !s.isMod) redirect('/not-eligible');
  const w = await one<any>(
    `select w.id, w.title, w.details, w.place, w.starts_at, w.status, o.display_name creator
     from plans w join profiles o on o.id = w.creator_id where w.join_token = $1`, [token]);
  const live = w && w.status === 'active';
  let failure: string | null = null; let joined = false;
  if (w && live && !sp.e) {
    try { await call('join_plan', [s.id, token]); joined = true; } catch (e) { failure = e instanceof EngineError ? e.code : 'UNKNOWN'; if (!(e instanceof EngineError)) console.error(e); }
  }
  if (joined) redirect(`/?m=${encodeURIComponent(`You are in: ${w.title}`)}#plans`);
  if (failure) redirect(`/plan/${encodeURIComponent(token)}?e=${encodeURIComponent(failure)}`);
  const people = w ? await q<{ display_name: string }>('select p.display_name from plan_joins j join profiles p on p.id = j.profile_id where j.plan_id = $1 order by j.joined_at', [w.id]) : [];
  return (
    <main id="main" className="mx-auto grid min-h-dvh max-w-lg content-center gap-6 px-5 py-10">
      <Link href="/" className="wordmark text-2xl">Commons</Link>
      <Flash sp={sp} />
      {!w || !live ? (
        <div className="card p-6"><h1 className="font-display text-4xl font-extrabold uppercase">Link expired</h1><p className="muted mt-2">That plan was cancelled or is over.</p><Link href="/" className="btn mt-5">Back to the board</Link></div>
      ) : (
        <div className="card p-6" style={{ borderColor: 'var(--color-line-strong)' }}>
          <p className="muted font-semibold">{firstName(w.creator)} wants to</p>
          <h1 className="font-display mt-1 text-5xl font-extrabold uppercase leading-[.9]">{w.title}</h1>
          <p className="mt-3 text-xl font-bold">{w.starts_at ? `${day(w.starts_at)} ${time(w.starts_at)}` : 'Whenever suits'}{w.place ? ` · ${w.place}` : ''}</p>
          {w.details && <p className="mt-2">{w.details}</p>}
          <p className="muted mt-2">In so far: {people.map((p) => firstName(p.display_name)).join(', ')}</p>
          <form action={joinPlanAction} className="mt-6"><input type="hidden" name="token" value={token} /><input type="hidden" name="back" value="/#plans" /><SubmitButton className="btn btn-signal w-full !min-h-14 text-lg" pending="Joining…">Try again</SubmitButton></form>
        </div>
      )}
    </main>
  );
}
