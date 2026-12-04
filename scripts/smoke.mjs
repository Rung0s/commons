// Local smoke test: signs a demo cookie and requests every page; reports status codes.
import { createHmac } from 'node:crypto';
const secret = process.env.SESSION_SECRET ?? 'local-dev-secret-not-for-production';
const base = process.env.BASE ?? 'http://localhost:3075';
const as = (id) => `commons_demo=${id}.${createHmac('sha256', secret).update(id).digest('hex')}`;
const ADMIN = '00000000-0000-4000-8000-0000000000a2', ALICE = '00000000-0000-4000-8000-000000000001';
const pages = ['/', '/resources/blue', '/resources/tv?date=2026-12-06', '/resources/cinema', '/resources/piano', '/resources/table-tennis', '/resources/table-football',
  '/bookings', '/events', '/events/new', '/profile', '/notifications', '/admin', '/admin/moderation', '/admin/resources', '/admin/residents', '/admin/policies', '/admin/devices', '/admin/audit'];
let bad = 0;
for (const [who, id] of [['admin', ADMIN], ['alice', ALICE]]) {
  for (const p of pages) {
    const r = await fetch(base + p, { headers: { cookie: as(id) }, redirect: 'manual' });
    const t = r.status === 200 ? await r.text() : '';
    const err = /Application error|Unhandled Runtime|Internal Server Error/.test(t);
    const redirected = r.status >= 300 && r.status < 400;
    const expectedRedirect = who === 'alice' && p.startsWith('/admin');
    if ((r.status !== 200 && !(redirected && expectedRedirect)) || err) { bad++; console.log('FAIL', who, p, r.status, r.headers.get('location') ?? '', err ? 'error page' : ''); }
  }
}
console.log(bad ? `${bad} problems` : 'all pages OK');
