import { NextRequest, NextResponse } from 'next/server';
import { ApiError, adminClient, errorResponse } from '@/lib/apiAuth';
import { withQuotes } from '@/lib/studioCore';
import { uuid, quantity, infill as infillV } from '@/lib/validate';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const sp = new URL(req.url).searchParams;
    const qty = quantity(sp.get('quantity') === null ? undefined : Number(sp.get('quantity')));
    const infill = infillV(sp.get('infillPercent') === null ? undefined : Number(sp.get('infillPercent')));
    const db = adminClient();
    const { data } = await db.from('print_products').select('*').eq('id', uuid(params.id, 'id')).eq('active', true).maybeSingle();
    if (!data) throw new ApiError(404, 'NOT_FOUND', 'Product not found.');
    return NextResponse.json({ product: withQuotes(data, db, qty, infill) });
  } catch (err) { return errorResponse(err); }
}
