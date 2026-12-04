'use client';
import { useActionState } from 'react';
import { requestOtpAction, verifyOtpAction, type OtpState } from '@/app/login/actions';

export function OtpForms({ next = '/' }: { next?: string }) {
  const [req, reqAction, reqPending] = useActionState<OtpState, FormData>(requestOtpAction, null);
  const [ver, verAction, verPending] = useActionState<OtpState, FormData>(verifyOtpAction, null);
  const email = ver?.email ?? req?.email;
  if (req?.sent && email) {
    return (
      <form action={verAction} className="grid gap-4">
        <input type="hidden" name="email" value={email} />
        <input type="hidden" name="next" value={next} />
        <p className="muted text-sm">If that address can use COMMONS, a 6-digit code is on its way. It expires shortly.</p>
        <label className="field">One-time code
          <input className="input" name="token" inputMode="numeric" autoComplete="one-time-code" required pattern="[0-9]{6,8}" />
        </label>
        {ver?.error && <p role="alert" className="text-sm text-bad">{ver.error}</p>}
        <button className="btn" disabled={verPending}>{verPending ? 'Checking…' : 'Sign in'}</button>
      </form>
    );
  }
  return (
    <form action={reqAction} className="grid gap-4">
      <label className="field">University email
        <input className="input" type="email" name="email" autoComplete="email" required placeholder="name@your-university" />
      </label>
      {req?.error && <p role="alert" className="text-sm text-bad">{req.error}</p>}
      <button className="btn" disabled={reqPending}>{reqPending ? 'Sending…' : 'Email me a code'}</button>
    </form>
  );
}
