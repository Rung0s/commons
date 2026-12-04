'use client';
import { useState } from 'react';
import { SubmitButton } from './SubmitButton';
import { incidentAction } from '@/app/actions';

/** Downscale on the phone: a 12 MP photo becomes ~120 KB before it is sent. */
async function shrink(file: File, max = 1100): Promise<string> {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.72);
}

export function ReportForm({ booking, slug, back, label = 'Report: not following the rules' }: { booking?: string; slug?: string; back: string; label?: string }) {
  const [photo, setPhoto] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <details className="group">
      <summary className="cursor-pointer text-sm font-semibold underline underline-offset-4">{label}</summary>
      <form action={incidentAction} className="mt-3 grid gap-3">
        {booking && <input type="hidden" name="booking" value={booking} />}
        {slug && <input type="hidden" name="slug" value={slug} />}
        <input type="hidden" name="back" value={back} />
        <input type="hidden" name="photo" value={photo} />
        <label className="field">What is wrong?
          <textarea name="description" required minLength={5} maxLength={2000} rows={2} className="input" placeholder="e.g. 1 person in Cinema, only talking, past their time" />
        </label>
        <label className="field">Photo (shows the time and the room)
          <input type="file" accept="image/*" capture="environment" className="input !py-2"
            onChange={async (e) => { const f = e.target.files?.[0]; if (!f) { setPhoto(''); return; } setBusy(true); try { setPhoto(await shrink(f)); } finally { setBusy(false); } }} />
        </label>
        {photo && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={photo} alt="Photo to be sent" className="max-h-40 w-auto rounded-md border-[1.5px] border-line-strong" />
        )}
        <p className="muted text-xs">Goes to the moderators only, with the booking and the people on it. Not shown to other residents.</p>
        <SubmitButton className="btn btn-sm w-fit">{busy ? 'Preparing photo…' : 'Send report'}</SubmitButton>
      </form>
    </details>
  );
}
