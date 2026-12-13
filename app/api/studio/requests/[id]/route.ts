import { NextRequest, NextResponse } from 'next/server';
import { ApiError, adminClient, errorResponse } from '@/lib/apiAuth';
import { requireStudio } from '@/lib/studioKeys';
import { MODELS, mapRequest, signedUrl } from '@/lib/studioCore';
import { uuid } from '@/lib/validate';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    await requireStudio(req);
    const id = uuid(params.id, 'id');
    const db = adminClient();
    const { data: row } = await db.from('print_requests').select('*').eq('id', id).maybeSingle();
    if (!row) throw new ApiError(404, 'NOT_FOUND', 'Request not found.');
    const images = (await Promise.all((row.image_paths ?? []).map((p: string) => signedUrl(db, MODELS, p, 600)))).filter(Boolean);
    return NextResponse.json({ request: mapRequest(row, db), images });
  } catch (err) { return errorResponse(err); }
}
