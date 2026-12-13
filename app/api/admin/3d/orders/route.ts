import { NextRequest, NextResponse } from 'next/server';
import { adminClient, errorResponse, requireAdmin } from '@/lib/apiAuth';
import { MODELS, mapOrder, signedUrl } from '@/lib/studioCore';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Owner queue on the website. ?status=pending  or  ?id=<order id>&file=1 for a fresh file link.
export async function GET(req: NextRequest) {
  try {
    await requireAdmin(req);
    const db = adminClient();
    const sp = new URL(req.url).searchParams;
    const id = sp.get('id');
    if (id) {
      const { data: row } = await db.from('print_orders').select('*').eq('id', id).maybeSingle();
      const path = row?.file_path ?? null;
      return NextResponse.json({ fileUrl: path ? await signedUrl(db, MODELS, path, 120) : null });
    }
    let q = db.from('print_orders').select('*').order('created_at', { ascending: false }).limit(300);
    const status = sp.get('status');
    if (status) q = q.eq('status', status);
    const { data, error } = await q;
    if (error) throw error;
    return NextResponse.json({ orders: (data ?? []).map((r: any) => ({ ...mapOrder(r), source: r.model_source, scaleCm: r.scale_cm, customerEmail: r.customer_email, legacyAddress: r.delivery_address ?? null })) });
  } catch (err) { return errorResponse(err); }
}
