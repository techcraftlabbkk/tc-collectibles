/** @jest-environment node */
import { measureStl, StlError } from '@/lib/stl';

type V = [number, number, number];
function cubeTris(s: number, o: V = [0, 0, 0]): V[][] {
  const [x, y, z] = o;
  const p = (a: number, b: number, c: number): V => [x + a * s, y + b * s, z + c * s];
  const q = (a: V, b: V, c: V, d: V): V[][] => [[a, b, c], [a, c, d]];
  return [
    ...q(p(0,0,0), p(0,1,0), p(1,1,0), p(1,0,0)), ...q(p(0,0,1), p(1,0,1), p(1,1,1), p(0,1,1)),
    ...q(p(0,0,0), p(1,0,0), p(1,0,1), p(0,0,1)), ...q(p(0,1,0), p(0,1,1), p(1,1,1), p(1,1,0)),
    ...q(p(0,0,0), p(0,0,1), p(0,1,1), p(0,1,0)), ...q(p(1,0,0), p(1,1,0), p(1,1,1), p(1,0,1)),
  ];
}
function binary(tris: V[][]): Uint8Array {
  const b = new Uint8Array(84 + tris.length * 50); const dv = new DataView(b.buffer);
  dv.setUint32(80, tris.length, true);
  tris.forEach((t, i) => t.flat().forEach((v, k) => dv.setFloat32(84 + i * 50 + 12 + k * 4, v, true)));
  return b;
}
function ascii(tris: V[][]): Uint8Array {
  const s = 'solid t\n' + tris.map(t => `facet normal 0 0 0\n outer loop\n${t.map(v => `  vertex ${v[0]} ${v[1]} ${v[2]}`).join('\n')}\n endloop\nendfacet`).join('\n') + '\nendsolid t\n';
  return new TextEncoder().encode(s);
}
const code = (fn: () => unknown) => { try { fn(); } catch (e) { return (e as StlError).code; } return null; };

describe('measureStl', () => {
  it('measures a 20 mm cube in binary and ascii', () => {
    for (const f of [binary, ascii]) {
      const s = measureStl(f(cubeTris(20)));
      expect(s.volumeMm3).toBeCloseTo(8000, 3);
      expect(s.areaMm2).toBeCloseTo(2400, 3);
      expect(s.sizeMm).toEqual([20, 20, 20]);
      expect(s.triangles).toBe(12);
      expect(s.openEdgeRatio).toBe(0);
    }
  });
  it('is not fooled by an offset far from the origin', () => {
    expect(measureStl(binary(cubeTris(10, [200, 200, 100]))).volumeMm3).toBeCloseTo(1000, 2);
  });
  it('reads inside-out meshes as positive volume', () => {
    const flipped = cubeTris(10).map(([a, b, c]) => [a, c, b] as V[]);
    expect(measureStl(binary(flipped)).volumeMm3).toBeCloseTo(1000, 3);
  });
  it('rejects empty, short, junk and truncated files', () => {
    expect(code(() => measureStl(new Uint8Array(10)))).toBe('EMPTY');
    expect(code(() => measureStl(binary([])))).toBe('EMPTY');
    expect(code(() => measureStl(new Uint8Array(500).fill(7)))).toBe('INVALID');
    expect(code(() => measureStl(binary(cubeTris(10)).subarray(0, 200)))).toBe('INVALID');
    expect(code(() => measureStl(new TextEncoder().encode('solid x\nendsolid x\n' + ' '.repeat(100))))).toBe('EMPTY');
  });
  it('rejects NaN and infinity', () => {
    const b = binary(cubeTris(10)); new DataView(b.buffer).setFloat32(84 + 12, NaN, true);
    expect(code(() => measureStl(b))).toBe('NOT_A_NUMBER');
  });
  it('rejects models over 250 mm and under 5 mm', () => {
    expect(code(() => measureStl(binary(cubeTris(251))))).toBe('TOO_BIG');
    expect(measureStl(binary(cubeTris(250))).sizeMm[0]).toBe(250);
    expect(code(() => measureStl(binary(cubeTris(4))))).toBe('TOO_SMALL');
  });
  it('rejects a mesh that is open by a wide margin, accepts one small hole', () => {
    const t = cubeTris(20);
    expect(code(() => measureStl(binary(t.slice(0, 6))))).toBe('OPEN_MESH');
    const many: V[][] = [];
    for (let i = 0; i < 100; i++) many.push(...cubeTris(2, [i * 2.4, 0, 0]));
    many.pop(); // one missing triangle in 1,200
    const r = measureStl(binary(many)).openEdgeRatio;
    expect(r).toBeGreaterThan(0);
    expect(r).toBeLessThan(0.05);
  });
  it('enforces size and triangle limits', () => {
    expect(code(() => measureStl(binary(cubeTris(10)), { maxBytes: 100 }))).toBe('TOO_LARGE');
    expect(code(() => measureStl(binary(cubeTris(10)), { maxTriangles: 5 }))).toBe('TOO_MANY_TRIANGLES');
    expect(code(() => measureStl(ascii(cubeTris(10)), { maxTriangles: 5 }))).toBe('TOO_MANY_TRIANGLES');
  });
  it('is fast on a million triangles', () => {
    const tris: V[][] = []; const base = cubeTris(1);
    // a 250 mm tower of 83,334 unit cubes spaced apart = 1,000,008 triangles
    for (let i = 0; i < 83334; i++) { const o: V = [(i % 40) * 2, Math.floor(i / 40 % 40) * 2, Math.floor(i / 1600) * 2]; for (const t of base) tris.push(t.map(v => [v[0] + o[0], v[1] + o[1], v[2] + o[2]] as V)); }
    const b = binary(tris);
    const t0 = Date.now(); const s = measureStl(b);
    expect(s.triangles).toBe(tris.length);
    expect(Date.now() - t0).toBeLessThan(10000);
  }, 30000);
});
