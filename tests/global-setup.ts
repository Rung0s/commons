import fs from 'node:fs';
import path from 'node:path';
// @ts-expect-error plain ESM helper
import { startEmbedded, client, applySql, migrationFiles, compatFile, seedFile } from '../scripts/pg-embedded.mjs';

export const TEST_PORT = 54331;
let stop: () => Promise<void>;

export async function setup() {
  const dir = path.resolve(__dirname, '../.data/test-pg');
  fs.rmSync(dir, { recursive: true, force: true });
  const { ep } = await startEmbedded({ dir, port: TEST_PORT, persistent: false });
  stop = () => ep.stop();
  await ep.createDatabase('template_commons');
  const c = client(TEST_PORT, 'template_commons');
  await c.connect();
  await applySql(c, [compatFile, ...migrationFiles(), seedFile]);
  await c.end();
}
export async function teardown() { await stop?.(); }
