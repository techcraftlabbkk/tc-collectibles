/** @jest-environment node */
/**
 * Runs the REAL migrations in PGlite (Postgres in WASM), with small stand-ins for the
 * Supabase auth and storage schemas and the anon / authenticated / service_role roles.
 */
import fs from 'fs';
import path from 'path';
import { PGlite } from '@electric-sql/pglite';

const root = path.join(__dirname, '..', '..');
const read = (f: string) => fs.readFileSync(path.join(root, f), 'utf8');
const BASE = ['__tests__/db/standin.sql', 'supabase/migrations/20260529_3d_printing_system.sql', 'supabase/migrations/20260614_catalogue_models.sql'];
const NEW = 'supabase/migrations/20261212_print_studio.sql';

const U1 = '11111111-1111-1111-1111-111111111111';
const U2 = '22222222-2222-2222-2222-222222222222';

async function fresh(withNew = true) {
  const db = new PGlite();
  for (const f of BASE) await db.exec(read(f));
  await db.exec(`insert into auth.users (id, email) values ('${U1}','a@example.com'), ('${U2}','b@example.com')`);
  if (withNew) await db.exec(read(NEW));
  return db;
}

async function as(db: PGlite, role: 'anon' | 'authenticated' | 'service_role', uid?: string) {
  await db.exec('reset role');
  await db.query(`select set_config('request.jwt.claim.sub', $1, false), set_config('request.jwt.claim.role', $2, false)`, [uid ?? '', role]);
  await db.exec(`set role ${role}`);
}
const asOwner = (db: PGlite) => db.exec('reset role');

const orderPayload = (over: Record<string, unknown> = {}) => ({
  kind: 'upload', ref_id: 'u-1', name: 'bracket.stl', file_path: `${U1}/u-1/bracket.stl`,
  material: 'pla', color: 'white', scale_cm: 5, infill_percent: 20, quantity: 1, token_cost: 40,
  stats: { volumeMm3: 1000 }, quote: { grams: 12, hours: 1.2, totalThb: 97, tokens: 40 },
  contact: { name: 'Nok', phone: '0812345678', email: 'a@example.com' },
  address: { line1: '1 Rama IX', district: 'Huai Khwang', province: 'Bangkok', postcode: '10310' },
  note: '', idempotency_key: 'key-0001', ...over,
});

const balance = async (db: PGlite, u = U1) =>
  ((await db.query<{ balance: number }>('select balance from public.user_tokens where user_id = $1', [u])).rows[0]?.balance ?? 0);
const count = async (db: PGlite, sql: string, args: unknown[] = []) =>
  Number((await db.query<{ n: string }>(`select count(*)::int as n from (${sql}) q`, args)).rows[0].n);

describe('print studio migration (PGlite)', () => {
  let db: PGlite;
  beforeAll(async () => { db = await fresh(); }, 60_000);
  afterAll(async () => { await db.close(); });
  beforeEach(async () => { await asOwner(db); });

  const call = (fn: string, ...args: unknown[]) =>
    db.query(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(',')}) as r`, args);

  describe('who may run the money functions', () => {
    const attempts: [string, unknown[]][] = [
      ['increment_user_tokens', [U1, 1000]],
      ['deduct_user_tokens', [U1, 1]],
      ['credit_topup', [U1, 'cs_x', 1000, 'x']],
      ['create_print_order', [U1, JSON.stringify(orderPayload())]],
      ['cancel_print_order', [U1, null]],
    ];
    it.each(['anon', 'authenticated'] as const)('%s cannot call any of them', async (role) => {
      for (const [fn, args] of attempts) {
        await as(db, role, role === 'authenticated' ? U1 : undefined);
        const sql = fn === 'create_print_order' ? `select public.${fn}($1::uuid, $2::jsonb)` : fn === 'cancel_print_order' ? `select public.${fn}($1::uuid, $2::text)` : `select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(',')})`;
        await expect(db.query(sql, args)).rejects.toThrow(/permission denied/i);
        await asOwner(db);
      }
      expect(await balance(db)).toBe(0);
    });
    it('service_role can', async () => {
      await as(db, 'service_role');
      await expect(call('increment_user_tokens', U2, 5)).resolves.toBeTruthy();
      await asOwner(db);
      expect(await balance(db, U2)).toBe(5);
      await db.exec(`delete from public.user_tokens where user_id = '${U2}'`);
    });
  });

  describe('direct writes by a customer', () => {
    it('cannot insert an order, a meshy job, a ledger line, or change a balance', async () => {
      await as(db, 'authenticated', U1);
      await expect(db.query(
        `insert into public.print_orders (user_id, model_source, token_cost) values ($1, 'upload', 0)`, [U1],
      )).rejects.toThrow(/permission denied|row-level security/i);
      await expect(db.query(
        `insert into public.meshy_jobs (user_id, meshy_task_id, job_type) values ($1, 't', 'text_to_3d')`, [U1],
      )).rejects.toThrow(/permission denied|row-level security/i);
      await expect(db.query(`update public.user_tokens set balance = 99999 where user_id = $1`, [U1])).rejects.toThrow(/permission denied/i);
      await expect(db.query(
        `insert into public.token_ledger (user_id, amount, type) values ($1, 100, 'topup')`, [U1],
      )).rejects.toThrow(/permission denied|row-level security/i);
    });
    it('anon and customers cannot read the new tables at all', async () => {
      for (const t of ['studio_keys', 'print_products', 'print_requests', 'print_uploads']) {
        await as(db, 'anon');
        await expect(db.query(`select * from public.${t}`)).rejects.toThrow(/permission denied/i);
        await as(db, 'authenticated', U1);
        await expect(db.query(`select * from public.${t}`)).rejects.toThrow(/permission denied/i);
      }
    });
  });

  describe('top-up', () => {
    it('adds to the balance and a repeated webhook credits once', async () => {
      await as(db, 'service_role');
      await call('increment_user_tokens', U1, 10);
      const a = (await call('credit_topup', U1, 'cs_test_1', 50, null)).rows[0] as any;
      const b = (await call('credit_topup', U1, 'cs_test_1', 50, null)).rows[0] as any;
      expect(a.r).toEqual({ credited: true, balance: 60 });
      expect(b.r).toEqual({ credited: false, balance: 60 });
      await asOwner(db);
      expect(await balance(db)).toBe(60);
      expect(await count(db, `select 1 from public.token_ledger where stripe_session_id = 'cs_test_1'`)).toBe(1);
    });
    it('two different sessions both count', async () => {
      await as(db, 'service_role');
      await call('credit_topup', U1, 'cs_test_2', 150, null);
      await asOwner(db);
      expect(await balance(db)).toBe(210);
    });
  });

  describe('orders', () => {
    beforeAll(async () => { await asOwner(db); await db.exec(`update public.user_tokens set balance = 100 where user_id = '${U1}'`); });

    it('an order without enough credits changes nothing', async () => {
      await as(db, 'service_role');
      const before = await (async () => { await asOwner(db); return { b: await balance(db), o: await count(db, 'select 1 from public.print_orders'), l: await count(db, 'select 1 from public.token_ledger') }; })();
      await as(db, 'service_role');
      const r = (await call('create_print_order', U1, JSON.stringify(orderPayload({ token_cost: 5000, idempotency_key: 'poor-1' })))).rows[0] as any;
      expect(r.r).toMatchObject({ ok: false, code: 'INSUFFICIENT_TOKENS', needed: 5000 });
      await asOwner(db);
      expect({ b: await balance(db), o: await count(db, 'select 1 from public.print_orders'), l: await count(db, 'select 1 from public.token_ledger') }).toEqual(before);
    });

    it('two orders with one idempotency key make one order and one deduction', async () => {
      await as(db, 'service_role');
      const a = (await call('create_print_order', U1, JSON.stringify(orderPayload({ idempotency_key: 'dup-key-1' })))).rows[0] as any;
      const b = (await call('create_print_order', U1, JSON.stringify(orderPayload({ idempotency_key: 'dup-key-1' })))).rows[0] as any;
      expect(a.r.ok && !a.r.replayed).toBe(true);
      expect(b.r.ok && b.r.replayed).toBe(true);
      expect(b.r.order.id).toBe(a.r.order.id);
      await asOwner(db);
      expect(await count(db, `select 1 from public.print_orders where idempotency_key = 'dup-key-1'`)).toBe(1);
      expect(await count(db, `select 1 from public.token_ledger where type='deduct' and print_order_id = $1`, [a.r.order.id])).toBe(1);
      expect(await balance(db)).toBe(60); // 100 - 40, charged once
    });

    it('a double cancel refunds once', async () => {
      await as(db, 'service_role');
      const o = (await call('create_print_order', U1, JSON.stringify(orderPayload({ idempotency_key: 'cancel-me-1', token_cost: 30 })))).rows[0] as any;
      await asOwner(db);
      const before = await balance(db);
      await as(db, 'service_role');
      const c1 = (await call('cancel_print_order', o.r.order.id, null)).rows[0] as any;
      const c2 = (await call('cancel_print_order', o.r.order.id, null)).rows[0] as any;
      expect(c1.r).toMatchObject({ ok: true, refunded: true });
      expect(c2.r).toMatchObject({ ok: true, refunded: false });
      await asOwner(db);
      expect(await balance(db)).toBe(before + 30);
      expect(await count(db, `select 1 from public.token_ledger where type='refund' and print_order_id = $1`, [o.r.order.id])).toBe(1);
    });

    it('cannot cancel a shipped order', async () => {
      await as(db, 'service_role');
      const o = (await call('create_print_order', U1, JSON.stringify(orderPayload({ idempotency_key: 'ship-1', token_cost: 10 })))).rows[0] as any;
      await asOwner(db);
      await db.exec(`update public.print_orders set status = 'shipped' where id = '${o.r.order.id}'`);
      await as(db, 'service_role');
      const c = (await call('cancel_print_order', o.r.order.id, null)).rows[0] as any;
      expect(c.r).toMatchObject({ ok: false, code: 'BAD_TRANSITION' });
    });

    it('accepting a request order marks the request accepted, and refuses a changed proof', async () => {
      await asOwner(db);
      const ins = await db.query<{ id: string }>(
        `insert into public.print_requests (user_id, title, brief, status, proof) values ($1,'Dragon','Make a dragon','proof_sent', $2::jsonb) returning id`,
        [U1, JSON.stringify({ sentAt: '2026-12-12T10:00:00Z', priceThb: 300 })]);
      const rid = ins.rows[0].id;
      await as(db, 'service_role');
      const stale = (await call('create_print_order', U1, JSON.stringify(orderPayload({ kind: 'request', ref_id: rid, idempotency_key: 'req-stale', proof_sent_at: '2026-12-12T09:00:00Z' })))).rows[0] as any;
      expect(stale.r).toMatchObject({ ok: false, code: 'BAD_STATE' });
      const ok = (await call('create_print_order', U1, JSON.stringify(orderPayload({ kind: 'request', ref_id: rid, idempotency_key: 'req-ok', proof_sent_at: '2026-12-12T10:00:00Z' })))).rows[0] as any;
      expect(ok.r.ok).toBe(true);
      await asOwner(db);
      const row = (await db.query<{ status: string; order_id: string }>('select status, order_id from public.print_requests where id = $1', [rid])).rows[0];
      expect(row.status).toBe('accepted');
      expect(row.order_id).toBe(ok.r.order.id);
      await as(db, 'service_role');
      const again = (await call('create_print_order', U1, JSON.stringify(orderPayload({ kind: 'request', ref_id: rid, idempotency_key: 'req-other', proof_sent_at: '2026-12-12T10:00:00Z' })))).rows[0] as any;
      expect(again.r).toMatchObject({ ok: false, code: 'BAD_STATE' });
    });

    it('new columns accept petg, tpu and relaxed scale and infill', async () => {
      await as(db, 'service_role');
      const r = (await call('create_print_order', U1, JSON.stringify(orderPayload({ idempotency_key: 'tpu-1', material: 'tpu', infill_percent: 7, scale_cm: 25, token_cost: 5 })))).rows[0] as any;
      expect(r.r.ok).toBe(true);
      expect(r.r.order).toMatchObject({ material: 'tpu', infill_percent: 7, scale_cm: 25, kind: 'upload' });
    });
  });

  describe('storage policies', () => {
    beforeAll(async () => { await asOwner(db); });
    it('a customer can write and read only in their own folder', async () => {
      await as(db, 'authenticated', U1);
      await expect(db.query(`insert into storage.objects (bucket_id, name) values ('3d-models', $1)`, [`${U1}/a/b.stl`])).resolves.toBeTruthy();
      await expect(db.query(`insert into storage.objects (bucket_id, name) values ('3d-models', $1)`, [`${U2}/a/b.stl`])).rejects.toThrow(/row-level security/i);
      await expect(db.query(`insert into storage.objects (bucket_id, name) values ('3d-models', $1)`, [`studio/x.stl`])).rejects.toThrow(/row-level security/i);
      await expect(db.query(`insert into storage.objects (bucket_id, name) values ('3d-products', $1)`, [`${U1}/x.png`])).rejects.toThrow(/row-level security/i);
      await asOwner(db);
      await db.exec(`insert into storage.objects (bucket_id, name) values ('3d-models', '${U2}/theirs.stl'), ('3d-models', 'studio/secret.stl'), ('3d-products', 'pub/pic.jpg')`);
      await as(db, 'authenticated', U1);
      const seen = (await db.query<{ name: string }>(`select name from storage.objects order by name`)).rows.map(r => r.name);
      expect(seen).toContain(`${U1}/a/b.stl`);
      expect(seen).toContain('pub/pic.jpg');
      expect(seen).not.toContain(`${U2}/theirs.stl`);
      expect(seen).not.toContain('studio/secret.stl');
    });
    it('buckets are private and public as intended', async () => {
      const r = (await db.query<{ id: string; public: boolean }>(`select id, public from storage.buckets where id in ('3d-models','3d-products') order by id`)).rows;
      expect(r).toEqual([{ id: '3d-models', public: false }, { id: '3d-products', public: true }]);
    });
  });
});

describe('print studio migration on a database that already has data', () => {
  it('keeps duplicate old ledger rows, adds the unique rules, and can be run twice', async () => {
    const db = await fresh(false);
    await db.exec(`
      update public.user_tokens set balance = 50 where user_id = '${U1}';
      insert into public.print_orders (id, user_id, model_source, token_cost, material, infill_percent, scale_cm)
        values ('aaaaaaaa-0000-0000-0000-000000000001', '${U1}', 'upload', 20, 'pla', 20, 15);
      insert into public.token_ledger (user_id, amount, type, stripe_session_id) values
        ('${U1}', 50, 'topup', 'cs_dup'), ('${U1}', 50, 'topup', 'cs_dup');
      insert into public.token_ledger (user_id, amount, type, print_order_id) values
        ('${U1}', 20, 'refund', 'aaaaaaaa-0000-0000-0000-000000000001'),
        ('${U1}', 20, 'refund', 'aaaaaaaa-0000-0000-0000-000000000001');
    `);
    await db.exec(read(NEW));
    await db.exec(read(NEW));
    expect(await count(db, 'select 1 from public.token_ledger')).toBe(4);
    expect(await count(db, `select 1 from public.token_ledger where stripe_session_id = 'cs_dup'`)).toBe(1);
    expect(await balance(db)).toBe(50);
    expect(await count(db, `select 1 from public.print_orders`)).toBe(1);
    // old order still readable with null new columns
    const o = (await db.query<{ stats: unknown; address: unknown }>('select stats, address from public.print_orders')).rows[0];
    expect(o).toEqual({ stats: null, address: null });
    await db.close();
  }, 60_000);
});

describe('control: the harness really reproduces the hole', () => {
  it('before the migration, anon can mint credits and a customer can insert a free order', async () => {
    const db = await fresh(false);
    await as(db, 'anon');
    await db.query(`select public.increment_user_tokens($1, 999999)`, [U1]);
    await asOwner(db);
    expect(await balance(db)).toBe(999999);
    await as(db, 'authenticated', U1);
    await expect(db.query(`insert into public.print_orders (user_id, model_source, token_cost) values ($1, 'upload', 0)`, [U1])).resolves.toBeTruthy();
    await db.close();
  }, 60_000);
});

describe('a database where 20260614_catalogue_models was never run (the live one)', () => {
  it('migrates twice, then orders and refunds', async () => {
    const db = new PGlite();
    try {
    for (const f of BASE.filter((x) => !x.includes('20260614'))) await db.exec(read(f));
    await db.exec(`insert into auth.users (id, email) values ('${U1}','a@example.com')`);
    await db.exec(read(NEW));
    await db.exec(read(NEW));
    await db.query(`select public.credit_topup($1, 'cs_live', 100, null)`, [U1]);
    const made = (await db.query<{ r: any }>('select public.create_print_order($1::uuid, $2::jsonb) as r', [U1, JSON.stringify(orderPayload())])).rows[0].r;
    expect(made.ok).toBe(true);
    expect(Number(made.order.est_grams)).toBe(12);
    expect(await balance(db)).toBe(60);
    await db.query('select public.cancel_print_order($1::uuid, null)', [made.order.id]);
    expect(await balance(db)).toBe(100);
    } finally { await db.close(); }
  }, 60_000);
});
