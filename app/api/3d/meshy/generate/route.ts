import { NextRequest, NextResponse } from 'next/server';
import { adminClient, errorResponse, readJson, requireUser, ApiError } from '@/lib/apiAuth';
import { textTo3D } from '@/lib/meshyClient';
import { reserveMeshyJob } from '@/lib/meshyLimit';
import { str } from '@/lib/validate';

export async function POST(req: NextRequest) {
  let jobId: string | null = null;
  const db = () => adminClient();
  try {
    const user = await requireUser(req);
    const body = await readJson(req);
    const prompt = str(body.prompt, 'prompt', { min: 3, max: 500 });
    const artStyle = ['realistic', 'cartoon', 'sculpture', 'pbr'].includes(body.artStyle) ? body.artStyle : 'realistic';
    jobId = await reserveMeshyJob(db(), user.id, 'text_to_3d', prompt);
    let taskId: string;
    try { ({ taskId } = await textTo3D(prompt, artStyle)); }
    catch (e) {
      await db().from('meshy_jobs').delete().eq('id', jobId);
      throw new ApiError(502, 'MESHY_FAILED', 'The AI service did not answer. Please try again in a moment.');
    }
    await db().from('meshy_jobs').update({ meshy_task_id: taskId }).eq('id', jobId);
    return NextResponse.json({ jobId, taskId });
  } catch (err) {
    return errorResponse(err);
  }
}
