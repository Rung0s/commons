import { Flash } from '@/components/Flash';
import { SubmitButton } from '@/components/SubmitButton';
import { myRestrictions } from '@/lib/data';
import { one } from '@/lib/db';
import { requireResident } from '@/lib/session';
import { day, time } from '@/lib/time';
import { appealAction, profileAction } from '../../actions';
import { logoutAction } from '../../login/actions';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Profile' };

export default async function Profile({ searchParams }: { searchParams: Promise<{ m?: string; e?: string }> }) {
  const s = await requireResident();
  const sp = await searchParams;
  const me = (await one<any>('select display_name, phone, contact_email, notify_email, notify_plans, directory_opt_in from profiles where id = $1', [s.id]))!;
  const restr = await myRestrictions(s.id);
  const nowActive = restr.filter((r: any) => r.status === 'active' && new Date(r.ends_at) > new Date());
  return (
    <>
      <Flash sp={sp} />
      <h1 className="font-display text-3xl font-extrabold">Profile</h1>
      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <section className="card grid content-start gap-4 p-5">
          <h2 className="text-xl font-bold">Settings</h2>
          <p className="muted text-sm">{s.email}</p>
          <form action={profileAction} className="grid gap-4">
            <label className="field">Display name (shown to people in your bookings)<input name="name" className="input" defaultValue={me.display_name} maxLength={60} /></label>
            <label className="field">Phone (shown to people in your bookings and in a line)<input name="phone" type="tel" className="input" defaultValue={me.phone ?? ''} maxLength={24} inputMode="tel" autoComplete="tel" /></label>
            <label className="field">Email for notices (nobody sees it)<input name="contact_email" type="email" className="input" defaultValue={me.contact_email ?? ''} maxLength={120} autoComplete="email" /></label>
            <label className="flex min-h-11 items-center gap-3 text-sm"><input type="checkbox" name="notify_email" defaultChecked={me.notify_email} className="size-5 accent-accent" /> Email me reminders and decisions (in-app notifications are always on)</label>
            <label className="flex min-h-11 items-center gap-3 text-sm"><input type="checkbox" name="notify_plans" defaultChecked={me.notify_plans} className="size-5 accent-accent" /> Email me when someone posts a plan (at most one email every 12 hours)</label>
            <label className="flex min-h-11 items-center gap-3 text-sm"><input type="checkbox" name="directory" defaultChecked={me.directory_opt_in} className="size-5 accent-accent" /> Allow my name in the opt-in directory (not available yet; stored for later)</label>
            <SubmitButton className="btn w-fit">Save</SubmitButton>
          </form>
          <div className="rounded-xl border border-line bg-surface-2 p-4">
            <p className="muted text-xs uppercase tracking-widest">Your resident code</p>
            <p className="font-display mt-1 text-2xl font-extrabold tracking-widest">{s.residentCode}</p>
            <p className="muted mt-1 text-xs">Share it only with people you want to invite. There is no public resident search.</p>
          </div>
          <p className="muted text-sm">Booking history older than the retention period is removed by the dormitory&apos;s retention settings. Ask the administrator for a copy or deletion of your data.</p>
          <form action={logoutAction}><button className="btn btn-ghost btn-sm" data-allow-offline>Sign out</button></form>
        </section>

        <section className="card grid content-start gap-3 p-5" aria-labelledby="sanc">
          <h2 id="sanc" className="text-xl font-bold">Warnings &amp; restrictions</h2>
          {nowActive.some((r: any) => r.kind === 'booking_ban') && <p className="chip chip-bad w-fit">▲ Booking is currently restricted</p>}
          {restr.length === 0 ? <p className="muted">Nothing on record. Thank you for checking in and releasing time you do not use.</p> : (
            <ul className="grid gap-3">{restr.map((r: any) => (
              <li key={r.id} className="rounded-xl border border-line p-3">
                <p className="font-semibold">{r.kind === 'warning' ? 'Warning' : 'Booking restriction'} <span className="chip ml-1">{r.status === 'reversed' ? 'reversed' : new Date(r.ends_at) < new Date() ? 'ended' : 'active'}</span></p>
                <p className="muted text-sm">{r.reason} · {day(r.starts_at)} {time(r.starts_at)}{r.kind === 'booking_ban' ? ` → ${day(r.ends_at)} ${time(r.ends_at)}` : ''}</p>
                {r.reversed_reason && <p className="text-sm">Reversed: {r.reversed_reason}</p>}
                {r.appeal_status ? <p className="mt-1 text-sm">Appeal: <b>{r.appeal_status}</b>{r.decision_note ? ` · ${r.decision_note}` : ''}</p> : r.status === 'active' && (
                  <form action={appealAction} className="mt-2 grid gap-2"><input type="hidden" name="id" value={r.id} />
                    <label className="field">Appeal (a moderator reviews it)<textarea name="message" required minLength={5} rows={2} className="input" /></label>
                    <SubmitButton className="btn btn-ghost btn-sm w-fit">Send appeal</SubmitButton></form>)}
              </li>))}</ul>
          )}
          <p className="muted text-xs">Only you and authorised moderators can see this. Restrictions are reversible and never cancel bookings you already hold.</p>
        </section>
      </div>
    </>
  );
}
