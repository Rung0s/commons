import 'server-only';
import { availability, busy, resources, type Availability, type Busy, type Resource } from './data';

export type Card = { res: Resource; av: Availability; seats?: { free: number; total: number } };

export async function catalog(now: Date, horizonDays = 2): Promise<{ cards: Card[]; all: Resource[]; blocks: Busy[] }> {
  const all = await resources({ includeStructural: true });
  const blocks = await busy(new Date(+now - 864e5), new Date(+now + horizonDays * 864e5));
  const byId = new Map(all.map((r) => [r.id, r]));
  const under = (r: Resource, ancestor: string): boolean => { let p = r.parent_id; while (p) { if (p === ancestor) return true; p = byId.get(p)?.parent_id ?? null; } return false; };
  const cards: Card[] = [];
  for (const r of all) {
    if (r.kind === 'seat') continue;
    if (r.bookable) { cards.push({ res: r, av: availability(r, blocks, now) }); continue; }
    if (r.kind === 'area') {
      const seats = all.filter((s) => s.kind === 'seat' && s.bookable && under(s, r.id));
      if (!seats.length) continue;
      const avs = seats.map((s) => ({ s, av: availability(s, blocks, now) }));
      const free = avs.filter((x) => x.av.state === 'available').length;
      const best = avs.find((x) => x.av.state === 'available') ?? avs.sort((a, b) => +new Date(a.av.nextFree ?? 8e15) - +new Date(b.av.nextFree ?? 8e15))[0];
      cards.push({ res: r, av: { ...best.av, state: free > 0 ? 'available' : best.av.state }, seats: { free, total: seats.length } });
    }
  }
  return { cards, all, blocks };
}
