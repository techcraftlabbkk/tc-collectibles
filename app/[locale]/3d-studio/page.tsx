'use client';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { useT } from '@/components/studio/useStudio';

export interface PublicProduct {
  id: string; nameEn: string; nameTh: string; descriptionEn: string; descriptionTh: string; images: string[];
  materials: string[]; colors: string[]; priceMode: 'auto' | 'fixed'; fromThb?: number;
  quotes?: Record<string, { totalThb: number; tokens: number; grams: number; hours: number }>;
}

export default function ShopPage() {
  const { t, lang } = useT();
  const [products, setProducts] = useState<PublicProduct[] | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(async () => {
    setFailed(false); setProducts(null);
    try { const r = await fetch('/api/3d/products'); if (!r.ok) throw new Error(); setProducts((await r.json()).products); }
    catch { setFailed(true); }
  }, []);
  useEffect(() => { load(); }, [load]);
  const base = `/${lang}/3d-studio`;

  return (
    <main className="wrap">
      <h1>{t('shopTitle')}</h1>
      <p className="muted" style={{ maxWidth: '40rem' }}>{t('shopLead')}</p>

      <section aria-label={t('navShop')} className="section">
        {failed && (<div role="alert"><p className="err">{t('couldNotLoad')}</p><button className="btn secondary" onClick={load}>{t('tryAgain')}</button></div>)}
        {!failed && products === null && <p className="muted" role="status">{t('loading')}…</p>}
        {products && products.length === 0 && <p className="muted">{t('shopEmpty')}</p>}
        {products && products.length > 0 && (
          <ul className="cards">
            {products.map((p) => (
              <li key={p.id}>
                <Link className="pcard" href={`${base}/product/${p.id}`}>
                  {p.images[0] ? <img src={p.images[0]} alt="" loading="lazy" /> : <span className="nophoto">3D</span>}
                  <h3>{lang === 'th' ? p.nameTh : p.nameEn}</h3>
                  {p.fromThb !== undefined && <span className="muted">{t('from')} ฿{p.fromThb.toLocaleString('en')}</span>}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="section" aria-labelledby="ways">
        <h2 id="ways">{t('threeWays')}</h2>
        <div className="grid2" style={{ gridTemplateColumns: undefined }}>
          <div className="stack">
            <div><h3><Link href={`${base}/print`}>{t('wayPrintTitle')}</Link></h3><p className="muted">{t('wayPrintBody')}</p></div>
            <div><h3><Link href={`${base}/design`}>{t('wayDesignTitle')}</Link></h3><p className="muted">{t('wayDesignBody')}</p></div>
            <div><h3><Link href={`${base}/ideas`}>{t('wayIdeasTitle')}</Link></h3><p className="muted">{t('wayIdeasBody')}</p></div>
          </div>
        </div>
      </section>
    </main>
  );
}
