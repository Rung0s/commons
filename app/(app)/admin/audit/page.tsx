import { auditList } from '@/lib/data';
import { requireAdmin } from '@/lib/session';
import { day, time } from '@/lib/time';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Audit trail' };

export default async function Audit() {
  await requireAdmin();
  const rows = await auditList(300);
  return (
    <>
      <h1 className="font-display text-3xl font-extrabold">Audit trail</h1>
      <p className="muted mt-1 text-sm">Privileged actions only. OTPs, tokens and viewing history are never recorded.</p>
      <div className="card mt-5 overflow-x-auto"><table className="w-full text-left text-sm"><caption className="sr-only">Audit log</caption>
        <thead className="muted"><tr><th className="p-3">When</th><th>Actor</th><th>Action</th><th>Target</th><th>Reason</th></tr></thead>
        <tbody>{rows.length === 0 ? <tr><td colSpan={5} className="p-4 muted">No privileged actions yet.</td></tr> : rows.map((r: any, i: number) => (
          <tr key={i} className="border-t border-line"><td className="p-3 whitespace-nowrap">{day(r.at)} {time(r.at)}</td><td>{r.actor ?? 'system'}</td><td>{r.action}</td><td className="muted">{r.target_type}:{String(r.target_id).slice(0, 18)}</td><td>{r.reason ?? ''}</td></tr>))}</tbody></table></div>
    </>
  );
}
