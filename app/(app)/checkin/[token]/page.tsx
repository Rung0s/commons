import Link from 'next/link';
import { Flash } from '@/components/Flash';
import { SubmitButton } from '@/components/SubmitButton';
import { dbNow } from '@/lib/data';
import { q } from '@/lib/db';
import { requireResident } from '@/lib/session';
import { range, time } from '@/lib/time';
import { checkinAction } from '../../../actions';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Check in' };

export default async function CheckinPage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ m?: string; e?: string }> }) {
  const s = await requireResident();
  const { token } = await params;
  const sp = await searchParams;
  const now = await dbNow();
  const room = (await q<{ id: string; name: string }>('select id, name from resources where qr_token = $1', [token]))[0];
  const rows = room ? await q<any>(
    `with recursive sub(id) as (select id from resources where id = $1 union all select r.id from resources r join sub on r.parent_id = sub.id)
     select b.id, b.status, b.start_at, b.end_at, b.checkin_deadline, r.name from bookings b join resources r on r.id = b.resource_id
     join booking_participants bp on bp.booking_id = b.id and bp.profile_id = $2 and bp.status = 'accepted'
     where b.resource_id in (select id from sub) and b.status in ('confirmed','checked_in') and b.end_at > $3 and b.start_at < $3 + interval '15 minutes'
     order by b.start_at`, [room.id, s.id, now]) : [];
  return (
    <>
      <Flash sp={sp} />
      <h1 className="font-display text-3xl font-extrabold">Check in{room ? ` · ${room.name}` : ''}</h1>
      {!room && <p className="mt-4">This code is not recognised.</p>}
      {room && rows.length === 0 && <div className="card mt-6 p-6"><p className="font-semibold">You have no booking here right now.</p><p className="muted mt-1 text-sm">Check-in opens 10 minutes before your start time.</p><Link href="/" className="btn mt-4">See the board</Link></div>}
      <div className="mt-6 grid gap-4">
        {rows.map((b: any) => (
          <div key={b.id} className="card p-5">
            <p className="font-bold">{b.name} · {range(b.start_at, b.end_at)}</p>
            {b.status === 'checked_in' ? <p className="mt-2 text-ok">✓ Already checked in.</p> : (
              <form action={checkinAction} className="mt-3">
                <input type="hidden" name="id" value={b.id} /><input type="hidden" name="qr" value={token} /><input type="hidden" name="back" value={`/checkin/${token}`} />
                <SubmitButton className="btn">Confirm I am here</SubmitButton>
                <p className="muted mt-2 text-xs">Deadline {time(b.checkin_deadline)}. Your location is never tracked.</p>
              </form>
            )}
          </div>
        ))}
      </div>
    </>
  );
}
