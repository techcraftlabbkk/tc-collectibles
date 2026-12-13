// Customer order creation. The price is always worked out here from server-measured data.
import type { SupabaseClient, User } from '@supabase/supabase-js';
import { ApiError } from './apiAuth';
import { PRICING } from './printQuote';
import { fixedQuote, mapOrder, publicUrl, quoteFor, type Stats } from './studioCore';
import * as v from './validate';

export async function placeOrder(db: SupabaseClient, user: User, b: Record<string, any>) {
  const kind = b.kind;
  if (kind !== 'upload' && kind !== 'product' && kind !== 'request') throw new ApiError(400, 'BAD_INPUT', 'kind: upload, product or request');
  const refId = v.uuid(b.refId, 'refId');
  const idempotencyKey = v.idemKey(b.idempotencyKey);
  const email = user.email ?? '';
  const contact = v.contact(b.contact, email);
  const address = v.address(b.address);
  const note = v.str(b.note, 'note', { max: 500, optional: true });

  let name: string, material, color: string, infill: number, qty: number, stats: Stats | null, quote: any;
  let filePath: string | null = null, imageUrl: string | null = null, proofSentAt: string | undefined;

  if (kind === 'upload') {
    material = v.material(b.material); color = v.color(b.color); infill = v.infill(b.infillPercent); qty = v.quantity(b.quantity);
    const { data: up } = await db.from('print_uploads').select('*').eq('id', refId).eq('user_id', user.id).maybeSingle();
    if (!up || up.kind !== 'model') throw new ApiError(404, 'NOT_FOUND', 'Upload not found.');
    if (up.status !== 'measured' || !up.stats) throw new ApiError(422, 'NOT_MEASURED', 'This file has not been measured yet.');
    stats = up.stats; name = up.file_name; filePath = up.path;
    quote = quoteFor(stats!, material, infill, qty);
  } else if (kind === 'product') {
    const { data: p } = await db.from('print_products').select('*').eq('id', refId).eq('active', true).maybeSingle();
    if (!p) throw new ApiError(404, 'NOT_FOUND', 'This design is not on sale.');
    material = v.material(b.material);
    if (!p.materials.includes(material)) throw new ApiError(422, 'BAD_OPTION', 'That material is not offered for this design.');
    color = v.color(b.color);
    if (p.colors.length && !p.colors.includes(color)) throw new ApiError(422, 'BAD_OPTION', 'That colour is not offered for this design.');
    infill = v.infill(b.infillPercent); qty = v.quantity(b.quantity);
    stats = p.stats ?? null; name = p.name_en; filePath = p.model_path;
    imageUrl = p.image_paths?.[0] ? publicUrl(db, p.image_paths[0]) : null;
    if (p.price_mode === 'fixed') quote = fixedQuote(p.price_thb, qty, stats, material, infill);
    else if (stats) quote = quoteFor(stats, material, infill, qty);
    else throw new ApiError(422, 'NOT_MEASURED', 'This design has no measured model. Please ask us for a quote.');
  } else {
    const { data: r } = await db.from('print_requests').select('*').eq('id', refId).eq('user_id', user.id).maybeSingle();
    if (!r) throw new ApiError(404, 'NOT_FOUND', 'Request not found.');
    if (r.status !== 'proof_sent' || !r.proof) throw new ApiError(409, 'BAD_STATE', 'There is no proof waiting for you on this request.');
    const pr = r.proof;
    material = pr.material; color = pr.color; infill = pr.infillPercent; qty = 1;
    stats = pr.stats ?? null; name = r.title; filePath = pr.modelPath; quote = pr.quote; proofSentAt = pr.sentAt;
    imageUrl = pr.imagePath ? publicUrl(db, pr.imagePath) : null;
  }

  const tokens: number = quote.tokens;
  const sizeMax = stats ? Math.max(...stats.sizeMm) : null;
  const { data, error } = await db.rpc('create_print_order', {
    p_user: user.id,
    p: {
      kind, ref_id: refId, name, material, color, infill_percent: infill, quantity: qty, token_cost: tokens,
      scale_cm: sizeMax ? Math.min(100, Math.max(1, Math.round(sizeMax / 10))) : null,
      stats, quote, contact, address, note, idempotency_key: idempotencyKey, file_path: filePath, image_url: imageUrl,
      proof_sent_at: proofSentAt,
    },
  });
  if (error) throw error;
  if (!data?.ok) {
    if (data?.code === 'INSUFFICIENT_TOKENS') {
      throw new ApiError(402, 'INSUFFICIENT_TOKENS', 'You do not have enough credits for this order.', { balance: data.balance, needed: data.needed, missing: data.needed - data.balance });
    }
    if (data?.code === 'NOT_FOUND') throw new ApiError(404, 'NOT_FOUND', 'Request not found.');
    throw new ApiError(409, data?.code ?? 'BAD_STATE', 'This request changed. Please reload to see the latest proof.');
  }
  return { order: mapOrder(data.order), balance: data.balance as number, replayed: !!data.replayed, shippingThb: PRICING.shippingThb };
}
