// Strict STL measurer (binary and ascii). Pure TypeScript, no dependencies.
// Measures volume, surface area and bounds, and refuses files that cannot be priced honestly.
import { PRICING } from './printQuote';

export const STL_LIMITS = {
  maxBytes: 50 * 1024 * 1024,
  maxTriangles: 1_200_000,
  /** Share of edges that are not shared by exactly two triangles, above which the mesh is "open by a wide margin". */
  maxOpenEdgeRatio: 0.05,
} as const;

export type StlErrorCode = 'TOO_LARGE' | 'TOO_MANY_TRIANGLES' | 'EMPTY' | 'INVALID' | 'NOT_A_NUMBER' | 'OPEN_MESH' | 'TOO_BIG' | 'TOO_SMALL';

export class StlError extends Error {
  constructor(public code: StlErrorCode, message: string) { super(message); }
}

export interface StlStats {
  format: 'binary' | 'ascii';
  triangles: number;
  volumeMm3: number;
  areaMm2: number;
  min: [number, number, number];
  max: [number, number, number];
  sizeMm: [number, number, number];
  openEdgeRatio: number;
}

export function measureStl(input: ArrayBuffer | Uint8Array, limits: Partial<typeof STL_LIMITS> = {}): StlStats {
  const L = { ...STL_LIMITS, ...limits };
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.byteLength > L.maxBytes) throw new StlError('TOO_LARGE', `The file is larger than ${Math.round(L.maxBytes / 1048576)} MB.`);
  if (bytes.byteLength < 84) throw new StlError('EMPTY', 'The file is empty or too short to be an STL.');

  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const declared = dv.getUint32(80, true);
  const isBinary = 84 + declared * 50 === bytes.byteLength;
  let positions: Float32Array;
  let format: 'binary' | 'ascii';
  if (isBinary) {
    if (declared === 0) throw new StlError('EMPTY', 'The file has no triangles.');
    if (declared > L.maxTriangles) throw new StlError('TOO_MANY_TRIANGLES', `The model has too many triangles (limit ${L.maxTriangles.toLocaleString('en')}).`);
    positions = new Float32Array(declared * 9);
    let o = 84, p = 0;
    for (let t = 0; t < declared; t++, o += 50) {
      for (let k = 0; k < 9; k++) positions[p++] = dv.getFloat32(o + 12 + k * 4, true);
    }
    format = 'binary';
  } else {
    positions = parseAscii(bytes, L.maxTriangles);
    format = 'ascii';
  }
  return analyse(positions, format);
}

function parseAscii(bytes: Uint8Array, maxTriangles: number): Float32Array {
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 512)).trimStart().toLowerCase();
  if (!head.startsWith('solid')) throw new StlError('INVALID', 'This is not an STL file (binary size does not match and it is not ascii).');
  const text = new TextDecoder('utf-8').decode(bytes);
  const re = /vertex\s+([-+0-9.eE]+)\s+([-+0-9.eE]+)\s+([-+0-9.eE]+)/g;
  let buf = new Float32Array(9 * 1024);
  let n = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    if (n + 3 > buf.length) {
      if (buf.length / 9 >= maxTriangles) throw new StlError('TOO_MANY_TRIANGLES', 'The model has too many triangles.');
      const bigger = new Float32Array(Math.min(buf.length * 2, maxTriangles * 9 + 9)); bigger.set(buf); buf = bigger;
    }
    buf[n++] = Number(m[1]); buf[n++] = Number(m[2]); buf[n++] = Number(m[3]);
  }
  if (n === 0) throw new StlError('EMPTY', 'The file has no triangles.');
  if (n % 9 !== 0) throw new StlError('INVALID', 'The file is damaged: a triangle is missing a corner.');
  const facets = (text.match(/\bfacet\b/g) ?? []).length;
  if (facets !== n / 9) throw new StlError('INVALID', 'The file is damaged: triangle count does not match.');
  if (n / 9 > maxTriangles) throw new StlError('TOO_MANY_TRIANGLES', 'The model has too many triangles.');
  return buf.subarray(0, n);
}

function analyse(pos: Float32Array, format: 'binary' | 'ascii'): StlStats {
  const tris = pos.length / 9;
  if (tris === 0) throw new StlError('EMPTY', 'The file has no triangles.');
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < pos.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      const v = pos[i + k];
      if (!Number.isFinite(v)) throw new StlError('NOT_A_NUMBER', 'The file contains broken numbers (NaN or infinity).');
      if (v < min[k]) min[k] = v;
      if (v > max[k]) max[k] = v;
    }
  }
  const size = [max[0] - min[0], max[1] - min[1], max[2] - min[2]] as [number, number, number];
  const longest = Math.max(...size);
  if (longest > PRICING.maxSizeMm) throw new StlError('TOO_BIG', `The model is ${Math.round(longest)} mm long; our printers take up to ${PRICING.maxSizeMm} mm.`);
  if (longest < PRICING.minSizeMm) throw new StlError('TOO_SMALL', `The model is under ${PRICING.minSizeMm} mm. Check the units of the file (we read them as millimetres).`);

  // Volume and area in float64, measured from the middle of the box to keep numbers small.
  const cx = (min[0] + max[0]) / 2, cy = (min[1] + max[1]) / 2, cz = (min[2] + max[2]) / 2;
  let vol = 0, area = 0;
  for (let i = 0; i < pos.length; i += 9) {
    const ax = pos[i] - cx, ay = pos[i + 1] - cy, az = pos[i + 2] - cz;
    const bx = pos[i + 3] - cx, by = pos[i + 4] - cy, bz = pos[i + 5] - cz;
    const px = pos[i + 6] - cx, py = pos[i + 7] - cy, pz = pos[i + 8] - cz;
    const cxn = by * pz - bz * py, cyn = bz * px - bx * pz, czn = bx * py - by * px; // b x c
    vol += ax * cxn + ay * cyn + az * czn;
    const ux = bx - ax, uy = by - ay, uz = bz - az, vx = px - ax, vy = py - ay, vz = pz - az;
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    area += 0.5 * Math.sqrt(nx * nx + ny * ny + nz * nz);
  }
  const volumeMm3 = Math.abs(vol) / 6;
  if (!(volumeMm3 > 0) || !(area > 0)) throw new StlError('EMPTY', 'The model has no volume.');

  const openEdgeRatio = openEdges(pos, tris);
  if (openEdgeRatio > STL_LIMITS.maxOpenEdgeRatio) {
    throw new StlError('OPEN_MESH', 'The model has many holes or loose faces, so we cannot measure it. Please repair it (for example in your slicer) and upload again.');
  }
  return { format, triangles: tris, volumeMm3, areaMm2: area, min, max, sizeMm: size, openEdgeRatio };
}

/** Share of edges not used by exactly two triangles. Vertices are welded on a 1 micron grid. */
function openEdges(pos: Float32Array, tris: number): number {
  const nv = tris * 3;
  let cap = 1; while (cap < nv * 2) cap <<= 1;
  const mask = cap - 1;
  const table = new Int32Array(cap).fill(-1);
  const qx = new Int32Array(nv), qy = new Int32Array(nv), qz = new Int32Array(nv);
  const ids = new Int32Array(nv);
  let unique = 0;
  for (let i = 0; i < nv; i++) {
    const x = Math.round(pos[i * 3] * 1000), y = Math.round(pos[i * 3 + 1] * 1000), z = Math.round(pos[i * 3 + 2] * 1000);
    let h = (Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791)) & mask;
    for (;;) {
      const slot = table[h];
      if (slot === -1) { table[h] = unique; qx[unique] = x; qy[unique] = y; qz[unique] = z; ids[i] = unique++; break; }
      if (qx[slot] === x && qy[slot] === y && qz[slot] === z) { ids[i] = slot; break; }
      h = (h + 1) & mask;
    }
  }
  const keys = new Float64Array(tris * 3);
  let n = 0;
  for (let t = 0; t < tris; t++) {
    const a = ids[t * 3], b = ids[t * 3 + 1], c = ids[t * 3 + 2];
    if (a === b || b === c || a === c) continue; // degenerate triangle
    const pairs = [[a, b], [b, c], [c, a]];
    for (const [u, v] of pairs) keys[n++] = (u < v ? u : v) * 8388608 + (u < v ? v : u); // ids < 2^23 (nv <= 3.6M)
  }
  if (n === 0) return 1;
  const sorted = keys.subarray(0, n).sort();
  let open = 0, total = 0, i = 0;
  while (i < n) {
    let j = i + 1;
    while (j < n && sorted[j] === sorted[i]) j++;
    total++;
    if (j - i !== 2) open++;
    i = j;
  }
  return open / total;
}
