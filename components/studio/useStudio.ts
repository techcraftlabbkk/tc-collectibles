'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useParams } from 'next/navigation';
import { supabase } from '@/lib/supabase';
import { apiFetch, ApiFailure } from '@/lib/apiFetch';
import { translate, type Lang, type TextKey } from '@/lib/studioText';

export function useLang(): Lang {
  const p = useParams();
  return p?.locale === 'th' ? 'th' : 'en';
}
export function useT() {
  const lang = useLang();
  return { lang, t: (k: TextKey, vars?: Record<string, string | number>) => translate(lang, k, vars) };
}

/** Signed-in state. `ready` is false until the browser has looked for a session. */
export function useSession() {
  const [ready, setReady] = useState(false);
  const [signedIn, setSignedIn] = useState(false);
  const [email, setEmail] = useState('');
  useEffect(() => {
    let live = true;
    supabase.auth.getSession().then(({ data }) => {
      if (!live) return;
      setSignedIn(!!data.session); setEmail(data.session?.user?.email ?? ''); setReady(true);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => { setSignedIn(!!s); setEmail(s?.user?.email ?? ''); });
    return () => { live = false; sub.subscription.unsubscribe(); };
  }, []);
  return { ready, signedIn, email };
}

export function useBalance(enabled: boolean) {
  const [balance, setBalance] = useState<number | null>(null);
  const refresh = useCallback(async () => {
    try { const d = await apiFetch<{ balance: number }>('/api/3d/wallet/balance'); setBalance(d.balance); return d.balance; }
    catch { return null; }
  }, []);
  useEffect(() => { if (enabled) refresh(); }, [enabled, refresh]);
  return { balance, refresh, setBalance };
}

/** Human sentence for a failed call. */
export function errorText(e: unknown, t: ReturnType<typeof useT>['t']): string {
  if (e instanceof ApiFailure) {
    if (e.status === 0) return t('e_network');
    if (e.status === 401) return t('e_unauth');
    if (e.status === 429 && e.code !== 'DAILY_LIMIT') return t('e_limit');
    return e.message || t('e_generic');
  }
  return t('e_generic');
}

/** Small draft store in localStorage, so a top-up trip never loses what was typed. */
export function useDraft<T extends object>(key: string, initial: T) {
  const [value, setValue] = useState<T>(initial);
  const [loaded, setLoaded] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    try { const raw = localStorage.getItem(key); if (raw) setValue((v) => ({ ...v, ...JSON.parse(raw) })); } catch { /* ignore */ }
    setLoaded(true);
  }, [key]);
  useEffect(() => {
    if (!loaded) return;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* ignore */ } }, 250);
    return () => { if (timer.current) clearTimeout(timer.current); };
  }, [value, key, loaded]);
  const flush = useCallback((v: T) => { try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* ignore */ } }, [key]);
  const clear = useCallback(() => { try { localStorage.removeItem(key); } catch { /* ignore */ } setValue(initial); }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return { value, setValue, loaded, flush, clear };
}

export const newKey = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `k${Date.now()}${Math.random().toString(36).slice(2)}`);
