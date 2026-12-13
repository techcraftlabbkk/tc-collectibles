import { NextRequest, NextResponse } from 'next/server';
import { ApiError, adminClient, errorResponse, readJson, requireUser } from '@/lib/apiAuth';
import { MODELS } from '@/lib/studioCore';
import { IMAGE_TYPES, MAX_IMAGE_BYTES, MAX_UPLOAD_BYTES } from '@/lib/printConfig';
import * as v from '@/lib/validate';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const DAILY_UPLOADS = 40;

export async function POST(req: NextRequest) {
  try {
    const user = await requireUser(req);
    const b = await readJson(req);
    const kind = b.kind === undefined ? 'model' : b.kind;
    if (kind !== 'model' && kind !== 'image') throw new ApiError(400, 'BAD_INPUT', 'kind: must be model or image');
    const fileName = v.str(b.fileName, 'fileName', { min: 1, max: 120 });
    let contentType = 'application/octet-stream';
    if (kind === 'model') {
      if (!/\.stl$/i.test(fileName)) throw new ApiError(422, 'NOT_STL', 'Please upload an STL file. Other formats can be sent to us as a design request.');
    } else {
      contentType = v.str(b.contentType, 'contentType', { max: 40 }).toLowerCase();
      if (!(IMAGE_TYPES as readonly string[]).includes(contentType)) throw new ApiError(422, 'BAD_IMAGE', 'Photos must be JPG, PNG or WebP.');
    }
    const bytes = v.int(b.bytes, 'bytes', 1, kind === 'model' ? MAX_UPLOAD_BYTES : MAX_IMAGE_BYTES);
    const db = adminClient();
    const since = new Date(Date.now() - 86_400_000).toISOString();
    const { count } = await db.from('print_uploads').select('id', { count: 'exact', head: true }).eq('user_id', user.id).gte('created_at', since);
    if ((count ?? 0) >= DAILY_UPLOADS) throw new ApiError(429, 'DAILY_LIMIT', 'That is a lot of uploads for one day. Please try again tomorrow.');

    const id = crypto.randomUUID();
    const safe = fileName.replace(/[^A-Za-z0-9._-]+/g, '_').replace(/\.{2,}/g, '_').replace(/^\.+/, '').slice(-80) || 'file';
    const path = `${user.id}/${id}/${safe}`;
    const { error: insErr } = await db.from('print_uploads').insert({ id, user_id: user.id, kind, file_name: fileName, content_type: contentType, path, bytes });
    if (insErr) throw insErr;
    const { data, error } = await db.storage.from(MODELS).createSignedUploadUrl(path);
    if (error || !data) throw new ApiError(502, 'STORAGE', 'Could not prepare the upload. Please try again.');
    return NextResponse.json({ id, upload: { url: data.signedUrl, method: 'PUT', headers: { 'Content-Type': contentType } } }, { status: 201 });
  } catch (err) { return errorResponse(err); }
}
