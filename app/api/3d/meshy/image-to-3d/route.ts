import { NextRequest, NextResponse } from 'next/server';
import { adminClient, errorResponse, readJson, requireUser, ApiError } from '@/lib/apiAuth';
import { imageTo3D } from '@/lib/meshyClient';
import { reserveMeshyJob } from '@/lib/meshyLimit';
import { uuid } from '@/lib/validate';

// Body: { uploadId } of an image the customer uploaded with POST /api/3d/uploads {kind:'image'}.
export async function POST(req: NextRequest) {
  try {
    const user = await requireUser(req);
    const body = await readJson(req);
    const uploadId = uuid(body.uploadId, 'uploadId');
    const db = adminClient();
    const { data: up } = await db.from('print_uploads').select('path, kind').eq('id', uploadId).eq('user_id', user.id).maybeSingle();
    if (!up || up.kind !== 'image') throw new ApiError(404, 'NOT_FOUND', 'Photo not found.');
    const { data: signed } = await db.storage.from('3d-models').createSignedUrl(up.path, 3600);
    if (!signed?.signedUrl) throw new ApiError(422, 'NO_FILE', 'The photo has not finished uploading.');
    const jobId = await reserveMeshyJob(db, user.id, 'image_to_3d', null);
    let taskId: string;
    try { ({ taskId } = await imageTo3D(signed.signedUrl)); }
    catch {
      await db.from('meshy_jobs').delete().eq('id', jobId);
      throw new ApiError(502, 'MESHY_FAILED', 'The AI service did not answer. Please try again in a moment.');
    }
    await db.from('meshy_jobs').update({ meshy_task_id: taskId }).eq('id', jobId);
    return NextResponse.json({ jobId, taskId });
  } catch (err) {
    return errorResponse(err);
  }
}
