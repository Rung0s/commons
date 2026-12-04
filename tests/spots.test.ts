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
