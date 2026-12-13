#!/usr/bin/env node
// Dev mock of the owner API (Authorization: Bearer tcs_...). In memory, no Supabase, no network.
//   node scripts/dev-mock-api/server.mjs            -> http://localhost:4010
// A sample key is printed at start. Data resets every time the server restarts.
import http from 'node:http';
import { randomBytes, randomUUID, createHash, timingSafeEqual } from 'node:crypto';

const PORT = Number(process.env.PORT || 4010);
const BASE = `http://localhost:${PORT}`;
const SAMPLE_KEY = process.env.MOCK_KEY || 'tcs_' + randomBytes(32).toString('base64url');
const keyHash = createHash('sha256').update(SAMPLE_KEY).digest();

// ---- same numbers as lib/printQuote.ts ----
const P = { thbPerToken: 2.43, setupThb: 30, machineThbPerHour: 15, shippingThb: 50, minOrderThb: 99, maxSizeMm: 250, minSizeMm: 5,
  materials: { pla: { density: 1.24, thbPerGram: 1.5, gramsPerHour: 28 }, petg: { density: 1.27, thbPerGram: 1.8, gramsPerHour: 22 }, tpu: { density: 1.21, thbPerGram: 3.0, gramsPerHour: 10 } } };
const r1 = (n) => Math.round(n * 10) / 10;
function quote({ volumeMm3, areaMm2, material, infillPercent, quantity }) {
  const m = P.materials[material]; const infill = Math.min(100, Math.max(5, infillPercent)) / 100;
  const shell = Math.min(volumeMm3, areaMm2 * 0.9); const plastic = shell + (volumeMm3 - shell) * infill;
  const gramsEach = Math.max(1, r1((plastic / 1000) * m.density)); const hoursEach = Math.max(0.2, r1(gramsEach / m.gramsPerHour + 0.25));
  const grams = r1(gramsEach * quantity), hours = r1(hoursEach * quantity);
  const printThb = Math.max(P.minOrderThb - P.shippingThb, Math.ceil(P.setupThb + grams * m.thbPerGram + hours * P.machineThbPerHour));
  const totalThb = printThb + P.shippingThb;
  return { version: 1, gramsEach, hoursEach, grams, hours, printThb, shippingThb: P.shippingThb, totalThb, tokens: Math.ceil(totalThb / P.thbPerToken) };
}

// ---- sample files: binary STL cube ----
function cubeStl(s) {
  const v = (a, b, c) => [a * s, b * s, c * s];
  const quads = [[v(0,0,0), v(0,1,0), v(1,1,0), v(1,0,0)], [v(0,0,1), v(1,0,1), v(1,1,1), v(0,1,1)], [v(0,0,0), v(1,0,0), v(1,0,1), v(0,0,1)],
    [v(0,1,0), v(0,1,1), v(1,1,1), v(1,1,0)], [v(0,0,0), v(0,0,1), v(0,1,1), v(0,1,0)], [v(1,0,0), v(1,1,0), v(1,1,1), v(1,0,1)]];
  const tris = quads.flatMap(([a, b, c, d]) => [[a, b, c], [a, c, d]]);
  const buf = Buffer.alloc(84 + tris.length * 50); buf.writeUInt32LE(tris.length, 80);
  tris.forEach((t, i) => t.flat().forEach((x, k) => buf.writeFloatLE(x, 84 + i * 50 + 12 + k * 4)));
  return buf;
}
const files = new Map(); // path -> Buffer
files.set('studio/models/sample-bracket.stl', cubeStl(30));
files.set('studio/models/sample-dragon.stl', cubeStl(60));
const svg = (c) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300"><rect width="400" height="300" fill="${c}"/></svg>`);

const now = Date.now(); const iso = (msAgo) => new Date(now - msAgo).toISOString();
const stat = (s) => ({ volumeMm3: s ** 3, areaMm2: 6 * s * s, sizeMm: [s, s, s], triangles: 12, bytes: 684, fileName: `cube-${s}.stl` });
function mkOrder(o) {
  const stats = stat(o.size); const q = quote({ ...stats, material: o.material, infillPercent: o.infillPercent, quantity: o.quantity });
  return { id: randomUUID(), kind: 'upload', status: 'pending', name: o.name, material: o.material, color: o.color, infillPercent: o.infillPercent, quantity: o.quantity,
    stats, quote: q, imageUrl: null, contact: o.contact, address: o.address, note: o.note, adminNote: '', trackingNumber: null,
    createdAt: iso(o.age), updatedAt: iso(o.age), _file: o.file, _cost: q.tokens };
}
const orders = [
  mkOrder({ name: 'bracket.stl', size: 30, material: 'pla', color: 'coral', infillPercent: 20, quantity: 2, age: 3 * 3600e3, file: 'studio/models/sample-bracket.stl',
    contact: { name: 'Nok Sample', phone: '0812345678', email: 'nok@example.com' },
    address: { line1: '99/9 Sample Road', line2: '', district: 'Huai Khwang', province: 'Bangkok', postcode: '10310' }, note: 'Sample order: please print flat side down.' }),
  mkOrder({ name: 'Dragon stand', size: 60, material: 'petg', color: 'black', infillPercent: 40, quantity: 1, age: 26 * 3600e3, file: 'studio/models/sample-dragon.stl',
    contact: { name: 'Pim Sample', phone: '0898765432', email: 'pim@example.com' },
    address: { line1: '12 Soi Sample', line2: 'Building B', district: 'Mueang', province: 'Chiang Mai', postcode: '50000' }, note: '' }),
];
const requests = [{
  id: randomUUID(), status: 'new', title: 'Name plate for my desk', brief: 'A small desk name plate that says "Mali" in Thai and English, about 15 cm wide. Black with white letters if possible.',
  sizeMm: 150, budgetThb: 500, contact: { name: 'Mali Sample', phone: '0811112222', email: 'mali@example.com' }, proof: null, orderId: null, createdAt: iso(5 * 3600e3), updatedAt: iso(5 * 3600e3),
  _images: ['pics/sample-ref-1.svg'],
}];
files.set('pics/sample-ref-1.svg', svg('#d9d4c8'));
const products = [];
const refunded = new Set();

// ---- http helpers ----
const send = (res, status, body, headers = {}) => { res.writeHead(status, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', ...headers }); res.end(JSON.stringify(body)); };
const err = (res, status, code, error) => send(res, status, { error, code });
const strip = (o) => Object.fromEntries(Object.entries(o).filter(([k]) => !k.startsWith('_')));
async function body(req) { const chunks = []; for await (const c of req) chunks.push(c); return Buffer.concat(chunks); }
const FLOW = ['pending', 'accepted', 'printing', 'packed', 'shipped', 'delivered'];

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, BASE); const p = url.pathname; const m = req.method;
  if (m === 'OPTIONS') return send(res, 204, {}, { 'Access-Control-Allow-Headers': 'authorization, content-type', 'Access-Control-Allow-Methods': 'GET,POST,PATCH,PUT,OPTIONS' });
  // file storage stand-in (signed links in the real site)
  if (p.startsWith('/mock-storage/')) {
    const path = decodeURIComponent(p.slice('/mock-storage/'.length));
    if (m === 'PUT') { files.set(path, await body(req)); return send(res, 200, { ok: true }); }
    const f = files.get(path); if (!f) return err(res, 404, 'NOT_FOUND', 'No such file.');
    res.writeHead(200, { 'Content-Type': path.endsWith('.svg') ? 'image/svg+xml' : 'application/octet-stream', 'Access-Control-Allow-Origin': '*' }); return res.end(f);
  }
  // auth
  const h = req.headers.authorization || ''; const tok = /^Bearer (\S+)$/.exec(h)?.[1];
  const given = tok ? createHash('sha256').update(tok).digest() : null;
  if (!given || !timingSafeEqual(given, keyHash)) return err(res, 401, 'UNAUTHORIZED', 'Key missing, wrong or revoked.');
  try {
    let g;
    if (p === '/api/studio/me' && m === 'GET') return send(res, 200, { shop: 'TechCraft Lab (mock)', keyName: 'Mock key', counts: { newOrders: orders.filter(o => o.status === 'pending').length, newRequests: requests.filter(r => r.status === 'new').length } });
    if (p === '/api/studio/orders' && m === 'GET') {
      const st = url.searchParams.get('status'), since = url.searchParams.get('since');
      let list = orders; if (st) list = list.filter(o => o.status === st); if (since) list = list.filter(o => o.updatedAt >= new Date(since).toISOString());
      return send(res, 200, { orders: list.map(strip) });
    }
    if ((g = /^\/api\/studio\/orders\/([^/]+)$/.exec(p))) {
      const o = orders.find(x => x.id === g[1]); if (!o) return err(res, 404, 'NOT_FOUND', 'Order not found.');
      if (m === 'GET') return send(res, 200, { order: strip(o), file: o._file ? { url: `${BASE}/mock-storage/${o._file}`, fileName: o.stats?.fileName ?? 'model.stl', bytes: files.get(o._file)?.length ?? null } : null });
      if (m === 'PATCH') {
        const b = JSON.parse((await body(req)).toString() || '{}');
        if (b.status !== undefined && b.status !== o.status) {
          if (b.status === 'cancelled') { if (['shipped', 'delivered', 'cancelled'].includes(o.status)) return err(res, 409, 'BAD_TRANSITION', `An order that is ${o.status} cannot be cancelled.`); if (!refunded.has(o.id)) refunded.add(o.id); }
          else if (!(FLOW.indexOf(o.status) >= 0 && FLOW.indexOf(b.status) > FLOW.indexOf(o.status))) return err(res, 409, 'BAD_TRANSITION', `An order that is ${o.status} cannot become ${b.status}.`);
          o.status = b.status;
        }
        if (typeof b.trackingNumber === 'string') o.trackingNumber = b.trackingNumber || null;
        if (typeof b.adminNote === 'string') o.adminNote = b.adminNote;
        o.updatedAt = new Date().toISOString(); return send(res, 200, { order: strip(o) });
      }
    }
    if (p === '/api/studio/requests' && m === 'GET') return send(res, 200, { requests: requests.map(strip) });
    if ((g = /^\/api\/studio\/requests\/([^/]+)$/.exec(p)) && m === 'GET') {
      const r = requests.find(x => x.id === g[1]); if (!r) return err(res, 404, 'NOT_FOUND', 'Request not found.');
      return send(res, 200, { request: strip(r), images: r._images.map(i => `${BASE}/mock-storage/${i}`) });
    }
    if ((g = /^\/api\/studio\/requests\/([^/]+)\/proof$/.exec(p)) && m === 'POST') {
      const r = requests.find(x => x.id === g[1]); if (!r) return err(res, 404, 'NOT_FOUND', 'Request not found.');
      if (!['new', 'proof_sent'].includes(r.status)) return err(res, 409, 'BAD_STATE', `This request is already ${r.status}.`);
      const b = JSON.parse((await body(req)).toString() || '{}');
      if (!/^studio\//.test(b.modelPath || '') || (b.modelPath || '').includes('..')) return err(res, 400, 'BAD_INPUT', 'modelPath: must be inside studio/');
      if (!P.materials[b.material]) return err(res, 400, 'BAD_INPUT', 'material: must be pla, petg or tpu');
      const s = 30; const q = quote({ ...stat(s), material: b.material, infillPercent: b.infillPercent || 20, quantity: 1 });
      if (b.priceThb) { q.printThb = b.priceThb; q.totalThb = b.priceThb + P.shippingThb; q.tokens = Math.ceil(q.totalThb / P.thbPerToken); }
      r.status = 'proof_sent'; r.updatedAt = new Date().toISOString();
      r.proof = { message: b.message, imageUrl: `${BASE}/mock-storage/${b.imagePath}`, material: b.material, color: b.color, infillPercent: b.infillPercent || 20, priceThb: q.printThb, shippingThb: q.shippingThb, totalThb: q.totalThb, tokens: q.tokens, grams: q.grams, hours: q.hours, sentAt: r.updatedAt };
      return send(res, 200, { request: strip(r) });
    }
    if (p === '/api/studio/uploads' && m === 'POST') {
      const b = JSON.parse((await body(req)).toString() || '{}');
      if (!['model', 'image'].includes(b.kind)) return err(res, 400, 'BAD_INPUT', 'kind: must be model or image');
      const ext = b.kind === 'model' ? 'stl' : (String(b.contentType).includes('png') ? 'png' : 'jpg');
      const path = b.kind === 'model' ? `studio/models/${randomUUID()}.${ext}` : `pics/${randomUUID()}.${ext}`;
      return send(res, 201, { path, upload: { url: `${BASE}/mock-storage/${path}`, method: 'PUT', headers: { 'Content-Type': b.contentType } } });
    }
    if (p === '/api/studio/products' && m === 'GET') return send(res, 200, { products });
    if (p === '/api/studio/products' && m === 'POST') {
      const b = JSON.parse((await body(req)).toString() || '{}');
      if (!b.nameEn || !b.nameTh || !/^studio\//.test(b.modelPath || '')) return err(res, 400, 'BAD_INPUT', 'nameEn, nameTh and a modelPath inside studio/ are required');
      const prod = { id: randomUUID(), ...b, active: !!b.active, images: (b.imagePaths || []).map(x => `${BASE}/mock-storage/${x}`), createdAt: new Date().toISOString() };
      products.push(prod); return send(res, 201, { product: prod });
    }
    if ((g = /^\/api\/studio\/products\/([^/]+)$/.exec(p))) {
      const prod = products.find(x => x.id === g[1]); if (!prod) return err(res, 404, 'NOT_FOUND', 'Product not found.');
      if (m === 'GET') return send(res, 200, { product: prod });
      if (m === 'PATCH') { Object.assign(prod, JSON.parse((await body(req)).toString() || '{}')); return send(res, 200, { product: prod }); }
    }
    return err(res, 404, 'NOT_FOUND', 'Unknown route in the mock.');
  } catch (e) { return err(res, 400, 'BAD_JSON', 'Could not read the request.'); }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`TechCraft owner API mock (in memory) on ${BASE}`);
  console.log(`Sample key: ${SAMPLE_KEY}`);
  console.log('Paste it in the Mac app (Connect > Advanced > address http://localhost:' + PORT + ').');
});
