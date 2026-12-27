// Baked-twin runtime contract (#232). Every site bakes to public/twins/<slug>/
// and its manifest carries a `site` block — the runtime's ONLY per-site data
// source (no sites/*.json read at request time; this is a static export).

import { getAssetUrl } from '@/config/project.config';

export type PaletteKey = 'trueToLife' | 'toy';

export interface TourWaypoint {
  pos: [number, number, number]; // ENU metres, camera position
  look: [number, number, number]; // ENU metres, aim point
  dwell: number; // seconds at the stop
  name: string; // caption headline
  blurb: string; // caption body
}

/** Authored overrides on the derived framing (see src/lib/framing.ts). */
export interface SiteFraming {
  homeFocus?: [number, number, number];
  homeRadius?: number;
  homePhi?: number; // radians from vertical
  homeTheta?: number; // radians around +Y (0 = camera south of focus)
  minR?: number;
  maxR?: number;
  moveSpeed?: number;
  panMargin?: number;
  fogNear?: number;
  fogFar?: number;
  cameraFar?: number;
}

/**
 * The measured street around a venue model: a GLB in the building's own frame,
 * drawn with the building's placement.
 */
export interface VenueStreet {
  /** glTF binary, relative to public/twins/<slug>/. */
  file: string;
  /** OSM way ids its own neighbour buildings stand in for. */
  hideBuildingIds: number[];
  /** [lon, lat] outline of its ground; the atlas terrain is cut out inside. */
  groundCut: [number, number][];
  /** Where the geometry comes from and its licence. */
  source: string;
}

/**
 * A measured 3D model of one real building, drawn on the ATLAS map (Cesium) at
 * its true place. Mirrors VenueModelSchema in scripts/bake/site-config.ts; the
 * bake carries it into manifest.json unchanged. See src/twin/cesium/venue.ts
 * for the placement maths and the axis convention.
 */
export interface VenueModel {
  name: string;
  /** glTF binary, relative to public/twins/<slug>/ (read via siteAssetUrl). */
  file: string;
  /** Where the GLB's origin (0,0,0) sits, WGS84 degrees. */
  lat: number;
  lon: number;
  /** Clockwise turn in degrees (Cesium heading) applied to the model. */
  headingDeg: number;
  /** Metres the model's measured ground sits ABOVE the model's zero at the
   *  anchor, so origin height = terrain height at the anchor - groundOffsetM. */
  groundOffsetM: number;
  anchorLat: number;
  anchorLon: number;
  /** OSM way ids (Building.id) left out of the atlas while the model shows. */
  hideBuildingIds: number[];
  /** The measured street around it. Absent => the building stands alone. */
  street?: VenueStreet;
  /** Where the geometry comes from and its licence. */
  source: string;
}

export interface SiteInfo {
  slug: string;
  name: string; // HUD wordmark
  subtitle?: string;
  palette?: PaletteKey; // default 'toy'
  day?: number; // 0..1, default 0.4
  tour?: TourWaypoint[]; // absent/empty => no Tour mode
  trolley?: number[]; // flat ENU [x,z,...]; absent => no trolley agent
  framing?: SiteFraming;
  water?: boolean; // bake result: the carve found water => render the water mesh
  /**
   * Bake result: did this bake produce `house/house.json`? (#831)
   *
   * Lets the client skip a request it knows will 404. Absent on manifests baked before
   * the flag existed, which must mean "ask" rather than "no" — otherwise a twin that
   * genuinely has a capture would silently stop loading it.
   */
  hasHouse?: boolean;
  /** Committed HUD nav buttons (app-internal hrefs; basePath applied at
   *  runtime). Private demo links use links.local.json instead. */
  links?: { label: string; href: string }[];
  /** An as-built exhibit folded into this site's wide diorama (#332): a SEPARATE
   *  baked slug (`slug`) whose scan is re-projected to `lat`/`lon` in the wide
   *  frame; `label` names the in-diorama fly-to button. Replaces WideCity's
   *  hardcoded EMBED_SLUG and retires the exhibit's standalone /twins route. */
  embeddedTwin?: { slug: string; lat: number; lon: number; label: string };
  /** A measured model of one real building for the atlas map. Absent => the
   *  atlas draws what it always drew. */
  venueModel?: VenueModel;
}

export interface Manifest {
  box: { swLat: number; swLon: number; neLat: number; neLon: number };
  groundWm: number;
  groundHm: number;
  cosLat: number;
  drape: { path: string; width: number; height: number; mpp: number };
  provenance: string;
  fetchedAt: string;
  ruleHistogram: Record<string, number>;
  /** The #233 vector correction APPLIED to every baked ring (metres, +x east
   *  / +z south). Distinct from `registration.offsetM`, which is the RESIDUAL
   *  measured after applying it. Anything inverting ENU back to lon/lat must
   *  subtract this or it lands off by exactly this much, silently.
   *  Absent on pre-2026-07 bakes => treat as {x:0,z:0}. */
  vectorOffsetM?: { x: number; z: number };
  /** Geoid separation N at the site centre (h = H + N). Baked terrain and
   *  lidar heights are NAVD88 ORTHOMETRIC; a globe renderer needs ellipsoidal,
   *  so it adds this. ~-29.7 m at Chattanooga — omit it and the site sinks 30 m.
   *  The local-ENU diorama ignores it (a constant shift is invisible inside the
   *  box). Absent on pre-2026-07 bakes => treat as 0. */
  geoidOffsetM?: number;
  /** The extent the ATLAS layer covers — ALWAYS a superset of `box` (the bake
   *  unions them; see scripts/bake/site-config.ts atlasBoxFor). Drives both the
   *  live-OSM fetch and the wide DEM, which must agree: terrain that stops short
   *  of the buildings is a cliff. Absent on pre-2026-07 bakes => use `box`. */
  atlasBox?: { swLat: number; swLon: number; neLat: number; neLon: number };
  /** #233 bake-measured footprint-vs-aerial registration. offsetM is the
   *  RESIDUAL misregistration of this bake's geometry (a bake with a pinned
   *  vectorOffsetM should report ~0). Absent on pre-#233 bakes and on
   *  drapeless/buildingless sites. */
  registration?: {
    offsetM: { x: number; z: number };
    score: number;
    score0: number;
    confidence: number;
    districtSpreadM: number;
    flaggedCount: number;
  };
  site: SiteInfo;
}

export interface Building {
  id: number;
  ring: number[];
  height: number;
  rule: string;
  swap?: string;
  /** OSM tags, when the source carried them.
   *
   *  Present on the WIDE path: `buildings-wide.json` ships a `tags` object on all 13,877
   *  entries (1,341 with `addr:street`, 913 with a full address, 400 with a name). Absent on
   *  the narrow `buildings.json`, which deliberately carries geometry and height only — the
   *  same split `AtlasBuilding` documents in `src/twin/cesium/buildings.ts` (#292). Optional
   *  for exactly that reason; a consumer must handle its absence rather than assume the wide
   *  path. */
  tags?: Record<string, string>;
}

export interface Street {
  pts: number[];
}

export interface TerrainGrid {
  cols: number;
  rows: number;
  heights: number[];
}

export interface Hero {
  swap: string;
  x: number;
  z: number;
  name: string;
}

export function siteAssetUrl(slug: string, name: string): string {
  return getAssetUrl(`/twins/${slug}/${name}`);
}

export async function loadSiteJson<T>(slug: string, name: string): Promise<T> {
  const res = await fetch(siteAssetUrl(slug, name));
  if (!res.ok) {
    throw new Error(`asset twins/${slug}/${name} -> HTTP ${res.status}`);
  }
  return (await res.json()) as T;
}

/**
 * True when this site was baked with a distinct, wider atlas extent (chatt) —
 * the bake then also emits `buildings-wide.json` / `terrain-wide.json` /
 * `drape-wide.jpg`, and the diorama renders the full atlasBox city (WideCity)
 * instead of the narrow `box` corridor. Sites with no atlasBox (the as-built
 * exhibits) return false and keep the narrow diorama. Data-driven, so
 * `/chatt?diorama` just IS the wide map with no `?wide` URL param to guess.
 */
export function hasWideExtent(m: Manifest): boolean {
  const a = m.atlasBox;
  if (!a) return false;
  const b = m.box;
  return (
    a.swLat !== b.swLat ||
    a.swLon !== b.swLon ||
    a.neLat !== b.neLat ||
    a.neLon !== b.neLon
  );
}

/**
 * The enforceable bake↔runtime contract: a mis-baked site fails loudly at
 * load with a named reason, not as a black canvas.
 */
export function validateManifest(m: unknown, slug: string): Manifest {
  const fail = (why: string): never => {
    throw new Error(`manifest for twin "${slug}" invalid: ${why}`);
  };
  if (typeof m !== 'object' || m === null) fail('not an object');
  const man = m as Manifest;
  if (!Number.isFinite(man.groundWm) || man.groundWm <= 0)
    fail('groundWm must be a positive number');
  if (!Number.isFinite(man.groundHm) || man.groundHm <= 0)
    fail('groundHm must be a positive number');
  if (typeof man.drape?.path !== 'string' || man.drape.path.length === 0)
    fail('drape.path missing');
  const site = man.site;
  if (typeof site !== 'object' || site === null)
    fail('site block missing — rebake with `pnpm bake --site <slug>`');
  if (site.slug !== slug)
    fail(`site.slug "${site.slug}" does not match the requested twin`);
  if (typeof site.name !== 'string' || site.name.length === 0)
    fail('site.name (the HUD title) missing');
  const finiteTriple = (v: unknown): v is [number, number, number] =>
    Array.isArray(v) && v.length === 3 && v.every((n) => Number.isFinite(n));
  if (site.tour != null) {
    if (!Array.isArray(site.tour)) fail('site.tour must be an array');
    site.tour.forEach((w, i) => {
      if (
        !finiteTriple(w?.pos) ||
        !finiteTriple(w?.look) ||
        typeof w.name !== 'string' ||
        w.name.length === 0 ||
        typeof w.blurb !== 'string' ||
        !(w.dwell > 0)
      )
        fail(
          `site.tour[${i}] malformed (needs finite pos/look triples, dwell > 0, name, blurb)`
        );
    });
  }
  if (site.trolley != null) {
    if (
      !Array.isArray(site.trolley) ||
      site.trolley.length % 2 !== 0 ||
      site.trolley.length < 6 ||
      site.trolley.some((v) => !Number.isFinite(v))
    )
      fail('site.trolley must be flat [x,z,...] pairs with at least 3 points');
  }
  if (site.palette != null && !['trueToLife', 'toy'].includes(site.palette))
    fail(`site.palette "${site.palette}" is not a known palette`);
  if (site.day != null && !(site.day >= 0 && site.day <= 1))
    fail('site.day must be within 0..1');
  if (site.framing != null) {
    if (typeof site.framing !== 'object')
      fail('site.framing must be an object');
    const f = site.framing as Record<string, unknown>;
    if (f.homeFocus != null && !finiteTriple(f.homeFocus))
      fail('site.framing.homeFocus must be a finite [x,y,z] triple');
    for (const k of [
      'homeRadius',
      'homePhi',
      'homeTheta',
      'minR',
      'maxR',
      'moveSpeed',
      'panMargin',
      'fogNear',
      'fogFar',
      'cameraFar',
    ]) {
      if (f[k] != null && !Number.isFinite(f[k]))
        fail(`site.framing.${k} must be a finite number`);
    }
  }
  if (site.water != null && typeof site.water !== 'boolean')
    fail('site.water must be a boolean');
  if (site.embeddedTwin != null) {
    const t = site.embeddedTwin as Record<string, unknown>;
    if (
      typeof t.slug !== 'string' ||
      t.slug.length === 0 ||
      typeof t.label !== 'string' ||
      t.label.length === 0 ||
      !Number.isFinite(t.lat) ||
      !Number.isFinite(t.lon)
    )
      fail('site.embeddedTwin needs slug, label, and finite lat/lon');
  }
  if (site.venueModel != null) validateVenueModel(site.venueModel, fail);
  return man;
}

/** Same rules as VenueModelSchema in the bake: a manifest that slipped past the
 *  bake (hand-edited, stale) must still fail loudly, by name, at load. */
function validateVenueModel(v: unknown, fail: (why: string) => never): void {
  if (typeof v !== 'object' || v === null || Array.isArray(v))
    fail('site.venueModel must be an object');
  const m = v as Record<string, unknown>;
  const num = (k: string, lo: number, hi: number) => {
    const n = m[k];
    if (typeof n !== 'number' || !Number.isFinite(n) || n < lo || n > hi)
      fail(`site.venueModel.${k} must be a finite number within ${lo}..${hi}`);
  };
  if (typeof m.name !== 'string' || m.name.length === 0)
    fail('site.venueModel.name missing');
  checkVenueFile(m.file, 'site.venueModel.file', fail);
  num('lat', -90, 90);
  num('lon', -180, 180);
  num('headingDeg', -360, 360);
  num('groundOffsetM', -50, 50);
  num('anchorLat', -90, 90);
  num('anchorLon', -180, 180);
  if (
    Math.abs((m.anchorLat as number) - (m.lat as number)) > 0.01 ||
    Math.abs((m.anchorLon as number) - (m.lon as number)) > 0.01
  )
    fail(
      'site.venueModel anchorLat/anchorLon must be within 0.01 degrees of lat/lon'
    );
  checkHideIds(m.hideBuildingIds, 'site.venueModel.hideBuildingIds', fail);
  if (typeof m.source !== 'string' || m.source.length === 0)
    fail('site.venueModel.source (provenance and licence) missing');
  if (m.street != null)
    validateVenueStreet(m.street, m.lat as number, m.lon as number, fail);
}

function checkVenueFile(
  file: unknown,
  at: string,
  fail: (why: string) => never
): void {
  if (
    typeof file !== 'string' ||
    !/^[A-Za-z0-9][A-Za-z0-9_.-]*(\/[A-Za-z0-9][A-Za-z0-9_.-]*)*\.glb$/.test(
      file
    )
  )
    fail(
      `${at} must be a relative .glb path under public/twins/<slug>/ with no ".." segments`
    );
}

function checkHideIds(
  ids: unknown,
  at: string,
  fail: (why: string) => never
): void {
  if (
    !Array.isArray(ids) ||
    ids.some((n) => !Number.isInteger(n) || n <= 0) ||
    new Set(ids).size !== ids.length
  )
    fail(`${at} must be unique positive integer OSM way ids`);
}

function validateVenueStreet(
  v: unknown,
  lat: number,
  lon: number,
  fail: (why: string) => never
): void {
  if (typeof v !== 'object' || v === null || Array.isArray(v))
    fail('site.venueModel.street must be an object');
  const s = v as Record<string, unknown>;
  checkVenueFile(s.file, 'site.venueModel.street.file', fail);
  checkHideIds(
    s.hideBuildingIds,
    'site.venueModel.street.hideBuildingIds',
    fail
  );
  const near = (n: unknown, to: number) =>
    typeof n === 'number' && Math.abs(n - to) <= 0.01;
  if (
    !Array.isArray(s.groundCut) ||
    s.groundCut.length < 3 ||
    !s.groundCut.every(
      (p) =>
        Array.isArray(p) && p.length === 2 && near(p[0], lon) && near(p[1], lat)
    )
  )
    fail(
      'site.venueModel.street.groundCut must be 3 or more [lon, lat] pairs within 0.01 degrees of the model'
    );
  if (typeof s.source !== 'string' || s.source.length === 0)
    fail('site.venueModel.street.source (provenance and licence) missing');
}

export async function loadManifest(slug: string): Promise<Manifest> {
  return validateManifest(
    await loadSiteJson<unknown>(slug, 'manifest.json'),
    slug
  );
}

// --- Premium as-built assets (#234) -----------------------------------------
//
// A twin MAY carry a LiDAR as-built capture under twins/<slug>/house/:
//   house/model.glb   — the converted scan (scripts/house/convert-scan.mjs)
//   house/house.json  — placement + property details (schema below)
// Both are OPTIONAL and, like every twin asset, PRIVATE BY DEFAULT (gitignored
// unless the site is explicitly allowlisted). Client-parcel captures must stay
// local-only without written consent — see issue #234's privacy gate.

export interface HouseInfo {
  /** Property label — HUD link text + as-built page heading. */
  label: string;
  /** Geocoded anchor (true lat/lon of the property). Preferred over x/z when
   *  present — placement projects it into whatever frame is rendering (the
   *  narrow exhibit or the wide diorama), so the scan lands at its real
   *  location in both instead of a hand-tuned per-frame offset (#049). */
  lat?: number;
  lon?: number;
  /** Scan anchor in ENU metres (origin = box centre, north = -Z). Fallback
   *  when lat/lon are absent. */
  x: number;
  z: number;
  /** Yaw around +Y in degrees (align the scan to the aerial). */
  rotationDeg?: number;
  scale?: number;
  /** Fine-tune seating after auto-grounding on the terrain. */
  yOffset?: number;
  /** Key/value property facts shown on the as-built page. */
  details?: Record<string, string>;
  /** OSM building ids whose massing boxes hide while the scan is shown. */
  hideBuildingIds?: number[];
  /** Multi-fragment captures: per-GLB-group registration transforms, keyed by
   *  the group name convert-scan.mjs assigned (the fragment's file basename).
   *  pos' = T(position)·RotY(−yawDeg)·T(−pivot); pivot is the fragment's
   *  vertex centroid, position its registered location (both metres in the
   *  primary fragment's frame). Measured by the voxel-overlap search. */
  parts?: Record<
    string,
    {
      pivot: [number, number, number];
      yawDeg: number;
      position: [number, number, number];
    }
  >;
}

export function validateHouse(h: unknown, slug: string): HouseInfo {
  const fail = (why: string): never => {
    throw new Error(`house.json for twin "${slug}" invalid: ${why}`);
  };
  if (typeof h !== 'object' || h === null) fail('not an object');
  const house = h as HouseInfo;
  if (typeof house.label !== 'string' || house.label.length === 0)
    fail('label missing');
  if (!Number.isFinite(house.x) || !Number.isFinite(house.z))
    fail('x/z must be finite ENU metres');
  for (const k of ['rotationDeg', 'scale', 'yOffset'] as const) {
    if (house[k] != null && !Number.isFinite(house[k]))
      fail(`${k} must be a finite number`);
  }
  if (
    house.hideBuildingIds != null &&
    (!Array.isArray(house.hideBuildingIds) ||
      house.hideBuildingIds.some((v) => !Number.isInteger(v)))
  )
    fail('hideBuildingIds must be integer OSM ids');
  if (house.parts != null) {
    if (typeof house.parts !== 'object' || Array.isArray(house.parts))
      fail('parts must be an object keyed by GLB group name');
    const finiteTriple = (v: unknown): v is [number, number, number] =>
      Array.isArray(v) && v.length === 3 && v.every((n) => Number.isFinite(n));
    for (const [name, part] of Object.entries(house.parts)) {
      if (
        typeof part !== 'object' ||
        part === null ||
        !finiteTriple(part.pivot) ||
        !finiteTriple(part.position) ||
        !Number.isFinite(part.yawDeg)
      )
        fail(
          `parts["${name}"] needs finite pivot/position triples and a yawDeg`
        );
    }
  }
  return house;
}

/** Load a twin's as-built descriptor; null when the twin has none (404).
 *  Throws (loudly) on a malformed descriptor or a descriptor whose model.glb
 *  is missing — a half-installed capture must not degrade silently. */
export async function loadHouse(
  slug: string,
  opts?: { hasHouse?: boolean }
): Promise<HouseInfo | null> {
  // The manifest knows (#831). `site.hasHouse` is a bake RESULT, like `site.water`: the
  // baker sees whether house/house.json was produced and records it, so the client can
  // skip a request it knows will 404. Undefined means an older manifest that predates the
  // flag — fetch as before rather than assume absence, or a twin WITH a house would
  // silently lose it.
  if (opts?.hasHouse === false) return null;
  const res = await fetch(siteAssetUrl(slug, 'house/house.json'));
  if (!res.ok) return null;
  const house = validateHouse(await res.json(), slug);
  // house.json without its GLB would otherwise surface as a mid-render loader
  // rejection (page-level error UI) — probe up front for a named error.
  const model = await fetch(siteAssetUrl(slug, 'house/model.glb'), {
    method: 'HEAD',
  });
  if (!model.ok) {
    throw new Error(
      `house.json for twin "${slug}" present but house/model.glb -> HTTP ${model.status} — run scripts/house/convert-scan.mjs`
    );
  }
  return house;
}

// --- Warehouse-sampled buildings (#259) ---------------------------------------
//
// Abstracted 3D Warehouse landmarks emitted by scripts/warehouse/emit-models.ts
// into public/twins/<slug>/models/ (gitignored by default; publishing is a
// per-site decision recorded in .gitignore). The layer is OPTIONAL by
// construction: no models.json ⇒ null ⇒ layer off, so twins without a
// published set render identically in CI/live.

export interface WarehouseModelEntry {
  slug: string;
  file: string;
  title: string;
  creator: string;
  warehouseId: string;
  url: string;
  /** Curation grouping key (e.g. "riverfront") — drives the directory panel. */
  neighborhood?: string;
  /** ENU anchor metres (already projected through the site's vectorOffsetM). */
  x: number;
  z: number;
  yawDeg?: number;
  scale?: number;
  yOffset?: number;
  /** Post-abstraction LOD0 bbox size [x, y, z] metres (#259 iter 5) — drives
   *  size-aware fly-to framing. Optional: absent on sets emitted without a
   *  local report.json; consumers must fall back. */
  dim?: [number, number, number];
  /** Bbox-centre XZ offset from the model origin, pre-yaw — some sources
   *  anchor at a campus corner, not the building. */
  centerOffset?: [number, number];
  /** Warehouse community signals (QC surface — shown in the Directory). */
  rating?: number;
  reviewCount?: number;
  downloads?: number;
}

export interface WarehouseModelsInfo {
  site: string;
  /** Ordered directory groups; entries reference these by `neighborhood`. */
  neighborhoods?: { key: string; label: string }[];
  /** Massing-box ids (numeric OSM way ids, like Building.id) to hide while
   *  this layer renders — emitted per placed anchor (point-in-polygon vs
   *  buildings.json) so a sampled building and its extruded twin never
   *  z-fight. */
  hideBuildingIds?: number[];
  models: WarehouseModelEntry[];
}

/** Live placement adjustment from the Edit mode (localStorage-backed) —
 *  IDENTICAL semantics to the committed overrides file because both run
 *  through the one shared applyOverrides (src/lib/placement.ts). */
export type { PlacementOverride as TwinPlacementOverride } from './placement';

/** Load a twin's sampled-buildings layer; null when the twin has none (404). */
export async function loadWarehouseModels(
  slug: string
): Promise<WarehouseModelsInfo | null> {
  const res = await fetch(siteAssetUrl(slug, 'models/models.json'));
  if (!res.ok) return null;
  const info = (await res.json()) as WarehouseModelsInfo;
  if (!Array.isArray(info.models)) {
    throw new Error(`models.json for twin "${slug}" has no models[] array`);
  }
  for (const m of info.models) {
    if (
      typeof m.file !== 'string' ||
      typeof m.x !== 'number' ||
      typeof m.z !== 'number'
    ) {
      throw new Error(
        `models.json for twin "${slug}": entry "${m.slug ?? '?'}" needs file/x/z`
      );
    }
  }
  return info;
}

// --- Local-only HUD links ----------------------------------------------------
//
// twins/<slug>/links.local.json: [{ "label": "...", "href": "/twins/x/?house" }]
// `*.local.json` is ALWAYS gitignored — this is how a private demo (e.g. the
// flagship's "client house" button) gets wired without the target address ever
// touching git: drop the file locally, delete it when done. hrefs are app
// paths WITHOUT basePath (the HUD consumer prefixes via getInternalUrl).

export interface TwinLink {
  label: string;
  href: string;
}

export async function loadLocalLinks(slug: string): Promise<TwinLink[]> {
  // NOT REQUESTED IN PRODUCTION (#831). `*.local.json` is gitignored (.gitignore) so that
  // a private demo link can be wired "without the target address ever touching git" — it
  // must never exist in a deployed build. Fetching it there guarantees a 404, and a 404
  // prints `Failed to load resource` to the console BEFORE JS can handle it, so a
  // deliberate absence is indistinguishable from a real failure to anyone reading DevTools.
  // That cost real time during an incident where these were the only two console errors on
  // the page and read exactly like the cause.
  //
  // The guard's direction is deliberate and matches the repo's rule: this is a DEV-ONLY
  // CONVENIENCE, so limiting it to development removes a request that could only ever fail
  // in production. It is not a protection being narrowed to dev, which would be the
  // backwards case.
  if (process.env.NODE_ENV === 'production') return [];
  try {
    const res = await fetch(siteAssetUrl(slug, 'links.local.json'));
    if (!res.ok) return [];
    const raw = (await res.json()) as unknown;
    if (!Array.isArray(raw)) return [];
    return raw.filter(
      (l): l is TwinLink =>
        typeof l === 'object' &&
        l !== null &&
        typeof (l as TwinLink).label === 'string' &&
        (l as TwinLink).label.length > 0 &&
        typeof (l as TwinLink).href === 'string' &&
        (l as TwinLink).href.startsWith('/') &&
        // '//host' is a protocol-relative EXTERNAL url, not an app path
        !(l as TwinLink).href.startsWith('//')
    );
  } catch {
    // absent, non-JSON (static hosts serve HTML 404 pages), or malformed —
    // local links are best-effort by design
    return [];
  }
}
