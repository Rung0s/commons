import { bookingForParticipant } from '@/lib/data';
import { requireResident } from '@/lib/session';

const stamp = (d: Date | string) => new Date(d).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
const esc = (s: string) => s.replace(/([,;\\])/g, '\\$1').replace(/\n/g, '\\n');

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const s = await requireResident();
  const { id } = await params;
  const b = await bookingForParticipant(s.id, id);
  if (!b) return new Response('Not found', { status: 404 });
  const ics = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//COMMONS//Dorm shared spaces//EN', 'CALSCALE:GREGORIAN', 'BEGIN:VEVENT',
    `UID:${b.id}@commons`, `DTSTAMP:${stamp(new Date())}`, `DTSTART:${stamp(b.start_at)}`, `DTEND:${stamp(b.end_at)}`,
    `SUMMARY:${esc(b.resource_name)} (COMMONS)`, `DESCRIPTION:${esc('Check in within the grace period. Cancel from the COMMONS app before it starts.')}`,
    'BEGIN:VALARM', 'TRIGGER:-PT30M', 'ACTION:DISPLAY', 'DESCRIPTION:Booking starts soon', 'END:VALARM', 'END:VEVENT', 'END:VCALENDAR',
  ].join('\r\n');
  return new Response(ics, { headers: { 'Content-Type': 'text/calendar; charset=utf-8', 'Content-Disposition': `attachment; filename="booking-${b.id.slice(0, 8)}.ics"` } });
}
