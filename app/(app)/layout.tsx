import Link from 'next/link';
import { Live } from '@/components/Live';
import { unreadCount } from '@/lib/data';
import { requireResident } from '@/lib/session';
import { logoutAction } from '../login/actions';

const NAV = [
  { href: '/', label: 'Board' },
  { href: '/bookings', label: 'My bookings' },
  { href: '/profile', label: 'Me' },
];

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const s = await requireResident();
  const unread = await unreadCount(s.id);
  const bell = (
    <Link href="/notifications" className="relative inline-flex min-h-11 min-w-11 items-center justify-center rounded-md hover:bg-surface-2" aria-label={`Notifications${unread ? `, ${unread} unread` : ''}`}>
      <svg aria-hidden="true" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M6 9a6 6 0 1 1 12 0c0 6 2 7 2 7H4s2-1 2-7zm4 10a2 2 0 0 0 4 0" /></svg>
      {unread > 0 && <span className="absolute right-1 top-1 grid h-4 min-w-4 place-items-center rounded-full bg-bad px-1 text-[.65rem] font-bold text-white">{unread}</span>}
    </Link>
  );
  return (
    <div className="min-h-dvh pb-20 md:pb-10">
      <header className="sticky top-0 z-30 border-b-[1.5px] border-line-strong bg-bg/95 backdrop-blur-sm">
        <div className="mx-auto flex max-w-5xl items-center gap-5 px-5 py-2.5 md:px-8">
          <Link href="/" className="wordmark text-2xl">Commons</Link>
          <nav aria-label="Main" className="ml-4 hidden gap-1 md:flex">
            {NAV.map((n) => <Link key={n.href} href={n.href} className="rounded-md px-3 py-2 text-[.95rem] font-semibold no-underline hover:bg-surface-2">{n.label}</Link>)}
            {s.isMod && <Link href="/admin" className="rounded-md px-3 py-2 text-[.95rem] font-semibold no-underline hover:bg-surface-2">{s.isAdmin ? 'Admin' : 'Moderation'}</Link>}
          </nav>
          <div className="ml-auto flex items-center gap-1">
            <span className="muted mr-2 hidden max-w-40 truncate text-sm font-semibold md:inline">{s.name}</span>
            {bell}
            <form action={logoutAction} className="hidden md:block"><button className="btn btn-ghost btn-sm" data-allow-offline>Sign out</button></form>
          </div>
        </div>
      </header>

      <main id="main" className="mx-auto w-full max-w-5xl px-5 py-7 md:px-8 md:py-10">
        {children}
        <div className="mt-10 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-3"><Live /><Link href="/about" className="text-sm font-semibold underline underline-offset-4">What is this, and what is left?</Link></div>
      </main>

      <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-40 grid border-t-[1.5px] border-line-strong bg-bg pb-[env(safe-area-inset-bottom)] md:hidden" style={{ gridTemplateColumns: `repeat(${NAV.length + (s.isMod ? 1 : 0)}, 1fr)` }}>
        {NAV.map((n) => <Link key={n.href} href={n.href} className="flex min-h-14 items-center justify-center text-sm font-bold uppercase tracking-wider no-underline">{n.label}</Link>)}
        {s.isMod && <Link href="/admin" className="flex min-h-14 items-center justify-center text-sm font-bold uppercase tracking-wider no-underline">{s.isAdmin ? 'Admin' : 'Mod'}</Link>}
      </nav>
    </div>
  );
}
