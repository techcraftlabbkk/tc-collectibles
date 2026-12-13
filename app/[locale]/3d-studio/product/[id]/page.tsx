'use client';
import Link from 'next/link';
import { useParams, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { apiFetch, ApiFailure } from '@/lib/apiFetch';
import { COLORS, INFILL_OPTIONS, colorHex } from '@/lib/printConfig';
import type { TextKey } from '@/lib/studioText';
import DeliveryForm, { EMPTY_DELIVERY, toApiAddress, toApiContact, validateDelivery, type Delivery, type DeliveryErrors } from '@/components/studio/DeliveryForm';
import OrderPanel from '@/components/studio/OrderPanel';
import { errorText, newKey, useBalance, useDraft, useSession, useT } from '@/components/studio/useStudio';
import type { PublicProduct } from '../../page';

interface Draft { material: string; color: string; quantity: number; delivery: Delivery; note: string; key: string }

export default function ProductPage() {
  const { t, lang } = useT();
  const id = String(useParams()?.id ?? '');
  const sp = useSearchParams();
  const { ready, signedIn } = useSession();
  const { balance, refresh } = useBalance(signedIn);
  const [p, setP] = useState<PublicProduct | null>(null);
  const [state, setState] = useState<'loading' | 'ok' | 'missing' | 'error'>('loading');
  const [shot, setShot] = useState(0);
  const draft = useDraft<Draft>(`ps.draft.product.${id}`, { material: '', color: '', quantity: 1, delivery: EMPTY_DELIVERY, note: '', key: '' });
  const d = draft.value;
  const [errs, setErrs] = useState<DeliveryErrors>({});
  const [paying, setPaying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ id: string; replayed: boolean } | null>(null);
  const [quote, setQuote] = useState<{ printThb: number; shippingThb: number; totalThb: number; tokens: number } | null>(null);

  useEffect(() => { if (draft.loaded && !d.key) draft.setValue((v) => ({ ...v, key: newKey() })); }, [draft.loaded]); // eslint-disable-line

  const load = useCallback(async (qty: number) => {
    try {
      const r = await fetch(`/api/3d/products/${id}?quantity=${qty}`);
      if (r.status === 404) { setState('missing'); return; }
      if (!r.ok) throw new Error();
      const prod: PublicProduct = (await r.json()).product;
      setP(prod); setState('ok');
    } catch { setState('error'); }
  }, [id]);
  useEffect(() => { if (draft.loaded) load(d.quantity); }, [draft.loaded, d.quantity, load]);
  // choose defaults once the product is known
  useEffect(() => {
    if (!p) return;
    draft.setValue((v) => ({
      ...v,
      material: p.materials.includes(v.material) ? v.material : p.materials[0],
      color: !p.colors.length || p.colors.includes(v.color) ? v.color || (p.colors[0] ?? 'white') : p.colors[0],
    }));
  }, [p?.id]); // eslint-disable-line

  useEffect(() => {
    if (!p || !d.material) return;
    const q = p.quotes?.[d.material];
    if (!q) { setQuote(null); return; }
    const ship = 50;
    setQuote({ totalThb: q.totalThb, tokens: q.tokens, shippingThb: ship, printThb: q.totalThb - ship });
  }, [p, d.material]);

  // returning from a top-up
  const topup = sp?.get('topup');
  useEffect(() => {
    if (topup !== 'ok' || !signedIn) return;
    let tries = 0; const start = balance;
    const iv = setInterval(async () => { const b = await refresh(); tries++; if ((b !== null && start !== null && b > start) || tries > 8) clearInterval(iv); }, 1500);
    return () => clearInterval(iv);
  }, [topup, signedIn]); // eslint-disable-line

  const colorList = useMemo(() => COLORS.filter((c) => !p?.colors.length || p.colors.includes(c.id)), [p]);
  const name = p ? (lang === 'th' ? p.nameTh : p.nameEn) : '';
  const desc = p ? (lang === 'th' ? p.descriptionTh : p.descriptionEn) : '';

  async function pay() {
    const e = validateDelivery(d.delivery, t); setErrs(e);
    if (Object.keys(e).length) { setError(t('fixErrors')); return; }
    setError(null); setPaying(true);
    try {
      const r = await apiFetch<{ order: { id: string }; replayed: boolean }>('/api/3d/orders', { method: 'POST', json: {
        kind: 'product', refId: id, material: d.material, color: d.color, infillPercent: 20, quantity: d.quantity,
        contact: toApiContact(d.delivery), address: toApiAddress(d.delivery), note: d.note, idempotencyKey: d.key,
      } });
      draft.clear(); setDone({ id: r.order.id, replayed: r.replayed }); refresh();
    } catch (err) {
      if (err instanceof ApiFailure && err.code === 'INSUFFICIENT_TOKENS') { await refresh(); setError(null); }
      else setError(errorText(err, t));
    } finally { setPaying(false); }
  }

  if (state === 'loading') return <main className="wrap"><p className="muted" role="status">{t('loading')}…</p></main>;
  if (state === 'missing' || !p) return <main className="wrap"><h1>{t('notFound')}</h1><Link href={`/${lang}/3d-studio`}>{t('backToShop')}</Link></main>;
  if (state === 'error') return <main className="wrap"><p className="err" role="alert">{t('couldNotLoad')}</p><button className="btn secondary" onClick={() => load(d.quantity)}>{t('tryAgain')}</button></main>;

  if (done) return (
    <main className="wrap" style={{ maxWidth: 640 }}>
      <h1>{t('orderPlaced')}</h1>
      <p>{t('orderPlacedBody')}</p>
      {done.replayed && <p className="notice">{t('dupNote')}</p>}
      <p className="muted">{t('orderNumber')}: <span className="mono">{done.id.slice(0, 8)}</span></p>
      <div className="row"><Link className="btn" href={`/${lang}/3d-studio/orders`}>{t('seeMyPrints')}</Link><Link className="btn secondary" href={`/${lang}/3d-studio`}>{t('backToShop')}</Link></div>
    </main>
  );

  return (
    <main className="wrap">
      <p className="small"><Link href={`/${lang}/3d-studio`}>← {t('backToShop')}</Link></p>
      <div className="split">
        <div className="sticky">
          {p.images[shot] ? <img className="photo" src={p.images[shot]} alt={name} /> : <div className="photo" />}
          {p.images.length > 1 && (
            <div className="thumbs">
              {p.images.map((src, i) => (
                <button key={src} type="button" aria-current={i === shot} aria-label={`${name} ${i + 1}`} onClick={() => setShot(i)}><img src={src} alt="" /></button>
              ))}
            </div>
          )}
        </div>
        <div className="stack">
          <h1>{name}</h1>
          {desc && <p>{desc}</p>}
          {topup === 'ok' && <p className="notice ok" role="status">{t('backFromTopUp')}</p>}
          {topup === 'cancelled' && <p className="notice warn" role="status">{t('topUpCancelled')}</p>}

          <fieldset className="choices">
            <legend>{t('material')}</legend>
            {p.materials.map((m) => (
              <label key={m} className="choice"><input type="radio" name="material" checked={d.material === m} onChange={() => draft.setValue((v) => ({ ...v, material: m }))} />
                <span className="face"><span>{m.toUpperCase()}</span><span className="small muted">{t(`mat${m[0].toUpperCase()}${m.slice(1)}Note` as TextKey)}</span></span></label>
            ))}
          </fieldset>
          <fieldset className="choices">
            <legend>{t('colour')}</legend>
            {colorList.map((c) => (
              <label key={c.id} className="choice sw"><input type="radio" name="colour" checked={d.color === c.id} onChange={() => draft.setValue((v) => ({ ...v, color: c.id }))} />
                <span className="face"><span><span className="swatch" style={{ background: colorHex(c.id) }} />{t(`c_${c.id}` as TextKey)}</span></span></label>
            ))}
          </fieldset>
          <div style={{ maxWidth: 160 }}>
            <label className="f" htmlFor="qty">{t('quantity')}</label>
            <select id="qty" value={d.quantity} onChange={(e) => draft.setValue((v) => ({ ...v, quantity: Number(e.target.value) }))}>
              {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </div>

          <div className="section">
            <h2>{t('delivery')}</h2>
            {!ready ? null : !signedIn ? (
              <p className="notice" role="status">{t('signInToContinue')} <Link href={`/${lang}/auth/login`}>{t('signIn')}</Link></p>
            ) : (
              <DeliveryForm value={d.delivery} onChange={(v) => draft.setValue((x) => ({ ...x, delivery: v }))} errors={errs} idPrefix="pd" />
            )}
            {signedIn && (
              <div style={{ marginTop: '1rem' }}>
                <label className="f" htmlFor="pnote">{t('note')}</label>
                <textarea id="pnote" value={d.note} maxLength={500} onChange={(e) => draft.setValue((x) => ({ ...x, note: e.target.value }))} />
              </div>
            )}
          </div>
          {signedIn && (
            <div className="section">
              <OrderPanel quote={quote} balance={balance} paying={paying} error={error} onPay={pay}
                returnTo={`/${lang}/3d-studio/product/${id}`} beforeTopUp={() => draft.flush(d)} />
            </div>
          )}
        </div>
      </div>
    </main>
  );
}
