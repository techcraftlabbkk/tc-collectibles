// Parsing and preparing owner product input (create and patch).
import type { SupabaseClient } from '@supabase/supabase-js';
import { ApiError } from './apiAuth';
import { MODELS, measureStored, type Stats } from './studioCore';
import { COLOR_IDS, MATERIALS } from './printConfig';
import * as v from './validate';

export interface ProductInput {
  nameEn?: string; nameTh?: string; descriptionEn?: string; descriptionTh?: string;
  modelPath?: string | null; imagePaths?: string[]; materials?: string[]; colors?: string[];
  priceMode?: 'auto' | 'fixed'; priceThb?: number | null; active?: boolean;
}

export function parseProductInput(b: Record<string, any>, partial: boolean): ProductInput {
  const has = (k: string) => b[k] !== undefined;
  const need = (k: string) => { if (!partial && !has(k)) throw new ApiError(400, 'BAD_INPUT', `${k}: is required`); return has(k); };
  const o: ProductInput = {};
  if (need('nameEn')) o.nameEn = v.str(b.nameEn, 'nameEn', { min: 2, max: 120 });
  if (need('nameTh')) o.nameTh = v.str(b.nameTh, 'nameTh', { min: 2, max: 120 });
  if (has('descriptionEn')) o.descriptionEn = v.str(b.descriptionEn, 'descriptionEn', { max: 2000, optional: true });
  if (has('descriptionTh')) o.descriptionTh = v.str(b.descriptionTh, 'descriptionTh', { max: 2000, optional: true });
  if (need('modelPath')) o.modelPath = b.modelPath === null ? null : v.storagePath(b.modelPath, 'modelPath', 'studio/');
  if (need('imagePaths')) {
    if (!Array.isArray(b.imagePaths) || b.imagePaths.length > 4) throw new ApiError(400, 'BAD_INPUT', 'imagePaths: 0 to 4 pictures');
    o.imagePaths = b.imagePaths.map((p: unknown, i: number) => v.storagePath(p, `imagePaths[${i}]`, 'pics/'));
  }
  if (need('materials')) {
    if (!Array.isArray(b.materials) || b.materials.length < 1) throw new ApiError(400, 'BAD_INPUT', 'materials: choose at least one');
    o.materials = Array.from(new Set(b.materials.map((m: unknown) => v.material(m))));
  }
  if (has('colors')) {
    if (!Array.isArray(b.colors) || b.colors.length > 12) throw new ApiError(400, 'BAD_INPUT', 'colors: up to 12');
    o.colors = Array.from(new Set(b.colors.map((c: unknown) => v.color(c))));
  }
  if (need('priceMode')) {
    if (b.priceMode !== 'auto' && b.priceMode !== 'fixed') throw new ApiError(400, 'BAD_INPUT', 'priceMode: auto or fixed');
    o.priceMode = b.priceMode;
  }
  if (has('priceThb')) o.priceThb = b.priceThb === null ? null : v.int(b.priceThb, 'priceThb', 1, 1_000_000);
  if (has('active')) { if (typeof b.active !== 'boolean') throw new ApiError(400, 'BAD_INPUT', 'active: true or false'); o.active = b.active; }
  else if (!partial) o.active = false;
  void COLOR_IDS; void MATERIALS;
  return o;
}

/** Turns input into a table row. Measures the model when it changes. Refuses what cannot be sold. */
export async function prepareProduct(db: SupabaseClient, i: ProductInput, cur: any | null): Promise<Record<string, unknown>> {
  const row: Record<string, unknown> = {};
  if (i.nameEn !== undefined) row.name_en = i.nameEn;
  if (i.nameTh !== undefined) row.name_th = i.nameTh;
  if (i.descriptionEn !== undefined) row.description_en = i.descriptionEn;
  if (i.descriptionTh !== undefined) row.description_th = i.descriptionTh;
  if (i.imagePaths !== undefined) row.image_paths = i.imagePaths;
  if (i.materials !== undefined) row.materials = i.materials;
  if (i.colors !== undefined) row.colors = i.colors;
  if (i.priceMode !== undefined) row.price_mode = i.priceMode;
  if (i.priceThb !== undefined) row.price_thb = i.priceThb;
  if (i.active !== undefined) row.active = i.active;

  const mode = (i.priceMode ?? cur?.price_mode) as 'auto' | 'fixed';
  const price = i.priceThb !== undefined ? i.priceThb : cur?.price_thb;
  if (mode === 'fixed' && !price) throw new ApiError(400, 'BAD_INPUT', 'priceThb: a fixed price needs an amount');
  if (mode === 'auto') row.price_thb = null;

  const modelPath = i.modelPath !== undefined ? i.modelPath : cur?.model_path;
  if (i.modelPath !== undefined) {
    row.model_path = i.modelPath;
    row.stats = null;
    if (i.modelPath) {
      try { const s: Stats = await measureStored(db, MODELS, i.modelPath); row.stats = { ...s, fileName: i.modelPath.split('/').pop() }; }
      catch (e) { if (mode === 'auto' || !(e instanceof ApiError) || e.code === 'NO_FILE') throw e; }
    }
  }
  const stats = 'stats' in row ? row.stats : cur?.stats;
  if (mode === 'auto' && !stats) throw new ApiError(422, 'NOT_MEASURED', 'An automatic price needs an STL we can measure. Send an STL, or choose a fixed price.');
  const willBeActive = i.active !== undefined ? i.active : cur?.active;
  if (willBeActive && !modelPath) throw new ApiError(422, 'NO_MODEL', 'A product needs a model file before it can go on sale.');
  const imgs = (row.image_paths ?? cur?.image_paths ?? []) as string[];
  if (willBeActive && imgs.length === 0) throw new ApiError(422, 'NO_PICTURE', 'A product needs at least one picture before it can go on sale.');
  return row;
}
