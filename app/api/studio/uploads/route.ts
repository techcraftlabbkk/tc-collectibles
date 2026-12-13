import { NextRequest, NextResponse } from 'next/server';
import { ApiError, adminClient, errorResponse, readJson } from '@/lib/apiAuth';
import { requireStudio } from '@/lib/studioKeys';
import { MODELS, PRODUCTS } from '@/lib/studioCore';
import { MAX_IMAGE_BYTES, MAX_UPLOAD_BYTES } from '@/lib/printConfig';
import * as v from '@/lib/validate';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MODEL_EXT: Record<string, string> = {
  'model/stl': 'stl', 'application/sla': 'stl', 'application/vnd.ms-pki.stl': 'stl', 'application/octet-stream': 'stl',
  'model/3mf': '3mf', 'application/vnd.ms-package.3dmanufacturing-3dmodel+xml': '3mf', 'model/obj': 'obj', 'model/gltf-binary': 'glb',
};
const IMAGE_EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

export async function POST(req: NextRequest) {
  try {
    await requireStudio(req);
    const b = await readJson(req);
    const kind = b.kind;
    if (kind !== 'model' && kind !== 'image') throw new ApiError(400, 'BAD_INPUT', 'kind: must be model or image');
    const contentType = v.str(b.contentType, 'contentType', { max: 100 }).toLowerCase();
    const isModel = kind === 'model';
    const ext = (isModel ? MODEL_EXT : IMAGE_EXT)[contentType];
    if (!ext) throw new ApiError(400, 'BAD_INPUT', 'contentType: not accepted for ' + kind);
    const bytes = v.int(b.bytes, 'bytes', 1, isModel ? MAX_UPLOAD_BYTES : MAX_IMAGE_BYTES);
    const path = isModel ? `studio/models/${crypto.randomUUID()}.${ext}` : `pics/${crypto.randomUUID()}.${ext}`;
    const { data, error } = await adminClient().storage.from(isModel ? MODELS : PRODUCTS).createSignedUploadUrl(path);
    if (error || !data) throw new ApiError(502, 'STORAGE', 'Could not prepare the upload. Try again.');
    return NextResponse.json({
      path, bytes,
      upload: { url: data.signedUrl, method: 'PUT', headers: { 'Content-Type': contentType } },
    }, { status: 201 });
  } catch (err) { return errorResponse(err); }
}
