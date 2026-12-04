import { errorText } from '@/lib/errors';

export function Flash({ sp }: { sp: { m?: string; e?: string } }) {
  if (!sp?.m && !sp?.e) return null;
  const bad = !!sp.e;
  return (
    <div role={bad ? 'alert' : 'status'} className={`card mb-5 flex items-start gap-3 px-4 py-3 text-sm ${bad ? 'border-bad' : 'border-line-strong'}`}>
      <span aria-hidden="true" className={bad ? 'text-bad' : 'text-ok'}>{bad ? '✕' : '✓'}</span>
      <span>{bad ? errorText(sp.e!) : sp.m}</span>
    </div>
  );
}
