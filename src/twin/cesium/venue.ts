// A measured 3D model of one real building on the atlas — the placement maths
// and the OSM hide, with no Cesium import and no DOM.
//
// Pure for the same reason buildings.ts and tour.ts are: a model that is 90
// degrees off, 30 m underground or sitting beside its own footprint renders as
// "a building, roughly", not as an error. Everything that can be wrong about
// WHERE the model goes is a number computed here, where a test can pin it
// without WebGL. AtlasViewer.client.tsx only hands the result to Cesium.
//
// THE AXIS CONVENTION (the part that fails silently).
//
// The shipped GLB is glTF Y-up, metres, and GRID-ALIGNED: its axes are the UTM
// 16N grid (x = grid east, y = up, -z = grid north), not true north. Cesium's
// Model.fromGltfAsync defaults to forwardAxis Z, which maps glTF (x, y, z) to
// the local frame (east, north, up) = (z, x, y): the model would land turned 90
// degrees. Passing forwardAxis X instead uses only the Y-up -> Z-up correction,
// (x, y, z) -> (east, north, up) = (x, -z, y), which is exactly the GLB's own
// grid. VENUE_FORWARD_AXIS names that choice so AtlasViewer and the tests
// cannot disagree about it (verified against @cesium/engine ModelUtility
// .getAxisCorrectionMatrix and Axis.js, and by the screenshot in the PR).
//
// Grid north is 0.97 degrees CLOCKWISE of true north at the Lupton, so the
// model is turned CLOCKWISE by that much: Cesium heading is the rotation about
// the NEGATIVE z axis, so a positive heading is clockwise seen from above and
// the number in the site config is used with its sign.

import { metersPerDegree } from '@/lib/enu';
import type { VenueModel } from '@/lib/manifest';

/** Cesium.Axis name to pass as `forwardAxis` (see the note above). */
export const VENUE_FORWARD_AXIS = 'X' as const;

/**
 * Even light from every side: nine spherical-harmonic coefficients, only the
 * constant one set. 0.5 was picked by eye against 1, which washed out the shading.
 */
export const VENUE_SKY_LIGHT = [0.5, 0, 0, 0, 0, 0, 0, 0, 0] as const;

/**
 * The 4% of light any plain surface reflects, added back by hand.
 *
 * Cesium's tone mapping (czm_pbrNeutralTonemapping) SUBTRACTS up to this much
 * from every channel, to cancel the reflection its sky map normally adds. The
 * sky map is off here (see the loader), so nothing cancelled it: greys passed
 * and dark colours lost their weaker channels. Brick filed as #8f4b3a drew as
 * #612610, and tan plaster drew as mustard.
 */
export const VENUE_SURFACE_SHEEN = 0.04;
export const VENUE_SHEEN_SHADER = `void fragmentMain(FragmentInput fsInput, inout czm_modelMaterial material) {
  material.emissive += vec3(${VENUE_SURFACE_SHEEN});
}`;

const DEG = Math.PI / 180;

export interface VenuePlacement {
  lon: number;
  lat: number;
  /** Height of the GLB origin above the WGS84 ELLIPSOID, metres. */
  heightM: number;
  /** Cesium heading, radians, positive = clockwise from above. */
  headingRad: number;
  pitchRad: 0;
  rollRad: 0;
}

/** Config degrees -> Cesium heading radians. The sign is NOT flipped. */
export function venueHeadingRad(headingDeg: number): number {
  return headingDeg * DEG;
}

/**
 * Height of the model's origin. The model's measured ground sits
 * `groundOffsetM` ABOVE its zero at the anchor, so to put that ground on the
 * atlas's terrain the origin goes `groundOffsetM` BELOW it.
 */
export function venueOriginHeightM(
  groundEllipsoidalM: number,
  groundOffsetM: number
): number {
  return groundEllipsoidalM - groundOffsetM;
}

/**
 * Where, how high and how turned. `sampleEllipsoidal` must be the SAME sampler
 * the atlas draws its terrain and buildings with (terrain.ts
 * sampleEllipsoidalM) so the model rides the surface the buildings ride.
 */
export function venuePlacement(
  venue: VenueModel,
  sampleEllipsoidal: (lon: number, lat: number) => number
): VenuePlacement {
  const ground = sampleEllipsoidal(venue.anchorLon, venue.anchorLat);
  return {
    lon: venue.lon,
    lat: venue.lat,
    heightM: venueOriginHeightM(ground, venue.groundOffsetM),
    headingRad: venueHeadingRad(venue.headingDeg),
    pitchRad: 0,
    rollRad: 0,
  };
}

/**
 * Where one GLB-space point (metres, glTF Y-up, the GLB's own grid) ends up on
 * the globe once the model is placed: the same transform Cesium applies, written
 * out so a test can check the model's footprint against the OSM outline.
 * `upM` is metres above the GLB origin.
 */
export function glbPointToLonLat(
  venue: Pick<VenueModel, 'lat' | 'lon' | 'headingDeg'>,
  p: readonly [number, number, number]
): { lon: number; lat: number; upM: number } {
  const [x, y, z] = p;
  // forwardAxis X: glTF (x, y, z) -> (east, north, up) = (x, -z, y)
  const e0 = x;
  const n0 = -z;
  // Heading: clockwise from above, so east swings toward south.
  const h = venueHeadingRad(venue.headingDeg);
  const east = e0 * Math.cos(h) + n0 * Math.sin(h);
  const north = -e0 * Math.sin(h) + n0 * Math.cos(h);
  const { mPerDegLat, mPerDegLon } = metersPerDegree(venue.lat);
  return {
    lon: venue.lon + east / mPerDegLon,
    lat: venue.lat + north / mPerDegLat,
    upM: y,
  };
}

/**
 * The buildings to draw: everything except the OSM ways the venue model
 * replaces. A pure filter, so the same call serves the baked set, the widened
 * set and every recolour, and an empty `hide` returns the list untouched in
 * content (a copy, never the same array).
 */
export function withoutHidden<T extends { id: number }>(
  list: readonly T[],
  hide: Iterable<number>
): T[] {
  const ids = new Set<number>(hide);
  if (ids.size === 0) return list.slice();
  return list.filter((b) => !ids.has(b.id));
}
