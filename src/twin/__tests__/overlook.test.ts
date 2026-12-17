import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { TerrainGrid, Manifest } from '@/lib/manifest';
import { createProjection } from '@/lib/enu';
import { elevationAt, minElevation } from '@/world/terrainSample';
import { parseAtParam, yawForBearing } from '@/lib/twin-location';
import {
  computeOverlook,
  downtownCentre,
  overlookBuildingsFromWide,
  parseCleanParam,
  parseRangeParam,
  parseSpawnParam,
  spawnSource,
  yawToward,
  type OverlookBuilding,
  type WideBuildingRow,
} from '../overlook';

/**
 * A 21 x 21 grid, 1000 m on a side, so a cell is 50 m. Flat at 100 m, with two hills added
 * by the tests. Downtown is made by a few tall buildings near the middle.
 */
const COLS = 21;
const WIDTH = 1000;
const EXTENT = { widthM: WIDTH, depthM: WIDTH };

function makeGrid(
  bumps: { col: number; row: number; h: number }[]
): TerrainGrid {
  const heights = new Array(COLS * COLS).fill(100);
  for (const b of bumps) heights[b.row * COLS + b.col] = b.h;
  return { cols: COLS, rows: COLS, heights };
}
const cellX = (c: number) => (c / (COLS - 1) - 0.5) * WIDTH;
const cellZ = (r: number) => (0.5 - r / (COLS - 1)) * WIDTH;

const tower = (x: number, z: number, heightM: number): OverlookBuilding => ({
  x,
  z,
  heightM,
  radiusM: 10,
});
// Downtown: three towers around (0, 0), the tallest slightly east.
const DOWNTOWN: OverlookBuilding[] = [
  tower(0, 0, 80),
  tower(40, 0, 100),
  tower(-40, 20, 60),
];
const OPTS = {
  minRangeM: 100,
  maxSlopeDeg: 89,
  targetCount: 3,
  downtownCount: 3,
};

describe('computeOverlook — on a made-up grid', () => {
  it('puts the downtown centre at the height-weighted centroid of the tallest buildings', () => {
    const c = downtownCentre(DOWNTOWN, 3)!;
    expect(c.x).toBeCloseTo((0 * 80 + 40 * 100 + -40 * 60) / 240, 6);
    expect(c.z).toBeCloseTo((0 * 80 + 0 * 100 + 20 * 60) / 240, 6);
    // A short building does not move it once the cut-off excludes it.
    const withShort = [...DOWNTOWN, tower(400, 400, 5)];
    expect(downtownCentre(withShort, 3)!.x).toBeCloseTo(c.x, 6);
  });

  it('picks the highest cell that can see downtown', () => {
    // Two hills; the east one is higher and has a clear view of the towers.
    const grid = makeGrid([
      { col: 18, row: 10, h: 300 }, // east, 450 m from centre
      { col: 2, row: 10, h: 200 }, // west, lower
    ]);
    const r = computeOverlook(grid, EXTENT, DOWNTOWN, OPTS)!;
    expect(r).not.toBeNull();
    expect([r.col, r.row]).toEqual([18, 10]);
    expect(r.elevationM).toBe(300);
    expect(r.heightRank).toBe(1);
    expect(r.visible).toBe(r.targets);
  });

  it('rejects a taller peak that has a ridge between it and downtown', () => {
    // The tallest hill (400) is hidden behind a 300 m wall at col 13; the lower hill to the
    // west (350) sees downtown cleanly. The hidden peak must lose, and the wall itself is
    // lower than the west hill, so it does not win either.
    const wall = [8, 9, 10, 11, 12].map((row) => ({ col: 13, row, h: 300 }));
    const grid = makeGrid([
      { col: 18, row: 10, h: 400 },
      ...wall,
      { col: 2, row: 10, h: 350 },
    ]);
    const r = computeOverlook(grid, EXTENT, DOWNTOWN, OPTS)!;
    expect(r).not.toBeNull();
    expect([r.col, r.row]).toEqual([2, 10]);
    expect(r.elevationM).toBe(350);
    // Not the highest cell on the map, and it knows it.
    expect(r.heightRank).toBeGreaterThan(1);
  });

  it('does not stand on a building footprint', () => {
    // The highest cell of all is under a wide building; the next hill is bare ground.
    const grid = makeGrid([
      { col: 18, row: 10, h: 300 },
      { col: 2, row: 10, h: 200 },
    ]);
    const roofed: OverlookBuilding[] = [
      ...DOWNTOWN,
      { x: cellX(18), z: cellZ(10), heightM: 10, radiusM: 30 },
    ];
    const r = computeOverlook(grid, EXTENT, roofed, OPTS)!;
    expect([r.col, r.row]).toEqual([2, 10]);
  });

  it('does not stand on ground too steep for a bike', () => {
    const grid = makeGrid([
      { col: 18, row: 10, h: 300 },
      { col: 2, row: 10, h: 130 },
    ]);
    const r = computeOverlook(grid, EXTENT, DOWNTOWN, {
      ...OPTS,
      maxSlopeDeg: 20,
    })!;
    // The 300 m spike is a ~75° needle on this grid, so a gentler cell wins.
    expect(r.elevationM).toBeLessThan(300);
  });

  it('a building in the way hides downtown too, not just a ridge', () => {
    const grid = makeGrid([
      { col: 18, row: 10, h: 300 },
      { col: 2, row: 10, h: 200 },
    ]);
    // A 500 m slab between the east hill and downtown.
    const slab: OverlookBuilding = { x: 250, z: 0, heightM: 500, radiusM: 20 };
    const r = computeOverlook(grid, EXTENT, [...DOWNTOWN, slab], {
      ...OPTS,
      downtownCount: 4,
      targetCount: 3,
    });
    // The slab is now the tallest building and part of "downtown"; assert only that the
    // east hill, which looks straight through it, is not chosen as seeing the other towers.
    expect(r === null || r.col !== 18 || r.row !== 10).toBe(true);
  });

  it('heading points at the centroid, with a slight downward pitch', () => {
    const grid = makeGrid([{ col: 18, row: 10, h: 300 }]);
    const r = computeOverlook(grid, EXTENT, DOWNTOWN, OPTS)!;
    const c = downtownCentre(DOWNTOWN, 3)!;
    // Walk the rig's look vector (-sin yaw, -cos yaw) from the standpoint: it must land on
    // the centroid.
    const d = Math.hypot(c.x - r.x, c.z - r.z);
    expect(r.x - Math.sin(r.yaw) * d).toBeCloseTo(c.x, 3);
    expect(r.z - Math.cos(r.yaw) * d).toBeCloseTo(c.z, 3);
    expect(r.yaw).toBeCloseTo(yawToward(r.x, r.z, c.x, c.z), 10);
    // East of downtown, so it looks west: bearing 270°.
    expect(r.bearingDeg).toBeGreaterThan(260);
    expect(r.bearingDeg).toBeLessThan(280);
    // Downhill to downtown, so the pitch is negative; and never looking up.
    expect(r.pitch).toBeLessThan(0);
    expect(r.pitch).toBeGreaterThanOrEqual(-0.5);
  });

  it('is null with no buildings, or when nothing sees downtown', () => {
    expect(computeOverlook(makeGrid([]), EXTENT, [], OPTS)).toBeNull();
    expect(
      computeOverlook(makeGrid([]), EXTENT, DOWNTOWN, {
        ...OPTS,
        minRangeM: 5000,
      })
    ).toBeNull();
  });
});

describe('spawn parameters', () => {
  it('?spawn=overlook is the only value that opts in', () => {
    expect(parseSpawnParam('?spawn=overlook')).toBe('overlook');
    expect(parseSpawnParam('?walk&spawn=overlook&clean=1')).toBe('overlook');
    expect(parseSpawnParam('')).toBeNull();
    expect(parseSpawnParam('?spawn=home')).toBeNull();
    expect(parseSpawnParam('?spawn=')).toBeNull();
    expect(parseSpawnParam('?overlook')).toBeNull();
  });

  it('?clean is off unless asked for', () => {
    expect(parseRangeParam('')).toBeNull();
    expect(parseRangeParam('?range=abc')).toBeNull();
    expect(parseRangeParam('?range=-5')).toBeNull();
    expect(parseRangeParam('?range=3000')).toBe(3000);
    expect(parseCleanParam('')).toBe(false);
    expect(parseCleanParam('?walk')).toBe(false);
    expect(parseCleanParam('?clean=0')).toBe(false);
    expect(parseCleanParam('?clean=false')).toBe(false);
    expect(parseCleanParam('?clean=1')).toBe(true);
    expect(parseCleanParam('?clean')).toBe(true);
  });

  it('the default spawn is unchanged without the parameter', () => {
    // No parameter: the home spawn, whether or not an overlook happens to be computed.
    expect(spawnSource('', false, false)).toBe('home');
    expect(spawnSource('?walk', true, false)).toBe('home');
    expect(spawnSource('?diorama&walk&hour=18', true, false)).toBe('home');
    // ?at still wins over home exactly as before, overlook or no overlook.
    expect(spawnSource('?at=35.05,-85.31', true, true)).toBe('at');
    expect(parseAtParam('?at=35.05,-85.31')).not.toBeNull();
    // Malformed ?at falls through to home, as before.
    expect(parseAtParam('?at=abc')).toBeNull();
    expect(spawnSource('?at=abc', false, false)).toBe('home');
  });

  it('the overlook wins over ?at and home when asked for, and falls back when it is not found', () => {
    expect(spawnSource('?spawn=overlook', true, false)).toBe('overlook');
    expect(spawnSource('?spawn=overlook&at=35.05,-85.31', true, true)).toBe(
      'overlook'
    );
    expect(spawnSource('?spawn=overlook', false, false)).toBe('home');
    expect(spawnSource('?spawn=overlook&at=35.05,-85.31', false, true)).toBe(
      'at'
    );
  });
});

describe('computeOverlook — on the real Chattanooga data', () => {
  const dir = join(process.cwd(), 'public/twins/chatt');
  const read = <T>(f: string) =>
    JSON.parse(readFileSync(join(dir, f), 'utf8')) as T;
  const manifest = read<Manifest>('manifest.json');
  const grid = read<TerrainGrid>('terrain-wide.json');
  const wide = read<WideBuildingRow[]>('buildings-wide.json');
  const box = manifest.atlasBox!;
  const proj = createProjection(box, manifest.vectorOffsetM);
  const { widthM, depthM } = proj.groundSize();
  const buildings = overlookBuildingsFromWide(wide, proj.lonLatToEnu);
  const result = computeOverlook(grid, { widthM, depthM }, buildings)!;

  it('finds an overlook', () => {
    expect(result).not.toBeNull();
  });

  it('is the highest ground that sees downtown, and says how it was chosen', () => {
    const [lon, lat] = proj.enuToLonLat(result.x, result.z);
    const [dLon, dLat] = proj.enuToLonLat(result.downtown.x, result.downtown.z);
    const wideManifest = { ...manifest, groundWm: widthM, groundHm: depthM };
    const sceneY =
      elevationAt(grid, wideManifest, result.x, result.z) - minElevation(grid);
    const line = [
      `OVERLOOK lat=${lat.toFixed(6)} lon=${lon.toFixed(6)}`,
      `elevation=${result.elevationM.toFixed(1)} m (scene y ${sceneY.toFixed(1)})`,
      `cell=${result.col},${result.row} heightRank=${result.heightRank} of ${grid.cols * grid.rows}`,
      `downtown lat=${dLat.toFixed(6)} lon=${dLon.toFixed(6)} ground=${result.downtownElevationM.toFixed(1)} m`,
      `distance=${Math.round(result.distanceM)} m bearing=${result.bearingDeg.toFixed(1)} deg`,
      `yaw=${result.yaw.toFixed(4)} pitch=${result.pitch.toFixed(4)}`,
      `sees ${result.visible}/${result.targets} of the tallest towers`,
    ].join(' | ');
    console.log(line);
    // Higher than the whole urban core, and well above downtown's own ground.
    expect(result.elevationM).toBeGreaterThan(result.downtownElevationM + 50);
    expect(result.visible / result.targets).toBeGreaterThanOrEqual(0.75);
  });

  it('sits inside the map and not on a building', () => {
    expect(Math.abs(result.x)).toBeLessThanOrEqual(widthM / 2);
    expect(Math.abs(result.z)).toBeLessThanOrEqual(depthM / 2);
    const onRoof = buildings.some(
      (b) => Math.hypot(b.x - result.x, b.z - result.z) <= b.radiusM + 3
    );
    expect(onRoof).toBe(false);
  });

  it('downtown is the Republic Centre area, and the heading looks at it', () => {
    const [dLon, dLat] = proj.enuToLonLat(result.downtown.x, result.downtown.z);
    // Within a few hundred metres of Market St / 8th St, where the tallest towers stand.
    expect(Math.abs(dLat - 35.0475)).toBeLessThan(0.004);
    expect(Math.abs(dLon - -85.3095)).toBeLessThan(0.004);
    const d = Math.hypot(
      result.downtown.x - result.x,
      result.downtown.z - result.z
    );
    expect(result.x - Math.sin(result.yaw) * d).toBeCloseTo(
      result.downtown.x,
      1
    );
    expect(result.z - Math.cos(result.yaw) * d).toBeCloseTo(
      result.downtown.z,
      1
    );
    // ?face=<bearing> reproduces the same heading.
    // (compared as an angle difference, since yaw and bearing wrap differently)
    expect(Math.cos(yawForBearing(result.bearingDeg) - result.yaw)).toBeCloseTo(
      1,
      6
    );
  });

  it.each([3000, 4000])(
    'with a %i m range cap it picks the highest ground that sees downtown within it',
    (cap) => {
      const near = computeOverlook(grid, { widthM, depthM }, buildings, {
        maxRangeM: cap,
      })!;
      expect(near).not.toBeNull();
      expect(near.distanceM).toBeLessThanOrEqual(cap);
      expect(near.elevationM).toBeLessThanOrEqual(result.elevationM);
      const [lon, lat] = proj.enuToLonLat(near.x, near.z);
      console.log(
        `OVERLOOK range<=${cap} lat=${lat.toFixed(6)} lon=${lon.toFixed(6)} elevation=${near.elevationM.toFixed(1)} m distance=${Math.round(near.distanceM)} m bearing=${near.bearingDeg.toFixed(1)} deg sees ${near.visible}/${near.targets}`
      );
    }
  );
});
