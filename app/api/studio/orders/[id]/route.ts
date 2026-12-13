import { NextRequest, NextResponse } from 'next/server';
import { ApiError, adminClient, errorResponse, readJson } from '@/lib/apiAuth';
import { requireStudio } from '@/lib/studioKeys';
import { MODELS, applyOrderPatch, mapOrder, signedUrl } from '@/lib/studioCore';
import { uuid } from '@/lib/validate';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    await requireStudio(req);
    const id = uuid(params.id, 'id');
    const db = adminClient();
    const { data: row } = await db.from('print_orders').select('*').eq('id', id).maybeSingle();
    if (!row) throw new ApiError(404, 'NOT_FOUND', 'Order not found.');
    let file: { url: string; fileName: string; bytes: number | null } | null = null;
    if (row.file_path) {
      const url = await signedUrl(db, MODELS, row.file_path, 600);
      if (url) file = { url, fileName: row.stats?.fileName ?? row.file_path.split('/').pop(), bytes: row.stats?.bytes ?? null };
    }
    return NextResponse.json({ order: mapOrder(row), file });
  } catch (err) { return errorResponse(err); }
}

export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    await requireStudio(req);
    const row = await applyOrderPatch(adminClient(), params.id, await readJson(req));
    return NextResponse.json({ order: mapOrder(row) });
  } catch (err) { return errorResponse(err); }
}
