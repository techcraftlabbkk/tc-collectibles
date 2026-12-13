import { NextRequest, NextResponse } from 'next/server';
import { ApiError, adminClient, errorResponse, requireUser } from '@/lib/apiAuth';
import { MODELS, measureStored, quotesAllMaterials } from '@/lib/studioCore';
import * as v from '@/lib/validate';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const user = await requireUser(req);
    const id = v.uuid(params.id, 'id');
    const db = adminClient();
    const { data: up } = await db.from('print_uploads').select('*').eq('id', id).eq('user_id', user.id).maybeSingle();
    if (!up || up.kind !== 'model') throw new ApiError(404, 'NOT_FOUND', 'Upload not found.');
    if (up.status === 'measured' && up.stats) {
      return NextResponse.json({ stats: up.stats, quotes: quotesAllMaterials(up.stats, 20, 1) });
    }
    let stats;
    try { stats = await measureStored(db, MODELS, up.path, Number(up.bytes)); }
    catch (e) {
      if (e instanceof ApiError && e.code !== 'NO_FILE') {
        await db.from('print_uploads').update({ status: 'rejected', reject_reason: e.message }).eq('id', id);
        // best effort: do not keep a rejected file
        try { await db.storage.from(MODELS).remove([up.path]); } catch { /* ignore */ }
      }
      throw e;
    }
    stats = { ...stats, fileName: up.file_name };
    await db.from('print_uploads').update({ status: 'measured', stats, measured_at: new Date().toISOString() }).eq('id', id);
    return NextResponse.json({ stats, quotes: quotesAllMaterials(stats, 20, 1) });
  } catch (err) { return errorResponse(err); }
}
