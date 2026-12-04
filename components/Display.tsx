'use client';
import QRCode from 'qrcode';
import { useEffect, useRef, useState } from 'react';

type Payload = {
  server_now: string; resource: string; status: 'free' | 'reserved' | 'in_use' | 'closed' | 'maintenance'; qr_token: string;
  current: { start: string; end: string; status: string } | null; upcoming: { start: string; end: string; status: string }[];
};
const fmt = (d: string | Date | number) => new Date(d).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Rome' });
const LABEL = { free: 'Free', reserved: 'Reserved: waiting for check-in', in_use: 'In use', closed: 'Closed', maintenance: 'Out of service' } as const;
const GLYPH = { free: '●', reserved: '◐', in_use: '■', closed: '✕', maintenance: '▲' } as const;

export function Display({ device }: { device: string }) {
  const [data, setData] = useState<Payload | null>(null);
  const [fetchedAt, setFetchedAt] = useState(0);
  const [offset, setOffset] = useState(0);
  const [now, setNow] = useState(0);
  const [rejected, setRejected] = useState(false);
  const [qr, setQr] = useState('');
  const token = useRef('');

  useEffect(() => {
    const m = location.hash.match(/token=([0-9a-f]+)/);
    if (m) { sessionStorage.setItem(`display:${device}`, m[1]); history.replaceState(null, '', location.pathname); }
    token.current = sessionStorage.getItem(`display:${device}`) ?? '';
    setNow(Date.now());
    let alive = true;
    const load = async () => {
      if (!token.current) { setRejected(true); return; }
      try {
        const r = await fetch(`/api/display/status?device=${device}`, { headers: { Authorization: `Bearer ${token.current}` }, cache: 'no-store' });
        if (r.status === 401) { setRejected(true); return; }
        if (!r.ok) return;
        const j: Payload = await r.json();
        if (!alive) return;
        setOffset(+new Date(j.server_now) - Date.now());
        setData(j); setFetchedAt(Date.now()); setRejected(false);
      } catch { /* stays stale; the UI says so */ }
    };
    load();
    const poll = setInterval(load, 15_000);
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => { alive = false; clearInterval(poll); clearInterval(tick); };
  }, [device]);

  useEffect(() => {
    if (data?.qr_token) QRCode.toString(`${location.origin}/checkin/${data.qr_token}`, { type: 'svg', margin: 1, color: { dark: '#141416', light: '#ffffff' } }).then(setQr);
  }, [data?.qr_token]);

  if (rejected) return <Shell><p className="text-4xl font-bold">This display is not authorised</p><p className="muted mt-4 text-xl">Its access was revoked, or it was never provisioned. Ask the dormitory administrator for a new link.</p></Shell>;
  if (!data) return <Shell><p className="muted text-3xl">Connecting…</p></Shell>;

  const stale = now - fetchedAt > 60_000;
  const t = now + offset;
  const cur = data.current && t >= +new Date(data.current.start) && t < +new Date(data.current.end) ? data.current : null;
  const left = cur ? Math.max(0, Math.ceil((+new Date(cur.end) - t) / 60000)) : null;
  const status = stale ? null : data.status;

  return (
    <Shell>
      <p className="muted text-2xl uppercase tracking-[.3em]">{data.resource}</p>
      {status ? (
        <p className={`mt-4 text-6xl font-extrabold md:text-8xl ${status === 'free' ? 'text-ok' : status === 'in_use' ? 'text-bad' : 'text-warn'}`}><span aria-hidden="true">{GLYPH[status]} </span>{LABEL[status]}</p>
      ) : (
        <p className="mt-4 text-5xl font-extrabold text-warn md:text-7xl">? Status unknown<span className="mt-3 block text-2xl font-normal text-muted">Connection lost at {fmt(fetchedAt)}. Showing nothing rather than something wrong.</span></p>
      )}
      {status && cur && (
        <p className="mt-6 text-3xl md:text-5xl">{fmt(cur.start)}–{fmt(cur.end)} · <b>{left} min</b> left</p>
      )}
      {status && cur && left !== null && left <= 10 && (
        <p role="alert" className={`mt-4 inline-block rounded-xl px-5 py-3 text-2xl font-bold ${left <= 5 ? 'bg-bad text-black' : 'bg-warn text-black'}`}>{left <= 5 ? `Ending in ${left} min: please wrap up` : '10 minutes left'}</p>
      )}
      {status && !cur && data.upcoming[0] && <p className="mt-6 text-3xl">Next: {fmt(data.upcoming[0].start)}–{fmt(data.upcoming[0].end)}</p>}
      {status && !cur && !data.upcoming[0] && status === 'free' && <p className="muted mt-6 text-3xl">No more bookings today. Book in the COMMONS app.</p>}
      {status === 'reserved' && qr && (
        <div className="mt-8 flex items-center gap-6"><div className="size-52 rounded-xl bg-white p-2" dangerouslySetInnerHTML={{ __html: qr }} aria-label="Check-in QR code" role="img" />
          <p className="max-w-sm text-2xl">Booked? Scan to check in on your phone.<span className="muted mt-2 block text-base">Static code: do not photograph and share it.</span></p></div>
      )}
      <p className="muted absolute bottom-6 left-8 text-lg">COMMONS · {fmt(t)}{stale ? ' · offline' : ''}</p>
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return <main id="main" className="dark-scope relative grid min-h-dvh content-center px-8 py-12 md:px-20">{children}</main>;
}
