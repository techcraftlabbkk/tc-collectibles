import { NextRequest, NextResponse } from 'next/server';
import { adminClient, errorResponse } from '@/lib/apiAuth';
import { requireStudio } from '@/lib/studioKeys';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  try {
    const caller = await requireStudio(req);
    const db = adminClient();
    const [o, r] = await Promise.all([
      db.from('print_orders').select('id', { count: 'exact', head: true }).eq('status', 'pending').not('kind', 'is', null),
      db.from('print_requests').select('id', { count: 'exact', head: true }).eq('status', 'new'),
    ]);
    return NextResponse.json({
      shop: 'TechCraft Lab', keyName: caller.keyName,
      counts: { newOrders: o.count ?? 0, newRequests: r.count ?? 0 },
    });
  } catch (err) { return errorResponse(err); }
}
