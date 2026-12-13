import { NextRequest, NextResponse } from 'next/server';
import { ApiError, adminClient, errorResponse, readJson } from '@/lib/apiAuth';
import { requireStudio } from '@/lib/studioKeys';
import { MODELS, PRODUCTS, fixedQuote, mapRequest, measureStored, quoteFor, type Stats } from '@/lib/studioCore';
import * as v from '@/lib/validate';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    await requireStudio(req);
    const id = v.uuid(params.id, 'id');
    const b = await readJson(req);
    const message = v.str(b.message, 'message', { min: 1, max: 2000 });
    const modelPath = v.storagePath(b.modelPath, 'modelPath', 'studio/');
    const imagePath = v.storagePath(b.imagePath, 'imagePath');
    const mat = v.material(b.material);
    const color = v.color(b.color);
    const infillPercent = v.infill(b.infillPercent);
    const priceThb = b.priceThb === null || b.priceThb === undefined ? null : v.int(b.priceThb, 'priceThb', 1, 1_000_000);

    const db = adminClient();
    const { data: row } = await db.from('print_requests').select('*').eq('id', id).maybeSingle();
    if (!row) throw new ApiError(404, 'NOT_FOUND', 'Request not found.');
    if (row.status !== 'new' && row.status !== 'proof_sent') {
      throw new ApiError(409, 'BAD_STATE', `This request is already ${row.status}.`);
    }
    let stats: Stats | null = null;
    try { stats = await measureStored(db, MODELS, modelPath); }
    catch (e) { if (priceThb === null || !(e instanceof ApiError) || e.code === 'NO_FILE') throw e; }
    stats = stats ? { ...stats, fileName: modelPath.split('/').pop() } : null;
    const quote = priceThb === null ? quoteFor(stats!, mat, infillPercent, 1) : fixedQuote(priceThb, 1, stats, mat, infillPercent);
    const proof = { message, modelPath, imagePath, material: mat, color, infillPercent, priceThb, stats, quote, sentAt: new Date().toISOString() };
    const { data: rows, error } = await db.from('print_requests').update({ status: 'proof_sent', proof })
      .eq('id', id).in('status', ['new', 'proof_sent']).select('*');
    if (error) throw error;
    if (!rows?.length) throw new ApiError(409, 'BAD_STATE', 'The request changed. Reload and try again.');
    return NextResponse.json({ request: mapRequest(rows[0], db) });
  } catch (err) { return errorResponse(err); }
}
void PRODUCTS;
