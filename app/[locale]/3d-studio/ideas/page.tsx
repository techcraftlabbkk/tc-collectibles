'use client';
import Link from 'next/link';
import { useEffect, useMemo, useRef, useState } from 'react';
import { apiFetch, ApiFailure } from '@/lib/apiFetch';
import { IMAGE_TYPES, MAX_IMAGE_BYTES } from '@/lib/printConfig';
import { errorText, useSession, useT } from '@/components/studio/useStudio';

interface Model { id: string; name: string; category: string; thumbnail_url: string | null; source: string; source_url: string | null; license: string }
interface Job { jobId: string; status: string; progress: number; thumbnailUrl?: string | null }
type Tab = 'catalogue' | 'ai' | 'photo';

export default function IdeasPage() {
  const { t, lang } = useT();
  const { signedIn } = useSession();
  const [tab, setTab] = useState<Tab>('catalogue');
  const [models, setModels] = useState<Model[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [q, setQ] = useState('');
  const [cat, setCat] = useState('');
  const [prompt, setPrompt] = useState('');
  const [style, setStyle] = useState('realistic');
  const [job, setJob] = useState<Job | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const photoIn = useRef<HTMLInputElement>(null);
  const quoteHref = (title: string, brief: string) => `/${lang}/3d-studio/design?title=${encodeURIComponent(title.slice(0, 120))}&brief=${encodeURIComponent(brief.slice(0, 600))}`;

  useEffect(() => {
    fetch('/api/3d/catalogue?limit=200').then((r) => r.json()).then((d) => setModels(d.models ?? [])).catch(() => setFailed(true));
  }, []);
  const cats = useMemo(() => Array.from(new Set((models ?? []).map((m) => m.category))).sort(), [models]);
  const shown = useMemo(() => (models ?? []).filter((m) => (!cat || m.category === cat) && (!q.trim() || m.name.toLowerCase().includes(q.trim().toLowerCase()))).slice(0, 60), [models, q, cat]);

  useEffect(() => {
    if (!job || ['succeeded', 'failed', 'expired'].includes(job.status)) return;
    const iv = setInterval(async () => {
      try { const d = await apiFetch<Job>(`/api/3d/meshy/status/${job.jobId}`); setJob((j) => (j ? { ...j, ...d } : j)); } catch { /* retry */ }
    }, 4000);
    return () => clearInterval(iv);
  }, [job?.jobId, job?.status]); // eslint-disable-line

  async function start(fn: () => Promise<{ jobId: string }>) {
    setErr(null); setBusy(true); setJob(null);
    try { const r = await fn(); setJob({ jobId: r.jobId, status: 'pending', progress: 0 }); }
    catch (e) { setErr(e instanceof ApiFailure && e.code === 'DAILY_LIMIT' ? t('aiLimit') : errorText(e, t)); }
    finally { setBusy(false); }
  }
  const fromText = () => start(() => apiFetch('/api/3d/meshy/generate', { method: 'POST', json: { prompt, artStyle: style } }));
  async function fromPhoto(f?: File) {
    if (!f) return;
    if (!(IMAGE_TYPES as readonly string[]).includes(f.type) || f.size > MAX_IMAGE_BYTES) { setErr(t('badPhoto')); return; }
    await start(async () => {
      const up = await apiFetch<{ id: string; upload: { url: string; method: string; headers: Record<string, string> } }>('/api/3d/uploads', { method: 'POST', json: { kind: 'image', fileName: f.name, contentType: f.type, bytes: f.size } });
      const put = await fetch(up.upload.url, { method: up.upload.method, headers: up.upload.headers, body: f });
      if (!put.ok) throw new ApiFailure(put.status, 'UPLOAD', t('e_generic'));
      return apiFetch('/api/3d/meshy/image-to-3d', { method: 'POST', json: { uploadId: up.id } });
    });
  }

  const tabs: [Tab, string][] = [['catalogue', t('tabCatalogue')], ['ai', t('tabAi')], ['photo', t('tabPhoto')]];
  return (
    <main className="wrap">
      <h1>{t('ideasTitle')}</h1>
      <p className="muted" style={{ maxWidth: '42rem' }}>{t('ideasLead')}</p>
      <div className="tabs" role="tablist">
        {tabs.map(([id, label]) => <button key={id} role="tab" aria-selected={tab === id} onClick={() => { setTab(id); setErr(null); }}>{label}</button>)}
      </div>

      {tab === 'catalogue' && (
        <div className="stack">
          <div className="grid2">
            <div><label className="f" htmlFor="q">{t('search')}</label><input id="q" type="text" value={q} onChange={(e) => setQ(e.target.value)} /></div>
            <div><label className="f" htmlFor="cat">{t('allCategories')}</label>
              <select id="cat" value={cat} onChange={(e) => setCat(e.target.value)}><option value="">{t('allCategories')}</option>{cats.map((c) => <option key={c}>{c}</option>)}</select></div>
          </div>
          {failed && <p className="err" role="alert">{t('couldNotLoad')}</p>}
          {!models && !failed && <p className="muted" role="status">{t('loading')}…</p>}
          <ul className="cards">
            {shown.map((m) => (
              <li key={m.id}>
                {m.thumbnail_url ? <img className="photo" src={m.thumbnail_url} alt="" loading="lazy" referrerPolicy="no-referrer" /> : <div className="photo" />}
                <h3 style={{ marginTop: '.6rem' }}>{m.name}</h3>
                <p className="muted small">{m.category} · {t('license')}: {m.license}</p>
                <div className="row">
                  <Link className="btn secondary" href={quoteHref(m.name, `Please quote a print of "${m.name}" (${m.source}). ${m.source_url ?? ''}`)}>{t('askQuote')}</Link>
                  {m.source_url && <a className="small" href={m.source_url} target="_blank" rel="noopener noreferrer">{t('sourcePage')}</a>}
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      {tab !== 'catalogue' && (
        <div className="stack" style={{ maxWidth: 640 }}>
          {!signedIn && <p className="notice" role="status">{t('signInToContinue')} <Link href={`/${lang}/auth/login`}>{t('signIn')}</Link></p>}
          {tab === 'ai' ? (
            <>
              <div><label className="f" htmlFor="ap">{t('aiPrompt')}</label><textarea id="ap" maxLength={500} value={prompt} onChange={(e) => setPrompt(e.target.value)} /></div>
              <div style={{ maxWidth: 260 }}><label className="f" htmlFor="as">{t('aiStyle')}</label>
                <select id="as" value={style} onChange={(e) => setStyle(e.target.value)}>
                  <option value="realistic">{t('styleRealistic')}</option><option value="cartoon">{t('styleCartoon')}</option>
                  <option value="sculpture">{t('styleSculpture')}</option><option value="pbr">{t('stylePbr')}</option></select></div>
              <button className="btn" disabled={busy || !signedIn || prompt.trim().length < 3} onClick={fromText}>{t('aiGo')}</button>
            </>
          ) : (
            <>
              <input ref={photoIn} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(e) => { fromPhoto(e.target.files?.[0]); e.target.value = ''; }} />
              <button className="btn" disabled={busy || !signedIn} onClick={() => photoIn.current?.click()}>{t('convertPhoto')}</button>
            </>
          )}
          {err && <p className="err" role="alert">{err}</p>}
          {job && (
            <div role="status" aria-live="polite">
              {job.status === 'succeeded' ? <p><strong>{t('aiDone')}</strong></p> : job.status === 'failed' || job.status === 'expired' ? <p className="err">{t('aiFailed')}</p> : <p>{t('aiWorking')}… {job.progress}%</p>}
              {job.thumbnailUrl && <img className="photo" src={job.thumbnailUrl} alt="" />}
              {job.status === 'succeeded' && (<><p className="muted small">{t('aiQuoteNote')}</p>
                <Link className="btn accent" href={quoteHref(tab === 'ai' ? prompt : 'AI model from my photo', `AI model ${job.jobId} (${tab === 'ai' ? prompt : 'from photo'}). Please quote a print.`)}>{t('askQuote')}</Link></>)}
            </div>
          )}
        </div>
      )}
    </main>
  );
}
