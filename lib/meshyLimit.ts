import type { SupabaseClient } from '@supabase/supabase-js';
import { ApiError } from './apiAuth';
import { MESHY_DAILY_LIMIT_DEFAULT } from './printConfig';

export const meshyLimit = () => {
  const n = parseInt(process.env.MESHY_DAILY_LIMIT ?? '', 10);
  return Number.isFinite(n) && n >= 0 ? n : MESHY_DAILY_LIMIT_DEFAULT;
};

/** Start of today in Bangkok (UTC+7), as ISO. */
export function bangkokDayStart(now = new Date()): string {
  const t = now.getTime() + 7 * 3600_000;
  const d = new Date(t); d.setUTCHours(0, 0, 0, 0);
  return new Date(d.getTime() - 7 * 3600_000).toISOString();
}

/**
 * Reserve one generation for the user. A row is inserted first, then counted, so two
 * requests at once cannot both slip under the limit. Returns the job row id.
 */
export async function reserveMeshyJob(db: SupabaseClient, userId: string, jobType: 'text_to_3d' | 'image_to_3d', prompt: string | null) {
  const limit = meshyLimit();
  const { data: job, error } = await db.from('meshy_jobs').insert({
    user_id: userId, meshy_task_id: `reserved-${crypto.randomUUID()}`, job_type: jobType, prompt, status: 'pending',
  }).select('id').single();
  if (error || !job) throw error ?? new Error('reserve failed');
  const { count } = await db.from('meshy_jobs').select('id', { count: 'exact', head: true })
    .eq('user_id', userId).gte('created_at', bangkokDayStart());
  if ((count ?? 0) > limit) {
    await db.from('meshy_jobs').delete().eq('id', job.id);
    throw new ApiError(429, 'DAILY_LIMIT', `You can make ${limit} AI models a day. Try again tomorrow, or ask us for a quote.`, { limit });
  }
  return job.id as string;
}
