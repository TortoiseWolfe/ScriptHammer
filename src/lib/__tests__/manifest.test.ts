import { describe, it, expect, afterEach, vi } from 'vitest';
import {
  loadHouse,
  loadWarehouseModels,
  loadLocalLinks,
  loadManifest,
  loadSiteJson,
  siteAssetUrl,
  validateHouse,
  validateManifest,
  type HouseInfo,
  type Manifest,
} from '../manifest';

const origBasePath = process.env.NEXT_PUBLIC_BASE_PATH;

afterEach(() => {
  process.env.NEXT_PUBLIC_BASE_PATH = origBasePath;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function mockFetchOnce(body: unknown) {
  const fetchMock = vi.fn().mockResolvedValue({
    ok: true,
    status: 200,
    json: async () => body,
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

const VALID: Manifest = {
  box: { swLat: 35.0078, swLon: -85.316, neLat: 35.06, neLon: -85.3 },
  groundWm: 1460,
  groundHm: 5791.1,
  cosLat: 0.8197099093234276,
  drape: { path: 'drape.jpg', width: 730, height: 2382, mpp: 2 },
  provenance: '© OpenStreetMap · USGS 3DEP · USGS NAIP',
  fetchedAt: '2026-07-08T03:31:27.325Z',
  ruleHistogram: { a: 1 },
  site: {
    slug: 'chatt',
    name: 'Chattanooga Mini',
    subtitle: 'a living tilt-shift diorama',
    palette: 'toy',
    day: 0.4,
    tour: [
      {
        pos: [-40, 240, -1980],
        look: [-220, 20, -2340],
        dwell: 5,
        name: "Ross's Landing",
        blurb: 'The 1815 riverfront landing where Chattanooga began.',
      },
    ],
    trolley: [-180, -2180, -220, -2320, -180, -2460],
    framing: { homeFocus: [-100, 0, -2000] },
  },
};

describe('loadManifest', () => {
  it('routes through getAssetUrl: fetches /twins/chatt/manifest.json when basePath is empty', async () => {
    process.env.NEXT_PUBLIC_BASE_PATH = '';
    const fetchMock = mockFetchOnce(VALID);

    const result = await loadManifest('chatt');

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const requestedUrl = fetchMock.mock.calls[0][0] as string;
    expect(requestedUrl).toContain('/twins/chatt/manifest.json');
    expect(result).toEqual(VALID);
  });

  it('prefixes the basePath when NEXT_PUBLIC_BASE_PATH is set (GH Pages project site)', async () => {
    process.env.NEXT_PUBLIC_BASE_PATH = '/chattanooga-mini';
    const fetchMock = mockFetchOnce({});

    await loadSiteJson('chatt', 'manifest.json');

    const requestedUrl = fetchMock.mock.calls[0][0] as string;
    expect(requestedUrl).toBe('/chattanooga-mini/twins/chatt/manifest.json');
  });

  it('builds per-site asset URLs for any slug', () => {
    process.env.NEXT_PUBLIC_BASE_PATH = '';
    expect(siteAssetUrl('main-st', 'drape.jpg')).toBe(
      '/twins/main-st/drape.jpg'
    );
  });

  it('throws a descriptive error when the response is not ok', async () => {
    process.env.NEXT_PUBLIC_BASE_PATH = '';
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({ ok: false, status: 404 })
    );

    await expect(loadSiteJson('chatt', 'missing.json')).rejects.toThrow(/404/);
  });
});

describe('validateManifest (the bake↔runtime contract)', () => {
  const clone = () => JSON.parse(JSON.stringify(VALID)) as Manifest;

  it('passes a valid manifest through unchanged', () => {
    expect(validateManifest(VALID, 'chatt')).toEqual(VALID);
  });
  it('throws when the site block is missing (pre-#232 manifest)', () => {
    const m = clone() as Partial<Manifest>;
    delete m.site;
    expect(() => validateManifest(m, 'chatt')).toThrow(/site block missing/);
  });
  it('throws on a slug mismatch (artifacts copied to the wrong dir)', () => {
    expect(() => validateManifest(clone(), 'main-st')).toThrow(
      /does not match/
    );
  });
  it('throws when the HUD title is missing', () => {
    const m = clone();
    m.site.name = '';
    expect(() => validateManifest(m, 'chatt')).toThrow(/site\.name/);
  });
  it('throws on a malformed tour waypoint', () => {
    const m = clone();
    // @ts-expect-error deliberately malformed
    delete m.site.tour![0].blurb;
    expect(() => validateManifest(m, 'chatt')).toThrow(/tour\[0\]/);
  });
  it('throws on an odd-length trolley', () => {
    const m = clone();
    m.site.trolley = [1, 2, 3];
    expect(() => validateManifest(m, 'chatt')).toThrow(/trolley/);
  });
  it('throws on non-finite ground extents', () => {
    const m = clone();
    m.groundWm = NaN;
    expect(() => validateManifest(m, 'chatt')).toThrow(/groundWm/);
  });
  it('accepts a tour-less, trolley-less site (optional paths)', () => {
    const m = clone();
    delete m.site.tour;
    delete m.site.trolley;
    delete m.site.subtitle;
    expect(() => validateManifest(m, 'chatt')).not.toThrow();
  });
  it('throws on a non-finite tour coordinate', () => {
    const m = clone();
    // @ts-expect-error deliberately malformed
    m.site.tour![0].pos = [-40, 'high', -1980];
    expect(() => validateManifest(m, 'chatt')).toThrow(/tour\[0\]/);
  });
  it('throws on an unknown palette', () => {
    const m = clone();
    // @ts-expect-error deliberately malformed
    m.site.palette = 'neon';
    expect(() => validateManifest(m, 'chatt')).toThrow(/palette/);
  });
  it('throws on a non-finite framing field or homeFocus', () => {
    const m = clone();
    // @ts-expect-error deliberately malformed
    m.site.framing = { homeRadius: 'far' };
    expect(() => validateManifest(m, 'chatt')).toThrow(/homeRadius/);
    const m2 = clone();
    // @ts-expect-error deliberately malformed
    m2.site.framing = { homeFocus: [0, null, 0] };
    expect(() => validateManifest(m2, 'chatt')).toThrow(/homeFocus/);
  });
  it('throws on a non-boolean water flag; accepts booleans', () => {
    const m = clone();
    // @ts-expect-error deliberately malformed
    m.site.water = 'yes';
    expect(() => validateManifest(m, 'chatt')).toThrow(/water/);
    const m2 = clone();
    m2.site.water = true;
    expect(() => validateManifest(m2, 'chatt')).not.toThrow();
  });
  it('accepts homePhi/homeTheta framing overrides; rejects non-finite ones', () => {
    const m = clone();
    m.site.framing = { homePhi: 1.1, homeTheta: Math.PI };
    expect(() => validateManifest(m, 'chatt')).not.toThrow();
    const m2 = clone();
    // @ts-expect-error deliberately malformed
    m2.site.framing = { homeTheta: 'north' };
    expect(() => validateManifest(m2, 'chatt')).toThrow(/homeTheta/);
  });
});

describe('validateManifest: site.venueModel (a measured model on the atlas)', () => {
  // Synthetic fixture on purpose, like the house tests below: a made-up way id
  // and file name, so this suite never stands in for the shipped chatt values
  // (those are pinned in src/twin/cesium/__tests__/venue.test.ts).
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
  const withVenue = (patch: Record<string, unknown> = {}): Manifest => {
    const m = JSON.parse(JSON.stringify(VALID)) as Manifest;
    m.site.venueModel = {
      ...VENUE,
      ...patch,
    } as Manifest['site']['venueModel'];
    return m;
  };

  it('accepts a valid venueModel and hands it back untouched', () => {
    const m = withVenue();
    expect(validateManifest(m, 'chatt').site.venueModel).toEqual(VENUE);
  });
  it('accepts no venueModel at all (the atlas then behaves as before)', () => {
    expect(validateManifest(VALID, 'chatt').site.venueModel).toBeUndefined();
  });
  it('accepts an empty hide list (a model that replaces nothing)', () => {
    expect(() =>
      validateManifest(withVenue({ hideBuildingIds: [] }), 'chatt')
    ).not.toThrow();
  });

  it('rejects a venueModel that is not an object', () => {
    const m = JSON.parse(JSON.stringify(VALID)) as Manifest;
    (m.site as unknown as Record<string, unknown>).venueModel = 'venue';
    expect(() => validateManifest(m, 'chatt')).toThrow(
      /venueModel must be an object/
    );
  });

  const BAD: [string, Record<string, unknown>, RegExp][] = [
    ['a missing name', { name: '' }, /venueModel\.name/],
    ['a non-glb file', { file: 'venue/test-hall.obj' }, /venueModel\.file/],
    [
      'a file that climbs out with ..',
      { file: '../secret.glb' },
      /venueModel\.file/,
    ],
    ['an absolute file path', { file: '/etc/test.glb' }, /venueModel\.file/],
    ['a latitude past 90', { lat: 135 }, /venueModel\.lat/],
    ['a longitude as a string', { lon: '-85.3' }, /venueModel\.lon/],
    ['a NaN heading', { headingDeg: NaN }, /venueModel\.headingDeg/],
    ['a heading past 360', { headingDeg: 400 }, /venueModel\.headingDeg/],
    [
      'a ground offset of 80 m',
      { groundOffsetM: 80 },
      /venueModel\.groundOffsetM/,
    ],
    [
      'an anchor a degree away from the model',
      { anchorLat: 36.1 },
      /within 0\.01 degrees/,
    ],
    [
      'a hide list that is not an array',
      { hideBuildingIds: 123456 },
      /hideBuildingIds/,
    ],
    ['a fractional way id', { hideBuildingIds: [12.5] }, /hideBuildingIds/],
    [
      'a repeated way id',
      { hideBuildingIds: [123456, 123456] },
      /hideBuildingIds/,
    ],
    ['a missing source', { source: '' }, /venueModel\.source/],
  ];
  it.each(BAD)('rejects %s', (_label, patch, message) => {
    expect(() => validateManifest(withVenue(patch), 'chatt')).toThrow(message);
  });

  it('accepts a street around the building and hands it back untouched', () => {
    const m = withVenue({ street: STREET });
    expect(validateManifest(m, 'chatt').site.venueModel?.street).toEqual(
      STREET
    );
  });
  it.each<[string, unknown, RegExp]>([
    ['a street that is not an object', 'street', /street must be an object/],
    [
      'a street file that climbs out with ..',
      { ...STREET, file: '../secret.glb' },
      /street\.file/,
    ],
    [
      'a repeated way id in the street',
      { ...STREET, hideBuildingIds: [7, 7] },
      /street\.hideBuildingIds/,
    ],
    [
      'a ground outline of two points',
      { ...STREET, groundCut: STREET.groundCut.slice(0, 2) },
      /street\.groundCut/,
    ],
    [
      'a ground outline with lat and lon swapped',
      { ...STREET, groundCut: STREET.groundCut.map(([a, b]) => [b, a]) },
      /street\.groundCut/,
    ],
    ['a street with no source', { ...STREET, source: '' }, /street\.source/],
  ])('rejects %s', (_label, street, message) => {
    expect(() => validateManifest(withVenue({ street }), 'chatt')).toThrow(
      message
    );
  });
});

describe('as-built house assets (#234)', () => {
  // Fully synthetic fixture — NEVER copy a real capture's values here: a real
  // OSM way id or ENU anchor is an address-by-pointer leak of a client parcel
  // (the privacy gate this feature exists to uphold).
  const VALID_HOUSE: HouseInfo = {
    label: 'Test Property — As-Built',
    x: 12.5,
    z: -30.25,
    rotationDeg: 30,
    details: { Built: '1900' },
    hideBuildingIds: [123456],
  };

  it('validateHouse passes a valid descriptor through', () => {
    expect(validateHouse(VALID_HOUSE, 't')).toEqual(VALID_HOUSE);
  });
  it('validateHouse throws on missing label / non-finite anchor / bad ids', () => {
    expect(() => validateHouse({ ...VALID_HOUSE, label: '' }, 't')).toThrow(
      /label/
    );
    expect(() => validateHouse({ ...VALID_HOUSE, x: 'here' }, 't')).toThrow(
      /x\/z/
    );
    expect(() =>
      validateHouse({ ...VALID_HOUSE, rotationDeg: NaN }, 't')
    ).toThrow(/rotationDeg/);
    expect(() =>
      validateHouse({ ...VALID_HOUSE, hideBuildingIds: [1.5] }, 't')
    ).toThrow(/hideBuildingIds/);
  });
  it('validateHouse accepts multi-fragment parts and rejects malformed ones', () => {
    // synthetic transform — never a real capture's registration values
    const withParts: HouseInfo = {
      ...VALID_HOUSE,
      parts: {
        fragment_b: {
          pivot: [1, 0.5, -2],
          yawDeg: 90,
          position: [3, 1, 4],
        },
      },
    };
    expect(validateHouse(withParts, 't')).toEqual(withParts);
    expect(() =>
      validateHouse(
        {
          ...VALID_HOUSE,
          parts: { bad: { pivot: [1, 2], yawDeg: 0, position: [0, 0, 0] } },
        },
        't'
      )
    ).toThrow(/parts\["bad"\]/);
    expect(() =>
      validateHouse(
        {
          ...VALID_HOUSE,
          parts: {
            bad: { pivot: [1, 2, 3], yawDeg: NaN, position: [0, 0, 0] },
          },
        },
        't'
      )
    ).toThrow(/parts\["bad"\]/);
    expect(() => validateHouse({ ...VALID_HOUSE, parts: [] }, 't')).toThrow(
      /keyed by GLB group/
    );
  });
  it('loadLocalLinks does NOT request in production (#831)', async () => {
    // *.local.json is gitignored so a private demo link never touches git, which means it
    // can only 404 in a deployed build. Requesting it there is guaranteed console noise,
    // and a 404 prints before JS can handle it — indistinguishable from a real failure.
    process.env.NEXT_PUBLIC_BASE_PATH = '';
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    vi.stubEnv('NODE_ENV', 'production');
    try {
      await expect(loadLocalLinks('chatt')).resolves.toEqual([]);
      expect(fetchMock).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('loadLocalLinks DOES request outside production — the dev convenience still works', async () => {
    // The guard's direction matters: this is a dev-only convenience, so dev must keep it.
    process.env.NEXT_PUBLIC_BASE_PATH = '';
    const fetchMock = vi.fn().mockResolvedValue({ ok: false, status: 404 });
    vi.stubGlobal('fetch', fetchMock);
    await expect(loadLocalLinks('chatt')).resolves.toEqual([]);
    expect(fetchMock).toHaveBeenCalled();
  });

  it('loadHouse resolves null when the twin has no capture (404)', async () => {
    process.env.NEXT_PUBLIC_BASE_PATH = '';
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({ ok: false, status: 404 })
    );
    await expect(loadHouse('chatt')).resolves.toBeNull();
  });
  it('loadHouse does NOT request when the manifest says there is no house (#831)', async () => {
    // The whole point: a 404 prints to the console before JS can handle it, so a
    // deliberate absence looks exactly like a real failure in DevTools. Returning null
    // is not enough — the request must not happen.
    process.env.NEXT_PUBLIC_BASE_PATH = '';
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    await expect(loadHouse('chatt', { hasHouse: false })).resolves.toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('loadHouse still requests when the flag is absent — an older manifest means ASK', async () => {
    // A manifest baked before the flag existed must not be read as "no house", or a twin
    // that genuinely has a capture silently stops loading it.
    process.env.NEXT_PUBLIC_BASE_PATH = '';
    const fetchMock = vi.fn().mockResolvedValue({ ok: false, status: 404 });
    vi.stubGlobal('fetch', fetchMock);
    await expect(loadHouse('chatt', {})).resolves.toBeNull();
    expect(fetchMock).toHaveBeenCalled();
  });

  it('loadHouse still requests when the manifest says there IS one', async () => {
    process.env.NEXT_PUBLIC_BASE_PATH = '';
    const fetchMock = vi.fn().mockResolvedValue({ ok: false, status: 404 });
    vi.stubGlobal('fetch', fetchMock);
    await loadHouse('main-st', { hasHouse: true });
    expect(fetchMock).toHaveBeenCalled();
  });

  it('loadHouse validates house.json AND probes model.glb (HEAD)', async () => {
    process.env.NEXT_PUBLIC_BASE_PATH = '';
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => VALID_HOUSE,
      })
      .mockResolvedValueOnce({ ok: true, status: 200 });
    vi.stubGlobal('fetch', fetchMock);
    const h = await loadHouse('main-st');
    expect(h).toEqual(VALID_HOUSE);
    expect(fetchMock.mock.calls[0][0]).toBe('/twins/main-st/house/house.json');
    expect(fetchMock.mock.calls[1][0]).toBe('/twins/main-st/house/model.glb');
    expect(fetchMock.mock.calls[1][1]).toEqual({ method: 'HEAD' });
  });
  it('loadHouse throws loudly when house.json exists but model.glb is missing', async () => {
    process.env.NEXT_PUBLIC_BASE_PATH = '';
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => VALID_HOUSE,
      })
      .mockResolvedValueOnce({ ok: false, status: 404 });
    vi.stubGlobal('fetch', fetchMock);
    await expect(loadHouse('main-st')).rejects.toThrow(/model\.glb/);
  });
});

describe('warehouse-sampled buildings layer (#259)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });
  const VALID_MODELS = {
    site: 'chatt',
    models: [
      {
        slug: 'walnut-street-bridge',
        file: 'walnut-street-bridge.glb',
        title: 'Walnut Street Bridge',
        creator: 'Chattanooga 3D',
        warehouseId: 'abc123',
        url: 'https://3dwarehouse.sketchup.com/model/abc123',
        x: 36.7,
        z: -2451.4,
        yawDeg: 0,
      },
    ],
  };
  it('loadWarehouseModels resolves null when the twin has no layer (404) — CI/live parity', async () => {
    process.env.NEXT_PUBLIC_BASE_PATH = '';
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({ ok: false, status: 404 })
    );
    await expect(loadWarehouseModels('chatt')).resolves.toBeNull();
  });
  it('loadWarehouseModels returns validated entries', async () => {
    process.env.NEXT_PUBLIC_BASE_PATH = '';
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => VALID_MODELS,
    });
    vi.stubGlobal('fetch', fetchMock);
    const info = await loadWarehouseModels('chatt');
    expect(info?.models).toHaveLength(1);
    expect(fetchMock.mock.calls[0][0]).toBe('/twins/chatt/models/models.json');
  });
  it('loadWarehouseModels throws on malformed entries (missing x/z/file)', async () => {
    process.env.NEXT_PUBLIC_BASE_PATH = '';
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({
          site: 'chatt',
          models: [{ slug: 'broken', file: 'broken.glb', x: 'nope' }],
        }),
      })
    );
    await expect(loadWarehouseModels('chatt')).rejects.toThrow(/file\/x\/z/);
  });
});

describe('local-only HUD links (privacy side channel)', () => {
  it('resolves [] when links.local.json is absent (the committed case)', async () => {
    process.env.NEXT_PUBLIC_BASE_PATH = '';
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({ ok: false, status: 404 })
    );
    await expect(loadLocalLinks('chatt')).resolves.toEqual([]);
  });
  it('resolves [] when a static host serves an HTML 404 page (JSON parse throws)', async () => {
    process.env.NEXT_PUBLIC_BASE_PATH = '';
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => {
          throw new Error('not JSON');
        },
      })
    );
    await expect(loadLocalLinks('chatt')).resolves.toEqual([]);
  });
  it('keeps only well-formed app-path entries', async () => {
    process.env.NEXT_PUBLIC_BASE_PATH = '';
    mockFetchOnce([
      { label: 'Client house', href: '/twins/x/house/' },
      { label: '', href: '/nope/' },
      { label: 'external', href: 'https://evil.example' },
      { label: 'protocol-relative', href: '//evil.example/' },
      'garbage',
      { href: '/no-label/' },
    ]);
    await expect(loadLocalLinks('chatt')).resolves.toEqual([
      { label: 'Client house', href: '/twins/x/house/' },
    ]);
  });
});
