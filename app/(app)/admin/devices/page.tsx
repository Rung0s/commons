import { Flash } from '@/components/Flash';
import { ProvisionDevice } from '@/components/ProvisionDevice';
import { SubmitButton } from '@/components/SubmitButton';
import { deviceList, resources } from '@/lib/data';
import { requireAdmin } from '@/lib/session';
import { day, time } from '@/lib/time';
import { revokeDeviceAction } from '../../../actions';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Displays' };

export default async function Devices({ searchParams }: { searchParams: Promise<{ m?: string; e?: string }> }) {
  await requireAdmin();
  const sp = await searchParams;
  const [list, res] = await Promise.all([deviceList(), resources()]);
  return (
    <>
      <Flash sp={sp} />
      <h1 className="font-display text-3xl font-extrabold">Room displays</h1>
      <p className="muted mt-1 max-w-2xl text-sm">A display is a browser page bound to one room. It shows status and a check-in QR code only: no names, no resident data, no booking power. It does <b>not</b> control the TV, apps or streaming accounts. That would need separate verified hardware work.</p>
      <div className="mt-5"><ProvisionDevice resources={res.filter((r) => r.kind !== 'seat').map((r) => ({ slug: r.slug, name: r.name }))} /></div>
      <ul className="mt-6 grid gap-3">{list.map((d: any) => (
        <li key={d.id} className="card flex flex-wrap items-center justify-between gap-3 p-4"><div><p className="font-bold">{d.name} · {d.resource_name}</p>
          <p className="muted text-sm">{d.revoked_at ? 'Revoked' : d.last_seen_at ? `Last seen ${day(d.last_seen_at)} ${time(d.last_seen_at)}` : 'Never connected'}</p></div>
          {!d.revoked_at && <form action={revokeDeviceAction}><input type="hidden" name="id" value={d.id} /><SubmitButton className="btn btn-danger btn-sm">Revoke</SubmitButton></form>}</li>))}</ul>
    </>
  );
}
