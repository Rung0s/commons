// Local/test Postgres (embedded). Not used in production.
import EmbeddedPostgres from 'embedded-postgres';
import pg from 'pg';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');

export async function startEmbedded({ dir, port, persistent = true }) {
  const ep = new EmbeddedPostgres({
    databaseDir: dir, user: 'postgres', password: 'postgres', port, persistent,
    // Windows machines with non-ASCII locale names break initdb otherwise
    initdbFlags: ['--locale=C', '--encoding=UTF8'],
    postgresFlags: ['-c', 'max_connections=60'],
    onLog: () => {}, onError: () => {},
  });
  const fresh = !fs.existsSync(path.join(dir, 'PG_VERSION'));
  if (fresh) await ep.initialise();
  await ep.start();
  return { ep, fresh };
}

export function client(port, database) {
  return new pg.Client({ host: '127.0.0.1', port, user: 'postgres', password: 'postgres', database });
}

export async function applySql(c, files) {
  for (const f of files) await c.query(fs.readFileSync(f, 'utf8'));
}

export const migrationFiles = () =>
  fs.readdirSync(path.join(root, 'supabase/migrations')).filter((f) => f.endsWith('.sql')).sort()
    .map((f) => path.join(root, 'supabase/migrations', f));
export const compatFile = path.join(root, 'supabase/local-compat.sql');
export const seedFile = path.join(root, 'supabase/seed.sql');
