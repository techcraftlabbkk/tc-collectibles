/** @jest-environment node */
import { createHash } from 'crypto';
import { FakeDb, jsonReq } from '../../test-support/fakeDb';

let db: FakeDb;
const U1 = '11111111-1111-4111-8111-111111111111';
jest.mock('@supabase/supabase-js', () => ({
  createClient: (_u: string, key: string) => (key === 'service' ? db : { auth: { getUser: (t: string) => db.auth.getUser(t) } }),
}));
jest.mock('next/server', () => jest.requireActual('next/server'));
const stripeMock = { webhooks: { constructEvent: jest.fn() }, checkout: { sessions: { create: jest.fn() } } };
jest.mock('@/lib/stripeServer', () => ({ stripe: stripeMock, CREDIT_PACKS: [] }));
jest.mock('@/lib/meshyClient', () => ({ textTo3D: jest.fn(async () => ({ taskId: 'task-1' })), imageTo3D: jest.fn(), getTaskStatus: jest.fn() }));

process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://x.supabase.co';
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'service';
process.env.STRIPE_WEBHOOK_SECRET = 'whsec_test';

const auth = (t = 'user-token') => ({ authorization: `Bearer ${t}` });
const STATS = { volumeMm3: 27000, areaMm2: 5400, sizeMm: [30, 30, 30], triangles: 12, bytes: 684, fileName: 'cube.stl' };
const ORDER_BODY = {
  kind: 'upload', refId: '22222222-2222-4222-8222-222222222222', material: 'pla', color: 'coral', infillPercent: 20, quantity: 1,
  contact: { name: 'Nok Sample', phone: '0812345678' },
  address: { line1: '99/9 Sample Road', line2: '', district: 'Huai Khwang', province: 'Bangkok', postcode: '10310' },
  note: '', idempotencyKey: 'abcdefgh-1234',
};

beforeEach(() => {
  jest.resetModules();
  db = new FakeDb();
  db.users['user-token'] = { id: U1, email: 'nok@example.com' };
  db.users['admin-token'] = { id: 'a', email: 'techcraftlab.bkk@gmail.com' };
  jest.clearAllMocks();
});

describe('customer auth', () => {
  it('every customer route answers 401 without a Bearer token, even with cookies', async () => {
    const { GET } = await import('@/app/api/3d/orders/route');
    const r = await GET(jsonReq('http://x/api/3d/orders', 'GET', undefined, { cookie: 'sb-access-token=abc' }) as any);
    expect(r.status).toBe(401);
    const w = await import('@/app/api/3d/wallet/balance/route');
    expect((await w.GET(jsonReq('http://x', 'GET') as any)).status).toBe(401);
  });
  it('accepts a good Bearer token', async () => {
    db.seed('print_orders', [{ id: 'o1', user_id: U1, status: 'pending', model_name: 'a.stl', created_at: '2026-12-01', quote: null }]);
    const { GET } = await import('@/app/api/3d/orders/route');
    const r = await GET(jsonReq('http://x', 'GET', undefined, auth()) as any);
    expect(r.status).toBe(200);
    expect((await r.json()).orders).toHaveLength(1);
  });
});

describe('POST /api/3d/orders', () => {
  const seedUpload = () => db.seed('print_uploads', [{ id: ORDER_BODY.refId, user_id: U1, kind: 'model', status: 'measured', stats: STATS, file_name: 'cube.stl', path: `${U1}/x/cube.stl` }]);

  it('prices from the server-measured stats and ignores any price the client sends', async () => {
    seedUpload();
    db.rpcHandlers.create_print_order = (a) => ({ ok: true, replayed: false, balance: 100, order: { id: 'new', status: 'pending', token_cost: a.p.token_cost, quote: a.p.quote, model_name: a.p.name } });
    const { POST } = await import('@/app/api/3d/orders/route');
    const r = await POST(jsonReq('http://x', 'POST', { ...ORDER_BODY, tokenCost: 1, priceThb: 1, quote: { tokens: 1 } }, auth()) as any);
    expect(r.status).toBe(201);
    const { quotePrint } = await import('@/lib/printQuote');
    const expected = quotePrint({ volumeMm3: 27000, areaMm2: 5400, material: 'pla', infillPercent: 20, quantity: 1 });
    const sent = db.rpcCalls[0].args;
    expect(sent.p.token_cost).toBe(expected.tokens);
    expect(sent.p.token_cost).toBeGreaterThan(1);
    expect(sent.p.file_path).toBe(`${U1}/x/cube.stl`);
    expect(sent.p.address.postcode).toBe('10310');
    expect(sent.p_user).toBe(U1);
  });
  it('maps INSUFFICIENT_TOKENS to 402', async () => {
    seedUpload();
    db.rpcHandlers.create_print_order = () => ({ ok: false, code: 'INSUFFICIENT_TOKENS', balance: 3, needed: 60 });
    const { POST } = await import('@/app/api/3d/orders/route');
    const r = await POST(jsonReq('http://x', 'POST', ORDER_BODY, auth()) as any);
    expect(r.status).toBe(402);
    expect(await r.json()).toMatchObject({ code: 'INSUFFICIENT_TOKENS', missing: 57 });
  });
  it('refuses an upload that was never measured, someone else\'s upload, and bad input', async () => {
    db.seed('print_uploads', [{ id: ORDER_BODY.refId, user_id: 'other', kind: 'model', status: 'measured', stats: STATS, path: 'p' }]);
    const { POST } = await import('@/app/api/3d/orders/route');
    expect((await POST(jsonReq('http://x', 'POST', ORDER_BODY, auth()) as any)).status).toBe(404);
    for (const bad of [{ material: 'resin' }, { quantity: 11 }, { infillPercent: 3 }, { address: { ...ORDER_BODY.address, postcode: 'abc' } }, { contact: { name: 'N', phone: '1' } }, { idempotencyKey: 'x' }, { kind: 'free' }]) {
      const r = await POST(jsonReq('http://x', 'POST', { ...ORDER_BODY, ...bad }, auth()) as any);
      expect(r.status).toBe(400);
    }
    expect(db.rpcCalls).toHaveLength(0);
  });
  it('a fixed-price product charges the fixed price per piece plus shipping', async () => {
    db.seed('print_products', [{ id: ORDER_BODY.refId, active: true, name_en: 'Stand', materials: ['pla'], colors: ['coral'], price_mode: 'fixed', price_thb: 200, stats: null, model_path: 'studio/models/a.stl', image_paths: ['pics/a.jpg'] }]);
    db.rpcHandlers.create_print_order = (a) => ({ ok: true, balance: 0, order: { id: 'n', token_cost: a.p.token_cost } });
    const { POST } = await import('@/app/api/3d/orders/route');
    await POST(jsonReq('http://x', 'POST', { ...ORDER_BODY, kind: 'product', quantity: 2 }, auth()) as any);
    expect(db.rpcCalls[0].args.p.quote.totalThb).toBe(450);
    expect(db.rpcCalls[0].args.p.token_cost).toBe(Math.ceil(450 / 2.43));
    const bad = await POST(jsonReq('http://x', 'POST', { ...ORDER_BODY, kind: 'product', material: 'tpu', idempotencyKey: 'abcdefgh-9999' }, auth()) as any);
    expect(bad.status).toBe(422);
  });
  it('a product without measured stats and automatic price cannot be ordered', async () => {
    db.seed('print_products', [{ id: ORDER_BODY.refId, active: true, name_en: 'Stand', materials: ['pla'], colors: [], price_mode: 'auto', stats: null, image_paths: [] }]);
    const { POST } = await import('@/app/api/3d/orders/route');
    expect((await POST(jsonReq('http://x', 'POST', { ...ORDER_BODY, kind: 'product' }, auth()) as any)).status).toBe(422);
  });
});

describe('uploads', () => {
  it('only STL, within 50 MB, and gives a signed PUT address inside the customer folder', async () => {
    const { POST } = await import('@/app/api/3d/uploads/route');
    expect((await POST(jsonReq('http://x', 'POST', { fileName: 'a.obj', bytes: 100 }, auth()) as any)).status).toBe(422);
    expect((await POST(jsonReq('http://x', 'POST', { fileName: 'a.stl', bytes: 60 * 1024 * 1024 }, auth()) as any)).status).toBe(400);
    const r = await POST(jsonReq('http://x', 'POST', { fileName: '../../evil name.stl', bytes: 1000 }, auth()) as any);
    expect(r.status).toBe(201);
    const j = await r.json();
    expect(j.upload.method).toBe('PUT');
    const row = db.tables.print_uploads[0];
    expect(row.path.startsWith(`${U1}/${j.id}/`)).toBe(true);
    expect(row.path).not.toContain('..');
  });
  it('measure rejects a bad file and removes it from the list of measurable ones', async () => {
    const id = '33333333-3333-4333-8333-333333333333';
    db.seed('print_uploads', [{ id, user_id: U1, kind: 'model', status: 'pending', path: `${U1}/${id}/a.stl`, bytes: 500, file_name: 'a.stl' }]);
    db.files[`3d-models/${U1}/${id}/a.stl`] = new Uint8Array(500).fill(9);
    const { POST } = await import('@/app/api/3d/uploads/[id]/measure/route');
    const r = await POST(jsonReq('http://x', 'POST', {}, auth()) as any, { params: { id } });
    expect(r.status).toBe(422);
    expect(db.tables.print_uploads[0].status).toBe('rejected');
  });
});

describe('Stripe webhook', () => {
  const event = (over: any = {}, type = 'checkout.session.completed') => ({ type, data: { object: { id: 'cs_1', payment_status: 'paid', currency: 'thb', amount_total: 40000, metadata: { type: 'wallet_topup', userId: U1, packId: 'pack_150', tokens: '999999' }, ...over } } });
  const call = async (ev: any) => {
    const { CREDIT_PACKS } = jest.requireActual('@/lib/creditPacks');
    void CREDIT_PACKS;
    stripeMock.webhooks.constructEvent.mockReturnValue(ev);
    db.rpcHandlers.credit_topup = () => ({ credited: true, balance: 150 });
    const { POST } = await import('@/app/api/webhooks/stripe/route');
    return POST(new Request('http://x', { method: 'POST', headers: { 'stripe-signature': 's' }, body: '{}' }) as any);
  };
  it('credits the pack\'s own tokens, never the number in the metadata', async () => {
    const r = await call(event());
    expect(r.status).toBe(200);
    expect(db.rpcCalls[0]).toMatchObject({ fn: 'credit_topup', args: { p_user: U1, p_session: 'cs_1', p_tokens: 150 } });
  });
  it('does nothing for unpaid sessions, wrong amounts, unknown packs and other events', async () => {
    await call(event({ payment_status: 'unpaid' }));
    await call(event({ amount_total: 100 }));
    await call(event({ metadata: { userId: U1, packId: 'pack_1000000' } }));
    await call(event({ metadata: { userId: 'not-a-uuid', packId: 'pack_150' } }));
    await call(event({}, 'payment_intent.created'));
    expect(db.rpcCalls).toHaveLength(0);
  });
  it('a bad signature is 400, and a failed credit is 500 so Stripe retries', async () => {
    stripeMock.webhooks.constructEvent.mockImplementation(() => { throw new Error('bad sig'); });
    const { POST } = await import('@/app/api/webhooks/stripe/route');
    expect((await POST(new Request('http://x', { method: 'POST', headers: { 'stripe-signature': 's' }, body: '{}' }) as any)).status).toBe(400);
    stripeMock.webhooks.constructEvent.mockReturnValue(event());
    db.rpcHandlers.credit_topup = () => { throw new Error('x'); };
    db.rpc = async () => ({ data: null, error: { message: 'down' } }) as any;
    jest.resetModules();
    const m = await import('@/app/api/webhooks/stripe/route');
    expect((await m.POST(new Request('http://x', { method: 'POST', headers: { 'stripe-signature': 's' }, body: '{}' }) as any)).status).toBe(500);
  });
});

describe('checkout return path', () => {
  it('only allows studio paths of the same language', async () => {
    const { safeReturnPath } = await import('@/lib/validate');
    expect(safeReturnPath('/en/3d-studio/print?draft=1', 'en')).toBe('/en/3d-studio/print?draft=1');
    for (const evil of ['https://evil.com', '//evil.com', '/en/admin', '/th/3d-studio/print', '/en/3d-studio/../admin', '/en/3d-studio/x?a=<script>']) {
      expect(safeReturnPath(evil, 'en')).toBe('/en/3d-studio/wallet');
    }
  });
});

describe('meshy daily limit', () => {
  it('allows 5 a day, then 429, and lists no cost to the owner for the 6th', async () => {
    const { POST } = await import('@/app/api/3d/meshy/generate/route');
    const meshy = await import('@/lib/meshyClient');
    for (let i = 0; i < 5; i++) expect((await POST(jsonReq('http://x', 'POST', { prompt: 'a small dragon' }, auth()) as any)).status).toBe(200);
    const r = await POST(jsonReq('http://x', 'POST', { prompt: 'a small dragon' }, auth()) as any);
    expect(r.status).toBe(429);
    expect(meshy.textTo3D).toHaveBeenCalledTimes(5);
    expect(db.tables.meshy_jobs).toHaveLength(5);
  });
});

describe('owner API (Mac app key)', () => {
  const KEY = 'tcs_' + 'A'.repeat(43);
  const hash = createHash('sha256').update(KEY).digest('hex');
  const studio = (extra: Record<string, string> = {}) => ({ authorization: `Bearer ${KEY}`, ...extra });
  beforeEach(() => { db.seed('studio_keys', [{ id: 'k1', name: 'Mac', key_hash: hash, last_used_at: null, revoked_at: null }]); });

  it('401 without a key, with a wrong key, with a revoked key, and with a customer token', async () => {
    const { GET } = await import('@/app/api/studio/me/route');
    expect((await GET(jsonReq('http://x', 'GET') as any)).status).toBe(401);
    expect((await GET(jsonReq('http://x', 'GET', undefined, { authorization: 'Bearer tcs_wrong' }) as any)).status).toBe(401);
    expect((await GET(jsonReq('http://x', 'GET', undefined, auth()) as any)).status).toBe(401);
    db.tables.studio_keys[0].revoked_at = '2026-12-12';
    expect((await GET(jsonReq('http://x', 'GET', undefined, studio()) as any)).status).toBe(401);
  });
  it('me shows counts and notes last use', async () => {
    db.seed('print_orders', [{ id: 'a', status: 'pending', kind: 'upload' }, { id: 'b', status: 'shipped', kind: 'upload' }]);
    db.seed('print_requests', [{ id: 'r', status: 'new' }]);
    const { GET } = await import('@/app/api/studio/me/route');
    const r = await GET(jsonReq('http://x', 'GET', undefined, studio()) as any);
    expect(await r.json()).toMatchObject({ keyName: 'Mac', counts: { newOrders: 1, newRequests: 1 } });
    expect(db.tables.studio_keys[0].last_used_at).toBeTruthy();
  });
  it('order detail gives a signed file link; PATCH enforces the flow', async () => {
    const id = '44444444-4444-4444-8444-444444444444';
    db.seed('print_orders', [{ id, status: 'pending', kind: 'upload', file_path: `${U1}/u/a.stl`, stats: STATS, model_name: 'a', created_at: 'x' }]);
    const o = await import('@/app/api/studio/orders/[id]/route');
    const d = await (await o.GET(jsonReq('http://x', 'GET', undefined, studio()) as any, { params: { id } })).json();
    expect(d.file.url).toContain('files.test');
    expect(d.file.fileName).toBe('cube.stl');
    const patch = (body: any) => o.PATCH(jsonReq('http://x', 'PATCH', body, studio()) as any, { params: { id } });
    expect((await patch({ status: 'printing' })).status).toBe(200);
    expect((await patch({ status: 'accepted' })).status).toBe(409);
    expect((await patch({ status: 'bogus' })).status).toBe(400);
    expect((await patch({ trackingNumber: 'TH123' })).status).toBe(200);
    db.rpcHandlers.cancel_print_order = () => ({ ok: true, refunded: true, order: { ...db.tables.print_orders[0], status: 'cancelled' } });
    const c = await patch({ status: 'cancelled' });
    expect((await c.json()).order.status).toBe('cancelled');
    expect(db.rpcCalls.filter((x) => x.fn === 'cancel_print_order')).toHaveLength(1);
  });
  it('proof: path must be inside studio/, price is measured or fixed', async () => {
    const id = '55555555-5555-4555-8555-555555555555';
    db.seed('print_requests', [{ id, user_id: U1, status: 'new', title: 'T', brief: 'B' }]);
    const { POST } = await import('@/app/api/studio/requests/[id]/proof/route');
    const base = { message: 'Here you go', modelPath: 'studio/models/a.stl', imagePath: 'pics/a.jpg', material: 'pla', color: 'coral', infillPercent: 20, priceThb: null };
    for (const bad of [{ modelPath: 'other/a.stl' }, { modelPath: 'studio/../x.stl' }, { modelPath: '/studio/a.stl' }, { material: 'gold' }]) {
      expect((await POST(jsonReq('http://x', 'POST', { ...base, ...bad }, studio()) as any, { params: { id } })).status).toBe(400);
    }
    expect((await POST(jsonReq('http://x', 'POST', base, studio()) as any, { params: { id } })).status).toBe(422); // no file yet
    // fixed price with an unmeasurable file is fine
    db.files['3d-models/studio/models/a.stl'] = new Uint8Array(300).fill(1);
    const ok = await POST(jsonReq('http://x', 'POST', { ...base, priceThb: 300 }, studio()) as any, { params: { id } });
    expect(ok.status).toBe(200);
    const j = await ok.json();
    expect(j.request.status).toBe('proof_sent');
    expect(j.request.proof).toMatchObject({ priceThb: 300, totalThb: 350 });
    expect(JSON.stringify(j)).not.toContain('studio/models');
  });
  it('product with automatic price needs a measurable STL; public list never leaks the model path', async () => {
    const { POST } = await import('@/app/api/studio/products/route');
    const body = { nameEn: 'Slab stand', nameTh: 'ที่ตั้งสลาบ', descriptionEn: '', descriptionTh: '', modelPath: 'studio/models/b.stl', imagePaths: ['pics/b.jpg'], materials: ['pla', 'petg'], colors: ['coral'], priceMode: 'auto', active: true };
    expect((await POST(jsonReq('http://x', 'POST', body, studio()) as any)).status).toBe(422);
    // a real 20 mm cube STL
    const tris = 12, buf = new Uint8Array(84 + 50 * tris); const dv = new DataView(buf.buffer); dv.setUint32(80, tris, true);
    const q = (a: number[], b: number[], c: number[], d: number[]) => [[a, b, c], [a, c, d]];
    const p = (x: number, y: number, z: number) => [x * 20, y * 20, z * 20];
    const all = [...q(p(0,0,0), p(0,1,0), p(1,1,0), p(1,0,0)), ...q(p(0,0,1), p(1,0,1), p(1,1,1), p(0,1,1)), ...q(p(0,0,0), p(1,0,0), p(1,0,1), p(0,0,1)), ...q(p(0,1,0), p(0,1,1), p(1,1,1), p(1,1,0)), ...q(p(0,0,0), p(0,0,1), p(0,1,1), p(0,1,0)), ...q(p(1,0,0), p(1,1,0), p(1,1,1), p(1,0,1))];
    all.forEach((t, i) => t.flat().forEach((v, k) => dv.setFloat32(84 + i * 50 + 12 + k * 4, v, true)));
    db.files['3d-models/studio/models/b.stl'] = buf;
    const r = await POST(jsonReq('http://x', 'POST', body, studio()) as any);
    expect(r.status).toBe(201);
    const pub = await import('@/app/api/3d/products/route');
    const list = await (await pub.GET()).json();
    expect(list.products).toHaveLength(1);
    expect(JSON.stringify(list)).not.toMatch(/model_path|modelPath|studio\/models/);
    expect(list.products[0].quotes.pla.totalThb).toBeGreaterThanOrEqual(99);
    expect(list.products[0].images[0]).toContain('/public/3d-products/pics/b.jpg');
  });
  it('studio upload paths are generated inside studio/ and pics/', async () => {
    const { POST } = await import('@/app/api/studio/uploads/route');
    const m = await (await POST(jsonReq('http://x', 'POST', { kind: 'model', contentType: 'model/stl', bytes: 1000 }, studio()) as any)).json();
    expect(m.path).toMatch(/^studio\/models\/[0-9a-f-]{36}\.stl$/);
    const i = await (await POST(jsonReq('http://x', 'POST', { kind: 'image', contentType: 'image/png', bytes: 1000 }, studio()) as any)).json();
    expect(i.path).toMatch(/^pics\/[0-9a-f-]{36}\.png$/);
    expect((await POST(jsonReq('http://x', 'POST', { kind: 'image', contentType: 'text/html', bytes: 10 }, studio()) as any)).status).toBe(400);
  });
});

describe('studio keys', () => {
  it('generates tcs_ + 32 random bytes base64url and stores only the sha-256', async () => {
    const k = await import('@/lib/studioKeys');
    const a = k.generateKey(), b = k.generateKey();
    expect(a.key).toMatch(/^tcs_[A-Za-z0-9_-]{43}$/);
    expect(a.key).not.toBe(b.key);
    expect(a.hash).toBe(createHash('sha256').update(a.key).digest('hex'));
    expect(k.safeEqualHex(a.hash, a.hash)).toBe(true);
    expect(k.safeEqualHex(a.hash, b.hash)).toBe(false);
  });
  it('admin can create (key shown once) and revoke; customers cannot', async () => {
    const keys = await import('@/app/api/admin/3d/keys/route');
    expect((await keys.POST(jsonReq('http://x', 'POST', { name: 'Mac' }, auth()) as any)).status).toBe(403);
    const r = await keys.POST(jsonReq('http://x', 'POST', { name: 'Studio Mac' }, { authorization: 'Bearer admin-token' }) as any);
    expect(r.status).toBe(201);
    const j = await r.json();
    expect(j.key).toMatch(/^tcs_/);
    expect(JSON.stringify(db.tables.studio_keys)).not.toContain(j.key);
    const list = await (await keys.GET(jsonReq('http://x', 'GET', undefined, { authorization: 'Bearer admin-token' }) as any)).json();
    expect(JSON.stringify(list)).not.toContain(j.key);
    expect(JSON.stringify(list)).not.toContain('key_hash');
    const del = await import('@/app/api/admin/3d/keys/[id]/route');
    const id = db.tables.studio_keys[0].id;
    expect((await del.DELETE(jsonReq('http://x', 'DELETE', undefined, { authorization: 'Bearer admin-token' }) as any, { params: { id } })).status).toBe(200);
    expect(db.tables.studio_keys[0].revoked_at).toBeTruthy();
  });
});
