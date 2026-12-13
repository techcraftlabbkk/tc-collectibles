import { NextRequest, NextResponse } from 'next/server';
import { ApiError, adminClient, errorResponse, readJson, requireUser } from '@/lib/apiAuth';
import { mapRequest } from '@/lib/studioCore';
import * as v from '@/lib/validate';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const OPEN_LIMIT = 10;

export async function GET(req: NextRequest) {
  try {
    const user = await requireUser(req);
    const db = adminClient();
    const { data, error } = await db.from('print_requests').select('*').eq('user_id', user.id).order('created_at', { ascending: false }).limit(100);
    if (error) throw error;
    return NextResponse.json({ requests: (data ?? []).map((r) => mapRequest(r, db)) });
  } catch (err) { return errorResponse(err); }
}

export async function POST(req: NextRequest) {
  try {
    const user = await requireUser(req);
    const b = await readJson(req);
    const title = v.str(b.title, 'title', { min: 3, max: 120 });
    const brief = v.str(b.brief, 'brief', { min: 10, max: 3000 });
    const sizeMm = b.sizeMm === undefined || b.sizeMm === null || b.sizeMm === '' ? null : v.int(b.sizeMm, 'sizeMm', 5, 1000);
    const budgetThb = b.budgetThb === undefined || b.budgetThb === null || b.budgetThb === '' ? null : v.int(b.budgetThb, 'budgetThb', 0, 10_000_000);
    const images = b.images === undefined ? [] : b.images;
    if (!Array.isArray(images) || images.length > 5) throw new ApiError(400, 'BAD_INPUT', 'images: up to 5 photos');
    const ids = images.map((x: unknown, i: number) => v.uuid(x, `images[${i}]`));
    const contact = b.contact ? v.contact(b.contact, user.email ?? '') : { name: '', phone: '', email: user.email ?? '' };
    const db = adminClient();

    const { count } = await db.from('print_requests').select('id', { count: 'exact', head: true }).eq('user_id', user.id).in('status', ['new', 'proof_sent']);
    if ((count ?? 0) >= OPEN_LIMIT) throw new ApiError(429, 'TOO_MANY_OPEN', 'You already have several open requests. We will get to them first.');

    let paths: string[] = [];
    if (ids.length) {
      const { data: ups } = await db.from('print_uploads').select('id, path, kind').eq('user_id', user.id).in('id', ids);
      if (!ups || ups.length !== ids.length || ups.some((u: any) => u.kind !== 'image')) throw new ApiError(422, 'BAD_IMAGE', 'One of the photos was not uploaded properly.');
      paths = ids.map((id: string) => ups.find((u: any) => u.id === id)!.path);
    }
    const { data, error } = await db.from('print_requests').insert({
      user_id: user.id, title, brief, size_mm: sizeMm, budget_thb: budgetThb, image_paths: paths, contact,
    }).select('*').single();
    if (error) throw error;
    return NextResponse.json({ request: mapRequest(data, db) }, { status: 201 });
  } catch (err) { return errorResponse(err); }
}
