import 'server-only';
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { call, one, q } from './db';

export type Session = {
  id: string; email: string; name: string; residentCode: string;
  isAdmin: boolean; isMod: boolean; isResident: boolean; accessOpen: boolean;
};

/** demo: synthetic picker (never on production). open: pick a name, no email, no verification (pilot).
 *  supabase: real email one-time code. */
export const authMode = (): 'demo' | 'supabase' | 'open' =>
  process.env.AUTH_MODE === 'supabase' ? 'supabase' : process.env.AUTH_MODE === 'open' ? 'open' : 'demo';
export const GUEST_DOMAIN = 'guest.commons.local';

/** demo sign-in is synthetic-data only and is hard-disabled on production deployments */
export const demoAllowed = () => authMode() === 'demo' && process.env.VERCEL_ENV !== 'production';

const secret = () => {
  const s = process.env.SESSION_SECRET;
  if (!s) throw new Error('SESSION_SECRET is not set');
  return s;
};
const sign = (v: string) => createHmac('sha256', secret()).update(v).digest('hex');

export async function setDemoSession(userId: string) {
  const jar = await cookies();
  jar.set('commons_demo', `${userId}.${sign(userId)}`, { httpOnly: true, sameSite: 'lax', path: '/', maxAge: 60 * 60 * 8, secure: process.env.NODE_ENV === 'production' });
}
export async function clearDemoSession() { (await cookies()).delete('commons_demo'); (await cookies()).delete('commons_guest'); }

/** open mode: a name is the whole sign-in. The cookie is signed, so a visitor cannot become somebody else's profile. */
export const cleanPhone = (raw: string) => raw.replace(/[^\d+]/g, '').replace(/(?!^)\+/g, '');
export const phoneOk = (p: string) => /^\+?\d{7,20}$/.test(p);
export const emailOk = (e: string) => e.length <= 120 && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e);

export async function createGuest(rawName: string, rawPhone: string, rawEmail: string): Promise<string | 'name' | 'phone' | 'email' | null> {
  const name = rawName.replace(/\s+/g, ' ').trim().slice(0, 40);
  if (name.length < 2) return 'name';
  const phone = cleanPhone(rawPhone);
  if (!phoneOk(phone)) return 'phone';
  const contact = rawEmail.trim().toLowerCase();
  if (!emailOk(contact)) return 'email';
  const recent = await one<{ n: number }>("select count(*)::int n from profiles where email like $1 and created_at > now() - interval '1 hour'", [`%@${GUEST_DOMAIN}`]);
  if ((recent?.n ?? 0) >= 150) return null;
  const id = randomUUID();
  const email = `${id}@${GUEST_DOMAIN}`;
  await q('insert into allowed_email_domains (domain) values ($1) on conflict do nothing', [GUEST_DOMAIN]);
  await q('insert into profiles (id, email, display_name, phone, contact_email) values ($1, $2, $3, $4, $5)', [id, email, name, phone, contact]);
  await q('insert into resident_memberships (email) values ($1) on conflict do nothing', [email]);
  (await cookies()).set('commons_guest', `${id}.${sign(id)}`, { httpOnly: true, sameSite: 'lax', path: '/', maxAge: 60 * 60 * 24 * 120, secure: process.env.NODE_ENV === 'production' });
  return id;
}

async function currentUserId(): Promise<string | null> {
  if (authMode() === 'open') {
    const raw = (await cookies()).get('commons_guest')?.value;
    if (!raw) return null;
    const [id, sig] = raw.split('.');
    if (!id || !sig) return null;
    const expected = Buffer.from(sign(id)); const got = Buffer.from(sig);
    if (expected.length !== got.length || !timingSafeEqual(expected, got)) return null;
    return id;
  }
  if (authMode() === 'demo') {
    if (!demoAllowed()) return null;
    const raw = (await cookies()).get('commons_demo')?.value;
    if (!raw) return null;
    const [id, sig] = raw.split('.');
    if (!id || !sig) return null;
    const expected = Buffer.from(sign(id)); const got = Buffer.from(sig);
    if (expected.length !== got.length || !timingSafeEqual(expected, got)) return null;
    return id;
  }
  const { supabaseServer } = await import('./supabase');
  const sb = await supabaseServer();
  const { data } = await sb.auth.getUser();
  if (!data.user?.email) return null;
  await ensureProfile(data.user.id, data.user.email);
  return data.user.id;
}

/**
 * Creates the profile on first sign-in ONLY for allow-listed domains. Eligibility (roster) is
 * separate: a university account alone does not make a resident.
 */
export async function ensureProfile(id: string, rawEmail: string) {
  const email = rawEmail.toLowerCase();
  const domain = email.split('@')[1] ?? '';
  const existing = await one('select id from profiles where id = $1', [id]);
  if (existing) return;
  const allowed = await one('select 1 from allowed_email_domains where domain = $1', [domain]);
  const bootstrap = process.env.BOOTSTRAP_ADMIN_EMAIL?.toLowerCase();
  if (!allowed && email !== bootstrap) return;
  await q('insert into profiles (id, email, display_name) values ($1, $2, $3) on conflict do nothing', [id, email, email.split('@')[0]]);
  if (bootstrap && email === bootstrap) {
    const admins = await one<{ n: number }>("select count(*)::int n from role_assignments where role = 'admin'");
    if (admins && admins.n === 0) {
      await q("insert into resident_memberships (email) values ($1) on conflict do nothing", [email]);
      await q("insert into allowed_email_domains (domain) values ($1) on conflict do nothing", [domain]);
      await q("insert into role_assignments (profile_id, role) values ($1, 'admin') on conflict do nothing", [id]);
      await q("select audit($1, 'bootstrap.admin', 'profile', $1::text, 'first administrator from BOOTSTRAP_ADMIN_EMAIL')", [id]);
    }
  }
}

export async function getSession(): Promise<Session | null> {
  const id = await currentUserId();
  if (!id) return null;
  const p = await one<any>(
    `select p.id, p.email, p.display_name, p.resident_code,
            has_role(p.id,'admin') is_admin, is_staff(p.id) is_staff, is_active_resident(p.id) is_resident,
            coalesce((select (value)::text = 'true' from app_settings where key='access_enabled'), false) access_open
     from profiles p where p.id = $1`, [id]);
  if (!p) return null;
  return { id: p.id, email: p.email, name: p.display_name || p.email, residentCode: p.resident_code,
    isAdmin: p.is_admin, isMod: p.is_staff, isResident: p.is_resident, accessOpen: p.access_open };
}

/** Resident pages: must be signed in, an active resident, and the dorm must be open (staff may always enter). */
export async function requireResident(): Promise<Session> {
  const s = await getSession();
  if (!s) redirect('/login');
  if (!s.isResident && !s.isMod) redirect('/not-eligible');
  if (!s.accessOpen && !s.isMod) redirect('/not-open');
  return s;
}
export async function requireStaff(): Promise<Session> {
  const s = await getSession();
  if (!s || !s.isMod) redirect('/');
  return s;
}
export async function requireAdmin(): Promise<Session> {
  const s = await getSession();
  if (!s || !s.isAdmin) redirect('/');
  return s;
}
export { call };
