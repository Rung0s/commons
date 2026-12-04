import { Flash } from '@/components/Flash';
import { SubmitButton } from '@/components/SubmitButton';
import { domainList, rosterList } from '@/lib/data';
import { requireAdmin } from '@/lib/session';
import { domainAction, membershipAction, roleAction } from '../../../actions';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Residents' };

export default async function AdminResidents({ searchParams }: { searchParams: Promise<{ m?: string; e?: string }> }) {
  await requireAdmin();
  const sp = await searchParams;
  const [roster, domains] = await Promise.all([rosterList(), domainList()]);
  return (
    <>
      <Flash sp={sp} />
      <h1 className="font-display text-3xl font-extrabold">Residents &amp; access</h1>
      <p className="muted mt-1 max-w-2xl text-sm">A university email domain is necessary but not sufficient: a person must also be on this approved roster. Deactivating a resident cancels their <b>future</b> bookings, removes their accepted places, revokes pending invitations and clears their waitlist entries. Past records stay.</p>

      <section className="mt-6" aria-labelledby="dm"><h2 id="dm" className="mb-3 text-xl font-bold">Allowed email domains</h2>
        <ul className="mb-3 flex flex-wrap gap-2">{domains.map((d) => <li key={d.domain} className="chip">{d.domain}
          <form action={domainAction} className="inline"><input type="hidden" name="domain" value={d.domain} /><input type="hidden" name="add" value="0" /><button className="ml-1 text-accent-hi" aria-label={`Remove ${d.domain}`}>✕</button></form></li>)}</ul>
        <form action={domainAction} className="flex max-w-md items-end gap-2"><input type="hidden" name="add" value="1" /><label className="field flex-1">Add domain<input name="domain" required className="input" placeholder="university.example" /></label><SubmitButton className="btn btn-sm">Add</SubmitButton></form>
      </section>

      <section className="mt-8" aria-labelledby="ad"><h2 id="ad" className="mb-3 text-xl font-bold">Approve a resident</h2>
        <form action={membershipAction} className="card grid gap-3 p-4 md:grid-cols-4"><input type="hidden" name="active" value="1" />
          <label className="field">Email<input name="email" type="email" required className="input" /></label>
          <label className="field">Room (optional)<input name="room" className="input" /></label>
          <label className="field">Reason<input name="reason" required defaultValue="Approved by dorm management" className="input" /></label>
          <div className="flex items-end"><SubmitButton className="btn">Approve</SubmitButton></div></form>
      </section>

      <section className="mt-8" aria-labelledby="ro"><h2 id="ro" className="mb-3 text-xl font-bold">Roster ({roster.length})</h2>
        <div className="card overflow-x-auto"><table className="w-full text-left text-sm"><caption className="sr-only">Approved residents</caption>
          <thead className="muted"><tr><th className="p-3">Email</th><th>Room</th><th>Status</th><th>Roles</th><th><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>{roster.map((r: any) => (
            <tr key={r.email} className="border-t border-line align-top"><td className="p-3">{r.email}</td><td>{r.room_label ?? '—'}</td>
              <td>{r.active ? <span className="chip chip-ok">● active</span> : <span className="chip chip-bad">✕ inactive</span>}</td>
              <td>{r.roles.length ? r.roles.join(', ') : '—'}</td>
              <td className="p-2"><div className="flex flex-wrap gap-2">
                <form action={membershipAction} className="flex gap-1"><input type="hidden" name="email" value={r.email} /><input type="hidden" name="active" value={r.active ? '0' : '1'} /><input name="reason" required placeholder="Reason" className="input !min-h-9 !w-32 !py-1" /><SubmitButton className={r.active ? 'btn btn-danger btn-sm' : 'btn btn-sm'}>{r.active ? 'Deactivate' : 'Reactivate'}</SubmitButton></form>
                {r.profile_id && (['moderator', 'admin'] as const).map((role) => (
                  <form key={role} action={roleAction}><input type="hidden" name="profile" value={r.profile_id} /><input type="hidden" name="role" value={role} /><input type="hidden" name="grant" value={r.roles.includes(role) ? '0' : '1'} /><input type="hidden" name="reason" value="admin action" />
                    <SubmitButton className="btn btn-ghost btn-sm">{r.roles.includes(role) ? `Remove ${role}` : `Make ${role}`}</SubmitButton></form>))}
              </div></td></tr>))}</tbody></table></div>
      </section>
    </>
  );
}
