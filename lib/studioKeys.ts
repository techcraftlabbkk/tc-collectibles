// Owner keys for the Mac app: "tcs_" + 32 random bytes (base64url). Only the sha-256 is stored.
import { createHash, randomBytes, timingSafeEqual } from 'crypto';
import { ApiError, adminClient, getBearer } from './apiAuth';

export const KEY_PREFIX = 'tcs_';

export function generateKey(): { key: string; hash: string; hint: string } {
  const key = KEY_PREFIX + randomBytes(32).toString('base64url');
  return { key, hash: hashKey(key), hint: key.slice(0, 8) };
}
export const hashKey = (key: string) => createHash('sha256').update(key, 'utf8').digest('hex');

export function safeEqualHex(a: string, b: string): boolean {
  const x = Buffer.from(a, 'utf8'), y = Buffer.from(b, 'utf8');
  return x.length === y.length && timingSafeEqual(x, y);
}

export interface StudioCaller { keyId: string; keyName: string }

/** Checks "Authorization: Bearer tcs_..." against studio_keys. Throws 401. */
export async function requireStudio(req: Request): Promise<StudioCaller> {
  const token = getBearer(req);
  if (!token || !token.startsWith(KEY_PREFIX) || token.length > 100) {
    throw new ApiError(401, 'UNAUTHORIZED', 'Key missing or not valid.');
  }
  const hash = hashKey(token);
  const db = adminClient();
  const { data: row } = await db.from('studio_keys').select('id, name, key_hash, last_used_at, revoked_at')
    .eq('key_hash', hash).is('revoked_at', null).maybeSingle();
  if (!row || !safeEqualHex(row.key_hash, hash)) throw new ApiError(401, 'UNAUTHORIZED', 'Key missing, wrong or revoked.');
  const last = row.last_used_at ? Date.parse(row.last_used_at) : 0;
  if (Date.now() - last > 60_000) {
    try { await db.from('studio_keys').update({ last_used_at: new Date().toISOString() }).eq('id', row.id); } catch { /* best effort */ }
  }
  return { keyId: row.id, keyName: row.name };
}
