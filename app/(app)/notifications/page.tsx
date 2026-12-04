import Link from 'next/link';
import { SubmitButton } from '@/components/SubmitButton';
import { notifications } from '@/lib/data';
import { requireResident } from '@/lib/session';
import { day, time } from '@/lib/time';
import { markReadAction } from '../../actions';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Notifications' };

export default async function Notifications() {
  const s = await requireResident();
  const list = await notifications(s.id);
  return (
    <>
      <div className="flex items-center justify-between"><h1 className="font-display text-3xl font-extrabold">Notifications</h1>
        {list.some((n) => !n.read_at) && <form action={markReadAction}><SubmitButton className="btn btn-ghost btn-sm">Mark all read</SubmitButton></form>}</div>
      {list.length === 0 ? <div className="card mt-6 p-8 text-center muted">Nothing yet. Reminders, invitations and decisions appear here.</div> : (
        <ul className="mt-5 grid gap-3">{list.map((n) => (
          <li key={n.id} className={`card p-4 ${n.read_at ? 'opacity-75' : 'border-[#5a5a66]'}`}>
            <div className="flex items-start justify-between gap-3">
              <div><p className="font-semibold">{!n.read_at && <span className="mr-2 text-accent-hi" aria-label="unread">●</span>}{n.title}</p>{n.body && <p className="muted text-sm">{n.body}</p>}
                {n.link && <Link href={n.link} className="link text-sm">Open</Link>}</div>
              <p className="muted whitespace-nowrap text-xs">{day(n.created_at)} {time(n.created_at)}</p>
            </div>
          </li>))}</ul>
      )}
    </>
  );
}
