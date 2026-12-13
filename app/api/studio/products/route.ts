import { NextRequest, NextResponse } from 'next/server';
import { adminClient, errorResponse, readJson } from '@/lib/apiAuth';
import { requireStudio } from '@/lib/studioKeys';
import { mapProduct } from '@/lib/studioCore';
import { parseProductInput, prepareProduct } from '@/lib/studioProducts';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function GET(req: NextRequest) {
  try {
    await requireStudio(req);
    const db = adminClient();
    const { data, error } = await db.from('print_products').select('*').order('created_at', { ascending: false }).limit(200);
    if (error) throw error;
    return NextResponse.json({ products: (data ?? []).map((p) => mapProduct(p, db, { owner: true })) });
  } catch (err) { return errorResponse(err); }
}

export async function POST(req: NextRequest) {
  try {
    await requireStudio(req);
    const db = adminClient();
    const input = parseProductInput(await readJson(req), false);
    const row = await prepareProduct(db, input, null);
    const { data, error } = await db.from('print_products').insert(row).select('*').single();
    if (error) throw error;
    return NextResponse.json({ product: mapProduct(data, db, { owner: true }) }, { status: 201 });
  } catch (err) { return errorResponse(err); }
}
