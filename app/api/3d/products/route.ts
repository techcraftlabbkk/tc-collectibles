import { NextResponse } from 'next/server';
import { adminClient, errorResponse } from '@/lib/apiAuth';
import { withQuotes } from '@/lib/studioCore';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const db = adminClient();
    const { data, error } = await db.from('print_products').select('*').eq('active', true).order('created_at', { ascending: false }).limit(100);
    if (error) throw error;
    return NextResponse.json({ products: (data ?? []).map((p) => withQuotes(p, db)) }, { headers: { 'Cache-Control': 'public, s-maxage=60, stale-while-revalidate=300' } });
  } catch (err) { return errorResponse(err); }
}

