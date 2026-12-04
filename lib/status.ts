// Single source for the public status write-up (/about) and STATUS.md. Keep it honest.
export type Section = { h: string; p?: string[]; ul?: string[] };

export const UPDATED = '4 December 2026';
export const TITLE = 'COMMONS: what we built, what is checked, what is left';

export const SECTIONS: Section[] = [
  {
    h: 'What this is',
    p: [
      'COMMONS is a board for the shared spots of a dormitory: Blue (the turquoise room), TV, Cinema, Piano, Table Tennis and Table Football. The two questions it answers are "is it free now, and if not, when?" and "who has it?". Booking takes a few seconds, cancelling too, and people can see who is in a room.',
      'This is a pilot built in one session. It is open for friends to try. It is not a finished product and it is not yet safe to treat as a verified system of record.',
    ],
  },
  {
    h: 'What works today',
    ul: [
      'The board ("Right now"): for each spot, free or taken, until when, who has it, and a one-line day strip with prime time hatched.',
      'One-screen booking: pick a start, a length and how many people. Minimums: Blue 4; TV, Cinema, Table Tennis and Table Football 2; Piano 1. The person who booked can cancel from My bookings (or the spot page) any time until it is over, so a room nobody turned up for is released at once.',
      'Prime-time fairness: in the evenings and on weekends a person can book ahead at most 2 times per spot per week. If a spot is still free 30 minutes before the start, anyone can take it, even with no prime-time bookings left.',
      'A line for taken slots: if the slot you want is booked, get in line. When it is cancelled or released, everybody in line is told at once (in the app and by email once email works). Nothing is held and nothing is booked for you: the first to book gets it. People in line see the names of the others and phone numbers, so they can decide to share the room.',
      'Joining is unlimited: share the link from a booking (or let someone scan its QR code) and one tap puts a person on it. People joining do not use their own limits.',
      'Watch parties: announce a match or a movie on the Cinema or the TV, people tap "I am in", and when enough are in the creator books it and everyone joins the booking.',
      'Plans in the dorm: a general board for things like pizza, a hike or a study session. Everyone gets an in-app notification, with a link to share in the group chat.',
      'Reports with a photo: if someone is not following the rules, a resident can report the booking with a photo. The photo is shrunk on the phone before it is sent.',
      'Check-in by the QR code at the room, automatic release of unclaimed bookings, a warning and then short restrictions for repeated no-shows.',
      'Pilot sign-in: you type a name, a phone number and an email, and you are in. No password. The phone number is shown to other people in the dorm (in a booking or a line); the email is never shown and is only used for notices.',
    ],
  },
  {
    h: 'How it is built',
    ul: [
      'Next.js (App Router, TypeScript, Tailwind) on Vercel, PostgreSQL on Supabase.',
      'The booking rules live in the database as SQL functions, not in the browser. Overlaps, minimum people, limits and joining are enforced there, including when many people tap at the same moment (exclusion constraints and advisory locks).',
      '73 automated tests run against a real PostgreSQL: opening hours and midnight, daylight-saving days, concurrency, prime-time limits, walk-ups, joining, watch parties, plans, permissions.',
      'The code is public: https://github.com/Rung0s/commons',
    ],
  },
  {
    h: 'What has been checked, and what has not',
    p: ['Checked by us: the automated tests above; the board, a spot page, booking, a watch party and the plans list in a desktop browser; the live site answers and talks to its database.'],
    ul: [
      'NOT checked on a real phone. The layout was written mobile-first, but nobody has looked at it on an actual iPhone or Android yet.',
      'NOT checked with two real people: sharing a link in a group chat and joining from another phone.',
      'NOT checked: install as an app (PWA), offline behaviour, a screen reader, email delivery.',
    ],
  },
  {
    h: 'Known limits of this pilot',
    ul: [
      'Phone numbers are visible to anyone who signs in, and sign-in is open to anyone with the link. Treat the pilot link as semi-private: share it in the dorm group only. Once real sign-in exists, phone numbers should be visible only to verified residents.',
      'Names, phone numbers and emails are not verified. Anyone with the link can enter with any name, and clearing the browser means a new identity. Please do not treat the names as proof of who someone is.',
      'There are no moderators or administrators in this mode, so the report inbox and the settings screens cannot be opened from the site. Reports are stored with their photos, but nobody is reading them yet.',
      'No emails are sent. There is no email provider connected, so the "email me about plans" setting is stored but does nothing yet. In-app notifications work.',
      'The numbers are our assumptions, not the dorm\'s decisions: room capacities, opening hours (08:00 or 10:00 until 00:00), the prime-time window (weekdays from 18:00, weekends from 10:00), 2 bookings per spot per week, the 30 minute walk-up window, the 15 minute check-in grace.',
      'The room QR codes are static, so a photo of one could be reused.',
      'The spot photos are placeholders. Real photos will replace them.',
      'English only for now. No privacy text, no data retention rules, no backups plan beyond the database host.',
    ],
  },
  {
    h: 'What still needs to happen',
    ul: [
      'Real sign-in: turn on email one-time codes through Supabase (edit the email template to include the code, add a proper email sender), restrict it to the dorm\'s email domain and resident list, and create the first administrator. Then switch the site out of pilot mode.',
      'Agree the numbers with the dorm: capacities, opening hours, prime-time window, weekly limit, minimum people, walk-up window and how strict no-show penalties should be.',
      'Take real photos of the six spots and put them in.',
      'Connect an email provider so plan, watch party and reminder emails actually go out, and check that nobody gets more than one plan email every 12 hours.',
      'Test on real phones, with two people sharing a link, and install it as an app on both iOS and Android.',
      'Decide who reads photo reports and what happens next; write a short privacy notice and a retention rule for reports and photos.',
      'Set up the room tablets (display mode) if the dorm wants them, and replace static QR codes with rotating ones if cheating becomes a problem.',
      'Run an accessibility check (screen reader, keyboard), then translate (Turkish, Italian).',
      'Add abuse protection at the edge (rate limits) and a backup routine before more than a few dozen people use it.',
    ],
  },
];

export function toMarkdown(): string {
  const out = [`# ${TITLE}`, '', `Updated ${UPDATED}.`, ''];
  for (const s of SECTIONS) {
    out.push(`## ${s.h}`, '');
    for (const p of s.p ?? []) out.push(p, '');
    for (const li of s.ul ?? []) out.push(`- ${li}`);
    if (s.ul) out.push('');
  }
  return out.join('\n');
}
