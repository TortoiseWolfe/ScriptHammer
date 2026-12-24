import { describe, it, expect, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Matrix4, Quaternion, Vector3 } from 'three';
import {
  VENUE_SHEEN_SHADER,
  VENUE_SURFACE_SHEEN,
  VENUE_FORWARD_AXIS,
  glbPointToLonLat,
  venueHeadingRad,
  venueOriginHeightM,
  venuePlacement,
  withoutHidden,
} from '../venue';
import { buildingsToWgs84 } from '../buildings';
import { describeTargets, enuYToEllipsoidalM, landmarkStops } from '../tour';
import { metersPerDegree } from '@/lib/enu';
import { elevationAt } from '@/world/terrainSample';
import {
  validateManifest,
  type Building,
  type TerrainGrid,
  type VenueModel,
} from '@/lib/manifest';
import {
  loadSiteConfig,
  siteManifestBlock,
} from '../../../../scripts/bake/site-config';

const read = (rel: string) => readFileSync(join(process.cwd(), rel));
const readJson = <T>(rel: string) =>
  JSON.parse(read(rel).toString('utf8')) as T;

// The numbers the venue lane was handed, written out so a drift in the config
// or the manifest fails here, not as a model that quietly sits 90 m away.
const LUPTON: VenueModel = {
  name: 'Lupton Building',
  file: 'venue/lupton-building.glb',
  lat: 35.04359627,
  lon: -85.30953,
  headingDeg: 0.9714,
  groundOffsetM: 0.12,
  anchorLat: 35.04426,
  anchorLon: -85.308694,
  hideBuildingIds: [150237332],
  source: 'USGS 3DEP LiDAR (public domain)',
};
const LUPTON_WAY = 150237332;

describe('venueHeadingRad: the heading maths', () => {
  it('turns config degrees into Cesium radians without flipping the sign', () => {
    expect(venueHeadingRad(0)).toBe(0);
    expect(venueHeadingRad(90)).toBeCloseTo(Math.PI / 2, 12);
    expect(venueHeadingRad(0.9714)).toBeCloseTo(0.016954, 6);
    // grid north is CLOCKWISE of true north here, and Cesium heading is
    // clockwise-positive: the shipped heading must come out positive.
    expect(venueHeadingRad(LUPTON.headingDeg)).toBeGreaterThan(0);
    expect(venueHeadingRad(-0.9714)).toBeLessThan(0);
  });
});

describe('venueOriginHeightM: the height maths', () => {
  it('drops the origin by the amount the ground sits above the model zero', () => {
    // LiDAR ground at the anchor is 0.12 m ABOVE the model's zero, so the zero
    // goes 0.12 m BELOW the atlas's terrain there.
    expect(venueOriginHeightM(179.5, 0.12)).toBeCloseTo(179.38, 10);
    expect(venueOriginHeightM(179.5, 0)).toBe(179.5);
    expect(venueOriginHeightM(179.5, -0.5)).toBeCloseTo(180.0, 10);
  });
});

describe('venuePlacement: where the origin goes', () => {
  it('samples the terrain at the ANCHOR, not at the origin', () => {
    const sample = vi.fn(() => 180);
    const p = venuePlacement(LUPTON, sample);
    expect(sample).toHaveBeenCalledTimes(1);
    // (lon, lat) order, the atlas sampler's own
    expect(sample).toHaveBeenCalledWith(-85.308694, 35.04426);
    expect(p.heightM).toBeCloseTo(179.88, 10);
    expect(p.lon).toBe(-85.30953);
    expect(p.lat).toBe(35.04359627);
    expect(p.headingRad).toBeCloseTo(0.016954, 6);
    expect(p.pitchRad).toBe(0);
    expect(p.rollRad).toBe(0);
  });
  it('follows the sampler, so the model rides whatever surface the atlas draws', () => {
    const lo = venuePlacement(LUPTON, () => 100).heightM;
    const hi = venuePlacement(LUPTON, () => 160).heightM;
    expect(hi - lo).toBeCloseTo(60, 10);
  });
});

describe('withoutHidden: the OSM hide', () => {
  const list = [{ id: 1 }, { id: LUPTON_WAY }, { id: 3 }, { id: 4 }];
  it('drops exactly the hidden way ids and keeps the rest in order', () => {
    expect(withoutHidden(list, [LUPTON_WAY])).toEqual([
      { id: 1 },
      { id: 3 },
      { id: 4 },
    ]);
    expect(withoutHidden(list, new Set([1, 4]))).toEqual([
      { id: LUPTON_WAY },
      { id: 3 },
    ]);
  });
  it('is a no-op for nothing to hide, or an id that is not there', () => {
    expect(withoutHidden(list, [])).toEqual(list);
    expect(withoutHidden(list, [999])).toEqual(list);
    // a copy, never the caller's own array: addBuildings must not alias placedRef
    expect(withoutHidden(list, [])).not.toBe(list);
  });
  it('does not touch its input', () => {
    const before = JSON.stringify(list);
    withoutHidden(list, [LUPTON_WAY]);
    expect(JSON.stringify(list)).toBe(before);
  });
});

/** The street file's own block ground, as lon/lat triangles. */
function groundTriangles(rel: string) {
  const buf = read(rel);
  const jsonLen = buf.readUInt32LE(12);
  const g = JSON.parse(buf.subarray(20, 20 + jsonLen).toString('utf8')) as {
    nodes: {
      name?: string;
      mesh?: number;
      translation?: number[];
      rotation?: number[];
    }[];
    meshes: {
      primitives: { attributes: { POSITION: number }; indices: number }[];
    }[];
    accessors: {
      bufferView: number;
      byteOffset?: number;
      count: number;
      componentType: number;
    }[];
    bufferViews: { byteOffset?: number; byteStride?: number }[];
  };
  const start = (a: number) => {
    const acc = g.accessors[a];
    const view = g.bufferViews[acc.bufferView];
    return 28 + jsonLen + (view.byteOffset ?? 0) + (acc.byteOffset ?? 0);
  };
  const venue = validateManifest(
    readJson('public/twins/chatt/manifest.json'),
    'chatt'
  ).site.venueModel!;
  const mesh = g.nodes.find((n) => n.name === 'ground_around_block')!.mesh!;
  // Only the root is placed; it carries the street's frame into the building's.
  const root = g.nodes.find((n) => n.name === 'lupton_street')!;
  const toBuilding = new Matrix4().compose(
    new Vector3().fromArray(root.translation!),
    new Quaternion().fromArray(root.rotation!),
    new Vector3(1, 1, 1)
  );
  return g.meshes[mesh].primitives.flatMap((p) => {
    const pos = start(p.attributes.POSITION);
    const view = g.bufferViews[g.accessors[p.attributes.POSITION].bufferView];
    const idx = g.accessors[p.indices];
    const wide = idx.componentType === 5125;
    const point = (i: number): [number, number] => {
      const at = start(p.indices) + i * (wide ? 4 : 2);
      const v = wide ? buf.readUInt32LE(at) : buf.readUInt16LE(at);
      const o = pos + v * (view.byteStride ?? 12);
      const p3 = new Vector3(
        buf.readFloatLE(o),
        buf.readFloatLE(o + 4),
        buf.readFloatLE(o + 8)
      ).applyMatrix4(toBuilding);
      const ll = glbPointToLonLat(venue, [p3.x, p3.y, p3.z]);
      return [ll.lon, ll.lat];
    };
    return Array.from({ length: idx.count / 3 }, (_, i) =>
      [0, 1, 2].map((c) => point(i * 3 + c))
    );
  });
}

describe('the shipped chatt venue (config, manifest, GLB agree)', () => {
  const manifest = validateManifest(
    readJson('public/twins/chatt/manifest.json'),
    'chatt'
  );

  it('carries the placement numbers exactly', () => {
    expect(manifest.site.venueModel).toEqual(
      expect.objectContaining({
        name: 'Lupton Building',
        file: 'venue/lupton-building.glb',
        lat: 35.04359627,
        lon: -85.30953,
        headingDeg: 0.9714,
        groundOffsetM: 0.12,
        anchorLat: 35.04426,
        anchorLon: -85.308694,
        hideBuildingIds: [LUPTON_WAY],
      })
    );
  });
  it('is exactly what the bake would write from sites/chatt.json', () => {
    // manifest.json is hand-edited here because the bake needs the network;
    // this keeps the edit honest against the config the bake reads.
    const block = siteManifestBlock(loadSiteConfig('chatt'));
    expect(manifest.site.venueModel).toEqual(block.venueModel);
    expect(manifest.site.tour).toEqual(block.tour);
  });
  it('points at a GLB that is in the repo and is the hand-built one', () => {
    const glb = read(`public/twins/chatt/${manifest.site.venueModel!.file}`);
    expect(glb.length).toBe(343148);
    expect(createHash('sha256').update(glb).digest('hex')).toBe(
      'c07b86b307dc9b1e16bdfcb398f64e4276270f190504059daa49efce6dabbc67'
    );
  });
  it('keeps the plain LiDAR model beside it, unchanged, to go back to', () => {
    const glb = read('public/twins/chatt/venue/lupton-venue.glb');
    expect(createHash('sha256').update(glb).digest('hex')).toBe(
      '23b6bd9439a73ed05ff7f749527f3465bc3b6f9f86c9a6b34aa0852930b462cb'
    );
  });
  it('puts the measured street beside it: the checked file, no cars', () => {
    const street = manifest.site.venueModel!.street!;
    expect(street.file).toBe('venue/lupton-street.glb');
    const glb = read(`public/twins/chatt/${street.file}`);
    expect(createHash('sha256').update(glb).digest('hex')).toBe(
      '7c99194b5b01ad7eea0ebe7137bc8d32d0b55595640e47148136e232cd4c90eb'
    );
    const gltf = JSON.parse(
      glb.subarray(20, 20 + glb.readUInt32LE(12)).toString('utf8')
    ) as { nodes: { name?: string }[] };
    const names = gltf.nodes.map((n) => n.name ?? '');
    expect(names).toContain('ground_road');
    // The Solomon and the Edney come from the downtown model, once each; the
    // street's own older copies are gone. Missing, they leave a gap; doubled,
    // two walls fight for the same place.
    expect(names.filter((n) => n.startsWith('building_')).sort()).toEqual([
      'building_557103137',
      'building_66981737',
    ]);
    expect(names.filter((n) => n.startsWith('neighbor_far'))).toEqual([]);
    // Nothing without a source: these wait for a measurement on site.
    expect(
      names.filter((n) =>
        /car|^(tree|manhole|white_post|planting_beds)/.test(n)
      )
    ).toEqual([]);
  });
  it('hides exactly the baked outlines the street draws itself', () => {
    const baked = readJson<Building[]>('public/twins/chatt/buildings.json');
    const ids = manifest.site.venueModel!.street!.hideBuildingIds;
    // North building, Patten Towers, the brick building across the street, the
    // Solomon Federal Building and the Edney Building.
    expect(ids).toEqual([150237330, 150237349, 66982154, 66981737, 557103137]);
    for (const id of ids) expect(baked.some((b) => b.id === id)).toBe(true);
  });
  it('cuts the terrain only where the street file has ground of its own', () => {
    // A cut with nothing under it is a hole in the map.
    const { groundCut: cut, file } = manifest.site.venueModel!.street!;
    const ground = groundTriangles(`public/twins/chatt/${file}`);
    const covered = (lon: number, lat: number) =>
      ground.some((t) => {
        const side = [0, 1, 2].map((i) => {
          const [ax, ay] = t[i];
          const [bx, by] = t[(i + 1) % 3];
          return (bx - ax) * (lat - ay) - (by - ay) * (lon - ax);
        });
        return side.every((v) => v >= 0) || side.every((v) => v <= 0);
      });
    // The probe can say no: a kilometre north there is no street ground.
    expect(covered(cut[0][0], cut[0][1] + 0.01)).toBe(false);
    // Four corners, so a grid between them reaches everything the cut removes.
    expect(cut).toHaveLength(4);
    const mix = (a: number, b: number, t: number) => a + (b - a) * t;
    const bare: string[] = [];
    for (let i = 0; i <= 20; i++)
      for (let k = 0; k <= 20; k++) {
        const [lon, lat] = [0, 1].map((c) =>
          mix(
            mix(cut[0][c], cut[1][c], i / 20),
            mix(cut[3][c], cut[2][c], i / 20),
            k / 20
          )
        );
        if (!covered(lon, lat)) bare.push(`${lon},${lat}`);
      }
    expect(bare).toEqual([]);
  });
  it('hides a way that really is in the baked buildings, and only that one', () => {
    const baked = readJson<Building[]>('public/twins/chatt/buildings.json');
    const placed = buildingsToWgs84(manifest, baked, manifest.vectorOffsetM);
    const hide = manifest.site.venueModel!.hideBuildingIds;
    expect(placed.some((b) => b.id === LUPTON_WAY)).toBe(true);
    const drawn = withoutHidden(placed, hide);
    expect(drawn).toHaveLength(placed.length - 1);
    expect(drawn.some((b) => b.id === LUPTON_WAY)).toBe(false);
  });
});

// ── Does the model land on its own footprint? ────────────────────────────────
//
// The brief's "heading/height math" is the easy half. The half that fails
// silently is the AXES: a GLB that is 90 degrees off, or turned the wrong way
// by 0.97 degrees, still renders as a building. So this reads the shipped GLB's
// own extents, places them with the same transform the atlas applies, and asks
// whether the OSM outline of the Lupton (way 150237332, from the baked data)
// falls on them.

interface Gltf {
  scenes: { nodes: number[] }[];
  nodes: {
    mesh?: number;
    children?: number[];
    scale?: number[];
    rotation?: number[];
    translation?: number[];
  }[];
  meshes: { primitives: { attributes: { POSITION: number } }[] }[];
  accessors: { bufferView: number; byteOffset?: number; count: number }[];
  bufferViews: { byteOffset?: number; byteStride?: number }[];
}

function glbExtentsMetres(rel: string) {
  const buf = read(rel);
  expect(buf.readUInt32LE(0)).toBe(0x46546c67); // 'glTF'
  const jsonLen = buf.readUInt32LE(12);
  expect(buf.readUInt32LE(16)).toBe(0x4e4f534a); // 'JSON'
  const g = JSON.parse(buf.subarray(20, 20 + jsonLen).toString('utf8')) as Gltf;
  const bin = 20 + jsonLen + 8; // past the BIN chunk's own header
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  // Every vertex through its nodes' transforms. The accessors' min/max would
  // not do: the facade node is turned, and a turned box is bigger than what is
  // in it.
  const visit = (index: number, toScene: (p: Vector3) => Vector3) => {
    const node = g.nodes[index];
    const m = new Matrix4().compose(
      new Vector3(...(node.translation ?? [0, 0, 0])),
      new Quaternion(...(node.rotation ?? [0, 0, 0, 1])),
      new Vector3(...(node.scale ?? [1, 1, 1]))
    );
    const place = (p: Vector3) => toScene(p.applyMatrix4(m));
    if (node.mesh !== undefined) {
      for (const prim of g.meshes[node.mesh].primitives) {
        const a = g.accessors[prim.attributes.POSITION];
        const view = g.bufferViews[a.bufferView];
        const at = bin + (view.byteOffset ?? 0) + (a.byteOffset ?? 0);
        const stride = view.byteStride ?? 12;
        for (let k = 0; k < a.count; k++) {
          const o = at + k * stride;
          const p = place(
            new Vector3(
              buf.readFloatLE(o),
              buf.readFloatLE(o + 4),
              buf.readFloatLE(o + 8)
            )
          ).toArray();
          for (let i = 0; i < 3; i++) {
            lo[i] = Math.min(lo[i], p[i]);
            hi[i] = Math.max(hi[i], p[i]);
          }
        }
      }
    }
    for (const child of node.children ?? []) visit(child, place);
  };
  for (const n of g.scenes[0].nodes) visit(n, (p) => p);
  return { lo, hi };
}

describe('the model lands on the Lupton outline', () => {
  const manifest = validateManifest(
    readJson('public/twins/chatt/manifest.json'),
    'chatt'
  );
  const venue = manifest.site.venueModel!;
  const baked = readJson<Building[]>('public/twins/chatt/buildings.json');
  const way = buildingsToWgs84(manifest, baked, manifest.vectorOffsetM).find(
    (b) => b.id === LUPTON_WAY
  )!;
  const { lo, hi } = glbExtentsMetres(`public/twins/chatt/${venue.file}`);

  it('reads the GLB as the 53.4 x 34.5 x 29.4 m object it is described as', () => {
    expect(hi[0] - lo[0]).toBeCloseTo(53.43, 1);
    expect(hi[2] - lo[2]).toBeCloseTo(34.45, 1);
    // 28.56 m to the top of the roof, and 0.84 m of base below the zero, so no
    // gap opens where the pavement falls away
    expect(hi[1]).toBeCloseTo(28.56, 1);
    expect(lo[1]).toBeCloseTo(-0.84, 1);
  });

  // Turn the OSM outline into the GLB's own frame (the inverse of the
  // placement) and compare its four extremes with the model's. A rectangle's
  // extremes in the model's grid are the footprint's, so each edge must agree
  // to about a metre (LiDAR vs a hand-traced OSM outline).
  const edgeResidualsM = (headingDeg: number, swapAxes: boolean) => {
    const { mPerDegLat, mPerDegLon } = metersPerDegree(venue.lat);
    const h = (headingDeg * Math.PI) / 180;
    const xs: number[] = [];
    const zs: number[] = [];
    for (let i = 0; i < way.lonLat.length; i += 2) {
      const e = (way.lonLat[i] - venue.lon) * mPerDegLon;
      const n = (way.lonLat[i + 1] - venue.lat) * mPerDegLat;
      // undo the clockwise turn
      const e0 = e * Math.cos(h) - n * Math.sin(h);
      const n0 = e * Math.sin(h) + n * Math.cos(h);
      // forwardAxis X: glTF (x, z) = (east, -north); the default Z is (north, east)
      xs.push(swapAxes ? n0 : e0);
      zs.push(swapAxes ? e0 : -n0);
    }
    return [
      Math.min(...xs) - lo[0],
      Math.max(...xs) - hi[0],
      Math.min(...zs) - lo[2],
      Math.max(...zs) - hi[2],
    ];
  };
  const worst = (r: number[]) => Math.max(...r.map(Math.abs));

  it('puts every edge of the footprint within 1.5 m of the OSM outline', () => {
    expect(VENUE_FORWARD_AXIS).toBe('X');
    expect(worst(edgeResidualsM(venue.headingDeg, false))).toBeLessThan(1.5);
  });
  it('would NOT, with the heading turned the wrong way', () => {
    expect(worst(edgeResidualsM(-venue.headingDeg, false))).toBeGreaterThan(
      1.5
    );
  });
  it('would NOT, with Cesium default forward axis (a 90 degree error)', () => {
    expect(worst(edgeResidualsM(venue.headingDeg, true))).toBeGreaterThan(20);
  });

  it('glbPointToLonLat puts the GLB centre on the outline centre (same maths as above, forwards)', () => {
    const c: [number, number, number] = [
      (lo[0] + hi[0]) / 2,
      0,
      (lo[2] + hi[2]) / 2,
    ];
    const at = glbPointToLonLat(venue, c);
    // The OSM ring is CLOSED (its first vertex is repeated last); averaging all
    // five points would pull the centre a corner-fifth toward vertex 0 (6 m).
    const ring = way.lonLat.slice(0, way.lonLat.length - 2);
    expect(way.lonLat.slice(-2)).toEqual(way.lonLat.slice(0, 2));
    let cx = 0;
    let cy = 0;
    const n = ring.length / 2;
    for (let i = 0; i < ring.length; i += 2) {
      cx += ring[i] / n;
      cy += ring[i + 1] / n;
    }
    const { mPerDegLat, mPerDegLon } = metersPerDegree(venue.lat);
    const off = Math.hypot(
      (at.lon - cx) * mPerDegLon,
      (at.lat - cy) * mPerDegLat
    );
    expect(off).toBeLessThan(1.5);
    // and a point 100 m up the GLB's own north (-z) lands north on the globe
    const north = glbPointToLonLat({ ...venue, headingDeg: 0 }, [0, 0, -100]);
    expect(north.lat - venue.lat).toBeCloseTo(100 / mPerDegLat, 10);
    expect(north.lon).toBeCloseTo(venue.lon, 10);
    // heading is clockwise: the GLB's east swings toward the south
    const east = glbPointToLonLat(venue, [100, 0, 0]);
    expect(east.lat).toBeLessThan(venue.lat);
  });
});

// ── The tour stop ────────────────────────────────────────────────────────────

describe('the Lupton tour stop', () => {
  const manifest = validateManifest(
    readJson('public/twins/chatt/manifest.json'),
    'chatt'
  );
  const fine = readJson<TerrainGrid>('public/twins/chatt/terrain.json');
  const baked = readJson<Building[]>('public/twins/chatt/buildings.json');
  const placed = buildingsToWgs84(manifest, baked, manifest.vectorOffsetM);
  const stops = describeTargets(
    landmarkStops(manifest, fine),
    placed,
    manifest.cosLat
  );
  const stop = stops.find((s) => s.name === 'Lupton Building')!;

  it('exists, and is aimed at the Lupton rather than at a neighbour', () => {
    expect(stop).toBeDefined();
    expect(stop.target?.id).toBe(LUPTON_WAY);
    expect(stop.target?.rule).toBe('lidar');
  });
  it('looks across at the front from below the roof line', () => {
    const w = manifest.site.tour!.find((t) => t.name === 'Lupton Building')!;
    const geoid = manifest.geoidOffsetM ?? 0;
    const groundAt = (x: number, z: number) =>
      elevationAt(fine, manifest, x, z) + geoid;
    const eyeAbove = stop.heightM - groundAt(w.pos[0], w.pos[2]);
    expect(eyeAbove).toBeGreaterThan(0);
    // the roof is about 29 m above the door: stay well under it
    expect(eyeAbove).toBeLessThan(15);
    const lookAbove =
      enuYToEllipsoidalM(manifest, fine, w.look[1]) -
      groundAt(w.look[0], w.look[2]);
    expect(lookAbove).toBeGreaterThan(0);
    expect(lookAbove).toBeLessThan(30);
    // across at the facade, not down on the roof
    expect(Math.abs(stop.pitchRad)).toBeLessThan(0.3);
  });
  it('says only what is known: address, suite, year built, no floor count or event date', () => {
    const b = stop.blurb;
    expect(b).toContain('1010 Georgia Ave');
    expect(b).toContain('Suite 300');
    expect(b).toContain('The Enterprise Center');
    expect(b).toMatch(/completed in 1910/);
    expect(b).not.toMatch(/\bfloors?\b|\bstor(?:y|ies)\b|\blevels?\b/i);
    expect(b).not.toMatch(
      /\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.? \d/i
    );
  });
});

describe('the venue models keep their own colours', () => {
  // czm_pbrNeutralTonemapping below its compression knee, which is where every
  // wall in these files sits.
  const toneMap = (c: number[]) => {
    const x = Math.min(...c);
    const offset = x < 0.08 ? x - 6.25 * x * x : 0.04;
    return c.map((v) => v - offset);
  };
  // red brick, #8f4b3a, linear, in 60% light
  const lit = [0.274, 0.07, 0.042].map((v) => v * 0.6);
  const redness = (c: number[]) => c[0] / c[1];

  it('draws red brick as the red it is, not a more vivid one', () => {
    const drawn = toneMap(lit.map((v) => v + VENUE_SURFACE_SHEEN));
    drawn.forEach((v, i) => expect(Math.abs(v - lit[i])).toBeLessThan(0.01));
  });
  it('would NOT without the sheen', () => {
    expect(redness(toneMap(lit))).toBeGreaterThan(redness(lit) * 1.5);
  });
  it('hands the shader the same number', () => {
    expect(VENUE_SHEEN_SHADER).toContain(
      `material.emissive += vec3(${VENUE_SURFACE_SHEEN})`
    );
  });
});
