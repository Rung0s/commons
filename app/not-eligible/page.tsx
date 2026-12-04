import { redirect } from 'next/navigation';
import { getSession } from '@/lib/session';
import { logoutAction } from '../login/actions';

export const dynamic = 'force-dynamic';
export default async function NotEligible() {
  const s = await getSession();
  if (!s) redirect('/login');
  if (s.isResident) redirect('/');
  return (
    <main id="main" className="mx-auto grid min-h-dvh max-w-md content-center gap-5 px-6">
      <h1 className="font-display text-3xl font-bold">You are signed in, but not yet a resident</h1>
      <p className="muted">A university account alone does not give access. Your address must be on the dormitory&apos;s approved resident list. Ask the dormitory management to add you, then sign in again.</p>
      <form action={logoutAction}><button className="btn btn-ghost">Sign out</button></form>
    </main>
  );
}
