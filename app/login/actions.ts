'use server';
import { redirect } from 'next/navigation';
import { one } from '@/lib/db';
import { authMode, clearDemoSession, createGuest, demoAllowed, ensureProfile, setDemoSession } from '@/lib/session';
import { supabaseServer } from '@/lib/supabase';

const safeNext = (v: FormDataEntryValue | null) => { const n = typeof v === 'string' ? v : ''; return n.startsWith('/') && !n.startsWith('//') ? n : '/'; };

export async function demoLoginAction(f: FormData) {
  if (!demoAllowed()) redirect('/login');
  const id = String(f.get('user') ?? '');
  const ok = await one('select 1 from profiles where id = $1', [id]);
  if (!ok) redirect('/login');
  await setDemoSession(id);
  redirect(safeNext(f.get('next')));
}

export async function guestLoginAction(f: FormData) {
  if (authMode() !== 'open') redirect('/login');
  const next = safeNext(f.get('next'));
  const id = await createGuest(String(f.get('name') ?? ''), String(f.get('phone') ?? ''), String(f.get('email') ?? ''));
  if (id === 'name' || id === 'phone' || id === 'email' || !id) redirect(`/login?e=${id ?? 'name'}&next=${encodeURIComponent(next)}`);
  redirect(next);
}

export type OtpState = { sent?: boolean; email?: string; error?: string } | null;

export async function requestOtpAction(_p: OtpState, f: FormData): Promise<OtpState> {
  if (authMode() !== 'supabase') return { error: 'Email sign-in is not configured.' };
  const email = String(f.get('email') ?? '').trim().toLowerCase();
  const domain = email.split('@')[1] ?? '';
  const allowed = await one('select 1 from allowed_email_domains where domain = $1', [domain]);
  const bootstrap = process.env.BOOTSTRAP_ADMIN_EMAIL?.toLowerCase() === email;
  // same response either way: do not reveal which domains/residents exist
  if (allowed || bootstrap) {
    const sb = await supabaseServer();
    await sb.auth.signInWithOtp({ email, options: { shouldCreateUser: true } });
  }
  return { sent: true, email };
}

export async function verifyOtpAction(_p: OtpState, f: FormData): Promise<OtpState> {
  const email = String(f.get('email') ?? '').trim().toLowerCase();
  const token = String(f.get('token') ?? '').trim();
  const sb = await supabaseServer();
  const { data, error } = await sb.auth.verifyOtp({ email, token, type: 'email' });
  if (error || !data.user?.email) return { sent: true, email, error: 'That code is invalid or expired.' };
  await ensureProfile(data.user.id, data.user.email);
  redirect(safeNext(f.get('next')));
}

export async function logoutAction() {
  if (authMode() === 'supabase') await (await supabaseServer()).auth.signOut();
  else await clearDemoSession();
  redirect('/login');
}
