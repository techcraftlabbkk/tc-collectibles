import { NextRequest, NextResponse } from 'next/server';
import { adminClient, errorResponse, readJson, requireUser } from '@/lib/apiAuth';
import { mapOrder } from '@/lib/studioCore';
import { placeOrder } from '@/lib/studioOrders';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  try {
    const user = await requireUser(req);
    const { data, error } = await adminClient().from('print_orders').select('*').eq('user_id', user.id).order('created_at', { ascending: false }).limit(100);
    if (error) throw error;
    return NextResponse.json({ orders: (data ?? []).map(mapOrder) });
  } catch (err) { return errorResponse(err); }
}

export async function POST(req: NextRequest) {
  try {
    const user = await requireUser(req);
    const r = await placeOrder(adminClient(), user, await readJson(req));
    return NextResponse.json({ order: r.order, balance: r.balance, replayed: r.replayed }, { status: 201 });
  } catch (err) { return errorResponse(err); }
}
