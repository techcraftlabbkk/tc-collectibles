'use client';
import '@/app/studio.css';
import { useCallback, useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { supabase } from '@/lib/supabase';
import { apiFetch } from '@/lib/apiFetch';

const ADMIN_EMAIL = 'techcraftlab.bkk@gmail.com';
interface AOrder {
  id: string; kind: string; status: string; name: string; material: string; color: string; infillPercent: number; quantity: number;
  tokenCost: number; trackingNumber: string | null; adminNote: string; note: string; createdAt: string; customerEmail?: string;
  contact: { name: string; phone: string; email: string } | null;
  address: { line1: string; line2: string; district: string; province: string; postcode: string } | null;
  quote: { totalThb: number; grams: number; hours: number } | null; scaleCm?: number | null;
}
interface Key { id: string; name: string; hint: string; created_at: string; last_used_at: string | null; revoked_at: string | null }
const NEXT: Record<string, { to: string; label: string }> = {
  pending: { to: 'accepted', label: 'Accept' }, accepted: { to: 'printing', label: 'Start printing' }, printing: { to: 'packed', label: 'Mark packed' },
  packed: { to: 'shipped', label: 'Mark shipped' }, shipped: { to: 'delivered', label: 'Mark delivered' },
};
const FILTERS = ['all', 'pending', 'accepted', 'printing', 'packed', 'shipped', 'delivered', 'cancelled'];
const when = (s: string | null) => (s ? new Date(s).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : 'never');

export default function Admin3DPage() {
  const router = useRouter();
  const locale = String(useParams()?.locale ?? 'en');
  const [ok, setOk] = useState(false);
  const [orders, setOrders] = useState<AOrder[]>([]);
  const [filter, setFilter] = useState('all');
  const [sel, setSel] = useState<AOrder | null>(null);
  const [tracking, setTracking] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [keys, setKeys] = useState<Key[]>([]);
  const [keyName, setKeyName] = useState('');
  const [newKey, setNewKey] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => {
      if (!session || session.user.email !== ADMIN_EMAIL) router.push(`/${locale}/admin`); else setOk(true);
    });
  }, [locale, router]);

  const loadOrders = useCallback(async () => {
    try { const d = await apiFetch<{ orders: AOrder[] }>(`/api/admin/3d/orders${filter === 'all' ? '' : `?status=${filter}`}`); setOrders(d.orders); }
    catch (e: any) { setMsg(e.message); }
  }, [filter]);
  const loadKeys = useCallback(async () => { try { setKeys((await apiFetch<{ keys: Key[] }>('/api/admin/3d/keys')).keys); } catch (e: any) { setMsg(e.message); } }, []);
  useEffect(() => { if (ok) { loadOrders(); } }, [ok, loadOrders]);
  useEffect(() => { if (ok) loadKeys(); }, [ok, loadKeys]);

  async function patch(o: AOrder, body: Record<string, unknown>) {
    setBusy(true); setMsg(null);
    try { await apiFetch(`/api/3d/orders/${o.id}`, { method: 'PATCH', json: body }); setSel(null); await loadOrders(); }
    catch (e: any) { setMsg(e.message); } finally { setBusy(false); }
  }
  async function download(o: AOrder) {
    try { const d = await apiFetch<{ fileUrl: string | null }>(`/api/admin/3d/orders?id=${o.id}`); if (d.fileUrl) window.open(d.fileUrl, '_blank', 'noopener'); else setMsg('This order has no stored file.'); }
    catch (e: any) { setMsg(e.message); }
  }
  async function makeKey(e: React.FormEvent) {
    e.preventDefault(); setMsg(null); setCopied(false);
    try { const d = await apiFetch<{ key: string }>('/api/admin/3d/keys', { method: 'POST', json: { name: keyName.trim() } }); setNewKey(d.key); setKeyName(''); loadKeys(); }
    catch (e: any) { setMsg(e.message); }
  }
  async function revoke(k: Key) {
    if (!window.confirm(`Revoke "${k.name}"? The Mac app using it stops working.`)) return;
    try { await apiFetch(`/api/admin/3d/keys/${k.id}`, { method: 'DELETE' }); loadKeys(); } catch (e: any) { setMsg(e.message); }
  }

  if (!ok) return <div className="ps"><main className="wrap"><p className="muted">Checking access…</p></main></div>;
  const site = typeof window !== 'undefined' ? window.location.origin : '';
  return (
    <div className="ps"><main className="wrap">
      <h1>3D print orders</h1>
      {msg && <p className="err" role="alert">{msg}</p>}

      <section className="section" aria-labelledby="mac">
        <h2 id="mac">Connect the Mac app</h2>
        <p className="muted">TechCraft Print Studio uses a key instead of your password. Make one key for each Mac. It is shown once; we keep only a fingerprint of it.</p>
        <form className="row" onSubmit={makeKey} style={{ alignItems: 'flex-end' }}>
          <div style={{ flex: '1 1 240px' }}><label className="f" htmlFor="kn">Name of this Mac</label><input id="kn" type="text" maxLength={80} value={keyName} onChange={(e) => setKeyName(e.target.value)} placeholder="Studio Mac" /></div>
          <button className="btn" type="submit" disabled={!keyName.trim()}>Make a key</button>
        </form>
        {newKey && (
          <div className="keybox" role="status" style={{ marginTop: '1rem' }}>
            <p><strong>Copy this key now.</strong> It will not be shown again.</p>
            <p className="mono">{newKey}</p>
            <div className="row"><button className="btn secondary" onClick={() => { navigator.clipboard?.writeText(newKey).then(() => setCopied(true)).catch(() => undefined); }}>{copied ? 'Copied' : 'Copy key'}</button>
              <button className="btn secondary" onClick={() => setNewKey(null)}>I have saved it</button></div>
          </div>
        )}
        <h3 style={{ marginTop: '1.25rem' }}>Website address for the app</h3>
        <p className="mono">{site}</p>
        <p className="small muted">Paste the address and the key in the app under Connect. To check it works, open <a href={`${site}/api/3d/pricing`} target="_blank" rel="noopener noreferrer">{site}/api/3d/pricing</a>.</p>
        <table className="t" style={{ marginTop: '1rem' }}>
          <thead><tr><th>Name</th><th>Key</th><th>Last used</th><th /></tr></thead>
          <tbody>
            {keys.length === 0 && <tr><td colSpan={4} className="muted">No keys yet.</td></tr>}
            {keys.map((k) => (
              <tr key={k.id}><td>{k.name}</td><td className="mono">{k.hint}…</td><td>{k.revoked_at ? <span className="pill bad">Revoked {when(k.revoked_at)}</span> : when(k.last_used_at)}</td>
                <td>{!k.revoked_at && <button className="linkbtn" onClick={() => revoke(k)}>Revoke</button>}</td></tr>
            ))}
          </tbody>
        </table>
      </section>

      <section className="section" aria-labelledby="q">
        <h2 id="q">Order queue</h2>
        <div className="tabs" role="tablist">{FILTERS.map((f) => <button key={f} role="tab" aria-selected={filter === f} onClick={() => setFilter(f)}>{f === 'all' ? 'All' : f[0].toUpperCase() + f.slice(1)}</button>)}</div>
        {orders.length === 0 && <p className="muted">No orders here.</p>}
        <div className="list">
          {orders.map((o) => (
            <article key={o.id}>
              <div className="row" style={{ justifyContent: 'space-between' }}>
                <h3>{o.name}</h3><span className="pill">{o.status}</span>
              </div>
              <p className="muted small">#{o.id.slice(0, 8)} · {when(o.createdAt)} · {o.contact?.name ?? o.customerEmail} · {o.material.toUpperCase()} · {o.color} · {o.infillPercent}% · ×{o.quantity} · {o.tokenCost} credits{o.trackingNumber ? ` · ${o.trackingNumber}` : ''}</p>
              <div className="row">
                {NEXT[o.status] && <button className="btn" disabled={busy} onClick={() => patch(o, { status: NEXT[o.status].to })}>{NEXT[o.status].label}</button>}
                <button className="btn secondary" onClick={() => { setSel(o); setTracking(o.trackingNumber ?? ''); setNote(o.adminNote ?? ''); }}>Details</button>
                <button className="btn secondary" onClick={() => download(o)}>Download file</button>
              </div>
            </article>
          ))}
        </div>
      </section>

      {sel && (
        <section className="section" aria-labelledby="det">
          <h2 id="det">Order #{sel.id.slice(0, 8)}</h2>
          <dl className="lines">
            <div><dt>Customer</dt><dd>{sel.contact ? `${sel.contact.name}, ${sel.contact.phone}, ${sel.contact.email}` : sel.customerEmail}</dd></div>
            <div><dt>Address</dt><dd>{sel.address ? [sel.address.line1, sel.address.line2, sel.address.district, sel.address.province, sel.address.postcode].filter(Boolean).join(', ') : 'none (older order)'}</dd></div>
            {sel.note && <div><dt>Customer note</dt><dd>{sel.note}</dd></div>}
            {sel.quote && <div><dt>Quote</dt><dd>฿{sel.quote.totalThb} · {sel.quote.grams} g · {sel.quote.hours} h</dd></div>}
          </dl>
          <div className="grid2" style={{ marginTop: '1rem' }}>
            <div><label className="f" htmlFor="tr">Tracking number</label><input id="tr" type="text" value={tracking} onChange={(e) => setTracking(e.target.value)} /></div>
            <div><label className="f" htmlFor="nt">Note to customer</label><input id="nt" type="text" value={note} onChange={(e) => setNote(e.target.value)} /></div>
          </div>
          <div className="row" style={{ marginTop: '1rem' }}>
            <button className="btn" disabled={busy} onClick={() => patch(sel, { trackingNumber: tracking, adminNote: note })}>Save</button>
            {!['shipped', 'delivered', 'cancelled', 'refunded'].includes(sel.status) && (
              <button className="btn danger" disabled={busy} onClick={() => { if (window.confirm('Cancel this order and give the credits back? This cannot be undone.')) patch(sel, { status: 'cancelled', adminNote: note }); }}>Cancel and refund</button>
            )}
            <button className="btn secondary" onClick={() => setSel(null)}>Close</button>
          </div>
        </section>
      )}
    </main></div>
  );
}
