import { NextRequest, NextResponse } from 'next/server';
import { adminClient, errorResponse, requireUser } from '@/lib/apiAuth';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  try {
    const user = await requireUser(req);
    const db = adminClient();
    await db.from('user_tokens').upsert({ user_id: user.id, balance: 0 }, { onConflict: 'user_id', ignoreDuplicates: true });
    const { data, error } = await db.from('user_tokens').select('balance').eq('user_id', user.id).single();
    if (error) throw error;
    const { data: ledger } = await db.from('token_ledger')
      .select('id, amount, type, description, created_at')
      .eq('user_id', user.id).order('created_at', { ascending: false }).limit(20);
    return NextResponse.json({ balance: data?.balance ?? 0, ledger: ledger ?? [] });
  } catch (err) {
    return errorResponse(err);
  }
}
