import { NextRequest, NextResponse } from 'next/server';
import { ApiError, adminClient, errorResponse, requireAdmin } from '@/lib/apiAuth';
import { uuid } from '@/lib/validate';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function DELETE(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    await requireAdmin(req);
    const { data, error } = await adminClient().from('studio_keys').update({ revoked_at: new Date().toISOString() })
      .eq('id', uuid(params.id, 'id')).is('revoked_at', null).select('id');
    if (error) throw error;
    if (!data?.length) throw new ApiError(404, 'NOT_FOUND', 'Key not found or already revoked.');
    return NextResponse.json({ revoked: true });
  } catch (err) { return errorResponse(err); }
}
