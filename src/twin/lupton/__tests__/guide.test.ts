// @vitest-environment node
// (jsdom's ArrayBuffer is another realm's, and PLYLoader checks instanceof.)
/** The scan guide, proved with small made-up scans. */
import { Vector3 } from 'three';
import { describe, expect, it } from 'vitest';
import { thinPly } from '../../../../scripts/lupton/thin-scan.mjs';
import {
  loadGuide,
  MAX_GUIDE_BYTES,
  modelWindowPoints,
  parseAlignment,
  parseScan,
  refuseGuideSize,
  solveGuideTransform,
  type Alignment,
} from '../guide';
import type { Vec3 } from '../scene';

function ply(points: number[][], properties = ['x', 'y', 'z']): Buffer {
  const header =
    'ply\nformat binary_little_endian 1.0\n' +
    `element vertex ${points.length}\n` +
    properties.map((p) => `property float ${p}\n`).join('') +
    'end_header\n';
  const body = Buffer.alloc(points.length * properties.length * 4);
  points.flat().forEach((v, i) => body.writeFloatLE(v, i * 4));
  return Buffer.concat([Buffer.from(header), body]);
}

const buffer = (b: Buffer) =>
  b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;

/** A File stand-in. */
const file = (data: Buffer | string, size?: number) =>
  ({
    size: size ?? data.length,
    arrayBuffer: async () => buffer(Buffer.from(data as Buffer)),
    text: async () => String(data),
  }) as unknown as File;

describe('the size check', () => {
  it('refuses the 116 MB raw capture and takes a thin one', () => {
    expect(refuseGuideSize(116 * 1024 * 1024)).toContain('116.0 MB');
    expect(refuseGuideSize(MAX_GUIDE_BYTES)).toBeNull();
  });

  it('refuses before reading the file', async () => {
    let read = false;
    const big = {
      size: 116 * 1024 * 1024,
      arrayBuffer: async () => {
        read = true;
        return new ArrayBuffer(0);
      },
    } as unknown as File;
    await expect(loadGuide(big, null)).rejects.toThrow('Refused');
    expect(read).toBe(false);
  });
});

describe('lining the scan up', () => {
  // A scan that is upside down, half size, turned a quarter and moved.
  const [left, right] = modelWindowPoints('inside');
  const toScan = (p: Vec3): Vec3 => {
    const v = new Vector3(...p)
      .applyAxisAngle(new Vector3(0, 1, 0), Math.PI / 2)
      .multiplyScalar(0.5)
      .add(new Vector3(7, 2, -3));
    return [v.x, -v.y, -v.z];
  };
  const alignment: Alignment = {
    up: '-y',
    face: 'inside',
    size: { a: toScan([0, 0, -8]), b: toScan([1.1, 0, -8]), metres: 1.1 },
    windows: { left: toScan(left), right: toScan(right) },
  };

  it('puts the window corners and any other point back where they belong', () => {
    const fit = solveGuideTransform(alignment);
    expect(fit.scale).toBeCloseTo(2, 5);
    expect(fit.miss).toBeLessThan(1e-6);
    const table: Vec3 = [1, 0.8, -4];
    const back = new Vector3(...toScan(table)).applyMatrix4(fit.matrix);
    expect(back.distanceTo(new Vector3(...table))).toBeLessThan(1e-6);
  });

  it('refuses an alignment file that is missing points', () => {
    expect(() => parseAlignment('{"size":{}}')).toThrow('size');
    expect(() => parseAlignment(JSON.stringify(alignment))).not.toThrow();
  });

  it('loads a made-up splat scan, colours it and says how well it fits', async () => {
    const scan = ply(
      [
        [...toScan(left), 1, 0, -1],
        [...toScan(right), 1, 0, -1],
      ],
      ['x', 'y', 'z', 'f_dc_0', 'f_dc_1', 'f_dc_2']
    );
    const geometry = parseScan(buffer(scan));
    expect(geometry.getAttribute('color').getY(0)).toBeCloseTo(0.5, 5);

    const guide = await loadGuide(file(scan), file(JSON.stringify(alignment)));
    expect(guide.message).toContain('miss by 0.00 m');
    const first = new Vector3()
      .fromBufferAttribute(guide.points.geometry.getAttribute('position'), 0)
      .applyMatrix4(guide.points.matrix);
    expect(first.distanceTo(new Vector3(...left))).toBeLessThan(1e-4);
  });
});

describe('thinning a scan', () => {
  it('keeps every Nth point and fits the limit', () => {
    const points = Array.from({ length: 1000 }, (_, i) => [i, 0, 0]);
    const out: Buffer = thinPly(ply(points), 2000);
    expect(out.length).toBeLessThanOrEqual(2000);
    const geometry = parseScan(buffer(out));
    const xs = geometry.getAttribute('position');
    expect(xs.count).toBeGreaterThan(100);
    expect(xs.getX(1) - xs.getX(0)).toBeGreaterThan(1);
  });
});
