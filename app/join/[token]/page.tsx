import Link from 'next/link';
import { redirect } from 'next/navigation';
import { Flash } from '@/components/Flash';
import { SubmitButton } from '@/components/SubmitButton';
import { firstName } from '@/lib/board';
import { dbNow } from '@/lib/data';
import { one, q } from '@/lib/db';
import { call, EngineError } from '@/lib/db';
import { getSession } from '@/lib/session';
import { dayLong, range } from '@/lib/time';
import { joinLinkAction } from '../../actions';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Join a booking' };

export default async function Join({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ m?: string; e?: string }> }) {
  const { token } = await params;
  const sp = await searchParams;
  const s = await getSession();
  if (!s) redirect(`/login?next=${encodeURIComponent(`/join/${token}`)}`);
  if (!s.isResident && !s.isMod) redirect('/not-eligible');
  const b = await one<any>(
    `select b.id, b.status, b.start_at, b.end_at, b.headcount, r.name, r.slug, o.display_name organizer
     from bookings b join resources r on r.id = b.resource_id join profiles o on o.id = b.organizer_id where b.join_token = $1`, [token]);
  const now = await dbNow();
  const people = b ? await q<{ id: string; display_name: string }>(
    `select p.id, p.display_name from booking_participants bp join profiles p on p.id = bp.profile_id
     where bp.booking_id = $1 and bp.status = 'accepted' order by (bp.role = 'organizer') desc, bp.joined_at`, [b.id]) : [];
  if (b && people.some((p) => p.id === s.id)) redirect(`/bookings/${b.id}`);
  const live = b && ['confirmed', 'checked_in'].includes(b.status) && +new Date(b.end_at) > +now;
  // one tap = opening the link. Needs the signed-in session, so link-preview bots cannot join anyone.
  let failure: string | null = null;
  let joined: string | null = null;
  if (b && live && !sp.e) {
    try { joined = await call<string>('join_by_link', [s.id, token]); } catch (e) { failure = e instanceof EngineError ? e.code : 'UNKNOWN'; if (!(e instanceof EngineError)) console.error(e); }
  }
  if (joined) redirect(`/bookings/${joined}?m=${encodeURIComponent('You are in. Your name is on the board with this booking.')}`);
  if (failure) redirect(`/join/${encodeURIComponent(token)}?e=${encodeURIComponent(failure)}`);
  return (
    <main id="main" className="mx-auto grid min-h-dvh max-w-lg content-center gap-6 px-5 py-10">
      <Link href="/" className="wordmark text-2xl">Commons</Link>
      <Flash sp={sp} />
      {!b || !live ? (
        <div className="card p-6"><h1 className="font-display text-4xl font-extrabold uppercase">Link expired</h1><p className="muted mt-2">That booking was cancelled or is already over.</p><Link href="/" className="btn mt-5">Back to the board</Link></div>
      ) : (
        <div className="card p-6" style={{ borderColor: 'var(--color-line-strong)' }}>
          <p className="muted font-semibold">{firstName(b.organizer)} invited you</p>
          <h1 className="font-display mt-1 text-6xl font-extrabold uppercase leading-[.9]">{b.name}</h1>
          <p className="mt-3 text-xl font-bold">{dayLong(b.start_at)} · {range(b.start_at, b.end_at)}</p>
          <p className="muted mt-2">With {people.map((p) => firstName(p.display_name)).join(', ')}{b.headcount > people.length ? ` and ${b.headcount - people.length} more` : ''}.</p>
          <form action={joinLinkAction} className="mt-6"><input type="hidden" name="token" value={token} /><SubmitButton className="btn btn-signal w-full !min-h-14 text-lg" pending="Joining…">Try again</SubmitButton></form>
          <p className="muted mt-3 text-xs">Joining never uses your own booking limits.</p>
        </div>
      )}
    </main>
  );
}
