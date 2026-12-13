import { NextRequest, NextResponse } from 'next/server';
import { ApiError, adminClient, errorResponse, requireUser } from '@/lib/apiAuth';
import { mapRequest } from '@/lib/studioCore';
import { uuid } from '@/lib/validate';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const user = await requireUser(req);
    const id = uuid(params.id, 'id');
    const db = adminClient();
    const { data: rows, error } = await db.from('print_requests').update({ status: 'declined' })
      .eq('id', id).eq('user_id', user.id).in('status', ['new', 'proof_sent']).select('*');
    if (error) throw error;
    if (!rows?.length) {
      const { data: cur } = await db.from('print_requests').select('id').eq('id', id).eq('user_id', user.id).maybeSingle();
      throw cur ? new ApiError(409, 'BAD_STATE', 'This request is already closed.') : new ApiError(404, 'NOT_FOUND', 'Request not found.');
    }
    return NextResponse.json({ request: mapRequest(rows[0], db) });
  } catch (err) { return errorResponse(err); }
}
