// A very small in-memory stand-in for the supabase-js calls the routes make.
export type Row = Record<string, any>;
export class FakeDb {
  tables: Record<string, Row[]> = {};
  rpcCalls: { fn: string; args: any }[] = [];
  rpcHandlers: Record<string, (args: any) => any> = {};
  users: Record<string, { id: string; email: string }> = {};
  files: Record<string, Uint8Array> = {};
  signed: string[] = [];

  seed(table: string, rows: Row[]) { this.tables[table] = [...(this.tables[table] ?? []), ...rows]; return this; }
  from(table: string) { return new Q(this, table); }
  rpc(fn: string, args: any) {
    this.rpcCalls.push({ fn, args });
    const h = this.rpcHandlers[fn];
    return Promise.resolve(h ? { data: h(args), error: null } : { data: null, error: { message: `no handler ${fn}` } });
  }
  storage = {
    from: (bucket: string) => ({
      createSignedUrl: async (path: string) => { this.signed.push(`${bucket}/${path}`); return { data: { signedUrl: `https://files.test/${bucket}/${path}?t=1` }, error: null }; },
      createSignedUploadUrl: async (path: string) => ({ data: { signedUrl: `https://files.test/upload/${bucket}/${path}?token=x`, token: 'x', path }, error: null }),
      getPublicUrl: (path: string) => ({ data: { publicUrl: `https://files.test/public/${bucket}/${path}` } }),
      download: async (path: string) => {
        const f = this.files[`${bucket}/${path}`];
        return f ? { data: { arrayBuffer: async () => f.buffer.slice(f.byteOffset, f.byteOffset + f.byteLength) }, error: null } : { data: null, error: { message: 'not found' } };
      },
      remove: async () => ({ data: [], error: null }),
    }),
  };
  auth = { getUser: async (token: string) => { const u = this.users[token]; return u ? { data: { user: u }, error: null } : { data: { user: null }, error: { message: 'bad' } }; } };
}

class Q {
  private op: 'select' | 'insert' | 'update' | 'delete' = 'select';
  private filters: ((r: Row) => boolean)[] = [];
  private patch: Row = {}; private rows: Row[] = [];
  private lim = Infinity; private head = false; private wantCount = false; private ord: [string, boolean] | null = null;
  private returning = false; private cols: string[] | null = null;
  constructor(private db: FakeDb, private t: string) {}
  select(cols?: string, o?: { count?: string; head?: boolean }) { if (cols && cols !== '*' && !cols.includes('(')) this.cols = cols.split(',').map((c) => c.trim()); if (this.op === 'select') { this.head = !!o?.head; this.wantCount = !!o?.count; } else this.returning = true; return this; }
  insert(v: Row | Row[]) { this.op = 'insert'; this.rows = Array.isArray(v) ? v : [v]; return this; }
  update(v: Row) { this.op = 'update'; this.patch = v; return this; }
  delete() { this.op = 'delete'; return this; }
  upsert(v: Row) { this.op = 'insert'; this.rows = [v]; return this; }
  eq(c: string, v: any) { this.filters.push((r) => r[c] === v); return this; }
  is(c: string, v: any) { this.filters.push((r) => (v === null ? r[c] == null : r[c] === v)); return this; }
  not(c: string, _op: string, v: any) { this.filters.push((r) => (v === null ? r[c] != null : r[c] !== v)); return this; }
  in(c: string, v: any[]) { this.filters.push((r) => v.includes(r[c])); return this; }
  gte(c: string, v: any) { this.filters.push((r) => r[c] >= v); return this; }
  order(c: string, o?: { ascending?: boolean }) { this.ord = [c, o?.ascending !== false]; return this; }
  limit(n: number) { this.lim = n; return this; }
  single() { return this.run(true, true); }
  maybeSingle() { return this.run(true, false); }
  then(res: any, rej: any) { return this.run(false, false).then(res, rej); }
  private async run(one: boolean, strict: boolean): Promise<any> {
    const tbl = (this.db.tables[this.t] ??= []);
    const match = () => tbl.filter((r) => this.filters.every((f) => f(r)));
    if (this.op === 'insert') {
      const made = this.rows.map((r) => ({ id: crypto.randomUUID(), created_at: new Date().toISOString(), ...r }));
      tbl.push(...made);
      return one ? { data: made[0], error: null } : { data: this.returning ? made : null, error: null };
    }
    if (this.op === 'update') { const m = match(); m.forEach((r) => Object.assign(r, this.patch)); return one ? { data: m[0] ?? null, error: null } : { data: this.returning ? m : null, error: null }; }
    if (this.op === 'delete') { const m = match(); this.db.tables[this.t] = tbl.filter((r) => !m.includes(r)); return { data: null, error: null }; }
    let m = match();
    if (this.ord) { const [c, asc] = this.ord; m = [...m].sort((a, b) => (a[c] > b[c] ? 1 : -1) * (asc ? 1 : -1)); }
    m = m.slice(0, this.lim);
    if (this.cols) m = m.map((r) => Object.fromEntries(this.cols!.map((c) => [c, r[c]])));
    if (this.head) return { data: null, count: match().length, error: null };
    if (one) return m[0] || !strict ? { data: m[0] ?? null, error: null } : { data: null, error: { message: 'no rows' } };
    return { data: m, count: this.wantCount ? match().length : undefined, error: null };
  }
}

export const jsonReq = (url: string, method: string, body?: unknown, headers: Record<string, string> = {}) =>
  new Request(url, { method, headers: { 'content-type': 'application/json', ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
