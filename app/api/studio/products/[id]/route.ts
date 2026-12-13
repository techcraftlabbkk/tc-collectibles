import { NextRequest, NextResponse } from 'next/server';
import { ApiError, adminClient, errorResponse, readJson } from '@/lib/apiAuth';
import { requireStudio } from '@/lib/studioKeys';
import { mapProduct } from '@/lib/studioCore';
import { parseProductInput, prepareProduct } from '@/lib/studioProducts';
import { uuid } from '@/lib/validate';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function GET(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    await requireStudio(req);
    const db = adminClient();
    const { data } = await db.from('print_products').select('*').eq('id', uuid(params.id, 'id')).maybeSingle();
    if (!data) throw new ApiError(404, 'NOT_FOUND', 'Product not found.');
    return NextResponse.json({ product: mapProduct(data, db, { owner: true }) });
  } catch (err) { return errorResponse(err); }
}

export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    await requireStudio(req);
    const id = uuid(params.id, 'id');
    const db = adminClient();
    const { data: cur } = await db.from('print_products').select('*').eq('id', id).maybeSingle();
    if (!cur) throw new ApiError(404, 'NOT_FOUND', 'Product not found.');
    const input = parseProductInput(await readJson(req), true);
    const patch = await prepareProduct(db, input, cur);
    const { data, error } = await db.from('print_products').update(patch).eq('id', id).select('*').single();
    if (error) throw error;
    return NextResponse.json({ product: mapProduct(data, db, { owner: true }) });
  } catch (err) { return errorResponse(err); }
}
