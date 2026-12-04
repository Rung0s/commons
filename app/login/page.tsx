import { redirect } from 'next/navigation';
import { OtpForms } from '@/components/OtpForms';
import { q } from '@/lib/db';
import { authMode, demoAllowed, getSession } from '@/lib/session';
import Link from 'next/link';
import { demoLoginAction, guestLoginAction } from './actions';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Sign in' };

export default async function Login({ searchParams }: { searchParams: Promise<{ next?: string; e?: string }> }) {
  const { next: rawNext, e } = await searchParams;
  const next = rawNext && rawNext.startsWith('/') && !rawNext.startsWith('//') ? rawNext : '/';
  if (await getSession()) redirect(next);
  const demo = demoAllowed();
  const people = demo ? await q<{ id: string; display_name: string; email: string }>(
    `select p.id, p.display_name, p.email from profiles p order by (has_role(p.id,'admin')) desc, (is_staff(p.id)) desc, p.email`) : [];
  return (
    <main id="main" className="mx-auto grid min-h-dvh max-w-md content-center gap-6 px-6 py-12">
      <div>
        <h1 className="wordmark text-5xl">Commons</h1>
        <p className="mt-3 text-lg font-semibold">Cinema, TV, Blue room, Piano, Table Tennis, Table Football. See who has it, take it, share the link.</p>
      </div>
      {authMode() === 'open' ? (
        <div className="card grid gap-4 p-6" style={{ borderColor: 'var(--color-line-strong)' }}>
          <form action={guestLoginAction} className="grid gap-3">
            <input type="hidden" name="next" value={next} />
            <label className="field text-base">Your name, so people see who is in
              <input name="name" required minLength={2} maxLength={40} className="input" placeholder="e.g. Ayşe" autoComplete="given-name" autoFocus />
            </label>
            {e === 'name' && <p role="alert" className="notice" data-tone="bad">Type a name with at least 2 characters.</p>}
            <label className="field text-base">Phone number (other people in the dorm will see it)
              <input name="phone" type="tel" required minLength={7} maxLength={24} className="input" placeholder="+39 333 123 4567" autoComplete="tel" inputMode="tel" />
            </label>
            {e === 'phone' && <p role="alert" className="notice" data-tone="bad">Type a phone number with 7 to 20 digits.</p>}
            <label className="field text-base">Email (only for notices, nobody sees it)
              <input name="email" type="email" required maxLength={120} className="input" placeholder="you@example.com" autoComplete="email" />
            </label>
            {e === 'email' && <p role="alert" className="notice" data-tone="bad">That email does not look right.</p>}
            <button className="btn btn-signal !min-h-14 text-lg">Open the board</button>
          </form>
          <p className="muted text-sm">No password. Pilot access: nothing is verified yet, so be kind. Your phone number is shown to other people in the dorm (in a booking or a line), your email is not. <Link href="/about" className="link">What is this and what is missing?</Link></p>
        </div>
      ) : authMode() === 'supabase' ? (
        <div className="card p-6"><OtpForms next={next} /></div>
      ) : demo ? (
        <div className="card grid gap-4 p-6">
          <p className="chip chip-warn w-fit">Demo mode · synthetic residents only</p>
          <p className="muted text-sm">No real accounts exist here. Pick a synthetic person to try the app. Demo sign-in is disabled on production deployments.</p>
          <form action={demoLoginAction} className="grid gap-3">
            <input type="hidden" name="next" value={next} />
            <label className="field">Sign in as
              <select name="user" className="input">
                {people.map((p) => <option key={p.id} value={p.id}>{p.display_name} · {p.email}</option>)}
              </select>
            </label>
            <button className="btn">Continue</button>
          </form>
        </div>
      ) : (
        <div className="card p-6"><p>Sign-in is not configured for this deployment. Ask the dormitory administrator.</p></div>
      )}
    </main>
  );
}
