import { NextRequest, NextResponse } from 'next/server';
import { ApiError, adminClient, errorResponse } from '@/lib/apiAuth';
import { requireStudio } from '@/lib/studioKeys';
import { mapRequest } from '@/lib/studioCore';
import { REQUEST_STATUSES } from '@/lib/printConfig';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  try {
    await requireStudio(req);
    const status = new URL(req.url).searchParams.get('status');
    if (status && !(REQUEST_STATUSES as readonly string[]).includes(status)) throw new ApiError(400, 'BAD_INPUT', 'status: unknown status');
    const db = adminClient();
    let q = db.from('print_requests').select('*').order('created_at', { ascending: false }).limit(200);
    if (status) q = q.eq('status', status);
    const { data, error } = await q;
    if (error) throw error;
    return NextResponse.json({ requests: (data ?? []).map((r) => mapRequest(r, db)) });
  } catch (err) { return errorResponse(err); }
}
