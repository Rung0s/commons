import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Flash } from '@/components/Flash';
import { SubmitButton } from '@/components/SubmitButton';
import { bookingForParticipant, dbNow } from '@/lib/data';
import { one } from '@/lib/db';
import { demoAllowed, requireResident } from '@/lib/session';
import { dayLong, durationLabel, range, time } from '@/lib/time';
import QRCode from 'qrcode';
import { headers } from 'next/headers';
import { ReportForm } from '@/components/ReportForm';
import { ShareButton } from '@/components/ShareButton';
import { firstName } from '@/lib/board';
import { cancelAction, checkinAction, leaveAction, releaseAction } from '../../../actions';
import { StatusChip } from '../page';

export const dynamic = 'force-dynamic';

export default async function BookingDetail({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ m?: string; e?: string }> }) {
  const s = await requireResident();
  const { id } = await params;
  const sp = await searchParams;
  const b = await bookingForParticipant(s.id, id);
  if (!b) notFound();
  const now = await dbNow();
  const t = +now, start = +new Date(b.start_at), end = +new Date(b.end_at);
  const org = b.my_role === 'organizer';
  const beforeStart = t < start;
  const inWindow = b.status === 'confirmed' && t >= start - 10 * 60_000 && t < +new Date(b.checkin_deadline);
  const back = `/bookings/${b.id}`;
  const minsLeft = Math.max(0, Math.round((end - t) / 60000));
  const tok = (await one<{ join_token: string }>('select join_token from bookings where id = $1', [b.id]))?.join_token;
  const h = await headers();
  const origin = `${h.get('x-forwarded-proto') ?? 'http'}://${h.get('x-forwarded-host') ?? h.get('host')}`;
  const joinQr = tok ? await QRCode.toString(`${origin}/join/${tok}`, { type: 'svg', margin: 1, color: { dark: '#14171a', light: '#faf8f2' } }) : null;
  const qr = demoAllowed() ? (await one<{ qr_token: string }>('select qr_token from resources where id = $1', [b.resource_id]))?.qr_token : null;

  return (
    <>
      <Flash sp={sp} />
      <Link href="/bookings" className="text-sm font-bold uppercase tracking-wider no-underline hover:underline">← My bookings</Link>
      <header className="mt-3 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-display text-6xl font-extrabold uppercase leading-[.9]">{b.resource_name}</h1>
          <p className="mt-1">{dayLong(b.start_at)} · {range(b.start_at, b.end_at)} <span className="muted">({durationLabel(Math.round((end - start) / 60000))})</span></p>
        </div>
        <StatusChip status={b.status} />
      </header>

      <div className="mt-6 grid gap-6 lg:grid-cols-[1fr_340px]">
        <div className="grid content-start gap-6">
          {b.status === 'confirmed' && (
            <section className="card p-5" aria-labelledby="ci">
              <h2 id="ci" className="font-display text-3xl font-extrabold uppercase">Check in at the room</h2>
              {inWindow ? (
                <>
                  <p className="mt-2">Scan the QR code on the door or desk of <b>{b.resource_name}</b> with your phone camera, sign in if asked, and confirm. Deadline <b>{time(b.checkin_deadline)}</b>.</p>
                  <p className="muted mt-2 text-xs">Limitation: the QR code is static, so someone could share a photo of it. Rotating codes need the display mode.</p>
                  {qr && <form action={checkinAction} className="mt-4"><input type="hidden" name="id" value={b.id} /><input type="hidden" name="qr" value={qr} /><input type="hidden" name="back" value={back} /><SubmitButton className="btn btn-ghost">Demo only: simulate scanning the room QR</SubmitButton></form>}
                </>
              ) : beforeStart ? <p className="muted mt-2">Opens at {time(new Date(start - 10 * 60_000))}. Unclaimed bookings are released {Math.round((+new Date(b.checkin_deadline) - start) / 60000)} minutes after the start.</p>
                : <p className="mt-2 text-bad">The check-in window is closed. The booking will be released shortly. If the QR or your phone failed, ask a moderator for a manual check-in.</p>}
            </section>
          )}
          {b.status === 'checked_in' && (
            <section className="card p-5">
              <h2 className="font-display text-3xl font-extrabold uppercase">In progress · {minsLeft} min left</h2>
              <p className="muted mt-1 text-sm">There is no automatic extension. Need more time? Make a new booking; it follows the same limits.</p>
              {org && <form action={releaseAction} className="mt-4"><input type="hidden" name="id" value={b.id} /><input type="hidden" name="back" value="/bookings" /><SubmitButton className="btn btn-ghost">Finish early and release the rest</SubmitButton></form>}
            </section>
          )}
          {b.status === 'no_show' && <section className="card p-5"><p>This booking was released because nobody checked in. See your <Link href="/profile" className="link">profile</Link> for any restriction and how to appeal.</p></section>}

          <section className="card p-5" aria-labelledby="ppl">
            <h2 id="ppl" className="mb-1 font-display text-3xl font-extrabold uppercase">Who is in</h2>
            <p className="muted mb-3 text-sm">{b.accepted_count} named of {b.headcount} · {b.resource_name} allows {b.capacity}</p>
            <ul className="grid gap-1 text-lg font-semibold">{b.people.map((p) => <li key={p.id}>{firstName(p.display_name)}{p.role === 'organizer' && <span className="chip ml-2">Organizer</span>}</li>)}</ul>
            {tok && ['confirmed', 'checked_in'].includes(b.status) && (
              <div className="mt-5 grid gap-2 border-t border-line pt-4">
                <p className="text-sm font-semibold">Send this link to your group. One tap and they are on the booking.</p>
                <ShareButton path={`/join/${tok}`} text={`${b.resource_name} · ${dayLong(b.start_at)} ${range(b.start_at, b.end_at)}. Tap to join:`} className="btn btn-signal w-full sm:w-fit" label="Share join link" />
                {joinQr && (
                  <div className="mt-2 flex items-center gap-4">
                    <div className="size-36 shrink-0 rounded-md border-[1.5px] border-line-strong p-1" role="img" aria-label="QR code that joins this booking" dangerouslySetInnerHTML={{ __html: joinQr }} />
                    <p className="muted text-sm">Standing next to you? Let them scan this. One tap and they are on the booking. Anyone in the dorm can join; there is no limit on joining.</p>
                  </div>
                )}
              </div>
            )}
          </section>
          {['confirmed', 'checked_in'].includes(b.status) && !org && <section className="card p-5"><ReportForm booking={b.id} back={back} label="Report this booking" /></section>}
        </div>

        <aside className="grid content-start gap-4">
          <section className="card p-5">
            <h2 className="mb-3 text-lg font-bold">Actions</h2>
            <div className="grid gap-2">
              <a href={`/bookings/${b.id}/calendar.ics`} className="btn btn-ghost" data-allow-offline>Add to calendar (.ics)</a>
              {org && b.status === 'confirmed' && beforeStart && (
                <form action={cancelAction} className="grid gap-2">
                  <input type="hidden" name="id" value={b.id} /><input type="hidden" name="back" value="/bookings" />
                  <SubmitButton className="btn btn-danger w-full">Cancel booking</SubmitButton>
                </form>
              )}
              {!org && b.status === 'confirmed' && beforeStart && (
                <form action={leaveAction}><input type="hidden" name="id" value={b.id} /><input type="hidden" name="back" value="/bookings" /><SubmitButton className="btn btn-danger w-full">Leave this booking</SubmitButton></form>
              )}
              {org && b.status === 'confirmed' && !beforeStart && <p className="muted text-sm">It already started, so it can no longer be cancelled by you. Ask a moderator if something went wrong.</p>}
            </div>
          </section>
          <section className="card p-5 text-sm">
            <h2 className="mb-2 text-lg font-bold">Details</h2>
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
              <dt className="muted">Organizer</dt><dd>{b.organizer_name}</dd>
              <dt className="muted">Policy</dt><dd>v{b.policy_version}</dd>
              {b.checked_in_at && <><dt className="muted">Checked in</dt><dd>{time(b.checked_in_at)}</dd></>}
              {b.released_at && <><dt className="muted">Released</dt><dd>{time(b.released_at)}</dd></>}
            </dl>
          </section>
        </aside>
      </div>
    </>
  );
}
