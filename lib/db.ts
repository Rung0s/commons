import { Pool } from 'pg';

const g = globalThis as unknown as { __commonsPool?: Pool };

export const pool: Pool =
  g.__commonsPool ??
  (g.__commonsPool = new Pool({
    connectionString: process.env.DATABASE_URL,
    max: process.env.VERCEL ? 3 : 10,
    // Supabase poolers require SSL; local Postgres does not.
    ssl: process.env.DATABASE_URL?.includes('supabase') ? { rejectUnauthorized: false } : undefined,
  }));

export class EngineError extends Error {
  constructor(public code: string, public detail?: string) {
    super(code);
  }
}

function wrap(e: unknown): never {
  const err = e as { code?: string; message?: string; detail?: string };
  if (err?.code === 'P0001' && err.message) throw new EngineError(err.message, err.detail || undefined);
  throw e;
}

export async function q<T = Record<string, any>>(sql: string, params: unknown[] = []): Promise<T[]> {
  try {
    return (await pool.query(sql, params as any[])).rows as T[];
  } catch (e) {
    wrap(e);
  }
}

export async function one<T = Record<string, any>>(sql: string, params: unknown[] = []): Promise<T | undefined> {
  return (await q<T>(sql, params))[0];
}

/** Call an engine function; engine rejections surface as EngineError(code). */
export async function call<T = any>(fn: string, args: unknown[] = []): Promise<T> {
  const ph = args.map((_, i) => `$${i + 1}`).join(',');
  const rows = await q<{ v: T }>(`select ${fn}(${ph}) as v`, args);
  return rows[0]?.v as T;
}
