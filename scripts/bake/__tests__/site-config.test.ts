import { describe, it, expect } from 'vitest';
import {
  SiteConfigSchema,
  VenueModelSchema,
  loadSiteConfig,
  sitePaths,
  defaultTerrainGrid,
  provenanceFor,
  siteManifestBlock,
} from '../site-config';

const MINIMAL = {
  slug: 'nowhere',
  name: 'Nowhere',
  box: { swLat: 1, swLon: 2, neLat: 1.01, neLon: 2.01 },
};

// Synthetic values on purpose: the shipped chatt numbers are pinned in
// src/twin/cesium/__tests__/venue.test.ts.
const VENUE = {
  name: 'Test Hall',
  file: 'venue/test-hall.glb',
  lat: 35.0436,
  lon: -85.3095,
  headingDeg: 1,
  groundOffsetM: 0.1,
  anchorLat: 35.0443,
  anchorLon: -85.3087,
  hideBuildingIds: [123456],
  source: 'synthetic test fixture',
};

const STREET = {
  file: 'venue/test-street.glb',
  hideBuildingIds: [234567],
  groundCut: [
    [-85.3095, 35.0436],
    [-85.3094, 35.0436],
    [-85.3094, 35.0437],
  ],
  source: 'synthetic test street',
};

describe('SiteConfigSchema', () => {
  it('parses a minimal config and applies defaults', () => {
    const cfg = SiteConfigSchema.parse(MINIMAL);
    expect(cfg.mpp).toBe(2);
    expect(cfg.carveWater).toBe(true);
    expect(cfg.heroes).toEqual([]);
    expect(cfg.heights).toEqual({ overrides: {}, fallbackClampM: 100 });
    expect(cfg.drapeSource).toBe('naip');
    expect(cfg.terrain).toBeUndefined();
    expect(cfg.tour).toBeUndefined();
    expect(cfg.trolley).toBeUndefined();
  });
  it('rejects an inverted box', () => {
    expect(() =>
      SiteConfigSchema.parse({
        ...MINIMAL,
        box: { swLat: 1.01, swLon: 2, neLat: 1, neLon: 2.01 },
      })
    ).toThrow();
  });
  it('accepts a measured vectorOffsetM and rejects one beyond 15 m (#233)', () => {
    const cfg = SiteConfigSchema.parse({
      ...MINIMAL,
      vectorOffsetM: { x: -3.5, z: 2 },
    });
    expect(cfg.vectorOffsetM).toEqual({ x: -3.5, z: 2 });
    expect(SiteConfigSchema.parse(MINIMAL).vectorOffsetM).toBeUndefined();
    expect(() =>
      SiteConfigSchema.parse({ ...MINIMAL, vectorOffsetM: { x: 12, z: 12 } })
    ).toThrow(/15 m/); // hypot(12,12) ≈ 17
    expect(() =>
      SiteConfigSchema.parse({ ...MINIMAL, vectorOffsetM: { x: 1 } })
    ).toThrow();
  });
  it('rejects duplicate hero slugs and duplicate wayIds', () => {
    expect(() =>
      SiteConfigSchema.parse({
        ...MINIMAL,
        heroes: [
          { slug: 'a', wayId: 1 },
          { slug: 'a', wayId: 2 },
        ],
      })
    ).toThrow(/unique/);
    expect(() =>
      SiteConfigSchema.parse({
        ...MINIMAL,
        heroes: [
          { slug: 'a', wayId: 1 },
          { slug: 'b', wayId: 1 },
        ],
      })
    ).toThrow(/unique/);
  });
  it('rejects a hero with both wayId and anchor, or neither', () => {
    expect(() =>
      SiteConfigSchema.parse({
        ...MINIMAL,
        heroes: [{ slug: 'x', wayId: 1, anchor: { lat: 1, lon: 2 } }],
      })
    ).toThrow();
    expect(() =>
      SiteConfigSchema.parse({ ...MINIMAL, heroes: [{ slug: 'x' }] })
    ).toThrow();
  });
  it('rejects a bad slug', () => {
    expect(() =>
      SiteConfigSchema.parse({ ...MINIMAL, slug: 'Bad Slug!' })
    ).toThrow();
  });
  it('rejects an odd-length or too-short trolley', () => {
    expect(() =>
      SiteConfigSchema.parse({ ...MINIMAL, trolley: [1, 2, 3] })
    ).toThrow();
    expect(() =>
      SiteConfigSchema.parse({ ...MINIMAL, trolley: [1, 2, 3, 4] })
    ).toThrow();
    expect(
      SiteConfigSchema.parse({ ...MINIMAL, trolley: [1, 2, 3, 4, 5, 6] })
        .trolley
    ).toEqual([1, 2, 3, 4, 5, 6]);
  });
});

describe('loadSiteConfig', () => {
  it('loads the flagship config', () => {
    const cfg = loadSiteConfig('chatt');
    expect(cfg.slug).toBe('chatt');
    expect(cfg.name).toBe('Chattanooga Mini');
  });
  it('throws a scaffold hint for a missing site', () => {
    expect(() => loadSiteConfig('no-such-site')).toThrow(/scaffold/);
  });
});

describe('sitePaths', () => {
  it('places every site under public/twins/<slug>', () => {
    expect(sitePaths({ slug: 'kx' })).toEqual({
      publicBase: 'twins/kx',
      out: 'public/twins/kx',
      raw: 'public/twins/kx/_raw',
      tmp: 'public/twins/kx/_tmp',
    });
  });
});

describe('defaultTerrainGrid', () => {
  it('targets ~30 m isotropic spacing for a small box', () => {
    // 1600 x 900 m box → 54-55 cols, 31 rows.
    const { cols, rows } = defaultTerrainGrid({
      swLat: 35.017,
      swLon: -85.276,
      neLat: 35.0252,
      neLon: -85.2585,
    });
    expect(cols).toBeGreaterThan(45);
    expect(cols).toBeLessThan(65);
    expect(rows).toBeGreaterThan(25);
    expect(rows).toBeLessThan(40);
  });
  it('caps the grid near the 10k-point OpenTopoData budget', () => {
    // A huge 20 x 20 km box would want ~445k points at 30 m.
    const { cols, rows } = defaultTerrainGrid({
      swLat: 35.0,
      swLon: -85.4,
      neLat: 35.18,
      neLon: -85.18,
    });
    expect(cols * rows).toBeLessThanOrEqual(10_000);
    expect(cols).toBeGreaterThan(2);
    expect(rows).toBeGreaterThan(2);
  });
});

describe('provenanceFor', () => {
  it('reproduces the flagship attribution for ned10m + naip', () => {
    expect(provenanceFor('ned10m', 'naip')).toBe(
      '© OpenStreetMap · USGS 3DEP · USGS NAIP'
    );
  });
  it('credits Esri when the fallback imagery was used', () => {
    expect(provenanceFor('srtm30m', 'esri')).toBe(
      '© OpenStreetMap · NASA SRTM · Esri World Imagery'
    );
  });
  it('credits TDOT for the Tennessee statewide ortho', () => {
    expect(provenanceFor('3dep1m', 'tnmap', true)).toBe(
      '© OpenStreetMap · USGS 3DEP 1m · TDOT Aerial Surveys · Microsoft Buildings'
    );
  });
});

describe('siteManifestBlock', () => {
  it('omits absent optional fields entirely', () => {
    const cfg = SiteConfigSchema.parse(MINIMAL);
    expect(siteManifestBlock(cfg)).toEqual({
      slug: 'nowhere',
      name: 'Nowhere',
    });
  });
  it('passes presentation fields through verbatim', () => {
    const cfg = loadSiteConfig('chatt');
    const block = siteManifestBlock(cfg);
    expect(block.subtitle).toBe('a living tilt-shift diorama');
    expect(block.palette).toBe('toy');
    expect(block.day).toBeCloseTo(0.4, 10);
    expect(block.tour).toHaveLength(8);
    expect(block.trolley).toHaveLength(16);
    expect(block.framing).toEqual({ homeFocus: [-150.73, 0, -2177.43] });
  });
  it('carries a venueModel through to the manifest block, and only when set', () => {
    const cfg = SiteConfigSchema.parse({ ...MINIMAL, venueModel: VENUE });
    expect(siteManifestBlock(cfg).venueModel).toEqual(VENUE);
    // The no-venue case is the omit-everything test above: it deep-equals a
    // block with no venueModel key at all, so an absent block stays absent.
    expect(
      'venueModel' in siteManifestBlock(SiteConfigSchema.parse(MINIMAL))
    ).toBe(false);
  });
});

describe('VenueModelSchema', () => {
  it('accepts a good entry and is absent from a config that omits it', () => {
    expect(VenueModelSchema.parse(VENUE)).toEqual(VENUE);
    expect(SiteConfigSchema.parse(MINIMAL).venueModel).toBeUndefined();
  });
  it('defaults hideBuildingIds to none', () => {
    const rest: Record<string, unknown> = { ...VENUE };
    delete rest.hideBuildingIds;
    expect(VenueModelSchema.parse(rest).hideBuildingIds).toEqual([]);
  });
  it('rejects the entries a typo would produce', () => {
    const bad = (patch: Record<string, unknown>) =>
      VenueModelSchema.safeParse({ ...VENUE, ...patch }).success;
    expect(bad({})).toBe(true); // the control: the fixture itself is good
    expect(bad({ name: '' })).toBe(false);
    expect(bad({ file: 'venue/test-hall.obj' })).toBe(false);
    expect(bad({ file: '../outside.glb' })).toBe(false);
    expect(bad({ file: '/abs/path.glb' })).toBe(false);
    expect(bad({ lat: 91 })).toBe(false);
    expect(bad({ lon: -181 })).toBe(false);
    expect(bad({ headingDeg: Infinity })).toBe(false);
    expect(bad({ headingDeg: 361 })).toBe(false);
    expect(bad({ groundOffsetM: 51 })).toBe(false);
    expect(bad({ anchorLon: -84.0 })).toBe(false); // ~100 km from the model
    expect(bad({ hideBuildingIds: [0] })).toBe(false);
    expect(bad({ hideBuildingIds: [1.5] })).toBe(false);
    expect(bad({ hideBuildingIds: [7, 7] })).toBe(false);
    expect(bad({ source: '' })).toBe(false);
  });
  it('takes the street around the building, and stays without one', () => {
    const street = (patch: Record<string, unknown> = {}) =>
      VenueModelSchema.safeParse({ ...VENUE, street: { ...STREET, ...patch } });
    expect(street().success).toBe(true); // the control
    expect(street().data?.street).toEqual(STREET);
    expect('street' in VenueModelSchema.parse(VENUE)).toBe(false);
    expect(street({ file: '../outside.glb' }).success).toBe(false);
    expect(street({ hideBuildingIds: [7, 7] }).success).toBe(false);
    expect(street({ groundCut: STREET.groundCut.slice(0, 2) }).success).toBe(
      false
    );
    expect(street({ source: '' }).success).toBe(false);
    // lat and lon the wrong way round: the hole would open somewhere else
    const swapped = STREET.groundCut.map(([a, b]) => [b, a]);
    expect(street({ groundCut: swapped }).success).toBe(false);
  });
  it('is declared on the chatt site config the bake reads', () => {
    const v = loadSiteConfig('chatt').venueModel;
    expect(v?.name).toBe('Lupton Building');
    expect(v?.hideBuildingIds).toEqual([150237332]);
  });
});
