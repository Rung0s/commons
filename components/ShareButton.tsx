'use client';
import { useState } from 'react';

/** Share sheet on phones, clipboard elsewhere. The link opens a sign-in-then-join page. */
export function ShareButton({ path, text, className = 'btn btn-ghost btn-sm', label = 'Share join link' }: { path: string; text: string; className?: string; label?: string }) {
  const [done, setDone] = useState(false);
  async function go() {
    const url = `${location.origin}${path}`;
    try {
      if (navigator.share) { await navigator.share({ text, url }); return; }
      await navigator.clipboard.writeText(`${text} ${url}`);
      setDone(true); setTimeout(() => setDone(false), 2200);
    } catch { /* cancelled */ }
  }
  return <button type="button" className={className} onClick={go} data-allow-offline aria-live="polite">{done ? 'Link copied' : label}</button>;
}
