import { NextRequest, NextResponse } from 'next/server';
import { adminClient, errorResponse, readJson, requireAdmin } from '@/lib/apiAuth';
import { applyOrderPatch, mapOrder } from '@/lib/studioCore';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Owner (signed in as the shop admin on the website) updates an order. Same rules as the Mac app.
export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    await requireAdmin(req);
    const row = await applyOrderPatch(adminClient(), params.id, await readJson(req));
    return NextResponse.json({ order: mapOrder(row) });
  } catch (err) { return errorResponse(err); }
}
