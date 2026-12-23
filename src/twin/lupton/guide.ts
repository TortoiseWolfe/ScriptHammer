/**
 * The guide layer: somebody's scan of the real space, drawn as points over the
 * plain boxes so the boxes can be corrected against it.
 *
 * It is lined up from a small JSON file of points read off the scan:
 *
 *   { "up": "-y",
 *     "size": { "a": [x,y,z], "b": [x,y,z], "metres": 1.1 },
 *     "windows": { "left": [x,y,z], "right": [x,y,z] },
 *     "face": "inside" }
 *
 * "size" is anything of known length (a door, a laser measurement). "windows"
 * are the bottom-left corner of the leftmost third-floor front window and the
 * bottom-right corner of the rightmost one, seen from the street.
 *
 * Nothing is uploaded: the file is read in the browser and never committed.
 */
import {
  BufferAttribute,
  BufferGeometry,
  Matrix4,
  Points,
  PointsMaterial,
  Quaternion,
  Vector3,
} from 'three';
import { PLYLoader } from 'three/examples/jsm/loaders/PLYLoader.js';
import { DIMENSIONS, FRONT_WINDOWS, type Vec3 } from './scene';

/** A raw capture is over 100 MB and would stall a phone. */
export const MAX_GUIDE_BYTES = 25 * 1024 * 1024;

const megabytes = (bytes: number) => (bytes / (1024 * 1024)).toFixed(1);

export function refuseGuideSize(bytes: number): string | null {
  if (bytes <= MAX_GUIDE_BYTES) return null;
  return (
    `Refused: the scan is ${megabytes(bytes)} MB and the limit is ` +
    `${megabytes(MAX_GUIDE_BYTES)} MB. Thin it first with ` +
    'scripts/lupton/thin-scan.mjs.'
  );
}

export interface Alignment {
  up: '+y' | '-y' | '+z';
  size: { a: Vec3; b: Vec3; metres: number };
  windows: { left: Vec3; right: Vec3 };
  face: 'inside' | 'outside';
}

const isVec3 = (v: unknown): v is Vec3 =>
  Array.isArray(v) && v.length === 3 && v.every((n) => Number.isFinite(n));

export function parseAlignment(text: string): Alignment {
  const raw = JSON.parse(text) as Partial<Alignment>;
  const up = raw.up ?? '+y';
  const face = raw.face ?? 'inside';
  if (!['+y', '-y', '+z'].includes(up))
    throw new Error('"up" must be +y, -y or +z');
  if (!['inside', 'outside'].includes(face))
    throw new Error('"face" must be inside or outside');
  const { size, windows } = raw;
  if (!size || !isVec3(size.a) || !isVec3(size.b) || !(size.metres > 0))
    throw new Error('"size" needs points a and b and a length in metres');
  if (!windows || !isVec3(windows.left) || !isVec3(windows.right))
    throw new Error('"windows" needs the left and right points');
  return { up, face, size, windows };
}

/** The same two window corners in the model. */
export function modelWindowPoints(face: Alignment['face']): [Vec3, Vec3] {
  const z = face === 'inside' ? -DIMENSIONS.wallThickness.value : 0;
  const y = DIMENSIONS.windowSill.value;
  return [
    [FRONT_WINDOWS[0][0], y, z],
    [FRONT_WINDOWS[FRONT_WINDOWS.length - 1][1], y, z],
  ];
}

export interface GuideFit {
  /** Takes scan coordinates to model coordinates. */
  matrix: Matrix4;
  scale: number;
  /** Degrees turned about the vertical. */
  turned: number;
  /** How far each window corner still misses, in metres. */
  miss: number;
}

export function solveGuideTransform(alignment: Alignment): GuideFit {
  const upright = new Quaternion();
  if (alignment.up === '-y')
    upright.setFromAxisAngle(new Vector3(1, 0, 0), Math.PI);
  if (alignment.up === '+z')
    upright.setFromAxisAngle(new Vector3(1, 0, 0), -Math.PI / 2);

  const stand = (p: Vec3) => new Vector3(...p).applyQuaternion(upright);
  const scanLength = stand(alignment.size.a).distanceTo(
    stand(alignment.size.b)
  );
  if (!(scanLength > 0))
    throw new Error('The two "size" points are the same point');
  const scale = alignment.size.metres / scanLength;

  const [modelLeft, modelRight] = modelWindowPoints(alignment.face).map(
    (p) => new Vector3(...p)
  );
  const scanLeft = stand(alignment.windows.left);
  const scanRight = stand(alignment.windows.right);
  const scanRun = scanRight.clone().sub(scanLeft);
  const modelRun = modelRight.clone().sub(modelLeft);
  // Heading about +y: a positive turn takes +x towards -z.
  const heading = (v: Vector3) => Math.atan2(-v.z, v.x);
  const yaw = heading(modelRun) - heading(scanRun);
  const turn = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), yaw);

  const rotation = turn.clone().multiply(upright);
  const scanMiddle = scanLeft.clone().add(scanRight).multiplyScalar(0.5);
  const modelMiddle = modelLeft.clone().add(modelRight).multiplyScalar(0.5);
  const position = modelMiddle.sub(
    scanMiddle.applyQuaternion(turn).multiplyScalar(scale)
  );
  const matrix = new Matrix4().compose(
    position,
    rotation,
    new Vector3(scale, scale, scale)
  );
  const miss = new Vector3(...alignment.windows.left)
    .applyMatrix4(matrix)
    .distanceTo(modelLeft);
  return { matrix, scale, turned: (yaw * 180) / Math.PI, miss };
}

/** Parse a PLY of points. Colours come from red/green/blue or splat f_dc. */
export function parseScan(buffer: ArrayBuffer): BufferGeometry {
  const loader = new PLYLoader();
  loader.setCustomPropertyNameMapping({
    splatColor: ['f_dc_0', 'f_dc_1', 'f_dc_2'],
  });
  const geometry = loader.parse(buffer);
  const splat = geometry.getAttribute('splatColor');
  if (splat && !geometry.getAttribute('color')) {
    const colors = new Float32Array(splat.count * 3);
    for (let i = 0; i < splat.count * 3; i++) {
      const v = 0.5 + 0.282095 * (splat.array as ArrayLike<number>)[i];
      colors[i] = Math.min(1, Math.max(0, v));
    }
    geometry.setAttribute('color', new BufferAttribute(colors, 3));
  }
  if (!geometry.getAttribute('position')?.count)
    throw new Error('The file has no points in it');
  return geometry;
}

export interface Guide {
  points: Points;
  message: string;
}

export async function loadGuide(
  scan: File,
  alignmentFile: File | null
): Promise<Guide> {
  const refused = refuseGuideSize(scan.size);
  if (refused) throw new Error(refused);
  const buffer = await scan.arrayBuffer();
  const refusedRead = refuseGuideSize(buffer.byteLength);
  if (refusedRead) throw new Error(refusedRead);

  const geometry = parseScan(buffer);
  const colored = !!geometry.getAttribute('color');
  const points = new Points(
    geometry,
    new PointsMaterial({
      size: 0.05,
      vertexColors: colored,
      color: colored ? '#ffffff' : '#ff2fb3',
    })
  );
  points.frustumCulled = false;
  const count = geometry.getAttribute('position').count.toLocaleString('en-US');

  if (!alignmentFile)
    return {
      points,
      message: `Scan shown (${count} points) but not lined up: add its alignment file.`,
    };
  const fit = solveGuideTransform(parseAlignment(await alignmentFile.text()));
  points.applyMatrix4(fit.matrix);
  return {
    points,
    message:
      `Scan lined up with the front windows (${count} points, scale ` +
      `${fit.scale.toFixed(3)}, window corners miss by ${fit.miss.toFixed(2)} m).`,
  };
}
