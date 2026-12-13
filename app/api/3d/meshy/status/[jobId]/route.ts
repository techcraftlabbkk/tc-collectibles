import { NextRequest, NextResponse } from 'next/server';
import { adminClient, errorResponse, requireUser, ApiError } from '@/lib/apiAuth';
import { getTaskStatus } from '@/lib/meshyClient';
import { uuid } from '@/lib/validate';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest, { params }: { params: { jobId: string } }) {
  try {
    const user = await requireUser(req);
    const jobId = uuid(params.jobId, 'jobId');
    const db = adminClient();
    const { data: job } = await db.from('meshy_jobs').select('*').eq('id', jobId).eq('user_id', user.id).maybeSingle();
    if (!job) throw new ApiError(404, 'NOT_FOUND', 'Job not found.');
    if (String(job.meshy_task_id).startsWith('reserved-')) {
      return NextResponse.json({ jobId, status: 'pending', progress: 0, modelUrl: null, thumbnailUrl: null });
    }
    const t = await getTaskStatus(job.meshy_task_id, job.job_type);
    const map: Record<string, string> = { PENDING: 'pending', IN_PROGRESS: 'in_progress', SUCCEEDED: 'succeeded', FAILED: 'failed', EXPIRED: 'expired' };
    const status = map[t.status] ?? 'pending';
    const modelUrl = t.model_urls?.glb ?? null;
    const thumbnailUrl = t.thumbnail_url ?? null;
    if (status !== job.status || t.progress !== job.progress) {
      await db.from('meshy_jobs').update({ status, progress: t.progress, model_url: modelUrl, thumbnail_url: thumbnailUrl }).eq('id', jobId);
    }
    return NextResponse.json({ jobId, status, progress: t.progress, modelUrl, thumbnailUrl });
  } catch (err) {
    return errorResponse(err);
  }
}
