import type { TerrainGrid } from '@/lib/manifest';
import { bilinear } from '@/world/terrainSample';

/**
 * The OVERLOOK spawn (`?spawn=overlook`): put the player and the parked bike on the
 * highest ground in the map that can see downtown, facing it. It exists for screenshots
 * and posters, so it is opt-in. Without the parameter nothing here runs and the default
 * riverfront spawn is untouched.
 *
 * Everything is derived from the baked data, never typed in by hand: the downtown centre
 * from the tallest buildings, the standpoint from the terrain grid, and "can see downtown"
 * from a line-of-sight test over the terrain and the buildings in between. The function is
 * PURE (grid + buildings in, a pose out) so it is unit-tested on a made-up grid and run on
 * the real Chattanooga data in the same test file.
 *
 * Frame: ENU metres in the same frame `elevationAt` uses. +x is east, +z is south (north is
 * -z), and the grid spans -width/2..+width/2 by -depth/2..+depth/2 about the origin.
 */

/** A building reduced to what the overlook needs: its centre, its height above the
 *  ground and roughly how far its footprint reaches from the centre. */
export interface OverlookBuilding {
  x: number;
  z: number;
  /** Height above the local ground, metres. */
  heightM: number;
  /** Half the longer side of the footprint's bounding box, metres. */
  radiusM: number;
}

export interface OverlookOptions {
  /** How many of the tallest buildings define "downtown". */
  downtownCount: number;
  /** Of those, how many are used as sight targets (the tallest ones). */
  targetCount: number;
  /** Share of the targets that must be visible for a point to "see downtown". */
  minVisibleShare: number;
  /** Eye height above the ground at the standpoint, metres. */
  eyeM: number;
  /** A target is the point this share of the way up the building. */
  targetHeightShare: number;
  /** Steepest ground a bike can stand on, degrees. */
  maxSlopeDeg: number;
  /** Closest and furthest the standpoint may be from the downtown centre, metres. */
  minRangeM: number;
  maxRangeM: number;
  /** Keep the standpoint this far off any building footprint, metres. */
  buildingMarginM: number;
  /** Buildings within this distance of a target do not hide it (the cluster itself). */
  targetClearM: number;
  /** How many candidates to test before giving up. */
  maxCandidates: number;
}

export const DEFAULT_OVERLOOK_OPTIONS: OverlookOptions = {
  downtownCount: 25,
  targetCount: 12,
  minVisibleShare: 0.75,
  eyeM: 1.5,
  targetHeightShare: 0.8,
  maxSlopeDeg: 15,
  minRangeM: 300,
  maxRangeM: 8000,
  buildingMarginM: 3,
  targetClearM: 60,
  maxCandidates: 20000,
};

export interface OverlookResult {
  /** Standpoint, ENU metres. */
  x: number;
  z: number;
  /** Ground elevation at the standpoint in the grid's own units (metres above sea level). */
  elevationM: number;
  /** Grid cell the standpoint is. */
  col: number;
  row: number;
  /** Walk-rig yaw (radians) looking at the downtown centre. North is 0, east is -PI/2. */
  yaw: number;
  /** Walk-rig pitch (radians): the slope down to downtown, plus a slight extra tilt down. */
  pitch: number;
  /** Compass bearing to downtown, degrees clockwise from north, 0..360. */
  bearingDeg: number;
  /** Downtown centre, ENU metres: the height-weighted centroid of the tallest buildings. */
  downtown: { x: number; z: number };
  /** Ground elevation at the downtown centre, same units as elevationM. */
  downtownElevationM: number;
  /** Straight-line distance to the downtown centre, metres. */
  distanceM: number;
  /** How many of the sight targets are visible from the standpoint, of how many. */
  visible: number;
  targets: number;
  /** Where the standpoint ranks among the grid's cells by height (1 = the highest cell). */
  heightRank: number;
}

/** The slight extra downward tilt added to the pitch that points at downtown, radians. */
export const OVERLOOK_EXTRA_TILT = 0.08;

/** Height-weighted centroid of the tallest `count` buildings. Null when there are none. */
export function downtownCentre(
  buildings: readonly OverlookBuilding[],
  count: number
): { x: number; z: number; tallest: OverlookBuilding[] } | null {
  const tallest = [...buildings]
    .filter((b) => Number.isFinite(b.heightM) && b.heightM > 0)
    .sort((a, b) => b.heightM - a.heightM)
    .slice(0, count);
  if (tallest.length === 0) return null;
  let w = 0;
  let sx = 0;
  let sz = 0;
  for (const b of tallest) {
    w += b.heightM;
    sx += b.x * b.heightM;
    sz += b.z * b.heightM;
  }
  return { x: sx / w, z: sz / w, tallest };
}

/** Walk-rig yaw looking from (fx,fz) towards (tx,tz). The rig looks along
 *  (-sin yaw, 0, -cos yaw), so a target due north (-z) is yaw 0. */
export function yawToward(
  fx: number,
  fz: number,
  tx: number,
  tz: number
): number {
  return Math.atan2(-(tx - fx), -(tz - fz));
}

/** Compass bearing in degrees (0 = north, 90 = east) for a walk-rig yaw. */
export function bearingForYaw(yaw: number): number {
  const deg = (-yaw * 180) / Math.PI;
  return ((deg % 360) + 360) % 360;
}

/** Spatial hash so "which buildings are near this point" is not a scan of all of them. */
class BuildingIndex {
  private readonly cell: number;
  private readonly map = new Map<string, OverlookBuilding[]>();
  private maxRadius = 0;
  constructor(buildings: readonly OverlookBuilding[], cell = 100) {
    this.cell = cell;
    for (const b of buildings) {
      const k = this.key(b.x, b.z);
      const list = this.map.get(k);
      if (list) list.push(b);
      else this.map.set(k, [b]);
      if (b.radiusM > this.maxRadius) this.maxRadius = b.radiusM;
    }
  }
  private key(x: number, z: number): string {
    return `${Math.floor(x / this.cell)},${Math.floor(z / this.cell)}`;
  }
  /** Buildings whose centre is within `reach + their own radius` of (x,z). */
  near(x: number, z: number, reach: number): OverlookBuilding[] {
    const span = Math.ceil((reach + this.maxRadius) / this.cell);
    const cx = Math.floor(x / this.cell);
    const cz = Math.floor(z / this.cell);
    const out: OverlookBuilding[] = [];
    for (let i = -span; i <= span; i++) {
      for (let j = -span; j <= span; j++) {
        const list = this.map.get(`${cx + i},${cz + j}`);
        if (!list) continue;
        for (const b of list) {
          if (Math.hypot(b.x - x, b.z - z) <= reach + b.radiusM) out.push(b);
        }
      }
    }
    return out;
  }
}

/**
 * Pick the overlook: the highest standable cell that sees downtown.
 *
 * Cells are tried from the highest down. A cell is skipped when it is on a building
 * footprint (a roof is not ground), too steep for a bike, outside the allowed range of
 * downtown, or when too few of the tallest downtown buildings are in line of sight over the
 * terrain and over the buildings in between. The first cell that passes is the answer, so
 * "highest" and "can see downtown" are both guaranteed, and `heightRank` says how many
 * higher cells were rejected on the way.
 *
 * Returns null when there are no buildings or no cell qualifies.
 */
export function computeOverlook(
  grid: TerrainGrid,
  extent: { widthM: number; depthM: number },
  buildings: readonly OverlookBuilding[],
  options: Partial<OverlookOptions> = {}
): OverlookResult | null {
  const o = { ...DEFAULT_OVERLOOK_OPTIONS, ...options };
  const { cols, rows, heights } = grid;
  const { widthM, depthM } = extent;
  if (cols < 2 || rows < 2 || heights.length < cols * rows) return null;

  const centre = downtownCentre(buildings, o.downtownCount);
  if (!centre) return null;

  const elev = (x: number, z: number) =>
    bilinear(grid, x / widthM + 0.5, 0.5 - z / depthM);
  const cellX = widthM / (cols - 1);
  const cellZ = depthM / (rows - 1);
  const index = new BuildingIndex(buildings);

  const targets = centre.tallest.slice(0, o.targetCount).map((b) => ({
    x: b.x,
    z: b.z,
    y: elev(b.x, b.z) + b.heightM * o.targetHeightShare,
  }));

  const slopeAt = (c: number, r: number): number => {
    const h = (cc: number, rr: number) =>
      heights[
        Math.min(rows - 1, Math.max(0, rr)) * cols +
          Math.min(cols - 1, Math.max(0, cc))
      ];
    // Steepest drop to any of the four neighbours. A central difference would cancel out
    // on a one-cell needle, which is exactly the ground a bike cannot stand on.
    const here = h(c, r);
    const rise = Math.max(
      Math.abs(here - h(c + 1, r)) / cellX,
      Math.abs(here - h(c - 1, r)) / cellX,
      Math.abs(here - h(c, r + 1)) / cellZ,
      Math.abs(here - h(c, r - 1)) / cellZ
    );
    return (Math.atan(rise) * 180) / Math.PI;
  };

  const sees = (
    ex: number,
    ey: number,
    ez: number,
    t: { x: number; y: number; z: number }
  ) => {
    const dist = Math.hypot(t.x - ex, t.z - ez);
    const step = Math.max(1, Math.min(cellX, cellZ) / 2);
    const n = Math.max(2, Math.ceil(dist / step));
    for (let s = 1; s < n; s++) {
      const f = s / n;
      const px = ex + (t.x - ex) * f;
      const pz = ez + (t.z - ez) * f;
      const ry = ey + (t.y - ey) * f;
      if (elev(px, pz) > ry) return false; // a ridge
      // Buildings in the way (not those standing beside the target itself).
      if (Math.hypot(t.x - px, t.z - pz) <= o.targetClearM) continue;
      for (const b of index.near(px, pz, 0)) {
        if (elev(b.x, b.z) + b.heightM > ry) return false;
      }
    }
    return true;
  };

  // Highest cells first. Sorting 84k indices is cheap and keeps the loop easy to read.
  const order = Array.from({ length: cols * rows }, (_, i) => i).sort(
    (a, b) => heights[b] - heights[a]
  );

  let tried = 0;
  for (let rank = 0; rank < order.length && tried < o.maxCandidates; rank++) {
    const k = order[rank];
    const c = k % cols;
    const r = Math.floor(k / cols);
    const x = (c / (cols - 1) - 0.5) * widthM;
    const z = (0.5 - r / (rows - 1)) * depthM;

    const range = Math.hypot(centre.x - x, centre.z - z);
    if (range < o.minRangeM || range > o.maxRangeM) continue;
    if (slopeAt(c, r) > o.maxSlopeDeg) continue;
    if (
      index
        .near(x, z, o.buildingMarginM)
        .some(
          (b) => Math.hypot(b.x - x, b.z - z) <= b.radiusM + o.buildingMarginM
        )
    ) {
      continue;
    }
    tried++;

    const ey = heights[k] + o.eyeM;
    let visible = 0;
    for (const t of targets) if (sees(x, ey, z, t)) visible++;
    if (targets.length === 0 || visible / targets.length < o.minVisibleShare) {
      continue;
    }

    const downtownElevationM = elev(centre.x, centre.z);
    const yaw = yawToward(x, z, centre.x, centre.z);
    const toDowntown = Math.atan2(downtownElevationM - heights[k], range);
    const pitch = Math.min(0, Math.max(-0.5, toDowntown - OVERLOOK_EXTRA_TILT));
    return {
      x,
      z,
      elevationM: heights[k],
      col: c,
      row: r,
      yaw,
      pitch,
      bearingDeg: bearingForYaw(yaw),
      downtown: { x: centre.x, z: centre.z },
      downtownElevationM,
      distanceM: range,
      visible,
      targets: targets.length,
      heightRank: rank + 1,
    };
  }
  return null;
}

/** `?spawn=overlook` — spawn at the overlook instead of the default. */
export function parseSpawnParam(search: string): 'overlook' | null {
  return new URLSearchParams(search).get('spawn') === 'overlook'
    ? 'overlook'
    : null;
}

/** `?range=<metres>` with `?spawn=overlook` — the furthest the standpoint may be from the
 *  downtown centre. For a closer, more readable skyline than the single highest point gives.
 *  Absent, malformed or non-positive: null, and the default range applies. */
export function parseRangeParam(search: string): number | null {
  const v = new URLSearchParams(search).get('range');
  if (v === null || v.trim() === '') return null;
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** `?clean=1` — hide every HUD and site chrome so the page is only the scene. For
 *  screenshots. Absent, or `0` / `false`, leaves the page exactly as it is. */
export function parseCleanParam(search: string): boolean {
  const v = new URLSearchParams(search).get('clean');
  if (v === null) return false;
  const t = v.trim().toLowerCase();
  return t !== '0' && t !== 'false' && t !== 'off';
}

/**
 * Which of the three spawn rules applies, in priority order. The overlook is checked first
 * so a screenshot link keeps its pose even if it also carries `?at`; with no `spawn`
 * parameter the answer is exactly what it was before this module existed: `?at` when given
 * and valid, otherwise the default home spawn.
 *
 * `overlookReady` is false when the overlook was asked for but no standpoint could be
 * found, so the player still lands somewhere sensible rather than nowhere.
 */
export function spawnSource(
  search: string,
  overlookReady: boolean,
  hasValidAt: boolean
): 'overlook' | 'at' | 'home' {
  if (parseSpawnParam(search) === 'overlook' && overlookReady)
    return 'overlook';
  return hasValidAt ? 'at' : 'home';
}

/** Wide-city building row, as `buildings-wide.json` stores it. */
export interface WideBuildingRow {
  lonLat: number[];
  heightM: number;
}

/** Reduce raw `buildings-wide.json` rows to overlook buildings, projecting each ring into
 *  the same ENU frame the renderer uses. */
export function overlookBuildingsFromWide(
  rows: readonly WideBuildingRow[],
  lonLatToEnu: (lon: number, lat: number) => [number, number]
): OverlookBuilding[] {
  const out: OverlookBuilding[] = [];
  for (const row of rows) {
    const ll = row.lonLat;
    const n = Math.floor(ll.length / 2);
    if (n < 1 || !Number.isFinite(row.heightM)) continue;
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (let i = 0; i < n; i++) {
      const [x, z] = lonLatToEnu(ll[2 * i], ll[2 * i + 1]);
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
    }
    out.push({
      x: (minX + maxX) / 2,
      z: (minZ + maxZ) / 2,
      heightM: row.heightM,
      radiusM: Math.max(maxX - minX, maxZ - minZ) / 2,
    });
  }
  return out;
}
