import { NextRequest, NextResponse } from 'next/server';
import { ApiError, adminClient, errorResponse, requireUser } from '@/lib/apiAuth';
import { MODELS, quotesAllMaterials, signedUrl } from '@/lib/studioCore';
import * as v from '@/lib/validate';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Re-price an already measured upload for other options: ?infillPercent=20&quantity=1 . Also gives a link to preview it. */
export async function GET(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const user = await requireUser(req);
    const id = v.uuid(params.id, 'id');
    const sp = new URL(req.url).searchParams;
    const infill = v.infill(sp.get('infillPercent') === null ? undefined : Number(sp.get('infillPercent')));
    const qty = v.quantity(sp.get('quantity') === null ? undefined : Number(sp.get('quantity')));
    const db = adminClient();
    const { data: up } = await db.from('print_uploads').select('*').eq('id', id).eq('user_id', user.id).maybeSingle();
    if (!up) throw new ApiError(404, 'NOT_FOUND', 'Upload not found.');
    if (up.status !== 'measured' || !up.stats) throw new ApiError(409, 'NOT_MEASURED', 'This file has not been measured yet.');
    return NextResponse.json({
      id, fileName: up.file_name, stats: up.stats, quotes: quotesAllMaterials(up.stats, infill, qty),
      previewUrl: await signedUrl(db, MODELS, up.path, 900),
    });
  } catch (err) { return errorResponse(err); }
}
