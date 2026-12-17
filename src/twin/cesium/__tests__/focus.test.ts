import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it, expect } from 'vitest';
import { parseAtlasFocus, resolveFocus, focusCamera } from '../focus';
import { buildingsToWgs84, type AtlasBuilding } from '../buildings';
import { describeTargets, landmarkStops, type TourStop } from '../tour';
import {
  validateManifest,
  type Building,
  type TerrainGrid,
} from '@/lib/manifest';

// The co-op's 16 Jan venue (#1580): OpenStreetMap way 557103137, the Edney
// Building at 1100 Market St.
const VENUE_WAY = 557103137;

describe('parseAtlasFocus', () => {
  it('reads ?way= as a building id', () => {
    expect(parseAtlasFocus('?way=557103137')).toEqual({
      kind: 'way',
      id: VENUE_WAY,
      faceDeg: null,
    });
  });

  it('carries ?face= with either form', () => {
    expect(parseAtlasFocus('?way=557103137&face=200')).toEqual({
      kind: 'way',
      id: VENUE_WAY,
      faceDeg: 200,
    });
    expect(parseAtlasFocus('?place=35.0436,-85.3089&face=24')).toEqual({
      kind: 'place',
      lat: 35.0436,
      lon: -85.3089,
      faceDeg: 24,
    });
  });

  it('refuses an id that is not plain digits — 1e3 and 0x10 are numbers to Number()', () => {
    for (const bad of ['1e3', '0x10', '-5', '0', '12.5', 'abc', '', ' ']) {
      expect(parseAtlasFocus(`?way=${encodeURIComponent(bad)}`)).toBeNull();
    }
  });

  it('refuses a place that is not a strict lat,lon pair', () => {
    for (const bad of ['35.04', '35.04,', 'abc,def', '35,-85,1', '95,-85']) {
      expect(parseAtlasFocus(`?place=${encodeURIComponent(bad)}`)).toBeNull();
    }
  });

  it('prefers the way when both are given — it names a thing, not a point', () => {
    expect(parseAtlasFocus('?place=35.0436,-85.3089&way=42')?.kind).toBe('way');
  });

  it('is null for a page with neither', () => {
    expect(parseAtlasFocus('')).toBeNull();
    expect(parseAtlasFocus('?notour&live')).toBeNull();
    // `at` is the street-level view's switch, not the atlas's.
    expect(parseAtlasFocus('?at=35.0436,-85.3089')).toBeNull();
  });
});

const square = (id: number, lon: number, lat: number): AtlasBuilding => ({
  id,
  lonLat: [
    lon,
    lat,
    lon + 0.001,
    lat,
    lon + 0.001,
    lat + 0.001,
    lon,
    lat + 0.001,
  ],
  heightM: 20,
  rule: 'lidar',
});

const stop = (name: string, targetId?: number): TourStop =>
  ({
    name,
    blurb: '',
    dwell: 5,
    lon: 0,
    lat: 0,
    heightM: 0,
    headingRad: 0,
    pitchRad: 0,
    lookAt: { lon: 0, lat: 0 },
    ...(targetId != null
      ? {
          target: {
            id: targetId,
            heightM: 20,
            rule: 'lidar',
            distM: 0,
            nearby: 1,
            nearbyMeasured: 1,
          },
        }
      : {}),
  }) as unknown as TourStop;

describe('resolveFocus', () => {
  const buildings = [square(1, -85.3, 35.04), square(2, -85.31, 35.05)];
  const stops = [stop('A'), stop('B', 2)];

  it("opens a tour stop when the link's building is that stop's subject", () => {
    expect(
      resolveFocus({ kind: 'way', id: 2, faceDeg: null }, stops, buildings)
    ).toEqual({ kind: 'stop', index: 1 });
  });

  it('an explicit face skips the stop: the link asked for a direction', () => {
    const t = resolveFocus(
      { kind: 'way', id: 2, faceDeg: 90 },
      stops,
      buildings
    );
    expect(t?.kind).toBe('building');
  });

  it('a building no stop is about resolves to its centroid', () => {
    const t = resolveFocus(
      { kind: 'way', id: 1, faceDeg: null },
      stops,
      buildings
    );
    expect(t).toMatchObject({ kind: 'building', building: { id: 1 } });
    if (t?.kind !== 'building') throw new Error('expected a building');
    expect(t.lon).toBeCloseTo(-85.2995, 6);
    expect(t.lat).toBeCloseTo(35.0405, 6);
  });

  it('is null — not yet — for a building the loaded set does not hold', () => {
    expect(
      resolveFocus({ kind: 'way', id: 99, faceDeg: null }, stops, buildings)
    ).toBeNull();
  });

  it('a place always resolves to itself', () => {
    expect(
      resolveFocus(
        { kind: 'place', lat: 35.0436, lon: -85.3089, faceDeg: null },
        [],
        []
      )
    ).toEqual({ kind: 'place', lat: 35.0436, lon: -85.3089 });
  });
});

describe('focusCamera', () => {
  const COS = Math.cos((35.04 * Math.PI) / 180);
  const target = { lon: -85.3089, lat: 35.0436, groundM: 178 };

  it('face=0 looks north, so the camera stands SOUTH of the target', () => {
    const c = focusCamera(target, 0, COS, 230, 150);
    expect(c.lat).toBeLessThan(target.lat);
    expect(c.lon).toBeCloseTo(target.lon, 9);
    expect((target.lat - c.lat) * 110941).toBeCloseTo(230, 6);
    expect(c.headingRad).toBe(0);
  });

  it('face=90 looks east, so the camera stands WEST of the target', () => {
    const c = focusCamera(target, 90, COS, 230, 150);
    expect(c.lon).toBeLessThan(target.lon);
    expect(c.lat).toBeCloseTo(target.lat, 9);
    expect((target.lon - c.lon) * 111320 * COS).toBeCloseTo(230, 6);
    expect(c.headingRad).toBeCloseTo(Math.PI / 2, 12);
  });

  it('face=204 (the venue’s north face, looking at it) stands north-north-east of it', () => {
    const c = focusCamera(target, 204, COS);
    expect(c.lat).toBeGreaterThan(target.lat);
    expect(c.lon).toBeGreaterThan(target.lon);
  });

  it('stands eyeM above the target ground and looks down, never up', () => {
    const c = focusCamera(target, 0, COS, 230, 150);
    expect(c.heightM).toBe(178 + 150);
    expect(c.pitchRad).toBeLessThan(0);
    expect(c.pitchRad).toBeCloseTo(-Math.atan2(130, 230), 12);
  });
});

// The real bake, not a fixture: the venue stop has to land on the venue's
// building in the data the page actually ships, or the caption describes one
// box while the highlight sits on another.
describe('chatt: the venue stop (#1580)', () => {
  const dir = join(process.cwd(), 'public', 'twins', 'chatt');
  const read = <T>(f: string): T =>
    JSON.parse(readFileSync(join(dir, f), 'utf8')) as T;
  const manifest = validateManifest(read('manifest.json'), 'chatt');
  const fine = read<TerrainGrid>('terrain.json');
  const buildings = buildingsToWgs84(
    manifest,
    read<Building[]>('buildings.json'),
    manifest.vectorOffsetM ?? { x: 0, z: 0 }
  );
  const stops = describeTargets(
    landmarkStops(manifest, fine),
    buildings,
    manifest.cosLat
  );
  const venue = stops.find((s) => s.name === 'Edney Innovation Center');

  it('exists, after Republic Centre, and names the floor and the entrance', () => {
    expect(venue).toBeDefined();
    const names = stops.map((s) => s.name);
    expect(names.indexOf('Edney Innovation Center')).toBe(
      names.indexOf('Republic Centre') + 1
    );
    expect(venue!.blurb).toMatch(/5th floor/);
    expect(venue!.blurb).toMatch(/East 11th Street/);
  });

  it("targets the venue's own OpenStreetMap way, measured by lidar", () => {
    expect(venue!.target?.id).toBe(VENUE_WAY);
    expect(venue!.target?.rule).toBe('lidar');
  });

  it('is what ?way=557103137 opens', () => {
    const focus = parseAtlasFocus('?way=557103137')!;
    const t = resolveFocus(focus, stops, buildings);
    expect(t).toEqual({ kind: 'stop', index: stops.indexOf(venue!) });
  });

  it('records the 2015 flight in the manifest and the credit line', () => {
    expect(manifest.lidarFlownYear).toBe(2015);
    expect(manifest.provenance).toMatch(/USGS 3DEP Lidar, flown 2015/);
  });
});
