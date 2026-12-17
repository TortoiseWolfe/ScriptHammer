// A link that opens the atlas on one place or one building (#1580).
//
// The street-level view has had this for a while: `?diorama&walk&at=lat,lon&face=deg`
// drops you at a spot (src/lib/twin-location.ts). The atlas, which is the DEFAULT
// view, read only `?live` and `?notour`, so a link meant to show a building opened on
// the whole city and started the tour. These two switches are its equivalent:
//
//   ?way=557103137          open on that OpenStreetMap building
//   ?place=35.0436,-85.3089 open looking at that point
//   &face=200               (either) which way to look, compass degrees, the same
//                           switch the street-level view reads
//
// Neither is in renderer-select's DIORAMA_ONLY list, so both open the atlas.
//
// Pure — no Cesium, no DOM — like tour.ts beside it, so the camera arithmetic can be
// tested without WebGL. A camera placed wrong renders as the wrong patch of city, not
// as an error.

import { parseFaceParam, parseLatLonParam } from '@/lib/twin-location';
import type { AtlasBuilding } from './buildings';
import { centroid, type TourStop } from './tour';

export type AtlasFocus =
  | { kind: 'way'; id: number; faceDeg: number | null }
  | { kind: 'place'; lat: number; lon: number; faceDeg: number | null };

/**
 * Read `?way=` or `?place=` (with an optional `?face=`). Null for anything else.
 *
 * Strict for the same reason `parseAtParam` is: a coerced value becomes a camera
 * position, and a camera at NaN or at longitude zero is a blank globe with no error.
 * `way` wins when both are given, because it names a thing rather than a point.
 */
export function parseAtlasFocus(search: string): AtlasFocus | null {
  const faceDeg = parseFaceParam(search);
  const way = new URLSearchParams(search).get('way');
  if (way !== null) {
    // Digits only: `Number('1e3')` is 1000 and `Number('0x10')` is 16, and
    // neither is an id anyone typed on purpose.
    if (!/^[0-9]{1,15}$/.test(way.trim())) return null;
    const id = Number(way.trim());
    if (!Number.isSafeInteger(id) || id <= 0) return null;
    return { kind: 'way', id, faceDeg };
  }
  const place = parseLatLonParam(search, 'place');
  if (place) return { kind: 'place', ...place, faceDeg };
  return null;
}

/** What a focus link resolves to against the stops and buildings the atlas holds. */
export type FocusTarget =
  /** The building is a tour stop's subject: open that stop, caption and all. */
  | { kind: 'stop'; index: number }
  | { kind: 'building'; building: AtlasBuilding; lon: number; lat: number }
  | { kind: 'place'; lon: number; lat: number };

/**
 * Turn a parsed link into something the viewer can show.
 *
 * A building that a tour stop is ABOUT opens on that stop, because the stop is the
 * curated view: its caption carries what the bare card cannot (for the venue, the
 * floor and the entrance). An explicit `face` overrides that — the link asked for a
 * direction the stop's camera may not have.
 *
 * Null means "not here yet": a building outside the baked strip only exists once the
 * wide set has loaded, so the caller tries again then rather than giving up.
 */
export function resolveFocus(
  focus: AtlasFocus,
  stops: readonly TourStop[],
  buildings: readonly AtlasBuilding[]
): FocusTarget | null {
  if (focus.kind === 'place') {
    return { kind: 'place', lon: focus.lon, lat: focus.lat };
  }
  if (focus.faceDeg === null) {
    const index = stops.findIndex((s) => s.target?.id === focus.id);
    if (index >= 0) return { kind: 'stop', index };
  }
  const building = buildings.find((b) => b.id === focus.id);
  if (!building) return null;
  return { kind: 'building', building, ...centroid(building) };
}

/** Metres per degree of latitude — the same constant describeTargets uses. */
const M_PER_DEG_LAT = 110941;

export interface FocusCamera {
  lon: number;
  lat: number;
  /** Metres above the WGS84 ellipsoid, like every height in this layer. */
  heightM: number;
  headingRad: number;
  pitchRad: number;
}

/**
 * Where to put the camera so it looks at `target` along compass bearing `faceDeg`.
 *
 * The camera stands `rangeM` BEHIND the target along that bearing and `eyeM` above
 * the target's ground, so `face=180` means "looking south at it", exactly as the
 * street-level view's `face` means the way the walker looks. Defaults frame one
 * downtown block from a block away, looking down at about 40°: close enough that
 * the highlighted building is the obvious subject, steep enough to see over the
 * building across the street. Tuned on the venue (#1580): at 230 m out and 150 m
 * up, the tower across East 11th Street hid most of the Edney Building.
 */
export function focusCamera(
  target: { lon: number; lat: number; groundM: number },
  faceDeg: number,
  cosLat: number,
  rangeM = 200,
  eyeM = 180
): FocusCamera {
  const f = (faceDeg * Math.PI) / 180;
  const backEastM = -rangeM * Math.sin(f);
  const backNorthM = -rangeM * Math.cos(f);
  const mPerDegLon = 111320 * cosLat;
  return {
    lon: target.lon + backEastM / mPerDegLon,
    lat: target.lat + backNorthM / M_PER_DEG_LAT,
    heightM: target.groundM + eyeM,
    headingRad: f,
    // Aim at a point 20 m up the target, not its foot: a building's middle is
    // what a viewer reads as "that building".
    pitchRad: -Math.atan2(eyeM - 20, rangeM),
  };
}
