import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { at, D1, D2, TestDb, U } from './helpers';

let db: TestDb;
const SAT = '2027-01-16';
beforeEach(async () => {
  db = await TestDb.create();
  await db.q(fs.readFileSync(path.resolve(__dirname, '../supabase/spots.sql'), 'utf8'));
});
afterEach(async () => { await db.close(); });

describe('six spots: minimum people', () => {
  it('enforces the minimum per spot, piano allows one', async () => {
    const [cinema, blue, piano, tt] = await Promise.all(['cinema', 'blue', 'piano', 'table-tennis'].map((s) => db.slug(s)));
    await db.bookFails(U.alice, cinema, at(D1, '12:00'), at(D1, '13:00'), 'MIN_PEOPLE', 1);
    await db.book(U.alice, cinema, at(D1, '12:00'), at(D1, '13:00'), 2);
    await db.bookFails(U.bruno, blue, at(D1, '12:00'), at(D1, '13:00'), 'MIN_PEOPLE', 3);
    await db.book(U.bruno, blue, at(D1, '12:00'), at(D1, '13:00'), 4);
    await db.book(U.chiara, piano, at(D1, '12:00'), at(D1, '13:00'), 1);
    await db.bookFails(U.dario, tt, at(D1, '12:00'), at(D1, '13:00'), 'MIN_PEOPLE', 1);
  });
});

describe('prime time', () => {
  it('limits advance prime bookings to 2 per spot per week, not in total; daytime is free', async () => {
    const [cinema, tv, piano] = await Promise.all(['cinema', 'tv', 'piano'].map((s) => db.slug(s)));
    await db.book(U.alice, cinema, at(D1, '19:00'), at(D1, '20:00'), 2);
    await db.book(U.alice, cinema, at(D2, '19:00'), at(D2, '20:00'), 2);
    await db.bookFails(U.alice, cinema, at(SAT, '12:00'), at(SAT, '13:00'), 'PRIME_LIMIT', 2); // third on the SAME spot
    await db.book(U.alice, tv, at(SAT, '12:00'), at(SAT, '13:00'), 2);                        // another spot has its own 2
    await db.book(U.alice, piano, at(D1, '12:00'), at(D1, '13:00'), 1);                       // daytime weekday is free
  });
  it('walk-up bookings (start within 30 minutes) are exempt and uncounted', async () => {
    const [cinema] = await Promise.all(['cinema'].map((s) => db.slug(s)));
    await db.book(U.alice, cinema, at(D1, '19:00'), at(D1, '20:00'), 2);
    await db.book(U.alice, cinema, at(D2, '19:00'), at(D2, '20:00'), 2);
    await db.book(U.alice, cinema, at(D1, '21:00'), at(D1, '22:00'), 2, null, at(D1, '20:40')); // walk-up: allowed at the limit
    await db.bookFails(U.alice, cinema, at(D1, '23:00'), at(D1, '24:00'), 'PRIME_LIMIT', 2, at(D1, '20:40')); // 2h20 ahead: not walk-up
    await db.bookFails(U.alice, cinema, at(SAT, '12:00'), at(SAT, '13:00'), 'PRIME_LIMIT', 2);
  });
});

describe('join by link', () => {
  it('lets a resident join, shows names in the roster, skips quota, rejects overlaps and bad tokens', async () => {
    const cinema = await db.slug('cinema'), tv = await db.slug('tv');
    const id = await db.book(U.alice, cinema, at(D1, '19:00'), at(D1, '20:00'), 2);
    const token = (await db.one('select join_token from bookings where id=$1', [id])).join_token as string;
    await db.call('join_by_link', [U.bruno, token]);
    await db.call('join_by_link', [U.bruno, token]); // idempotent
    const roster = await db.one('select * from day_roster($1, $2) where booking_id = $3', [at(D1, '00:00'), at(D2, '00:00'), id]);
    expect(roster.people).toEqual(['Alice (demo)', 'Bruno (demo)']);
    const pc = await db.one(`select counts_quota from person_commitments where booking_id=$1 and profile_id=$2`, [id, U.bruno]);
    expect(pc.counts_quota).toBe(false);
    await db.bookFails(U.bruno, tv, at(D1, '19:30'), at(D1, '20:30'), 'PERSON_OVERLAP', 2);
    await db.fails('join_by_link', [U.chiara, 'nope'], 'NOT_FOUND');
    await db.fails('join_by_link', [U.guest, token], 'NOT_A_RESIDENT');
  });
  it('grows the headcount up to capacity and then refuses', async () => {
    const piano = await db.slug('piano'); // capacity 2
    const id = await db.book(U.alice, piano, at(D1, '12:00'), at(D1, '13:00'), 1);
    const token = (await db.one('select join_token from bookings where id=$1', [id])).join_token as string;
    await db.call('join_by_link', [U.bruno, token]);
    await db.fails('join_by_link', [U.chiara, token], 'CAPACITY_EXCEEDED');
  });
});

describe('reports with a photo', () => {
  it('stores the photo and links the booking resource', async () => {
    const cinema = await db.slug('cinema');
    const id = await db.book(U.alice, cinema, at(D1, '19:00'), at(D1, '20:00'), 2);
    const rid = await db.call('report_incident', [U.bruno, null, id, 'Only talking, nobody watching', 'data:image/jpeg;base64,/9j/AAAA']);
    const r = await db.one('select * from incident_reports where id=$1', [rid]);
    expect(r.resource_id).toBe(cinema);
    expect(r.photo).toMatch(/^data:image\/jpeg/);
  });
});

describe('watch parties', () => {
  it('collects people, books for everyone, and late joiners join the booking', async () => {
    const cinema = await db.slug('cinema'), piano = await db.slug('piano');
    await db.fails('create_watch_poll', [U.alice, piano, 'match', 'Derby', at(D1, '21:00'), at(D1, '23:00')], 'RESOURCE_UNAVAILABLE');
    const poll = await db.call('create_watch_poll', [U.alice, cinema, 'match', 'Derby night', at(D1, '21:00'), at(D1, '23:00')]);
    const token = (await db.one('select join_token from watch_polls where id=$1', [poll])).join_token as string;
    await db.fails('book_watch_poll', [U.alice, poll], 'MIN_PEOPLE'); // creator alone is 1, Cinema needs 2
    await db.call('join_watch_poll', [U.bruno, token]);
    await db.call('join_watch_poll', [U.bruno, token]); // idempotent
    await db.call('join_watch_poll', [U.chiara, token]);
    await db.fails('book_watch_poll', [U.bruno, poll], 'NOT_AUTHORIZED');
    const bid = await db.call('book_watch_poll', [U.alice, poll]);
    const roster = await db.one('select * from day_roster($1,$2) where booking_id=$3', [at(D1, '00:00'), at(D2, '00:00'), bid]);
    expect(roster.people).toEqual(['Alice (demo)', 'Bruno (demo)', 'Chiara (demo)']);
    expect(roster.headcount).toBe(3);
    await db.call('join_watch_poll', [U.dario, token]); // after booking: joins the booking too
    const after = await db.one('select * from day_roster($1,$2) where booking_id=$3', [at(D1, '00:00'), at(D2, '00:00'), bid]);
    expect(after.people).toContain('Dario (demo)');
    expect((await db.one('select status from watch_polls where id=$1', [poll])).status).toBe('booked');
  });
  it('creator can cancel, voters can leave, a cancelled party cannot be joined', async () => {
    const tv = await db.slug('tv');
    const poll = await db.call('create_watch_poll', [U.alice, tv, 'movie', 'Movie night', at(D1, '21:00'), at(D1, '23:00')]);
    const token = (await db.one('select join_token from watch_polls where id=$1', [poll])).join_token as string;
    await db.call('join_watch_poll', [U.bruno, token]);
    await db.call('leave_watch_poll', [U.bruno, poll]);
    await db.fails('leave_watch_poll', [U.alice, poll], 'INVALID_STATE');
    await db.call('cancel_watch_poll', [U.alice, poll]);
    await db.fails('join_watch_poll', [U.chiara, token], 'INVALID_STATE');
  });
});

describe('dorm plans', () => {
  it('posts a plan, notifies in app, emails at most one per 12h and only to opted-in people', async () => {
    await db.q('update profiles set notify_plans = false where id = $1', [U.chiara]);
    const p1 = await db.call('create_plan', [U.alice, 'Pizza night', 'Kitchen, 8 pm', 'Kitchen', at(D1, '20:00')]);
    const p2 = await db.call('create_plan', [U.alice, 'Board games', '', 'Hall', null]);
    expect(p1).not.toBe(p2);
    const inApp = await db.q(`select profile_id from notifications where kind = 'plan_new' and dedupe_key like $1`, [`plan:${p1}:%`]);
    expect(inApp.map((r: any) => r.profile_id)).toContain(U.bruno);
    expect(inApp.map((r: any) => r.profile_id)).not.toContain(U.alice);
    const mails = await db.q(`select profile_id, dedupe_key from notification_outbox where kind = 'plan_new'`);
    expect(mails.some((m: any) => m.profile_id === U.bruno && m.dedupe_key.includes(p1))).toBe(true);
    expect(mails.some((m: any) => m.profile_id === U.chiara)).toBe(false);                      // opted out
    expect(mails.filter((m: any) => m.profile_id === U.bruno).length).toBe(1);                  // second plan: throttled, in-app only
    await db.fails('create_plan', [U.alice, 'Third today', '', '', null], 'RATE_LIMITED');
  });
  it('joins by token, leaves, creator cancels', async () => {
    const id = await db.call('create_plan', [U.alice, 'Hike', '', 'Gate', at(D1, '10:00')]);
    const token = (await db.one('select join_token from plans where id=$1', [id])).join_token as string;
    await db.call('join_plan', [U.bruno, token]);
    await db.call('join_plan', [U.bruno, token]);
    expect((await db.one('select count(*)::int n from plan_joins where plan_id=$1', [id])).n).toBe(2);
    await db.call('leave_plan', [U.bruno, id]);
    await db.fails('leave_plan', [U.alice, id], 'INVALID_STATE');
    await db.fails('cancel_plan', [U.bruno, id], 'NOT_AUTHORIZED');
    await db.call('cancel_plan', [U.alice, id]);
    await db.fails('join_plan', [U.chiara, token], 'INVALID_STATE');
  });
});

describe('line for a taken slot', () => {
  it('everybody in line is told at once when it frees up, nothing is held, a free slot cannot be queued', async () => {
    const cinema = await db.slug('cinema');
    const s = at(D1, '21:00'), e = at(D1, '22:00');
    await db.fails('join_waitlist', [U.bruno, cinema, s, e, 2], 'SLOT_FREE');
    const b = await db.book(U.alice, cinema, s, e, 2);
    await db.call('join_waitlist', [U.bruno, cinema, s, e, 2]);
    await db.call('join_waitlist', [U.chiara, cinema, s, e, 2]);
    await db.fails('join_waitlist', [U.bruno, cinema, s, e, 2], 'DUPLICATE_WAITLIST');
    expect(await db.q('select * from spot_queue($1)', [cinema])).toHaveLength(2);
    await db.call('cancel_booking', [U.alice, b, null]);
    const n = await db.q("select profile_id, body from notifications where kind='waitlist_offer'");
    expect(n.map((r: any) => r.profile_id).sort()).toEqual([U.bruno, U.chiara].sort());
    expect(n.find((r: any) => r.profile_id === U.bruno).body).toContain('Chiara');
    expect((await db.q("select count(*)::int n from resource_occupancies where kind='hold'"))[0].n).toBe(0);
    await db.book(U.dario, cinema, s, e, 2); // first to book gets it
  });
});
