'use client';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { apiFetch } from '@/lib/apiFetch';
import { IMAGE_TYPES, MAX_IMAGE_BYTES } from '@/lib/printConfig';
import { errorText, useDraft, useSession, useT } from '@/components/studio/useStudio';

interface Photo { id: string; name: string; url: string }
interface Draft { title: string; brief: string; sizeMm: string; budgetThb: string; name: string; phone: string }

export default function DesignPage() {
  const { t, lang } = useT();
  const sp = useSearchParams();
  const { ready, signedIn } = useSession();
  const draft = useDraft<Draft>('ps.draft.design', { title: '', brief: '', sizeMm: '', budgetThb: '', name: '', phone: '' });
  const d = draft.value;
  const set = (p: Partial<Draft>) => draft.setValue((v) => ({ ...v, ...p }));
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [errs, setErrs] = useState<Partial<Record<keyof Draft | 'photos', string>>>({});
  const [busy, setBusy] = useState(false);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const fileIn = useRef<HTMLInputElement>(null);

  // prefill from "Ask for a quote" on the Find a model page
  useEffect(() => {
    if (!draft.loaded) return;
    const ti = sp?.get('title'), br = sp?.get('brief');
    if (ti || br) set({ title: (ti ?? '').slice(0, 120), brief: (br ?? '').slice(0, 1000) });
  }, [draft.loaded]); // eslint-disable-line

  async function addPhotos(files: FileList | null) {
    if (!files?.length) return;
    setErrs((e) => ({ ...e, photos: undefined }));
    if (photos.length + files.length > 5) { setErrs((e) => ({ ...e, photos: t('tooManyPhotos') })); return; }
    setPhotoBusy(true);
    try {
      for (const f of Array.from(files)) {
        if (!(IMAGE_TYPES as readonly string[]).includes(f.type) || f.size > MAX_IMAGE_BYTES) { setErrs((e) => ({ ...e, photos: t('badPhoto') })); continue; }
        const up = await apiFetch<{ id: string; upload: { url: string; method: string; headers: Record<string, string> } }>('/api/3d/uploads', { method: 'POST', json: { kind: 'image', fileName: f.name, contentType: f.type, bytes: f.size } });
        const r = await fetch(up.upload.url, { method: up.upload.method, headers: up.upload.headers, body: f });
        if (!r.ok) throw new Error('upload');
        setPhotos((p) => [...p, { id: up.id, name: f.name, url: URL.createObjectURL(f) }]);
      }
    } catch (e) { setErrs((x) => ({ ...x, photos: errorText(e, t) })); }
    finally { setPhotoBusy(false); if (fileIn.current) fileIn.current.value = ''; }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const er: typeof errs = {};
    if (d.title.trim().length < 3) er.title = t('required');
    if (d.brief.trim().length < 10) er.brief = d.brief.trim() ? t('tooShort') : t('required');
    if (d.sizeMm && !/^[0-9]{1,4}$/.test(d.sizeMm)) er.sizeMm = t('required');
    if (d.budgetThb && !/^[0-9]{1,8}$/.test(d.budgetThb)) er.budgetThb = t('required');
    if (d.phone && !/^[0-9+\-() ]{8,20}$/.test(d.phone)) er.phone = t('badPhone');
    setErrs(er);
    if (Object.keys(er).length) { setError(t('fixErrors')); return; }
    setError(null); setBusy(true);
    try {
      await apiFetch('/api/3d/requests', { method: 'POST', json: {
        title: d.title.trim(), brief: d.brief.trim(),
        sizeMm: d.sizeMm ? Number(d.sizeMm) : undefined, budgetThb: d.budgetThb ? Number(d.budgetThb) : undefined,
        images: photos.map((p) => p.id),
        contact: d.name.trim().length >= 2 && d.phone ? { name: d.name.trim(), phone: d.phone.trim() } : undefined,
      } });
      draft.clear(); setSent(true);
    } catch (err) { setError(errorText(err, t)); }
    finally { setBusy(false); }
  }

  if (sent) return (
    <main className="wrap" style={{ maxWidth: 640 }}>
      <h1>{t('requestSent')}</h1><p>{t('requestSentBody')}</p>
      <Link className="btn" href={`/${lang}/3d-studio/orders`}>{t('seeMyPrints')}</Link>
    </main>
  );

  const fe = (k: keyof Draft | 'photos') => errs[k];
  return (
    <main className="wrap" style={{ maxWidth: 760 }}>
      <h1>{t('designTitle')}</h1>
      <p className="muted">{t('designLead')}</p>
      {ready && !signedIn && <p className="notice" role="status">{t('signInToContinue')} <Link href={`/${lang}/auth/login`}>{t('signIn')}</Link></p>}
      <form onSubmit={submit} className="stack section" noValidate>
        <div>
          <label className="f" htmlFor="rt">{t('titleField')}</label>
          <input id="rt" type="text" maxLength={120} value={d.title} onChange={(e) => set({ title: e.target.value })} aria-invalid={fe('title') ? true : undefined} aria-describedby="rt-h" />
          {fe('title') ? <p className="err" role="alert">{fe('title')}</p> : <p className="hint" id="rt-h">{t('titleHint')}</p>}
        </div>
        <div>
          <label className="f" htmlFor="rb">{t('briefField')}</label>
          <textarea id="rb" maxLength={3000} value={d.brief} onChange={(e) => set({ brief: e.target.value })} aria-invalid={fe('brief') ? true : undefined} aria-describedby="rb-h" style={{ minHeight: '10rem' }} />
          {fe('brief') ? <p className="err" role="alert">{fe('brief')}</p> : <p className="hint" id="rb-h">{t('briefHint')}</p>}
        </div>
        <div className="grid2">
          <div>
            <label className="f" htmlFor="rs">{t('sizeField')}</label>
            <input id="rs" type="text" inputMode="numeric" value={d.sizeMm} onChange={(e) => set({ sizeMm: e.target.value })} aria-invalid={fe('sizeMm') ? true : undefined} />
            {fe('sizeMm') && <p className="err" role="alert">{fe('sizeMm')}</p>}
          </div>
          <div>
            <label className="f" htmlFor="rbud">{t('budgetField')}</label>
            <input id="rbud" type="text" inputMode="numeric" value={d.budgetThb} onChange={(e) => set({ budgetThb: e.target.value })} aria-invalid={fe('budgetThb') ? true : undefined} />
            {fe('budgetThb') && <p className="err" role="alert">{fe('budgetThb')}</p>}
          </div>
        </div>
        <div>
          <span className="f" id="ph-l" style={{ display: 'block', fontWeight: 600 }}>{t('photos')}</span>
          <input ref={fileIn} type="file" accept="image/jpeg,image/png,image/webp" multiple hidden id="ph" onChange={(e) => addPhotos(e.target.files)} />
          <div className="row" style={{ marginTop: '.4rem' }}>
            <button type="button" className="btn secondary" disabled={photoBusy || !signedIn || photos.length >= 5} onClick={() => fileIn.current?.click()} aria-describedby="ph-h">{photoBusy ? t('uploading') : t('addPhotos')}</button>
            {photos.map((p) => (
              <span key={p.id} className="row" style={{ gap: '.4rem' }}>
                <img src={p.url} alt={p.name} width={56} height={56} style={{ objectFit: 'cover', borderRadius: 6 }} />
                <button type="button" className="linkbtn" onClick={() => setPhotos((x) => x.filter((y) => y.id !== p.id))}>{t('removePhoto')}</button>
              </span>
            ))}
          </div>
          <p className="hint" id="ph-h">{t('photosHint')}</p>
          {fe('photos') && <p className="err" role="alert">{fe('photos')}</p>}
        </div>
        <div className="grid2">
          <div><label className="f" htmlFor="rn">{t('contactName')}</label><input id="rn" type="text" autoComplete="name" value={d.name} onChange={(e) => set({ name: e.target.value })} /></div>
          <div><label className="f" htmlFor="rp">{t('contactPhone')}</label><input id="rp" type="tel" autoComplete="tel" value={d.phone} onChange={(e) => set({ phone: e.target.value })} aria-invalid={fe('phone') ? true : undefined} />
            {fe('phone') && <p className="err" role="alert">{fe('phone')}</p>}</div>
        </div>
        {error && <p className="err" role="alert">{error}</p>}
        <div className="row"><button className="btn accent" type="submit" disabled={busy || !signedIn}>{busy ? t('sending') : t('sendRequest')}</button><span className="muted small">{t('noCharge')}</span></div>
      </form>
    </main>
  );
}
