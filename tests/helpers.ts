import pg from 'pg';

export const PORT = 54331;
export const U = {
  alice: '00000000-0000-4000-8000-000000000001',
  bruno: '00000000-0000-4000-8000-000000000002',
  chiara: '00000000-0000-4000-8000-000000000003',
  dario: '00000000-0000-4000-8000-000000000004',
  elena: '00000000-0000-4000-8000-000000000005',
  mod: '00000000-0000-4000-8000-0000000000a1',
  admin: '00000000-0000-4000-8000-0000000000a2',
  guest: '00000000-0000-4000-8000-0000000000f1',
};
export const R = {
  hallTv: '30000000-0000-4000-8000-000000000001',
  tvRoom: '30000000-0000-4000-8000-000000000002',
  piano: '30000000-0000-4000-8000-000000000003',
  study1: '30000000-0000-4000-8000-000000000004',
  study2: '30000000-0000-4000-8000-000000000005',
  area: '30000000-0000-4000-8000-000000000010',
  tableA: '30000000-0000-4000-8000-000000000011',
  tableB: '30000000-0000-4000-8000-000000000012',
};

/** Baseline "now": Wed 2027-01-13 10:00 Rome (CET, +01:00) */
export const NOW = '2027-01-13T10:00:00+01:00';
export const D1 = '2027-01-14'; // tomorrow (local)
export const D2 = '2027-01-15';

/** local wall clock -> timestamptz string. hhmm '24:00' = next local midnight. CET only (+01:00) unless offset given. */
export function at(date: string, hhmm: string, off = '+01:00') {
  if (hhmm === '24:00') {
    const d = new Date(date + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + 1);
    return `${d.toISOString().slice(0, 10)}T00:00:00${off}`;
  }
  return `${date}T${hhmm}:00${off}`;
}

export class TestDb {
  admin: pg.Pool; pool: pg.Pool; clock = NOW;
  constructor(public name: string) {
    this.admin = new pg.Pool({ host: '127.0.0.1', port: PORT, user: 'postgres', password: 'postgres', database: 'postgres', max: 2 });
    this.pool = new pg.Pool({ host: '127.0.0.1', port: PORT, user: 'postgres', password: 'postgres', database: name, max: 24 });
  }
  static async create() {
    const name = 't_' + Math.random().toString(36).slice(2, 10);
    const boot = new pg.Client({ host: '127.0.0.1', port: PORT, user: 'postgres', password: 'postgres', database: 'postgres' });
    await boot.connect();
    await boot.query(`create database ${name} template template_commons`);
    await boot.end();
    return new TestDb(name);
  }
  async close() {
    await this.pool.end();
    await this.admin.query(`drop database if exists ${this.name} with (force)`);
    await this.admin.end();
  }
  /** run on a fresh connection with the test clock applied */
  async q<T = any>(sql: string, params: any[] = [], clock = this.clock): Promise<T[]> {
    const c = await this.pool.connect();
    try {
      await c.query(`select set_config('app.test_now', $1, false)`, [clock]);
      return (await c.query(sql, params)).rows;
    } finally { c.release(); }
  }
  async one<T = any>(sql: string, params: any[] = [], clock?: string): Promise<T> { return (await this.q<T>(sql, params, clock))[0]; }
  /** call a SQL function, resolving to its scalar result; rejects with the engine error CODE */
  async call(fn: string, args: any[], clock?: string): Promise<any> {
    const ph = args.map((_, i) => `$${i + 1}`).join(',');
    const rows = await this.q(`select ${fn}(${ph}) as v`, args, clock);
    return rows[0].v;
  }
  /** expect the engine to reject with a code */
  async fails(fn: string, args: any[], code: string, clock?: string) {
    try { await this.call(fn, args, clock); } catch (e: any) {
      if (e.message !== code) throw new Error(`expected ${code} but got ${e.code}:${e.message} ${e.detail ?? ''}`);
      return;
    }
    throw new Error(`expected ${code} but call succeeded`);
  }
  book(user: string, res: string, start: string, end: string, headcount = 1, idem: string | null = null, clock?: string) {
    return this.call('create_booking', [user, res, start, end, headcount, idem], clock);
  }
  bookFails(user: string, res: string, start: string, end: string, code: string, headcount = 1, clock?: string) {
    return this.fails('create_booking', [user, res, start, end, headcount, null], code, clock);
  }
  async slug(slug: string) { return (await this.one(`select id from resources where slug=$1`, [slug])).id as string; }
  async addResident(n: number) {
    const id = `00000000-0000-4000-8000-0000000001${String(n).padStart(2, '0')}`;
    await this.q(`insert into profiles (id,email,display_name,resident_code) values ($1,$2,$3,$4)`, [id, `r${n}@dorm.example`, `R${n}`, `RES${String(n).padStart(5, '0')}`]);
    await this.q(`insert into resident_memberships (email) values ($1)`, [`r${n}@dorm.example`]);
    return id;
  }
  jobs(clock?: string) { return this.call('run_lifecycle_jobs', [], clock); }
}
