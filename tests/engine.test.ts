import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { at, D1, D2, NOW, R, TestDb, U } from './helpers';

let db: TestDb;
beforeEach(async () => { db = await TestDb.create(); });
afterEach(async () => { await db.close(); });

const ms = (x: any) => new Date(x).getTime();

describe('opening hours and slot boundaries', () => {
  it('accepts 08:00 start and a booking that ends exactly at 24:00', async () => {
    await db.book(U.alice, R.study1, at(D1, '08:00'), at(D1, '09:00'));
    await db.book(U.bruno, R.study1, at(D1, '23:00'), at(D1, '24:00'));
  });
  it('rejects before 08:00, across midnight and starting at 24:00', async () => {
    await db.bookFails(U.alice, R.study1, at(D1, '07:30'), at(D1, '08:30'), 'OUTSIDE_HOURS');
    await db.bookFails(U.alice, R.study1, at(D1, '23:30'), at(D2, '00:30'), 'OUTSIDE_HOURS');
    await db.bookFails(U.alice, R.study1, at(D2, '00:00'), at(D2, '00:30'), 'OUTSIDE_HOURS');
  });
  it('3 hours is fine, 3h30 is not (elapsed minutes)', async () => {
    await db.book(U.alice, R.study1, at(D1, '10:00'), at(D1, '13:00'));
    await db.bookFails(U.bruno, R.study1, at(D1, '14:00'), at(D1, '17:30'), 'DURATION_LIMIT');
  });
  it('enforces the 30 minute grid, no past starts, 7-day window', async () => {
    await db.bookFails(U.alice, R.study1, at(D1, '10:15'), at(D1, '11:15'), 'INVALID_SLOT');
    await db.bookFails(U.alice, R.study1, at('2027-01-13', '09:00'), at('2027-01-13', '10:00'), 'PAST_START');
    await db.bookFails(U.alice, R.study1, at('2027-01-20', '10:00'), at('2027-01-20', '11:00'), 'OUTSIDE_WINDOW');
    await db.book(U.alice, R.study1, at('2027-01-19', '10:00'), at('2027-01-19', '11:00')); // 7th local day incl. today
  });
  it('start-now: the current grid slot may be booked; grace runs from booking time but never past the end', async () => {
    const id = await db.book(U.alice, R.study1, at('2027-01-13', '10:00'), at('2027-01-13', '10:30'), 1, null, at('2027-01-13', '10:20'));
    const b = await db.one(`select checkin_deadline from bookings where id=$1`, [id]);
    expect(new Date(b.checkin_deadline).toISOString()).toBe(new Date(at('2027-01-13', '10:30')).toISOString());
  });
});

describe('physical conflicts and half-open intervals', () => {
  it('back-to-back is fine, partial overlap is not', async () => {
    await db.book(U.alice, R.study1, at(D1, '16:00'), at(D1, '17:00'));
    await db.book(U.bruno, R.study1, at(D1, '17:00'), at(D1, '18:00'));
    await db.bookFails(U.chiara, R.study1, at(D1, '16:30'), at(D1, '17:30'), 'RESOURCE_UNAVAILABLE');
  });
  it('capacity: headcount above capacity is rejected, seats are single-person', async () => {
    await db.bookFails(U.alice, R.study2, at(D1, '10:00'), at(D1, '11:00'), 'CAPACITY_EXCEEDED', 5);
    const seat = await db.slug('seat-a1');
    await db.bookFails(U.alice, seat, at(D1, '10:00'), at(D1, '11:00'), 'CAPACITY_EXCEEDED', 2);
  });
  it('idempotency key returns the same booking', async () => {
    const a = await db.book(U.alice, R.study1, at(D1, '10:00'), at(D1, '11:00'), 1, 'k1');
    const b = await db.book(U.alice, R.study1, at(D1, '10:00'), at(D1, '11:00'), 1, 'k1');
    expect(a).toBe(b);
    expect((await db.one(`select count(*)::int n from bookings`)).n).toBe(1);
  });
  it('maintenance blocks booking', async () => {
    await db.call('admin_update_resource', [U.admin, R.study1, JSON.stringify({ status: 'maintenance' }), 'broken heater']);
    await db.bookFails(U.alice, R.study1, at(D1, '10:00'), at(D1, '11:00'), 'RESOURCE_UNAVAILABLE');
  });
});

describe('fairness: chains, quotas, personal overlap', () => {
  it('two adjacent allowed, third denied', async () => {
    await db.book(U.alice, R.study1, at(D1, '16:00'), at(D1, '17:00'));
    await db.book(U.alice, R.study1, at(D1, '17:00'), at(D1, '18:00'));
    await db.bookFails(U.alice, R.study1, at(D1, '18:00'), at(D1, '19:00'), 'CHAIN_LIMIT');
  });
  it('16-18 + 18-20 denied: 240 combined minutes', async () => {
    await db.book(U.alice, R.study1, at(D1, '16:00'), at(D1, '18:00'));
    await db.bookFails(U.alice, R.study1, at(D1, '18:00'), at(D1, '20:00'), 'CHAIN_DURATION_LIMIT');
  });
  it('a 30 minute gap resets the chain (16-17 + 17:30-18:30 are separate chains)', async () => {
    await db.book(U.alice, R.study1, at(D1, '16:00'), at(D1, '17:00'));
    await db.book(U.alice, R.study1, at(D1, '17:30'), at(D1, '18:30'));
    await db.book(U.alice, R.study1, at(D1, '19:00'), at(D1, '20:00')); // also gap 30 from 18:30
  });
  it('bridging insertion is denied (predecessor AND successor are checked)', async () => {
    await db.book(U.alice, R.study1, at(D1, '16:00'), at(D1, '17:00'));
    await db.book(U.alice, R.study1, at(D1, '18:00'), at(D1, '19:00'));
    await db.bookFails(U.alice, R.study1, at(D1, '17:00'), at(D1, '18:00'), 'CHAIN_LIMIT');
  });
  it('a gap occupied by the resident in another room is not genuinely unreserved', async () => {
    // control: a truly free 30 min gap resets the chain, so 60 + 180 minutes are two chains
    await db.book(U.bruno, R.study1, at(D1, '16:00'), at(D1, '17:00'));
    await db.book(U.bruno, R.study1, at(D1, '17:30'), at(D1, '20:30'));
    // same shape, but the gap is filled by another room -> one chain of 240 minutes -> denied
    await db.book(U.alice, R.study2, at(D1, '16:00'), at(D1, '17:00'));
    await db.book(U.alice, R.tvRoom, at(D1, '17:00'), at(D1, '17:30'));
    await db.bookFails(U.alice, R.study2, at(D1, '17:30'), at(D1, '20:30'), 'CHAIN_DURATION_LIMIT');
  });
  it('same person cannot be in two rooms at once', async () => {
    await db.book(U.alice, R.study1, at(D1, '16:00'), at(D1, '17:00'));
    await db.bookFails(U.alice, R.study2, at(D1, '16:30'), at(D1, '17:30'), 'PERSON_OVERLAP');
  });
  it('different people with no shared names can use adjacent slots', async () => {
    for (const [u, h] of [[U.alice, 16], [U.bruno, 17], [U.chiara, 18], [U.dario, 19]] as const)
      await db.book(u, R.study1, at(D1, `${h}:00`), at(D1, `${h + 1}:00`));
  });
  it('switching equivalent seats cannot defeat the chain rule', async () => {
    const [a1, a2, a3] = await Promise.all(['seat-a1', 'seat-a2', 'seat-a3'].map((s) => db.slug(s)));
    await db.book(U.alice, a1, at(D1, '16:00'), at(D1, '17:00'));
    await db.book(U.alice, a2, at(D1, '17:00'), at(D1, '18:00'));
    await db.bookFails(U.alice, a3, at(D1, '18:00'), at(D1, '19:00'), 'CHAIN_LIMIT');
  });
  it('daily quota is 360 min across resources and resets next day', async () => {
    await db.book(U.alice, R.study1, at(D1, '08:00'), at(D1, '11:00'));
    await db.book(U.alice, R.tvRoom, at(D1, '12:00'), at(D1, '15:00'));
    await db.bookFails(U.alice, R.piano, at(D1, '16:00'), at(D1, '16:30'), 'DAILY_QUOTA');
    await db.book(U.alice, R.piano, at(D2, '16:00'), at(D2, '16:30'));
  });
  it('outstanding future reservations are capped (policy value; shipped default is 12, tightened to 3 here)', async () => {
    await db.q('update booking_policies set max_outstanding = 3 where category is null');
    await db.book(U.alice, R.study1, at(D1, '09:00'), at(D1, '09:30'));
    await db.book(U.alice, R.study1, at(D1, '11:00'), at(D1, '11:30'));
    await db.book(U.alice, R.study1, at(D1, '13:00'), at(D1, '13:30'));
    await db.bookFails(U.alice, R.study1, at(D1, '15:00'), at(D1, '15:30'), 'OUTSTANDING_LIMIT');
  });
});

describe('invitations: same rules for accepted participants', () => {
  async function invite(owner: string, booking: string, who: string) {
    const code = (await db.one(`select resident_code c from profiles where id=$1`, [who])).c;
    await db.call('invite_resident', [owner, booking, code]);
    return (await db.one(`select id from invitations where booking_id=$1 and invitee_id=$2`, [booking, who])).id as string;
  }
  it('different organizer, same accepted participant: the participant rules apply', async () => {
    const b1 = await db.book(U.bruno, R.study1, at(D1, '16:00'), at(D1, '17:00'), 2);
    const b2 = await db.book(U.chiara, R.study1, at(D1, '17:00'), at(D1, '18:00'), 2);
    const b3 = await db.book(U.dario, R.study1, at(D1, '18:00'), at(D1, '19:00'), 2);
    await db.call('respond_invitation', [U.alice, await invite(U.bruno, b1, U.alice), true]);
    await db.call('respond_invitation', [U.alice, await invite(U.chiara, b2, U.alice), true]);
    await db.fails('respond_invitation', [U.alice, await invite(U.dario, b3, U.alice), true], 'CHAIN_LIMIT');
  });
  it('pending invitations are not personal time allocations', async () => {
    const b1 = await db.book(U.bruno, R.study1, at(D1, '16:00'), at(D1, '17:00'), 2);
    await invite(U.bruno, b1, U.alice);
    await db.book(U.alice, R.study2, at(D1, '16:00'), at(D1, '17:00'));
  });
  it('accepting an overlapping invitation fails with PERSON_OVERLAP', async () => {
    const b1 = await db.book(U.bruno, R.study1, at(D1, '16:00'), at(D1, '17:00'), 2);
    await db.book(U.alice, R.study2, at(D1, '16:00'), at(D1, '17:00'));
    await db.fails('respond_invitation', [U.alice, await invite(U.bruno, b1, U.alice), true], 'PERSON_OVERLAP');
  });
  it('an invitation cannot be accepted once the booking has started', async () => {
    const b1 = await db.book(U.bruno, R.study1, at(D1, '16:00'), at(D1, '17:00'), 2);
    const inv = await invite(U.bruno, b1, U.alice);
    await db.fails('respond_invitation', [U.alice, inv, true], 'INVITE_EXPIRED', at(D1, '16:05'));
  });
  it('unknown and known codes are indistinguishable; invites are rate limited', async () => {
    const b1 = await db.book(U.bruno, R.study1, at(D1, '16:00'), at(D1, '17:00'), 4);
    await db.call('invite_resident', [U.bruno, b1, 'NOSUCHCD']);
    await db.call('invite_resident', [U.bruno, b1, 'ALICE001']);
    await db.call('invite_resident', [U.bruno, b1, 'bruno002']); // self: silently ignored
    for (let i = 0; i < 27; i++) await db.call('invite_resident', [U.bruno, b1, 'NOSUCH' + i]);
    await db.fails('invite_resident', [U.bruno, b1, 'ANYTHING'], 'RATE_LIMITED');
  });
  it('concurrent acceptances cannot exceed the declared headcount', async () => {
    const b = await db.book(U.alice, R.study2, at(D1, '10:00'), at(D1, '11:00'), 3); // organizer + 2
    const who = [U.bruno, U.chiara, U.dario];
    const invs = [] as string[];
    for (const u of who) invs.push(await invite(U.alice, b, u));
    const res = await Promise.allSettled(who.map((u, i) => db.call('respond_invitation', [u, invs[i], true])));
    expect(res.filter((r) => r.status === 'fulfilled')).toHaveLength(2);
    const failed = res.find((r) => r.status === 'rejected') as PromiseRejectedResult;
    expect(failed.reason.message).toBe('CAPACITY_EXCEEDED');
    await db.fails('set_headcount', [U.alice, b, 2], 'CAPACITY_EXCEEDED'); // below accepted count (3)
  });
});

describe('concurrency', () => {
  it('exactly one of many simultaneous bookings for the same resource wins', async () => {
    const people = [U.alice, U.bruno, U.chiara, U.dario, U.elena];
    for (let i = 1; i <= 5; i++) people.push(await db.addResident(i));
    const res = await Promise.allSettled(people.map((u) => db.book(u, R.tvRoom, at(D1, '20:00'), at(D1, '21:00'))));
    expect(res.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    for (const r of res.filter((r) => r.status === 'rejected') as PromiseRejectedResult[]) expect(r.reason.message).toBe('RESOURCE_UNAVAILABLE');
  });
  it('simultaneous NON-overlapping bookings cannot exceed the personal daily quota', async () => {
    const jobs = [[R.study1, '08:00', '11:00'], [R.study2, '11:00', '14:00'], [R.tvRoom, '14:00', '17:00'], [R.hallTv, '17:00', '20:00']];
    const res = await Promise.allSettled(jobs.map(([r, s, e]) => db.book(U.alice, r, at(D1, s), at(D1, e))));
    expect(res.filter((r) => r.status === 'fulfilled')).toHaveLength(2); // 2 x 180 = 360
    for (const r of res.filter((r) => r.status === 'rejected') as PromiseRejectedResult[]) expect(r.reason.message).toBe('DAILY_QUOTA');
  });
  it('the same person cannot win overlapping bookings in parallel rooms', async () => {
    const res = await Promise.allSettled([R.study1, R.study2, R.tvRoom, R.piano].map((r) => db.book(U.alice, r, at(D1, '10:00'), at(D1, '11:00'))));
    expect(res.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  });
  it('an area closure racing a seat booking never double-books', async () => {
    const seat = await db.slug('seat-a1');
    const [a, b] = await Promise.allSettled([
      db.book(U.alice, seat, at(D1, '10:00'), at(D1, '11:00')),
      db.call('admin_close_resource', [U.admin, R.area, at(D1, '09:00'), at(D1, '12:00'), 'floor works', false]),
    ]);
    expect([a.status, b.status].filter((s) => s === 'fulfilled')).toHaveLength(1);
  });
});

describe('closures and hierarchy', () => {
  it('whole-area closure blocks every descendant; conflicts need an explicit resolution', async () => {
    const seat = await db.slug('seat-a2');
    const bid = await db.book(U.alice, seat, at(D1, '10:00'), at(D1, '11:00'));
    await db.fails('admin_close_resource', [U.admin, R.area, at(D1, '09:00'), at(D1, '12:00'), 'floor works', false], 'CLOSURE_CONFLICTS');
    expect((await db.one(`select status from bookings where id=$1`, [bid])).status).toBe('confirmed');
    await db.call('admin_close_resource', [U.admin, R.area, at(D1, '09:00'), at(D1, '12:00'), 'floor works', true]);
    expect((await db.one(`select status from bookings where id=$1`, [bid])).status).toBe('cancelled');
    expect((await db.one(`select count(*)::int n from notifications where kind='booking_cancelled'`)).n).toBeGreaterThan(0);
    await db.bookFails(U.bruno, seat, at(D1, '10:00'), at(D1, '11:00'), 'RESOURCE_UNAVAILABLE');
    await db.bookFails(U.bruno, R.tableB, at(D1, '10:00'), at(D1, '11:00'), 'RESOURCE_UNAVAILABLE');
    await db.book(U.bruno, seat, at(D1, '12:00'), at(D1, '13:00')); // half-open: closure ends at 12:00
    expect((await db.one(`select count(*)::int n from audit_log where action='resource.close'`)).n).toBe(1);
  });
  it('a whole-table booking blocks its seats; seat bookings block the table', async () => {
    await db.book(U.alice, R.tableB, at(D1, '10:00'), at(D1, '11:00'), 4);
    const busy = await db.q(`select * from busy_blocks($1,$2) where resource_id=$3`, [at(D1, '08:00'), at(D1, '24:00'), R.tableB]);
    expect(busy).toHaveLength(1);
    const seatA = await db.slug('seat-a1');
    await db.book(U.bruno, seatA, at(D1, '10:00'), at(D1, '11:00'));
    const busyA = await db.q(`select * from busy_blocks($1,$2) where resource_id=$3`, [at(D1, '08:00'), at(D1, '24:00'), seatA]);
    expect(busyA).toHaveLength(1);
    await db.bookFails(U.chiara, await db.slug('seat-b1'), at(D1, '12:00'), at(D1, '13:00'), 'RESOURCE_UNAVAILABLE'); // seats of a whole-mode table are not bookable
  });
  it('hours exceptions apply per date', async () => {
    await db.call('admin_hours_exception', [U.admin, null, D1, false, 600, 1200, 'exam week']);
    await db.bookFails(U.alice, R.study1, at(D1, '08:00'), at(D1, '09:00'), 'OUTSIDE_HOURS');
    await db.book(U.alice, R.study1, at(D1, '10:00'), at(D1, '11:00'));
    await db.call('admin_hours_exception', [U.admin, R.study1, D2, true, null, null, 'holiday']);
    await db.bookFails(U.alice, R.study1, at(D2, '10:00'), at(D2, '11:00'), 'OUTSIDE_HOURS');
  });
});

describe('lifecycle: cancel, check-in, no-show, release', () => {
  it('cancel frees the slot, also after the start until the end; only the organizer may cancel', async () => {
    const b = await db.book(U.alice, R.study1, at(D1, '10:00'), at(D1, '11:00'));
    await db.call('cancel_booking', [U.alice, b, 'plans changed']);
    await db.book(U.bruno, R.study1, at(D1, '10:00'), at(D1, '11:00'));
    const b2 = await db.book(U.chiara, R.study2, at(D1, '12:00'), at(D1, '13:00'));
    await db.fails('cancel_booking', [U.dario, b2, null], 'NOT_AUTHORIZED');
    await db.call('cancel_booking', [U.chiara, b2, null], at(D1, '12:05')); // started, nobody checked in: still cancellable
    await db.book(U.dario, R.study2, at(D1, '12:30'), at(D1, '13:00'), 1, null, at(D1, '12:05'));
    await db.fails('cancel_booking', [U.dario, await db.one("select id from bookings where organizer_id=$1", [U.dario]).then((r: any) => r.id), null], 'INVALID_STATE', at(D1, '13:10'));
  });
  it('cancelled bookings do not consume quota', async () => {
    const b = await db.book(U.alice, R.study1, at(D1, '08:00'), at(D1, '11:00'));
    await db.book(U.alice, R.study2, at(D1, '12:00'), at(D1, '15:00'));
    await db.call('cancel_booking', [U.alice, b, null]);
    await db.book(U.alice, R.tvRoom, at(D1, '16:00'), at(D1, '19:00'));
  });
  it('check-in needs the room QR, the participant and the window', async () => {
    const b = await db.book(U.alice, R.study1, at(D1, '10:00'), at(D1, '11:00'));
    const qr = (await db.one(`select qr_token t from resources where id=$1`, [R.study1])).t;
    await db.fails('checkin', [U.alice, b, qr], 'CHECKIN_TOO_EARLY', at(D1, '09:00'));
    await db.fails('checkin', [U.alice, b, 'wrong'], 'INVALID_QR', at(D1, '10:01'));
    await db.fails('checkin', [U.bruno, b, qr], 'NOT_AUTHORIZED', at(D1, '10:01'));
    await db.call('checkin', [U.alice, b, qr], at(D1, '09:55'));
    await db.call('checkin', [U.alice, b, qr], at(D1, '10:01')); // idempotent
    expect((await db.one(`select status from bookings where id=$1`, [b])).status).toBe('checked_in');
  });
  it('no-show after grace; the job is idempotent; first no-show is only a warning', async () => {
    const b = await db.book(U.alice, R.study1, at(D1, '10:00'), at(D1, '11:00'));
    await db.jobs(at(D1, '10:14'));
    expect((await db.one(`select status from bookings where id=$1`, [b])).status).toBe('confirmed');
    const r1 = await db.jobs(at(D1, '10:16'));
    const r2 = await db.jobs(at(D1, '10:17'));
    expect(r1.no_show).toBe(1); expect(r2.no_show).toBe(0);
    expect((await db.q(`select kind from restrictions where profile_id=$1`, [U.alice])).map((r) => r.kind)).toEqual(['warning']);
    await db.book(U.bruno, R.study1, at(D1, '10:30'), at(D1, '11:00'), 1, null, at(D1, '10:20')); // slot released
    await db.book(U.alice, R.study2, at(D2, '10:00'), at(D2, '11:00'), 1, null, at(D1, '10:20')); // warning does not block
  });
  it('the elapsed no-show interval still counts (commitment truncated to the grace period)', async () => {
    await db.book(U.alice, R.study1, at(D1, '08:00'), at(D1, '11:00'));
    await db.jobs(at(D1, '08:20'));
    const c = await db.one(`select lower(during) s, upper(during) e from person_commitments where profile_id=$1`, [U.alice]);
    expect((ms(c.e) - ms(c.s)) / 60000).toBe(15);
  });
  it('2nd no-show in 30 days = 48h restriction; appeal reversal lifts it; restriction blocks new bookings only', async () => {
    const d1 = '2027-01-14', d2 = '2027-01-15';
    await db.book(U.alice, R.study1, at(d1, '10:00'), at(d1, '11:00'));
    await db.book(U.alice, R.study2, at(d2, '10:00'), at(d2, '11:00'));
    await db.book(U.alice, R.tvRoom, at('2027-01-19', '10:00'), at('2027-01-19', '11:00'));
    await db.jobs(at(d1, '10:30'));
    await db.jobs(at(d2, '10:30'));
    const r = await db.one(`select id, ends_at, starts_at from restrictions where profile_id=$1 and kind='booking_ban'`, [U.alice]);
    expect((ms(r.ends_at) - ms(r.starts_at)) / 3.6e6).toBe(48);
    expect((await db.one(`select status from bookings where start_at=$1 and organizer_id=$2`, [at('2027-01-19', '10:00'), U.alice])).status).toBe('confirmed'); // pre-existing booking untouched
    await db.bookFails(U.alice, R.study1, at('2027-01-16', '10:00'), at('2027-01-16', '11:00'), 'ACCOUNT_RESTRICTED', 1, at(d2, '11:00'));
    const ap = await db.call('file_appeal', [U.alice, r.id, 'I was in the lab']);
    await db.fails('file_appeal', [U.alice, r.id, 'again'], 'DUPLICATE_APPEAL');
    await db.fails('decide_appeal', [U.bruno, ap, true, 'x'], 'NOT_AUTHORIZED');
    await db.call('decide_appeal', [U.mod, ap, true, 'valid reason'], at(d2, '11:05'));
    await db.book(U.alice, R.study1, at('2027-01-16', '10:00'), at('2027-01-16', '11:00'), 1, null, at(d2, '11:10'));
    expect((await db.one(`select status from restrictions where id=$1`, [r.id])).status).toBe('reversed');
  });
  it('3rd and further no-shows = 7 day restriction', async () => {
    for (const [i, d] of ['2027-01-14', '2027-01-15', '2027-01-16'].entries()) {
      await db.book(U.alice, [R.study1, R.study2, R.tvRoom][i], at(d, '10:00'), at(d, '11:00'), 1, null, at('2027-01-13', '10:00'));
    }
    for (const d of ['2027-01-14', '2027-01-15', '2027-01-16']) await db.jobs(at(d, '10:30'));
    const r = await db.q(`select kind, ends_at, starts_at from restrictions where profile_id=$1 order by created_at`, [U.alice]);
    expect(r.map((x) => x.kind)).toEqual(['warning', 'booking_ban', 'booking_ban']);
    expect((ms(r[2].ends_at) - ms(r[2].starts_at)) / 8.64e7).toBe(7);
  });
  it('check-in vs expiry race never produces an inconsistent outcome', async () => {
    const rooms = [R.study1, R.study2, R.tvRoom, R.hallTv, R.piano];
    const users = [U.alice, U.bruno, U.chiara, U.dario, U.elena];
    const ids: string[] = [];
    for (let i = 0; i < rooms.length; i++) ids.push(await db.book(users[i], rooms[i], at(D1, '10:00'), at(D1, '11:00')));
    const qrs = await db.q(`select id, qr_token from resources`);
    const qr = (rid: string) => qrs.find((r) => r.id === rid)!.qr_token;
    const outcomes = await Promise.allSettled([
      ...ids.map((id, i) => db.call('checkin', [users[i], id, qr(rooms[i])], at(D1, '10:14'))),
      db.jobs(at(D1, '10:15')),
    ]);
    for (let i = 0; i < ids.length; i++) {
      const st = (await db.one(`select status from bookings where id=$1`, [ids[i]])).status;
      const ci = outcomes[i];
      expect(st === 'checked_in' ? ci.status === 'fulfilled' : ci.status === 'rejected').toBe(true);
      expect(['checked_in', 'no_show']).toContain(st);
    }
  });
  it('a check-in at/after the deadline is refused and the booking becomes a no-show', async () => {
    const b = await db.book(U.alice, R.study1, at(D1, '10:00'), at(D1, '11:00'));
    const qr = (await db.one(`select qr_token t from resources where id=$1`, [R.study1])).t;
    await db.fails('checkin', [U.alice, b, qr], 'CHECKIN_WINDOW_CLOSED', at(D1, '10:15'));
    await db.jobs(at(D1, '10:15'));
    await db.fails('checkin', [U.alice, b, qr], 'INVALID_STATE', at(D1, '10:16'));
  });
  it('early checkout frees the rest, elapsed time still counts, completion after end', async () => {
    const b = await db.book(U.alice, R.study1, at(D1, '10:00'), at(D1, '11:00'));
    const qr = (await db.one(`select qr_token t from resources where id=$1`, [R.study1])).t;
    await db.call('checkin', [U.alice, b, qr], at(D1, '10:02'));
    await db.call('release_booking', [U.alice, b], at(D1, '10:30'));
    const c = await db.one(`select upper(during) e from person_commitments where booking_id=$1`, [b]);
    expect(new Date(c.e).toISOString()).toBe(new Date(at(D1, '10:30')).toISOString());
    await db.book(U.bruno, R.study1, at(D1, '10:30'), at(D1, '11:00'), 1, null, at(D1, '10:31'));
    const b2 = await db.book(U.chiara, R.study2, at(D1, '12:00'), at(D1, '13:00'));
    const qr2 = (await db.one(`select qr_token t from resources where id=$1`, [R.study2])).t;
    await db.call('checkin', [U.chiara, b2, qr2], at(D1, '12:01'));
    await db.jobs(at(D1, '13:00'));
    expect((await db.one(`select status from bookings where id=$1`, [b2])).status).toBe('completed');
  });
  it('manual check-in exception needs a reason, is audited, reinstates a no-show and reverses its sanction', async () => {
    const b = await db.book(U.alice, R.study1, at(D1, '10:00'), at(D1, '11:00'));
    await db.jobs(at(D1, '10:20'));
    await db.fails('moderator_checkin', [U.alice, b, 'x'], 'NOT_AUTHORIZED');
    await db.fails('moderator_checkin', [U.mod, b, ' '], 'REASON_REQUIRED');
    await db.call('moderator_checkin', [U.mod, b, 'QR sticker was missing'], at(D1, '10:25'));
    expect((await db.one(`select status from bookings where id=$1`, [b])).status).toBe('checked_in');
    expect((await db.one(`select status from restrictions where booking_id=$1`, [b])).status).toBe('reversed');
    expect((await db.one(`select count(*)::int n from audit_log where action='checkin.manual'`)).n).toBe(1);
  });
});

describe('waitlist', () => {
  async function setup() {
    const b = await db.book(U.bruno, R.study1, at(D1, '10:00'), at(D1, '11:00'));
    const w = await db.call('join_waitlist', [U.alice, R.study1, at(D1, '10:00'), at(D1, '11:00'), 1]);
    return { b, w };
  }
  it('offer on cancel with a real hold; accepting books atomically', async () => {
    const { b } = await setup();
    await db.fails('join_waitlist', [U.alice, R.study1, at(D1, '10:00'), at(D1, '11:00'), 1], 'DUPLICATE_WAITLIST');
    await db.fails('join_waitlist', [U.chiara, R.study1, at(D1, '12:00'), at(D1, '13:00'), 1], 'SLOT_FREE');
    await db.call('cancel_booking', [U.bruno, b, null]);
    const offer = await db.one(`select id, status from waitlist_offers where profile_id=$1`, [U.alice]);
    expect(offer.status).toBe('offered');
    await db.bookFails(U.chiara, R.study1, at(D1, '10:00'), at(D1, '11:00'), 'RESOURCE_UNAVAILABLE'); // hold blocks others
    const bid = await db.call('accept_offer', [U.alice, offer.id]);
    expect((await db.one(`select organizer_id from bookings where id=$1`, [bid])).organizer_id).toBe(U.alice);
    expect((await db.one(`select count(*)::int n from resource_occupancies where kind='hold'`)).n).toBe(0);
  });
  it('hold expires, the queue advances to the next entry, nothing is auto-booked', async () => {
    const { b } = await setup();
    await db.call('join_waitlist', [U.chiara, R.study1, at(D1, '10:00'), at(D1, '11:00'), 1]);
    await db.call('cancel_booking', [U.bruno, b, null]);
    expect((await db.one(`select count(*)::int n from bookings where organizer_id=$1`, [U.alice])).n).toBe(0);
    const o1 = await db.one(`select id from waitlist_offers where profile_id=$1`, [U.alice]);
    expect((await db.one(`select count(*)::int n from waitlist_offers where profile_id=$1`, [U.chiara])).n).toBe(0); // one exclusive offer at a time
    const later = at('2027-01-13', '10:11'); // hold is 10 minutes
    await db.jobs(later);
    await db.fails('accept_offer', [U.alice, o1.id], 'OFFER_EXPIRED', later);
    const o2 = await db.one(`select id, status from waitlist_offers where profile_id=$1`, [U.chiara], later);
    expect(o2.status).toBe('offered');
    await db.call('accept_offer', [U.chiara, o2.id], later);
  });
  it('withdrawing passes a live hold on', async () => {
    const { b, w } = await setup();
    await db.call('cancel_booking', [U.bruno, b, null]);
    await db.call('withdraw_waitlist', [U.alice, w]);
    expect((await db.one(`select count(*)::int n from resource_occupancies where kind='hold'`)).n).toBe(0);
    await db.book(U.chiara, R.study1, at(D1, '10:00'), at(D1, '11:00'));
  });
});

describe('events', () => {
  const propose = (u: string, res = R.tvRoom, cat = 'film', perm = true) =>
    db.call('propose_event', [u, 'Film night', 'desc', cat, res, at(D1, '20:00'), at(D1, '23:00'), 8, 'resident', perm]);
  it('screenings need permission confirmation; duplicate supporters ignored; threshold sends it to moderation', async () => {
    await db.fails('propose_event', [U.alice, 'Film night', '', 'film', R.tvRoom, at(D1, '20:00'), at(D1, '22:00'), 8, 'resident', false], 'PERMISSIONS_NOT_CONFIRMED');
    const e = await propose(U.alice);
    await db.call('support_event', [U.bruno, e]); await db.call('support_event', [U.bruno, e]);
    await db.call('support_event', [U.chiara, e]); await db.call('support_event', [U.dario, e]);
    expect((await db.one(`select status from event_proposals where id=$1`, [e])).status).toBe('collecting_support');
    await db.call('support_event', [U.elena, e]);
    expect((await db.one(`select status from event_proposals where id=$1`, [e])).status).toBe('pending_decision');
  });
  it('approval atomically creates the reservation; attendees join then waitlist; leaving promotes', async () => {
    const e = await propose(U.alice);
    for (const u of [U.bruno, U.chiara, U.dario, U.elena]) await db.call('support_event', [u, e]);
    await db.fails('decide_event', [U.bruno, e, true, ''], 'NOT_AUTHORIZED');
    const bid = await db.call('decide_event', [U.mod, e, true, 'ok']);
    expect(await db.one(`select kind, status from bookings where id=$1`, [bid])).toMatchObject({ kind: 'event', status: 'confirmed' });
    await db.bookFails(U.bruno, R.tvRoom, at(D1, '21:00'), at(D1, '22:00'), 'RESOURCE_UNAVAILABLE');
    const extra: string[] = [];
    for (let i = 1; i <= 7; i++) { const id = await db.addResident(i); extra.push(id); await db.call('join_event', [id, e]); }
    expect(await db.call('join_event', [U.bruno, e])).toBe('waitlisted'); // 8 places: organizer + 7
    await db.call('leave_event', [extra[0], e]);
    expect((await db.one(`select status from event_attendees where profile_id=$1 and proposal_id=$2`, [U.bruno, e])).status).toBe('joined');
  });
  it('approval never displaces a competing normal reservation; the proposal stays pending', async () => {
    const e = await propose(U.alice);
    for (const u of [U.bruno, U.chiara, U.dario, U.elena]) await db.call('support_event', [u, e]);
    await db.book(U.bruno, R.tvRoom, at(D1, '21:00'), at(D1, '22:00'));
    await db.fails('decide_event', [U.mod, e, true, null], 'RESOURCE_UNAVAILABLE');
    expect((await db.one(`select status from event_proposals where id=$1`, [e])).status).toBe('pending_decision');
    expect((await db.one(`select count(*)::int n from bookings where kind='event'`)).n).toBe(0);
  });
  it('concurrent approval and normal reservation: exactly one wins', async () => {
    const e = await propose(U.alice);
    for (const u of [U.bruno, U.chiara, U.dario, U.elena]) await db.call('support_event', [u, e]);
    const r = await Promise.allSettled([
      db.call('decide_event', [U.mod, e, true, null]),
      db.book(U.dario, R.tvRoom, at(D1, '21:00'), at(D1, '22:00')),
    ]);
    expect(r.filter((x) => x.status === 'fulfilled')).toHaveLength(1);
  });
  it('an event is exempt from the quota but not from personal overlap', async () => {
    const e = await propose(U.alice);
    for (const u of [U.bruno, U.chiara, U.dario, U.elena]) await db.call('support_event', [u, e]);
    await db.book(U.alice, R.study1, at(D1, '08:00'), at(D1, '11:00'));
    await db.book(U.alice, R.study2, at(D1, '12:00'), at(D1, '15:00')); // 360 min used
    await db.call('decide_event', [U.mod, e, true, null]); // 3h event still approved
    const e2 = await db.call('propose_event', [U.alice, 'Clash', '', 'other', R.hallTv, at(D1, '13:00'), at(D1, '14:00'), 4, 'resident', true]);
    for (const u of [U.bruno, U.chiara, U.dario, U.elena]) await db.call('support_event', [u, e2]);
    await db.fails('decide_event', [U.mod, e2, true, null], 'PERSON_OVERLAP');
  });
  it('private birthday takes the admin review path without public voting', async () => {
    const e = await db.call('propose_event', [U.alice, 'Birthday', '', 'birthday', R.tvRoom, at(D1, '20:00'), at(D1, '22:00'), 6, 'invite_only', false]);
    expect((await db.one(`select status from event_proposals where id=$1`, [e])).status).toBe('pending_decision');
    await db.fails('support_event', [U.bruno, e], 'INVALID_STATE');
  });
});

describe('eligibility, roles and privacy', () => {
  it('valid roster entry on a non-allowed domain, and allowed domain not on the roster, cannot book', async () => {
    await db.q(`insert into resident_memberships (email) values ('guest@other.example')`);
    await db.bookFails(U.guest, R.study1, at(D1, '10:00'), at(D1, '11:00'), 'NOT_A_RESIDENT');
    await db.q(`insert into profiles (id,email,display_name) values ('00000000-0000-4000-8000-0000000009ff','x@dorm.example','X')`);
    await db.bookFails('00000000-0000-4000-8000-0000000009ff', R.study1, at(D1, '10:00'), at(D1, '11:00'), 'NOT_A_RESIDENT');
  });
  it('residents cannot call privileged operations', async () => {
    await db.fails('admin_publish_policy', [U.alice, null, at(D2, '00:00'), '{}', 'x'], 'NOT_AUTHORIZED');
    await db.fails('admin_set_membership', [U.mod, 'z@dorm.example', true, 'x'], 'NOT_AUTHORIZED');
    await db.fails('admin_close_resource', [U.mod, R.study1, at(D1, '10:00'), at(D1, '11:00'), 'x', true], 'NOT_AUTHORIZED');
    await db.fails('admin_grant_role', [U.alice, U.alice, 'admin', true, 'self'], 'NOT_AUTHORIZED');
  });
  it('database roles cannot read others\' bookings, write tables, or call engine functions (RLS + grants)', async () => {
    await db.book(U.alice, R.study1, at(D1, '10:00'), at(D1, '11:00'));
    const c = await db.pool.connect();
    try {
      await c.query('set role authenticated');
      expect((await c.query('select count(*)::int n from bookings')).rows[0].n).toBe(0);
      await expect(c.query(`insert into bookings (resource_id, organizer_id, start_at, end_at, headcount, checkin_deadline) values ($1,$2,now(),now()+interval '1h',1,now())`, [R.study1, U.alice])).rejects.toThrow(/permission denied/);
      await expect(c.query(`select create_booking($1,$2,now(),now(),1)`, [U.alice, R.study1])).rejects.toThrow(/permission denied/);
      await expect(c.query('select * from audit_log')).rejects.toThrow(/permission denied/);
    } finally { await c.query('reset role'); c.release(); }
  });
  it('deactivating a resident resolves their future bookings under the explicit policy', async () => {
    await db.book(U.alice, R.study1, at(D1, '10:00'), at(D1, '11:00'));
    await db.book(U.alice, R.study2, at(D2, '10:00'), at(D2, '11:00'));
    expect(await db.call('admin_set_membership', [U.admin, 'alice@dorm.example', false, 'moved out'])).toBe(2);
    await db.bookFails(U.alice, R.study1, at(D1, '12:00'), at(D1, '13:00'), 'NOT_A_RESIDENT');
    expect((await db.one(`select count(*)::int n from audit_log where action='membership.deactivate'`)).n).toBe(1);
  });
  it('the last admin cannot be removed; privileged calls without a reason are refused', async () => {
    await db.fails('admin_grant_role', [U.admin, U.admin, 'admin', false, 'oops'], 'LAST_ADMIN');
    await db.fails('admin_cancel_booking', [U.admin, U.alice, ' '], 'REASON_REQUIRED');
  });
});

describe('policy versions', () => {
  it('a new policy applies from its effective date and never rewrites old bookings', async () => {
    const b = await db.book(U.alice, R.study1, at(D1, '10:00'), at(D1, '11:00'));
    await db.fails('admin_publish_policy', [U.admin, null, '2020-01-01T00:00:00Z', '{}', 'past'], 'EFFECTIVE_DATE_PAST');
    expect(await db.call('admin_publish_policy', [U.admin, null, at(D2, '00:00'), JSON.stringify({ max_minutes: 60 }), 'shorter bookings'])).toBe(2);
    await db.book(U.bruno, R.study1, at(D1, '12:00'), at(D1, '15:00')); // still policy v1 now
    await db.bookFails(U.bruno, R.study2, at(D2, '12:00'), at(D2, '14:00'), 'DURATION_LIMIT', 1, at(D2, '09:00')); // v2 once effective
    expect((await db.one(`select policy_version from bookings where id=$1`, [b])).policy_version).toBe(1);
  });
});

describe('notifications', () => {
  it('reminders are deduplicated across repeated job runs; confirmation queued once', async () => {
    const b = await db.book(U.alice, R.study1, at(D1, '10:00'), at(D1, '11:00'));
    for (const t of ['09:35', '09:36', '09:40']) await db.jobs(at(D1, t));
    await db.jobs(at(D1, '10:02'));
    const keys = await db.q(`select dedupe_key from notifications where profile_id=$1 and dedupe_key like $2`, [U.alice, `b:${b}:%`]);
    expect(keys.map((k) => k.dedupe_key).sort()).toEqual([`b:${b}:confirmed`, `b:${b}:r30:${U.alice}`, `b:${b}:start:${U.alice}`].sort());
    expect((await db.one(`select count(*)::int n from notification_outbox where dedupe_key=$1`, [`b:${b}:r30:${U.alice}`])).n).toBe(1);
  });
});

describe('timezone and DST', () => {
  it('local day maths in Europe/Rome around midnight and DST', async () => {
    expect((await db.one(`select local_date('2027-01-13T23:30:00Z')::text d`)).d).toBe('2027-01-14');
    const w = async (d: string) => db.one(`select lower(w)::timestamptz lo, upper(w)::timestamptz up from (select service_window($1::uuid,$2::date) w) q`, [R.study1, d]);
    // 2027-03-28 spring-forward: 08:00 CEST = 06:00Z, 24:00 CEST = 22:00Z
    expect(new Date((await w('2027-03-28')).lo).toISOString()).toBe('2027-03-28T06:00:00.000Z');
    expect(new Date((await w('2027-03-28')).up).toISOString()).toBe('2027-03-28T22:00:00.000Z');
    // 2026-10-25 fall-back: 08:00 CET = 07:00Z, 24:00 CET = 23:00Z (25h day)
    expect(new Date((await w('2026-10-25')).lo).toISOString()).toBe('2026-10-25T07:00:00.000Z');
    expect(new Date((await w('2026-10-25')).up).toISOString()).toBe('2026-10-25T23:00:00.000Z');
  });
  it('spring-forward day: 24:00 end valid, daily quota per local day', async () => {
    const clock = '2027-03-27T12:00:00+01:00';
    await db.book(U.alice, R.study1, '2027-03-28T23:00:00+02:00', '2027-03-29T00:00:00+02:00', 1, null, clock);
    await db.bookFails(U.bruno, R.study1, '2027-03-28T07:30:00+02:00', '2027-03-28T08:30:00+02:00', 'OUTSIDE_HOURS', 1, clock);
    await db.book(U.alice, R.tvRoom, '2027-03-28T20:00:00+02:00', '2027-03-28T23:00:00+02:00', 1, null, clock);
    await db.book(U.alice, R.piano, '2027-03-29T08:00:00+02:00', '2027-03-29T11:00:00+02:00', 1, null, clock).catch((e) => { throw e; });
  });
  it('fall-back day: the 3h cap uses elapsed minutes', async () => {
    const clock = '2026-10-24T12:00:00+02:00';
    await db.book(U.alice, R.study1, '2026-10-25T10:00:00+01:00', '2026-10-25T13:00:00+01:00', 1, null, clock);
    await db.bookFails(U.bruno, R.study1, '2026-10-25T14:00:00+01:00', '2026-10-25T17:30:00+01:00', 'DURATION_LIMIT', 1, clock);
  });
});

describe('display devices', () => {
  it('device token only exposes room status, is revocable and bound to one room', async () => {
    const prov = await db.call('device_provision', [U.admin, R.tvRoom, 'TV Room screen']);
    await db.book(U.alice, R.tvRoom, at(D1, '10:00'), at(D1, '11:00'));
    const st = await db.call('device_status', [prov.id, prov.token], at(D1, '10:05'));
    expect(st.status).toBe('reserved');
    expect(JSON.stringify(st)).not.toMatch(/alice|dorm\.example|organizer|profile/i);
    await db.fails('device_status', [prov.id, 'bad-token'], 'DEVICE_REJECTED');
    await db.fails('device_provision', [U.alice, R.tvRoom, 'x'], 'NOT_AUTHORIZED');
    await db.call('device_revoke', [U.admin, prov.id]);
    await db.fails('device_status', [prov.id, prov.token], 'DEVICE_REJECTED');
  });
});
