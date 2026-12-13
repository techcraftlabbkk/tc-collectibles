// Browser helper: fetch our own API with the signed-in customer's Bearer token.
import { supabase } from './supabase';

export class ApiFailure extends Error {
  constructor(public status: number, public code: string, message: string, public body: any = null) {
    super(message);
  }
}

export async function apiFetch<T = any>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  const { data } = await supabase.auth.getSession();
  const token = data?.session?.access_token;
  const headers = new Headers(init.headers);
  if (token) headers.set('Authorization', `Bearer ${token}`);
  let body = init.body;
  if (init.json !== undefined) {
    headers.set('Content-Type', 'application/json');
    body = JSON.stringify(init.json);
  }
  let res: Response;
  try {
    res = await fetch(path, { ...init, headers, body });
  } catch {
    throw new ApiFailure(0, 'NETWORK', 'Network problem');
  }
  let parsed: any = null;
  try { parsed = await res.json(); } catch { /* empty */ }
  if (!res.ok) throw new ApiFailure(res.status, parsed?.code ?? 'ERROR', parsed?.error ?? `Error ${res.status}`, parsed);
  return parsed as T;
}
