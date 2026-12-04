import { call, EngineError } from '@/lib/db';

export const dynamic = 'force-dynamic';

/** Device-scoped, read-only. Returns room status only (no names). Token is hashed server side. */
export async function GET(req: Request) {
  const device = new URL(req.url).searchParams.get('device') ?? '';
  const token = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!/^[0-9a-f-]{36}$/i.test(device) || !token) return Response.json({ error: 'DEVICE_REJECTED' }, { status: 401, headers: { 'Cache-Control': 'no-store' } });
  try {
    const status = await call('device_status', [device, token]);
    return Response.json(status, { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    if (e instanceof EngineError) return Response.json({ error: e.code }, { status: 401, headers: { 'Cache-Control': 'no-store' } });
    console.error(e);
    return Response.json({ error: 'UNAVAILABLE' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
}
