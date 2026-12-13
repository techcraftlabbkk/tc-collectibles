'use client';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { apiFetch } from '@/lib/apiFetch';
import { CREDIT_PACKS } from '@/lib/creditPacks';
import type { TextKey } from '@/lib/studioText';
import { errorText, useBalance, useSession, useT } from '@/components/studio/useStudio';

interface Entry { id: string; amount: number; type: 'topup' | 'deduct' | 'refund'; description: string; created_at: string }

export default function WalletPage() {
  const { t, lang } = useT();
  const sp = useSearchParams();
  const { ready, signedIn } = useSession();
  const { balance, refresh } = useBalance(signedIn);
  const [ledger, setLedger] = useState<Entry[]>([]);
  const [buying, setBuying] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const topup = sp?.get('topup');

  useEffect(() => {
    if (!signedIn) return;
    let tries = 0;
    const load = async () => { try { const d = await apiFetch<{ ledger: Entry[] }>('/api/3d/wallet/balance'); setLedger(d.ledger); } catch { /* shown by balance */ } };
    load();
    if (topup !== 'ok') return;
    const iv = setInterval(async () => { await refresh(); await load(); if (++tries > 6) clearInterval(iv); }, 1500);
    return () => clearInterval(iv);
  }, [signedIn, topup]); // eslint-disable-line

  async function buy(packId: string) {
    setError(null); setBuying(packId);
    try { const r = await apiFetch<{ url: string }>('/api/3d/wallet/create-checkout', { method: 'POST', json: { packId, locale: lang } }); window.location.href = r.url; }
    catch (e) { setError(errorText(e, t)); setBuying(null); }
  }

  return (
    <main className="wrap" style={{ maxWidth: 820 }}>
      <h1>{t('walletTitle')}</h1>
      <p className="muted">{t('walletLead')}</p>
      {topup === 'ok' && <p className="notice ok" role="status"><strong>{t('paidThanks')}.</strong> {t('paidBody')}</p>}
      {topup === 'cancelled' && <p className="notice warn" role="status">{t('topUpCancelled')}</p>}
      {ready && !signedIn && <p className="notice" role="status">{t('signInToContinue')} <Link href={`/${lang}/auth/login`}>{t('signIn')}</Link></p>}
      <p style={{ fontSize: '1.4rem' }} aria-live="polite">{t('balance')}: <strong>{balance ?? '–'}</strong> {t('credits')}</p>

      <section className="section" aria-labelledby="packs">
        <h2 id="packs">{t('topUp')}</h2>
        <ul className="cards" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))' }}>
          {CREDIT_PACKS.map((p) => (
            <li key={p.id}>
              <h3>{t(`pack_${p.id}` as TextKey)} {p.popular && <span className="pill">{t('mostChosen')}</span>}</h3>
              <p style={{ fontSize: '1.5rem', margin: 0 }}><strong>{p.tokens}</strong> <span className="muted small">{t('credits')}</span></p>
              <p className="muted">฿{p.priceTHB}</p>
              <button className="btn accent block" disabled={!signedIn || !!buying} onClick={() => buy(p.id)}>{buying === p.id ? t('redirecting') : `${t('buy')} ฿${p.priceTHB}`}</button>
            </li>
          ))}
        </ul>
        {error && <p className="err" role="alert">{error}</p>}
      </section>

      <section className="section" aria-labelledby="hist">
        <h2 id="hist">{t('history')}</h2>
        {ledger.length === 0 ? <p className="muted">{t('noHistory')}</p> : (
          <table className="t"><tbody>
            {ledger.map((e) => (
              <tr key={e.id}><td>{t(`entry_${e.type}` as TextKey)}<br /><span className="muted small">{new Date(e.created_at).toLocaleDateString(lang === 'th' ? 'th-TH' : 'en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}</span></td>
                <td style={{ textAlign: 'right', fontWeight: 600, color: e.amount > 0 ? 'var(--ok)' : undefined }}>{e.amount > 0 ? '+' : ''}{e.amount}</td></tr>
            ))}
          </tbody></table>
        )}
      </section>
    </main>
  );
}
