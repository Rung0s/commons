import { timingSafeEqual } from 'node:crypto';
import { call, pool, q } from '@/lib/db';

export const dynamic = 'force-dynamic';

function authorised(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const got = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  const a = Buffer.from(got), b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}

async function sendEmail(to: string, subject: string, text: string): Promise<{ ok: boolean; skipped?: boolean; error?: string }> {
  const key = process.env.RESEND_API_KEY, from = process.env.EMAIL_FROM;
  if (!key || !from) return { ok: false, skipped: true, error: 'no email provider configured' };
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from, to, subject, text }),
  });
  return r.ok ? { ok: true } : { ok: false, error: `provider ${r.status}` };
}

/** Idempotent scheduled tick: lifecycle jobs (no-show, completion, holds, reminders), then the email outbox. */
async function tick(req: Request) {
  if (!authorised(req)) return Response.json({ error: 'unauthorised' }, { status: 401 });
  const jobs = await call('run_lifecycle_jobs', []);
  const due = await q<any>(
    `select o.id, o.subject, o.body, coalesce(p.contact_email, case when p.email like '%@guest.commons.local' then null else p.email end) as email, o.attempts from notification_outbox o join profiles p on p.id = o.profile_id
     where o.status = 'pending' and o.send_after <= now() order by o.created_at limit 50`);
  let sent = 0, skipped = 0, failed = 0;
  for (const m of due) {
    const r = m.email ? await sendEmail(m.email, m.subject, m.body) : { ok: false, skipped: true, error: 'no email address' };
    if (r.ok) { sent++; await pool.query("update notification_outbox set status='sent', sent_at=now(), attempts=attempts+1 where id=$1", [m.id]); }
    else if (r.skipped) { skipped++; await pool.query("update notification_outbox set status='skipped', last_error=$2 where id=$1", [m.id, r.error]); }
    else {
      failed++;
      const final = m.attempts + 1 >= 5;
      await pool.query(`update notification_outbox set attempts=attempts+1, last_error=$2, status=$3, send_after=now()+interval '5 minutes' where id=$1`, [m.id, r.error, final ? 'failed' : 'pending']);
    }
  }
  return Response.json({ jobs, email: { sent, skipped, failed } });
}
export const GET = tick;
export const POST = tick;
