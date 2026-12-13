'use client';
import Link from 'next/link';
import { useState } from 'react';
import { apiFetch } from '@/lib/apiFetch';
import { CREDIT_PACKS, packForShortfall } from '@/lib/creditPacks';
import { errorText, useT } from './useStudio';

export interface PanelQuote { printThb: number; shippingThb: number; totalThb: number; tokens: number; grams?: number; hours?: number }

/** Price lines, balance, the Pay button, and the top-up path that returns to the same page. */
export default function OrderPanel(props: {
  quote: PanelQuote | null; balance: number | null; paying: boolean; error: string | null; disabled?: boolean;
  onPay: () => void; returnTo: string; beforeTopUp: () => void; payLabel?: string;
}) {
  const { t, lang } = useT();
  const { quote, balance, paying, error, onPay, returnTo, beforeTopUp } = props;
  const [topping, setTopping] = useState<string | null>(null);
  const [topErr, setTopErr] = useState<string | null>(null);
  const missing = quote && balance !== null ? Math.max(0, quote.tokens - balance) : 0;
  const pack = missing > 0 ? packForShortfall(missing) : null;

  async function topUp(packId: string) {
    setTopErr(null); setTopping(packId);
    try {
      beforeTopUp();
      const r = await apiFetch<{ url: string }>('/api/3d/wallet/create-checkout', { method: 'POST', json: { packId, locale: lang, returnTo } });
      window.location.href = r.url;
    } catch (e) { setTopErr(errorText(e, t)); setTopping(null); }
  }

  return (
    <div className="stack" aria-live="polite">
      <h2>{t('priceLines')}</h2>
      {quote ? (
        <dl className="lines">
          <div><dt>{t('printLine')}</dt><dd>฿{quote.printThb.toLocaleString('en')}</dd></div>
          <div><dt>{t('shippingLine')}</dt><dd>฿{quote.shippingThb.toLocaleString('en')}</dd></div>
          <div className="total"><dt>{t('totalLine')}</dt><dd>฿{quote.totalThb.toLocaleString('en')}</dd></div>
          <div><dt>{t('creditsToPay')}</dt><dd><strong>{quote.tokens}</strong></dd></div>
          {balance !== null && <div><dt>{t('yourBalance')}</dt><dd>{balance}</dd></div>}
          {balance !== null && missing === 0 && <div><dt>{t('afterOrder')}</dt><dd>{balance - quote.tokens}</dd></div>}
        </dl>
      ) : (<p className="muted">–</p>)}

      {error && <p className="err" role="alert">{error}</p>}

      {missing > 0 && pack ? (
        <div className="stack">
          <p className="notice warn" role="status">{t('needMore', { n: missing })}</p>
          <button type="button" className="btn accent block" disabled={!!topping} onClick={() => topUp(pack.id)}>
            {topping === pack.id ? t('redirecting') : t('topUpFor', { n: pack.tokens, p: pack.priceTHB })}
          </button>
          <p className="hint">{t('topUpKeep')}</p>
          <details>
            <summary style={{ minHeight: 44, cursor: 'pointer' }}>{t('otherAmounts')}</summary>
            <div className="row" style={{ marginTop: '.5rem' }}>
              {CREDIT_PACKS.filter((p) => p.id !== pack.id).map((p) => (
                <button key={p.id} type="button" className="btn secondary" disabled={!!topping} onClick={() => topUp(p.id)}>
                  {t('topUpFor', { n: p.tokens, p: p.priceTHB })}
                </button>
              ))}
            </div>
          </details>
          {topErr && <p className="err" role="alert">{topErr}</p>}
        </div>
      ) : (
        <button type="button" className="btn accent block" disabled={paying || props.disabled || !quote || balance === null} onClick={onPay}>
          {paying ? t('paying') : props.payLabel ?? t('pay')}
        </button>
      )}
      <p className="hint"><Link href={`/${lang}/3d-studio/wallet`}>{t('viewCredits')}</Link></p>
    </div>
  );
}
