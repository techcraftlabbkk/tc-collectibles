// Shared server logic for the print studio: mapping rows to API shapes, pricing, storage, order rules.
import type { SupabaseClient } from '@supabase/supabase-js';
import { ApiError } from './apiAuth';
import { measureStl, StlError } from './stl';
import { PRICING, QUOTE_VERSION, quotePrint, type OrderMaterial, type Quote } from './printQuote';
import { ORDER_FLOW } from './printConfig';
import * as v from './validate';

export const MODELS = '3d-models';
export const PRODUCTS = '3d-products';

export interface Stats {
  volumeMm3: number; areaMm2: number; sizeMm: [number, number, number]; triangles: number;
  bytes?: number; fileName?: string; format?: string;
}

// ---------- storage ----------
export async function signedUrl(db: SupabaseClient, bucket: string, path: string, seconds = 600): Promise<string | null> {
  const { data } = await db.storage.from(bucket).createSignedUrl(path, seconds);
  return data?.signedUrl ?? null;
}
export function publicUrl(db: SupabaseClient, path: string): string {
  return db.storage.from(PRODUCTS).getPublicUrl(path).data.publicUrl;
}

/** Download a stored STL and measure it. Throws ApiError 422 with a human sentence on any problem. */
export async function measureStored(db: SupabaseClient, bucket: string, path: string, declaredBytes?: number): Promise<Stats> {
  const { data: blob, error } = await db.storage.from(bucket).download(path);
  if (error || !blob) throw new ApiError(422, 'NO_FILE', 'The file is not there yet. Upload it first, then measure.');
  const buf = new Uint8Array(await blob.arrayBuffer());
  if (declaredBytes && buf.byteLength > declaredBytes * 1.01 + 1024) {
    throw new ApiError(422, 'TOO_LARGE', 'The uploaded file is bigger than announced.');
  }
  try {
    const s = measureStl(buf);
    return {
      volumeMm3: round(s.volumeMm3, 2), areaMm2: round(s.areaMm2, 2),
      sizeMm: s.sizeMm.map((x) => round(x, 2)) as [number, number, number],
      triangles: s.triangles, bytes: buf.byteLength, format: s.format,
    };
  } catch (e) {
    if (e instanceof StlError) throw new ApiError(422, `STL_${e.code}`, e.message);
    throw e;
  }
}
const round = (n: number, d: number) => Math.round(n * 10 ** d) / 10 ** d;

// ---------- pricing ----------
export function quoteFor(stats: Stats, material: OrderMaterial, infillPercent: number, qty: number): Quote {
  return quotePrint({ volumeMm3: stats.volumeMm3, areaMm2: stats.areaMm2, material, infillPercent, quantity: qty });
}
export function quotesAllMaterials(stats: Stats, infillPercent: number, qty: number) {
  return { pla: quoteFor(stats, 'pla', infillPercent, qty), petg: quoteFor(stats, 'petg', infillPercent, qty), tpu: quoteFor(stats, 'tpu', infillPercent, qty) };
}
/** Owner-fixed price (baht per piece, without shipping). Grams and hours are shown if the file was measured. */
export function fixedQuote(priceThb: number, qty: number, stats: Stats | null, material: OrderMaterial, infill: number): Quote & { fixed: true } {
  const base = stats ? quoteFor(stats, material, infill, qty) : null;
  const printThb = priceThb * qty;
  const totalThb = printThb + PRICING.shippingThb;
  return {
    version: QUOTE_VERSION, gramsEach: base?.gramsEach ?? 0, hoursEach: base?.hoursEach ?? 0,
    grams: base?.grams ?? 0, hours: base?.hours ?? 0, printThb, shippingThb: PRICING.shippingThb,
    totalThb, tokens: Math.ceil(totalThb / PRICING.thbPerToken), fixed: true,
  };
}

// ---------- mapping ----------
export function mapOrder(r: any) {
  const q = r.quote ?? null;
  return {
    id: r.id, kind: r.kind ?? (r.model_source === 'upload' ? 'upload' : 'legacy'), status: r.status, name: r.model_name,
    material: r.material, color: r.color, infillPercent: r.infill_percent, quantity: r.quantity,
    stats: r.stats ?? null,
    quote: q ? { ...q, totalThb: q.totalThb, tokens: q.tokens, grams: q.grams, hours: q.hours } : null,
    tokenCost: r.token_cost,
    imageUrl: r.model_preview_url ?? null,
    contact: r.contact ? { name: r.contact.name ?? '', phone: r.contact.phone ?? '', email: r.contact.email ?? r.customer_email ?? '' } : null,
    address: r.address ?? null,
    note: r.note ?? '', adminNote: r.admin_note ?? '', trackingNumber: r.tracking_number ?? null,
    createdAt: r.created_at, updatedAt: r.updated_at,
  };
}

export function mapProof(proof: any, db: SupabaseClient) {
  if (!proof) return null;
  return {
    message: proof.message, imageUrl: proof.imagePath ? publicUrl(db, proof.imagePath) : null,
    material: proof.material, color: proof.color, infillPercent: proof.infillPercent,
    priceThb: proof.quote?.printThb ?? proof.priceThb, shippingThb: proof.quote?.shippingThb ?? PRICING.shippingThb,
    totalThb: proof.quote?.totalThb, tokens: proof.quote?.tokens, grams: proof.quote?.grams ?? 0, hours: proof.quote?.hours ?? 0,
    sentAt: proof.sentAt,
  };
}
export function mapRequest(r: any, db: SupabaseClient) {
  return {
    id: r.id, status: r.status, title: r.title, brief: r.brief, sizeMm: r.size_mm ?? null, budgetThb: r.budget_thb ?? null,
    contact: r.contact ? { name: r.contact.name ?? '', phone: r.contact.phone ?? '', email: r.contact.email ?? '' } : null,
    proof: mapProof(r.proof, db), orderId: r.order_id ?? null, createdAt: r.created_at, updatedAt: r.updated_at,
  };
}

/** Public product: never includes model_path. */
export function mapProduct(p: any, db: SupabaseClient, opts: { owner?: boolean } = {}) {
  const base: Record<string, unknown> = {
    id: p.id, nameEn: p.name_en, nameTh: p.name_th, descriptionEn: p.description_en, descriptionTh: p.description_th,
    images: (p.image_paths ?? []).map((x: string) => publicUrl(db, x)),
    materials: p.materials, colors: p.colors, priceMode: p.price_mode,
    sizeMm: p.stats?.sizeMm ?? null,
  };
  if (p.price_mode === 'fixed') base.priceThb = p.price_thb;
  if (opts.owner) {
    base.active = p.active; base.priceThb = p.price_thb; base.imagePaths = p.image_paths; base.hasModel = !!p.model_path;
    base.createdAt = p.created_at; base.updatedAt = p.updated_at;
  }
  return base;
}

// ---------- order status changes (customer cancel is not offered; owner only) ----------
const NEXT_OK = (from: string, to: string) => {
  const a = (ORDER_FLOW as readonly string[]).indexOf(from), b = (ORDER_FLOW as readonly string[]).indexOf(to);
  return a >= 0 && b >= a;
};

export async function applyOrderPatch(db: SupabaseClient, id: string, body: Record<string, any>) {
  v.uuid(id, 'id');
  const status = body.status === undefined ? undefined : v.str(body.status, 'status', { max: 20 });
  if (status !== undefined && ![...ORDER_FLOW, 'cancelled'].includes(status as any)) {
    throw new ApiError(400, 'BAD_INPUT', 'status: unknown status');
  }
  const tracking = body.trackingNumber === undefined || body.trackingNumber === null ? undefined
    : v.str(body.trackingNumber, 'trackingNumber', { max: 80, optional: true, pattern: /^[A-Za-z0-9 ._\-\/]*$/ });
  const adminNote = body.adminNote === undefined || body.adminNote === null ? undefined : v.str(body.adminNote, 'adminNote', { max: 1000, optional: true });

  const { data: cur } = await db.from('print_orders').select('*').eq('id', id).maybeSingle();
  if (!cur) throw new ApiError(404, 'NOT_FOUND', 'Order not found.');

  const fields: Record<string, unknown> = {};
  if (tracking !== undefined) fields.tracking_number = tracking || null;
  if (adminNote !== undefined) fields.admin_note = adminNote;

  if (status === 'cancelled') {
    const { data, error } = await db.rpc('cancel_print_order', { p_order: id, p_admin_note: adminNote ?? null });
    if (error) throw error;
    if (!data?.ok) throw new ApiError(data?.code === 'NOT_FOUND' ? 404 : 409, data?.code ?? 'BAD_TRANSITION', 'This order can no longer be cancelled.');
    if (tracking !== undefined) await db.from('print_orders').update({ tracking_number: fields.tracking_number }).eq('id', id);
    return { ...data.order, tracking_number: tracking !== undefined ? fields.tracking_number : data.order.tracking_number };
  }
  if (status !== undefined && status !== cur.status) {
    if (!NEXT_OK(cur.status, status)) throw new ApiError(409, 'BAD_TRANSITION', `An order that is ${cur.status} cannot become ${status}.`);
    fields.status = status;
  }
  if (Object.keys(fields).length === 0) return cur;
  let q = db.from('print_orders').update(fields).eq('id', id);
  if (fields.status) q = q.eq('status', cur.status);
  const { data: rows, error } = await q.select('*');
  if (error) throw error;
  if (!rows || rows.length === 0) throw new ApiError(409, 'BAD_TRANSITION', 'The order changed while you were editing. Reload and try again.');
  return rows[0];
}

/** Public product with the server's price per material. */
export function withQuotes(p: any, db: SupabaseClient, qty = 1, infill = 20) {
  const out: Record<string, any> = mapProduct(p, db);
  if (p.price_mode === 'auto' && p.stats) {
    const q = quotesAllMaterials(p.stats, infill, qty);
    out.fromThb = Math.min(...p.materials.map((m: 'pla' | 'petg' | 'tpu') => q[m].totalThb));
    out.quotes = Object.fromEntries(p.materials.map((m: 'pla' | 'petg' | 'tpu') => [m, { totalThb: q[m].totalThb, tokens: q[m].tokens, grams: q[m].grams, hours: q[m].hours }]));
  } else if (p.price_mode === 'fixed') {
    out.fromThb = p.price_thb + PRICING.shippingThb;
    const fq = fixedQuote(p.price_thb, qty, null, 'pla', infill);
    out.quotes = Object.fromEntries(p.materials.map((m: string) => [m, { totalThb: fq.totalThb, tokens: fq.tokens, grams: 0, hours: 0 }]));
  }
  return out;
}
