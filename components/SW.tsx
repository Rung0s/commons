'use client';
import { useEffect } from 'react';

// Production builds only: in dev, cached non-hashed assets would show stale code.
export function SW() {
  useEffect(() => {
    if (process.env.NODE_ENV !== 'production' || !('serviceWorker' in navigator)) return;
    if (location.protocol === 'https:' || location.hostname === 'localhost') navigator.serviceWorker.register('/sw.js').catch(() => {});
  }, []);
  return null;
}
