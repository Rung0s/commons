import { redirect } from 'next/navigation';
import { getSession } from '@/lib/session';
import { logoutAction } from '../login/actions';

export const dynamic = 'force-dynamic';
export default async function NotOpen() {
  const s = await getSession();
  if (!s) redirect('/login');
  if (s.accessOpen) redirect('/');
  return (
    <main id="main" className="mx-auto grid min-h-dvh max-w-md content-center gap-5 px-6">
      <h1 className="font-display text-3xl font-bold">Not open yet</h1>
      <p className="muted">Booking is switched off until the dormitory administrator has configured the spaces, hours and rules. Please check back soon.</p>
      <form action={logoutAction}><button className="btn btn-ghost">Sign out</button></form>
    </main>
  );
}
