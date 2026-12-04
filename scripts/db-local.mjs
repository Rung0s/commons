// Starts a persistent local Postgres on :54330, applies migrations + SYNTHETIC seed (first run only).
import { startEmbedded, client, applySql, migrationFiles, compatFile, seedFile } from './pg-embedded.mjs';
import path from 'node:path';
const dir = path.resolve(import.meta.dirname, '../.data/pg');
const port = 54330;
const { ep, fresh } = await startEmbedded({ dir, port });
if (fresh) {
  await ep.createDatabase('commons');
  const c = client(port, 'commons'); await c.connect();
  await applySql(c, [compatFile, ...migrationFiles(), seedFile]);
  await c.end();
  console.log('database created, migrated and seeded with SYNTHETIC data');
}
console.log(`DATABASE_URL=postgres://postgres:postgres@127.0.0.1:${port}/commons  (Ctrl+C to stop)`);
const stop = async () => { await ep.stop(); process.exit(0); };
process.on('SIGINT', stop); process.on('SIGTERM', stop);
setInterval(() => {}, 1 << 30);
