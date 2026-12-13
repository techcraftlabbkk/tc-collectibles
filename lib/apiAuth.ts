// Server-side auth helpers for /api routes. Customers send their Supabase access token as a Bearer token.
import { NextResponse } from 'next/server';
import { createClient, type SupabaseClient, type User } from '@supabase/supabase-js';

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public extra?: Record<string, unknown>) {
    super(message);
  }
}

export function errorResponse(err: unknown): NextResponse {
  if (err instanceof ApiError) {
    return NextResponse.json({ error: err.message, code: err.code, ...(err.extra ?? {}) }, { status: err.status });
  }
  console.error('Unexpected API error:', err);
  return NextResponse.json({ error: 'Something went wrong on our side.', code: 'INTERNAL' }, { status: 500 });
}

export function getBearer(req: Request): string | null {
  const h = req.headers.get('authorization') ?? '';
  const m = /^Bearer\s+(\S+)$/i.exec(h);
  return m ? m[1] : null;
}

let admin: SupabaseClient | null = null;
/** Service-role client. Server only. */
export function adminClient(): SupabaseClient {
  if (!admin) {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !key) throw new ApiError(500, 'NOT_CONFIGURED', 'Server is not configured.');
    admin = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  }
  return admin;
}

let anon: SupabaseClient | null = null;
function anonClient(): SupabaseClient {
  if (!anon) {
    anon = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://placeholder.supabase.co',
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || 'placeholder-key',
      { auth: { persistSession: false, autoRefreshToken: false } },
    );
  }
  return anon;
}

/** Verifies the Bearer token with Supabase. Throws 401. */
export async function requireUser(req: Request): Promise<User> {
  const token = getBearer(req);
  if (!token) throw new ApiError(401, 'UNAUTHORIZED', 'Please sign in.');
  const { data, error } = await anonClient().auth.getUser(token);
  if (error || !data?.user) throw new ApiError(401, 'UNAUTHORIZED', 'Please sign in again.');
  return data.user;
}

export function isAdminEmail(email?: string | null): boolean {
  const a = (process.env.ADMIN_EMAIL || 'techcraftlab.bkk@gmail.com').toLowerCase();
  return !!email && email.toLowerCase() === a;
}

export async function requireAdmin(req: Request): Promise<User> {
  const user = await requireUser(req);
  if (!isAdminEmail(user.email)) throw new ApiError(403, 'FORBIDDEN', 'Owner only.');
  return user;
}

/** Read a JSON body safely (max ~64 KB). */
export async function readJson(req: Request, maxBytes = 65536): Promise<Record<string, any>> {
  const text = await req.text();
  if (text.length > maxBytes) throw new ApiError(413, 'TOO_LARGE', 'Request is too large.');
  try {
    const v = text ? JSON.parse(text) : {};
    if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('not object');
    return v;
  } catch {
    throw new ApiError(400, 'BAD_JSON', 'Request body must be a JSON object.');
  }
}
