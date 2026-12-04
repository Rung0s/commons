'use client';
import { useFormStatus } from 'react-dom';

export function SubmitButton({ children, className = 'btn', pending: pendingText, allowOffline }: { children: React.ReactNode; className?: string; pending?: string; allowOffline?: boolean }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" className={className} disabled={pending} aria-busy={pending} {...(allowOffline ? { 'data-allow-offline': true } : {})}>
      {pending ? pendingText ?? 'Working…' : children}
    </button>
  );
}
