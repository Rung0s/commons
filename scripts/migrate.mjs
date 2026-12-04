// Applies supabase/migrations/*.sql to DATABASE_URL in order, once each (tracked in public.schema_migrations).
// For Supabase you can use `supabase db push` instead; the SQL is the same.
import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';
const url = process.env.DATABASE_URL;
if (!url) { console.error('DATABASE_URL is not set'); process.exit(1); }
const dir = path.resolve(import.meta.dirname, '../supabase/migrations');
const c = new pg.Client({ connectionString: url, ssl: url.includes('supabase') ? { rejectUnauthorized: false } : undefined });
await c.connect();
await c.query('create table if not exists public.schema_migrations (name text primary key, applied_at timestamptz default now())');
for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.sql')).sort()) {
  if ((await c.query('select 1 from public.schema_migrations where name=$1', [f])).rowCount) continue;
  console.log('applying', f);
  await c.query('begin');
  try { await c.query(fs.readFileSync(path.join(dir, f), 'utf8')); await c.query('insert into public.schema_migrations(name) values ($1)', [f]); await c.query('commit'); }
  catch (e) { await c.query('rollback'); console.error(e.message); process.exit(1); }
}
console.log('migrations up to date. No seed is applied: configure the dorm in /admin.');
await c.end();
