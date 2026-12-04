export const TZ = 'Europe/Rome';

const f = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-GB', { timeZone: TZ, ...o });
const fTime = f({ hour: '2-digit', minute: '2-digit', hour12: false });
const fDay = f({ weekday: 'short', day: 'numeric', month: 'short' });
const fLong = f({ weekday: 'long', day: 'numeric', month: 'long' });
const fParts = f({ year: 'numeric', month: '2-digit', day: '2-digit' });

export const time = (d: Date | string) => fTime.format(new Date(d));
/** like time() but shows a local midnight boundary as 24:00 (for 'until' / closing times) */
export const timeEnd = (d: Date | string) => { const t = time(d); return t === '00:00' ? '24:00' : t; };
export const day = (d: Date | string) => fDay.format(new Date(d));
export const dayLong = (d: Date | string) => fLong.format(new Date(d));
export const range = (a: Date | string, b: Date | string) => {
  const end = time(b);
  return `${time(a)}–${end === '00:00' ? '24:00' : end}`;
};

/** 'YYYY-MM-DD' of the local calendar date */
export function localDate(d: Date | string): string {
  const p = Object.fromEntries(fParts.formatToParts(new Date(d)).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
}
export function addDays(date: string, n: number): string {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
export const minLabel = (m: number) => `${String(Math.floor(m / 60) % 24 === 0 && m >= 1440 ? 24 : Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
export const dateLabel = (date: string) => dayLong(new Date(`${date}T12:00:00Z`));
export const durationLabel = (min: number) => (min % 60 === 0 ? `${min / 60} h` : min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${min % 60} min`);

const fHM = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
/** minutes since local midnight */
export function localMin(d: Date | string): number {
  const p = Object.fromEntries(fHM.formatToParts(new Date(d)).map((x) => [x.type, x.value]));
  return Number(p.hour) * 60 + Number(p.minute);
}
/** clip an interval [a,b) to one local calendar date; returns minutes [start,end) or null */
export function clipToDate(date: string, a: Date | string, b: Date | string): [number, number] | null {
  const aDate = localDate(a);
  if (aDate > date) return null;
  const lastDate = localDate(new Date(+new Date(b) - 1));
  if (lastDate < date) return null;
  const s = aDate < date ? 0 : localMin(a);
  const e = lastDate > date ? 1440 : localMin(b) === 0 ? 1440 : localMin(b);
  return e > s ? [s, e] : null;
}
