'use client';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { apiFetch, ApiFailure } from '@/lib/apiFetch';
import { COLORS, DEFAULT_INFILL, INFILL_OPTIONS, MAX_UPLOAD_BYTES, colorHex } from '@/lib/printConfig';
import type { TextKey } from '@/lib/studioText';
import DeliveryForm, { EMPTY_DELIVERY, toApiAddress, toApiContact, validateDelivery, type Delivery, type DeliveryErrors } from '@/components/studio/DeliveryForm';
import OrderPanel from '@/components/studio/OrderPanel';
import { errorText, newKey, useBalance, useDraft, useSession, useT } from '@/components/studio/useStudio';

// three.js (about 600 KB) is fetched only on this page.
const ModelViewer = dynamic(() => import('@/components/studio/ModelViewer'), { ssr: false, loading: () => <div className="viewer" /> });

interface Q { totalThb: number; tokens: number; grams: number; hours: number; printThb: number; shippingThb: number }
interface Measured { id: string; fileName: string; stats: { sizeMm: number[]; triangles: number }; quotes: Record<'pla' | 'petg' | 'tpu', Q> }
interface Draft { uploadId: string; fileName: string; material: 'pla' | 'petg' | 'tpu'; color: string; infill: number; quantity: number; delivery: Delivery; note: string; key: string }
const INITIAL: Draft = { uploadId: '', fileName: '', material: 'pla', color: 'coral', infill: DEFAULT_INFILL, quantity: 1, delivery: EMPTY_DELIVERY, note: '', key: '' };

export default function PrintPage() {
  const { t, lang } = useT();
  const sp = useSearchParams();
  const { ready, signedIn } = useSession();
  const { balance, refresh } = useBalance(signedIn);
  const draft = useDraft<Draft>('ps.draft.print', INITIAL);
  const d = draft.value;
  const set = (patch: Partial<Draft>) => draft.setValue((v) => ({ ...v, ...patch }));

  const [phase, setPhase] = useState<'empty' | 'uploading' | 'measuring' | 'ready' | 'failed'>('empty');
  const [fileErr, setFileErr] = useState<string | null>(null);
  const [source, setSource] = useState<ArrayBuffer | string | null>(null);
  const [m, setM] = useState<Measured | null>(null);
  const [errs, setErrs] = useState<DeliveryErrors>({});
  const [paying, setPaying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ id: string; replayed: boolean } | null>(null);
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => { if (draft.loaded && !d.key) set({ key: newKey() }); }, [draft.loaded]); // eslint-disable-line

  // price from the server for the chosen infill and quantity
  const reprice = useCallback(async (uploadId: string, infill: number, qty: number) => {
    const r = await apiFetch<{ id: string; fileName: string; stats: Measured['stats']; quotes: Measured['quotes']; previewUrl: string | null }>(
      `/api/3d/uploads/${uploadId}?infillPercent=${infill}&quantity=${qty}`);
    setM({ id: r.id, fileName: r.fileName, stats: r.stats, quotes: r.quotes });
    return r;
  }, []);

  // come back to a saved file (after a top-up, or a reload)
  useEffect(() => {
    if (!draft.loaded || !signedIn || !d.uploadId || phase !== 'empty') return;
    (async () => {
      try { const r = await reprice(d.uploadId, d.infill, d.quantity); if (r.previewUrl) setSource(r.previewUrl); setPhase('ready'); }
      catch (e) { if (e instanceof ApiFailure && (e.status === 404 || e.status === 409)) set({ uploadId: '', fileName: '' }); }
    })();
  }, [draft.loaded, signedIn]); // eslint-disable-line

  useEffect(() => {
    if (phase !== 'ready' || !d.uploadId) return;
    const h = setTimeout(() => { reprice(d.uploadId, d.infill, d.quantity).catch(() => undefined); }, 300);
    return () => clearTimeout(h);
  }, [d.infill, d.quantity]); // eslint-disable-line

  // returning from a top-up
  const topup = sp?.get('topup');
  useEffect(() => {
    if (topup !== 'ok' || !signedIn) return;
    let tries = 0; const start = balance;
    const iv = setInterval(async () => { const b = await refresh(); tries++; if ((b !== null && start !== null && b > start) || tries > 8) clearInterval(iv); }, 1500);
    return () => clearInterval(iv);
  }, [topup, signedIn]); // eslint-disable-line

  async function takeFile(file: File | undefined | null) {
    if (!file) return;
    setFileErr(null); setError(null);
    if (!/\.stl$/i.test(file.name)) { setFileErr(t('notStl')); return; }
    if (file.size > MAX_UPLOAD_BYTES) { setFileErr(t('tooBig50')); return; }
    if (!signedIn) { setFileErr(t('signInToContinue')); return; }
    try {
      setSource(await file.arrayBuffer());
      setPhase('uploading'); setM(null);
      const up = await apiFetch<{ id: string; upload: { url: string; method: string; headers: Record<string, string> } }>('/api/3d/uploads', { method: 'POST', json: { fileName: file.name, bytes: file.size } });
      const put = await fetch(up.upload.url, { method: up.upload.method, headers: up.upload.headers, body: file });
      if (!put.ok) throw new ApiFailure(put.status, 'UPLOAD', t('e_generic'));
      setPhase('measuring');
      await apiFetch(`/api/3d/uploads/${up.id}/measure`, { method: 'POST' });
      set({ uploadId: up.id, fileName: file.name });
      await reprice(up.id, d.infill, d.quantity);
      setPhase('ready');
    } catch (e) { setFileErr(errorText(e, t)); setPhase('failed'); }
  }

  async function pay() {
    const e = validateDelivery(d.delivery, t); setErrs(e);
    if (Object.keys(e).length) { setError(t('fixErrors')); return; }
    setError(null); setPaying(true);
    try {
      const r = await apiFetch<{ order: { id: string }; replayed: boolean }>('/api/3d/orders', { method: 'POST', json: {
        kind: 'upload', refId: d.uploadId, material: d.material, color: d.color, infillPercent: d.infill, quantity: d.quantity,
        contact: toApiContact(d.delivery), address: toApiAddress(d.delivery), note: d.note, idempotencyKey: d.key,
      } });
      draft.clear(); setDone({ id: r.order.id, replayed: r.replayed }); refresh();
    } catch (err) {
      if (err instanceof ApiFailure && err.code === 'INSUFFICIENT_TOKENS') { await refresh(); }
      else setError(errorText(err, t));
    } finally { setPaying(false); }
  }

  if (done) return (
    <main className="wrap" style={{ maxWidth: 640 }}>
      <h1>{t('orderPlaced')}</h1>
      <p>{t('orderPlacedBody')}</p>
      {done.replayed && <p className="notice">{t('dupNote')}</p>}
      <p className="muted">{t('orderNumber')}: <span className="mono">{done.id.slice(0, 8)}</span></p>
      <div className="row"><Link className="btn" href={`/${lang}/3d-studio/orders`}>{t('seeMyPrints')}</Link>
        <button className="btn secondary" onClick={() => { setDone(null); setPhase('empty'); setSource(null); setM(null); }}>{t('printAnother')}</button></div>
    </main>
  );

  const q = m?.quotes[d.material] ?? null;
  const busy = phase === 'uploading' || phase === 'measuring';
  const size = m?.stats.sizeMm;

  return (
    <main className="wrap">
      <h1>{t('printTitle')}</h1>
      <p className="muted" style={{ maxWidth: '42rem' }}>{t('printLead')}</p>
      <p className="muted small">{t('printerNote')}</p>
      {topup === 'ok' && <p className="notice ok" role="status">{t('backFromTopUp')}</p>}
      {topup === 'cancelled' && <p className="notice warn" role="status">{t('topUpCancelled')}</p>}
      {ready && !signedIn && <p className="notice" role="status">{t('signInToContinue')} <Link href={`/${lang}/auth/login`}>{t('signIn')}</Link></p>}

      <div className="split section">
        <div className="sticky stack">
          <ModelViewer source={source} colorHex={colorHex(d.color)} label={m?.fileName ?? t('previewMissing')} />
          <p className="hint">{t('previewNote')}</p>
          {size && (
            <dl className="lines">
              <div><dt>{t('statSize')}</dt><dd>{size.map((x) => Math.round(x)).join(' × ')} {t('mm')}</dd></div>
              {q && <div><dt>{t('statWeight')}</dt><dd>{q.grams} {t('grams')}</dd></div>}
              {q && <div><dt>{t('statTime')}</dt><dd>{q.hours} {t('hours')}</dd></div>}
            </dl>
          )}
        </div>

        <div className="stack">
          <div>
            <input ref={input} id="stl" type="file" accept=".stl" hidden onChange={(e) => { takeFile(e.target.files?.[0]); e.target.value = ''; }} />
            <button type="button" className={`drop${over ? ' over' : ''}`} disabled={busy}
              onClick={() => input.current?.click()}
              onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
              onDrop={(e) => { e.preventDefault(); setOver(false); takeFile(e.dataTransfer.files?.[0]); }}>
              <strong>{phase === 'ready' ? t('changeFile') : t('chooseFile')}</strong><br />
              <span className="muted small">{t('dropHint')}</span>
            </button>
            {phase === 'uploading' && <p role="status" className="hint">{t('uploading')}…</p>}
            {phase === 'measuring' && <p role="status" className="hint">{t('measuring')}…</p>}
            {phase === 'ready' && m && <p role="status" className="hint">{t('fileReady')}: <span className="mono">{m.fileName}</span></p>}
            {fileErr && <p className="err" role="alert">{fileErr}</p>}
          </div>

          {phase === 'ready' && m && (
            <>
              <fieldset className="choices">
                <legend>{t('perMaterial')}</legend>
                {(['pla', 'petg', 'tpu'] as const).map((k) => (
                  <label key={k} className="choice"><input type="radio" name="material" checked={d.material === k} onChange={() => set({ material: k })} />
                    <span className="face"><span>{k.toUpperCase()} · ฿{m.quotes[k].totalThb.toLocaleString('en')}</span>
                      <span className="small muted">{t(`mat${k[0].toUpperCase()}${k.slice(1)}Note` as TextKey)}</span></span></label>
                ))}
              </fieldset>
              <fieldset className="choices">
                <legend>{t('colour')}</legend>
                {COLORS.map((c) => (
                  <label key={c.id} className="choice sw"><input type="radio" name="colour" checked={d.color === c.id} onChange={() => set({ color: c.id })} />
                    <span className="face"><span><span className="swatch" style={{ background: c.hex }} />{t(`c_${c.id}` as TextKey)}</span></span></label>
                ))}
              </fieldset>
              <div className="grid2">
                <div>
                  <label className="f" htmlFor="infill">{t('infill')}</label>
                  <select id="infill" value={d.infill} onChange={(e) => set({ infill: Number(e.target.value) })} aria-describedby="infill-h">
                    {INFILL_OPTIONS.map((n) => <option key={n} value={n}>{n}%</option>)}
                  </select>
                  <p className="hint" id="infill-h">{t('infillHelp')}</p>
                </div>
                <div>
                  <label className="f" htmlFor="qty">{t('quantity')}</label>
                  <select id="qty" value={d.quantity} onChange={(e) => set({ quantity: Number(e.target.value) })}>
                    {Array.from({ length: 10 }, (_, i) => i + 1).map((n) => <option key={n} value={n}>{n}</option>)}
                  </select>
                </div>
              </div>

              <div className="section">
                <h2>{t('delivery')}</h2>
                <DeliveryForm value={d.delivery} onChange={(v) => set({ delivery: v })} errors={errs} idPrefix="pr" />
                <div style={{ marginTop: '1rem' }}>
                  <label className="f" htmlFor="note">{t('note')}</label>
                  <textarea id="note" value={d.note} maxLength={500} onChange={(e) => set({ note: e.target.value })} aria-describedby="note-h" />
                  <p className="hint" id="note-h">{t('noteHint')}</p>
                </div>
              </div>

              <div className="section">
                <OrderPanel quote={q} balance={balance} paying={paying} error={error} onPay={pay}
                  returnTo={`/${lang}/3d-studio/print`} beforeTopUp={() => draft.flush(d)} />
              </div>
            </>
          )}
        </div>
      </div>
    </main>
  );
}
