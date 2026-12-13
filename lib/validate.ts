// Small hand-written validators. Each throws ApiError(400/422) with a sentence a person can read.
import { ApiError } from './apiAuth';
import { COLOR_IDS, MATERIALS, PRICING, type OrderMaterial } from './printConfig';

const bad = (field: string, msg: string) => new ApiError(400, 'BAD_INPUT', `${field}: ${msg}`, { field });

export function str(v: unknown, field: string, o: { min?: number; max: number; optional?: boolean; pattern?: RegExp }): string {
  if (v === undefined || v === null || v === '') {
    if (o.optional) return '';
    throw bad(field, 'is required');
  }
  if (typeof v !== 'string') throw bad(field, 'must be text');
  const s = v.trim().replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
  if (s.length < (o.min ?? (o.optional ? 0 : 1))) throw bad(field, 'is too short');
  if (s.length > o.max) throw bad(field, `is too long (max ${o.max})`);
  if (o.pattern && s && !o.pattern.test(s)) throw bad(field, 'has a format we cannot accept');
  return s;
}

export function int(v: unknown, field: string, min: number, max: number, def?: number): number {
  if ((v === undefined || v === null) && def !== undefined) return def;
  if (typeof v !== 'number' || !Number.isInteger(v)) throw bad(field, 'must be a whole number');
  if (v < min || v > max) throw bad(field, `must be between ${min} and ${max}`);
  return v;
}

export function material(v: unknown): OrderMaterial {
  if (typeof v !== 'string' || !(MATERIALS as string[]).includes(v)) throw bad('material', 'must be pla, petg or tpu');
  return v as OrderMaterial;
}
export function color(v: unknown): string {
  if (typeof v !== 'string' || !COLOR_IDS.includes(v)) throw bad('color', 'is not one of our colours');
  return v;
}
export function infill(v: unknown, def = 20): number { return int(v, 'infillPercent', 5, 100, def); }
export function quantity(v: unknown, def = 1): number { return int(v, 'quantity', 1, PRICING.maxQuantity, def); }

export interface Contact { name: string; phone: string; email: string }
export interface Address { line1: string; line2: string; district: string; province: string; postcode: string }

export function contact(v: any, email: string): Omit<Contact, 'email'> & { email: string } {
  if (!v || typeof v !== 'object') throw bad('contact', 'is required');
  return {
    name: str(v.name, 'contact.name', { min: 2, max: 80 }),
    phone: str(v.phone, 'contact.phone', { min: 8, max: 20, pattern: /^[0-9+\-() ]{8,20}$/ }),
    email,
  };
}
export function address(v: any): Address {
  if (!v || typeof v !== 'object') throw bad('address', 'is required');
  return {
    line1: str(v.line1, 'address.line1', { min: 3, max: 160 }),
    line2: str(v.line2, 'address.line2', { max: 160, optional: true }),
    district: str(v.district, 'address.district', { min: 2, max: 80 }),
    province: str(v.province, 'address.province', { min: 2, max: 80 }),
    postcode: str(v.postcode, 'address.postcode', { min: 5, max: 5, pattern: /^[0-9]{5}$/ }),
  };
}

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function uuid(v: unknown, field: string): string {
  if (typeof v !== 'string' || !UUID_RE.test(v)) throw bad(field, 'is not a valid id');
  return v.toLowerCase();
}
export function idemKey(v: unknown): string {
  return str(v, 'idempotencyKey', { min: 8, max: 64, pattern: /^[A-Za-z0-9_-]+$/ });
}

/** Path inside a bucket: no "..", no leading slash, limited characters. */
export function storagePath(v: unknown, field: string, prefix?: string): string {
  const s = str(v, field, { max: 240, pattern: /^[A-Za-z0-9][A-Za-z0-9._\-\/]*$/ });
  if (s.includes('..') || s.includes('//') || s.endsWith('/')) throw bad(field, 'is not a valid path');
  if (prefix && !s.startsWith(prefix)) throw bad(field, `must be inside ${prefix}`);
  return s;
}

/** Only same-site studio paths may be used as a return address. */
export function safeReturnPath(v: unknown, locale: string): string {
  const fallback = `/${locale}/3d-studio/wallet`;
  if (typeof v !== 'string' || v.length > 200) return fallback;
  if (!new RegExp(`^/${locale}/3d-studio(/[A-Za-z0-9_\\-/]*)?(\\?[A-Za-z0-9_=&\\-]*)?$`).test(v)) return fallback;
  return v;
}
