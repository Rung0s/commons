'use client';
import { useActionState } from 'react';
import { provisionDeviceAction, type DeviceState } from '@/app/actions';

export function ProvisionDevice({ resources }: { resources: { slug: string; name: string }[] }) {
  const [state, action, pending] = useActionState<DeviceState, FormData>(provisionDeviceAction, null);
  return (
    <div className="grid gap-3">
      <form action={action} className="card grid gap-3 p-4 md:grid-cols-4">
        <label className="field">Room<select name="slug" className="input">{resources.map((r) => <option key={r.slug} value={r.slug}>{r.name}</option>)}</select></label>
        <label className="field">Name<input name="name" className="input" defaultValue="Room display" /></label>
        <div className="flex items-end"><button className="btn" disabled={pending}>{pending ? 'Creating…' : 'Provision display'}</button></div>
      </form>
      {state?.error && <p role="alert" className="text-accent-hi">{state.error}</p>}
      {state?.link && (
        <div className="card border-warn p-4" role="status">
          <p className="font-semibold">Open this link on the display. The token is shown only once.</p>
          <p className="mt-2 break-all rounded bg-surface-2 p-3 font-mono text-sm">{typeof window !== 'undefined' ? window.location.origin : ''}{state.link}</p>
          <a href={state.link} className="btn btn-sm mt-3" target="_blank" rel="noreferrer">Open display</a>
        </div>
      )}
    </div>
  );
}
