import { NextRequest, NextResponse } from 'next/server';
import { ApiError, adminClient, errorResponse, readJson, requireAdmin } from '@/lib/apiAuth';
import { generateKey } from '@/lib/studioKeys';
import { str } from '@/lib/validate';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  try {
    await requireAdmin(req);
    const { data, error } = await adminClient().from('studio_keys').select('id, name, hint, created_at, last_used_at, revoked_at').order('created_at', { ascending: false });
    if (error) throw error;
    return NextResponse.json({ keys: data ?? [] });
  } catch (err) { return errorResponse(err); }
}

// Makes a key. The key is in this answer once and is never stored (only its sha-256).
export async function POST(req: NextRequest) {
  try {
    const admin = await requireAdmin(req);
    const name = str((await readJson(req)).name, 'name', { min: 1, max: 80 });
    const db = adminClient();
    const { count } = await db.from('studio_keys').select('id', { count: 'exact', head: true }).is('revoked_at', null);
    if ((count ?? 0) >= 10) throw new ApiError(409, 'TOO_MANY_KEYS', 'There are already 10 active keys. Revoke one first.');
    const k = generateKey();
    const { data, error } = await db.from('studio_keys').insert({ name, key_hash: k.hash, hint: k.hint, created_by: admin.id }).select('id, name, hint, created_at').single();
    if (error) throw error;
    return NextResponse.json({ key: k.key, record: data }, { status: 201, headers: { 'Cache-Control': 'no-store' } });
  } catch (err) { return errorResponse(err); }
}
