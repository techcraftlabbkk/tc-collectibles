import { NextRequest, NextResponse } from 'next/server';
import { ApiError, adminClient, errorResponse } from '@/lib/apiAuth';
import { requireStudio } from '@/lib/studioKeys';
import { mapOrder } from '@/lib/studioCore';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const STATUSES = ['pending', 'accepted', 'printing', 'packed', 'shipped', 'delivered', 'cancelled'];

export async function GET(req: NextRequest) {
  try {
    await requireStudio(req);
    const sp = new URL(req.url).searchParams;
    const status = sp.get('status');
    const since = sp.get('since');
    if (status && !STATUSES.includes(status)) throw new ApiError(400, 'BAD_INPUT', 'status: unknown status');
    if (since && Number.isNaN(Date.parse(since))) throw new ApiError(400, 'BAD_INPUT', 'since: must be an ISO time');
    let q = adminClient().from('print_orders').select('*').order('created_at', { ascending: false }).limit(200);
    if (status) q = q.eq('status', status);
    if (since) q = q.gte('updated_at', new Date(since).toISOString());
    const { data, error } = await q;
    if (error) throw error;
    return NextResponse.json({ orders: (data ?? []).map(mapOrder) });
  } catch (err) { return errorResponse(err); }
}
