'use client';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { apiFetch, ApiFailure } from '@/lib/apiFetch';
import { ORDER_FLOW } from '@/lib/printConfig';
import type { TextKey } from '@/lib/studioText';
import DeliveryForm, { EMPTY_DELIVERY, toApiAddress, toApiContact, validateDelivery, type Delivery, type DeliveryErrors } from '@/components/studio/DeliveryForm';
import { errorText, newKey, useBalance, useDraft, useSession, useT } from '@/components/studio/useStudio';
import OrderPanel from '@/components/studio/OrderPanel';

interface Order {
  id: string; status: string; name: string; material: string; color: string; infillPercent: number; quantity: number;
  quote: { printThb: number; shippingThb: number; totalThb: number; tokens: number; grams: number; hours: number } | null;
  tokenCost: number; imageUrl: string | null; address: { line1: string; line2: string; district: string; province: string; postcode: string } | null;
  note: string; adminNote: string; trackingNumber: string | null; createdAt: string; kind: string;
}
interface Proof { message: string; imageUrl: string | null; material: string; color: string; infillPercent: number; priceThb: number; shippingThb: number; totalThb: number; tokens: number; sentAt: string }
interface Req { id: string; status: string; title: string; brief: string; sizeMm: number | null; budgetThb: number | null; proof: Proof | null; orderId: string | null; createdAt: string }

const pillClass = (s: string) => (s === 'delivered' || s === 'accepted' ? 'ok' : s === 'cancelled' || s === 'refunded' || s === 'declined' ? 'bad' : s === 'proof_sent' ? 'warn' : '');

function Steps({ status }: { status: string }) {
  const { t } = useT();
  const at = (ORDER_FLOW as readonly string[]).indexOf(status);
  if (at < 0) return null;
  return (
    <ol className="steps" aria-label={t(`st_${status}` as TextKey)}>
      {ORDER_FLOW.map((s, i) => <li key={s} className={i < at ? 'done' : i === at ? 'now' : ''} aria-current={i === at ? 'step' : undefined}>{t(`step_${s}` as TextKey)}</li>)}
    </ol>
  );
}

function OrderCard({ o }: { o: Order }) {
  const { t, lang } = useT();
  const when = new Date(o.createdAt).toLocaleDateString(lang === 'th' ? 'th-TH' : 'en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  return (
    <article>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h3>{o.name}</h3>
        <span className={`pill ${pillClass(o.status)}`}>{t(`st_${o.status}` as TextKey)}</span>
      </div>
      <p className="muted small">{t('orderOf', { id: o.id.slice(0, 8) })} · {t('placedOn')} {when}</p>
      <Steps status={o.status} />
      <p className="small">{o.material.toUpperCase()} · {t(`c_${o.color}` as TextKey)} · {o.infillPercent}% · ×{o.quantity}</p>
      {o.trackingNumber && <p><strong>{t('tracking')}:</strong> <span className="mono">{o.trackingNumber}</span></p>}
      {o.adminNote && <p className="notice"><strong>{t('noteFromShop')}:</strong> {o.adminNote}</p>}
      <details>
        <summary style={{ minHeight: 44, cursor: 'pointer' }}>{t('itemised')}</summary>
        {o.quote ? (
          <dl className="lines">
            <div><dt>{t('printLine')}</dt><dd>฿{o.quote.printThb.toLocaleString('en')}</dd></div>
            <div><dt>{t('shippingLine')}</dt><dd>฿{o.quote.shippingThb.toLocaleString('en')}</dd></div>
            <div className="total"><dt>{t('totalLine')}</dt><dd>฿{o.quote.totalThb.toLocaleString('en')}</dd></div>
            <div><dt>{t('credits')}</dt><dd>{o.tokenCost}</dd></div>
          </dl>
        ) : (<dl className="lines"><div><dt>{t('credits')}</dt><dd>{o.tokenCost}</dd></div></dl>)}
        {o.address && <p className="small muted" style={{ marginTop: '.5rem' }}>{t('deliveredTo')}: {[o.address.line1, o.address.line2, o.address.district, o.address.province, o.address.postcode].filter(Boolean).join(', ')}</p>}
      </details>
    </article>
  );
}

function RequestCard({ r, onChanged, balance, refresh }: { r: Req; onChanged: () => void; balance: number | null; refresh: () => Promise<number | null> }) {
  const { t, lang } = useT();
  const [mode, setMode] = useState<'idle' | 'pay' | 'decline'>('idle');
  const draft = useDraft<{ delivery: Delivery; key: string }>(`ps.draft.proof.${r.id}`, { delivery: EMPTY_DELIVERY, key: '' });
  const [errs, setErrs] = useState<DeliveryErrors>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { if (draft.loaded && !draft.value.key) draft.setValue((v) => ({ ...v, key: newKey() })); }, [draft.loaded]); // eslint-disable-line
  const p = r.proof;

  async function pay() {
    const e = validateDelivery(draft.value.delivery, t); setErrs(e);
    if (Object.keys(e).length) { setError(t('fixErrors')); return; }
    setBusy(true); setError(null);
    try {
      await apiFetch('/api/3d/orders', { method: 'POST', json: { kind: 'request', refId: r.id, material: p!.material, color: p!.color, infillPercent: p!.infillPercent, quantity: 1,
        contact: toApiContact(draft.value.delivery), address: toApiAddress(draft.value.delivery), note: '', idempotencyKey: draft.value.key } });
      draft.clear(); setMode('idle'); onChanged();
    } catch (err) {
      if (err instanceof ApiFailure && err.code === 'INSUFFICIENT_TOKENS') await refresh();
      else if (err instanceof ApiFailure && err.code === 'BAD_STATE') { setError(err.message); onChanged(); }
      else setError(errorText(err, t));
    } finally { setBusy(false); }
  }
  async function decline() {
    setBusy(true); setError(null);
    try { await apiFetch(`/api/3d/requests/${r.id}/decline`, { method: 'POST' }); onChanged(); }
    catch (err) { setError(errorText(err, t)); } finally { setBusy(false); }
  }

  return (
    <article>
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <h3>{r.title}</h3>
        <span className={`pill ${pillClass(r.status)}`}>{t(`rq_${r.status}` as TextKey)}</span>
      </div>
      <p className="muted small">{new Date(r.createdAt).toLocaleDateString(lang === 'th' ? 'th-TH' : 'en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}</p>
      <details><summary style={{ minHeight: 44, cursor: 'pointer' }}>{t('brief')}</summary>
        <p style={{ whiteSpace: 'pre-wrap' }}>{r.brief}</p>
        {(r.sizeMm || r.budgetThb) && <p className="small muted">{r.sizeMm ? `${t('sizeLabel')}: ${r.sizeMm} ${t('mm')}` : ''} {r.budgetThb ? `· ${t('budgetLabel')}: ${r.budgetThb} ${t('baht')}` : ''}</p>}
      </details>

      {r.status === 'proof_sent' && p && (
        <div className="section">
          <h4 style={{ fontSize: '1.05rem', margin: '0 0 .5rem' }}>{t('proof')}</h4>
          <div className="split">
            {p.imageUrl && <img className="photo" src={p.imageUrl} alt={r.title} />}
            <div className="stack">
              {p.message && <div><p className="small muted">{t('proofFrom')}</p><p style={{ whiteSpace: 'pre-wrap' }}>{p.message}</p></div>}
              <p className="small">{p.material.toUpperCase()} · {t(`c_${p.color}` as TextKey)} · {p.infillPercent}%</p>
              {mode === 'idle' && (
                <>
                  <dl className="lines">
                    <div><dt>{t('printLine')}</dt><dd>฿{p.priceThb.toLocaleString('en')}</dd></div>
                    <div><dt>{t('shippingLine')}</dt><dd>฿{p.shippingThb.toLocaleString('en')}</dd></div>
                    <div className="total"><dt>{t('totalLine')}</dt><dd>฿{p.totalThb.toLocaleString('en')} · {p.tokens} {t('credits')}</dd></div>
                  </dl>
                  <div className="row"><button className="btn accent" onClick={() => setMode('pay')}>{t('accept')}</button><button className="btn secondary" onClick={() => setMode('decline')}>{t('decline')}</button></div>
                </>
              )}
              {mode === 'decline' && (
                <div className="stack"><p>{t('declineAsk')}</p>
                  <div className="row"><button className="btn danger" disabled={busy} onClick={decline}>{t('yesDecline')}</button><button className="btn secondary" onClick={() => setMode('idle')}>{t('keep')}</button></div></div>
              )}
              {mode === 'pay' && (
                <div className="stack">
                  <h3>{t('whereSend')}</h3>
                  <DeliveryForm value={draft.value.delivery} onChange={(v) => draft.setValue((x) => ({ ...x, delivery: v }))} errors={errs} idPrefix={`rq${r.id.slice(0, 4)}`} />
                  <OrderPanel quote={{ printThb: p.priceThb, shippingThb: p.shippingThb, totalThb: p.totalThb, tokens: p.tokens }} balance={balance} paying={busy} error={error}
                    onPay={pay} returnTo={`/${lang}/3d-studio/orders`} beforeTopUp={() => draft.flush(draft.value)} payLabel={t('confirmPay', { n: p.tokens })} />
                  <button className="linkbtn" onClick={() => setMode('idle')}>{t('keep')}</button>
                </div>
              )}
              {mode === 'idle' && error && <p className="err" role="alert">{error}</p>}
            </div>
          </div>
        </div>
      )}
    </article>
  );
}

export default function MyPrintsPage() {
  const { t, lang } = useT();
  const { ready, signedIn } = useSession();
  const { balance, refresh } = useBalance(signedIn);
  const [orders, setOrders] = useState<Order[] | null>(null);
  const [reqs, setReqs] = useState<Req[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(async () => {
    setErr(null);
    try {
      const [o, r] = await Promise.all([apiFetch<{ orders: Order[] }>('/api/3d/orders'), apiFetch<{ requests: Req[] }>('/api/3d/requests')]);
      setOrders(o.orders); setReqs(r.requests);
    } catch (e) { setErr(errorText(e, t)); }
  }, []); // eslint-disable-line
  useEffect(() => { if (signedIn) load(); }, [signedIn, load]);

  return (
    <main className="wrap" style={{ maxWidth: 860 }}>
      <h1>{t('mineTitle')}</h1>
      {ready && !signedIn && <p className="notice" role="status">{t('signInToContinue')} <Link href={`/${lang}/auth/login`}>{t('signIn')}</Link></p>}
      {err && <div role="alert"><p className="err">{err}</p><button className="btn secondary" onClick={load}>{t('tryAgain')}</button></div>}
      {signedIn && !err && (orders === null || reqs === null) && <p className="muted" role="status">{t('loading')}…</p>}
      {orders && reqs && orders.length === 0 && reqs.length === 0 && <p className="muted">{t('mineEmpty')}</p>}
      {reqs && reqs.length > 0 && (
        <section className="section" aria-labelledby="rq"><h2 id="rq">{t('requestsH')}</h2>
          <div className="list">{reqs.map((r) => <RequestCard key={r.id} r={r} onChanged={() => { load(); refresh(); }} balance={balance} refresh={refresh} />)}</div></section>
      )}
      {orders && orders.length > 0 && (
        <section className="section" aria-labelledby="od"><h2 id="od">{t('ordersH')}</h2>
          <div className="list">{orders.map((o) => <OrderCard key={o.id} o={o} />)}</div></section>
      )}
    </main>
  );
}
