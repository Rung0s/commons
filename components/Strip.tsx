import { minLabel } from '@/lib/time';

export type Block = { s: number; e: number; kind?: 'booking' | 'closure'; mine?: boolean; label?: string };

/** One local day on a single line: ink = taken, hatch = prime time, red tick = now. Text list carries the same facts. */
export function Strip({ open, close, blocks, prime, nowMin, tall }: {
  open: number; close: number; blocks: Block[]; prime?: [number, number] | null; nowMin?: number | null; tall?: boolean;
}) {
  const span = close - open;
  const pct = (m: number) => `${((Math.min(Math.max(m, open), close) - open) / span) * 100}%`;
  const marks: number[] = [];
  for (let h = Math.ceil(open / 240) * 240; h <= close; h += 240) marks.push(h);
  return (
    <div>
      <div className="strip" style={tall ? { height: 46 } : undefined} role="img"
        aria-label={blocks.length ? `Taken ${blocks.map((b) => `${minLabel(b.s)} to ${minLabel(b.e)}`).join(', ')}` : 'Free all day'}>
        {prime && prime[0] < close && <div className="strip-prime" style={{ left: pct(prime[0]), width: `calc(${pct(Math.min(prime[1], close))} - ${pct(prime[0])})` }} />}
        {blocks.map((b, i) => (
          <div key={i} className="strip-block" data-mine={b.mine ? 'true' : undefined} data-kind={b.kind}
            style={{ left: pct(b.s), width: `calc(${pct(b.e)} - ${pct(b.s)})` }} />
        ))}
        {nowMin != null && nowMin >= open && nowMin <= close && <div className="strip-now" style={{ left: pct(nowMin) }} />}
      </div>
      <div className="relative mt-1 h-4" aria-hidden="true">
        {marks.map((h) => (
          <span key={h} className="strip-label" style={{ left: pct(h), transform: h === close ? 'translateX(-100%)' : h === open ? 'none' : undefined }}>{minLabel(h)}</span>
        ))}
      </div>
    </div>
  );
}
