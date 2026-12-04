'use client';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';

const fmt = (d: Date) => d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit', timeZone: 'Europe/Rome' });

/** Polls the server for fresh availability and is honest when it cannot. Writes are never queued offline. */
export function Live({ everySec = 30 }: { everySec?: number }) {
  const router = useRouter();
  const [online, setOnline] = useState(true);
  const [last, setLast] = useState<Date | null>(null);
  const [now, setNow] = useState<Date | null>(null);

  useEffect(() => {
    setLast(new Date()); setNow(new Date());
    const set = () => { const on = navigator.onLine; setOnline(on); document.documentElement.dataset.offline = String(!on); };
    set();
    window.addEventListener('online', set); window.addEventListener('offline', set);
    const tick = setInterval(() => setNow(new Date()), 1000);
    const poll = setInterval(() => {
      if (!navigator.onLine || document.hidden) return;
      router.refresh(); setLast(new Date());
    }, everySec * 1000);
    const vis = () => { if (!document.hidden && navigator.onLine) { router.refresh(); setLast(new Date()); } };
    document.addEventListener('visibilitychange', vis);
    return () => { clearInterval(tick); clearInterval(poll); window.removeEventListener('online', set); window.removeEventListener('offline', set); document.removeEventListener('visibilitychange', vis); };
  }, [router, everySec]);

  const stale = !online || (last && now && +now - +last > everySec * 3000);
  return (
    <p role="status" aria-live="polite" className={`text-xs ${stale ? 'text-warn' : 'muted'}`}>
      {stale
        ? `Offline or out of date. Availability shown is from ${last ? fmt(last) : 'earlier'} and may be wrong. Bookings need a connection.`
        : `Live · updated ${last ? fmt(last) : '…'}`}
    </p>
  );
}
