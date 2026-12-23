// Where a model built from the laser survey goes, for BOTH viewers.
//
// Our own models are built in metres on the survey's grid, not in longitude and
// latitude: x is grid east of a fixed origin, z is grid south of it, y is height
// above a fixed level. Two things separate that grid from the map the viewers
// draw, and both are handled here and nowhere else:
//
//   1. Datum. The survey is in NAD83(2011). The map (OpenStreetMap, the aerial,
//      Cesium) is WGS84. At Chattanooga the two differ by about 1.16 m.
//   2. Turn. Grid north is not true north. At the Chattanooga origin grid north
//      is 0.97 degrees east of true north, which is 34 m at the far corner of
//      the downtown tiles.
//
// Walk mode and the atlas each take `placeSurveyPoint` and express its answer in
// their own coordinates. Pure maths: no three.js, no Cesium, no site state.

import { metersPerDegree, type Projection } from './enu';

/** A local frame laid on a UTM grid. */
export interface SurveyFrame {
  utmZone: number;
  /** Grid easting and northing of the frame's origin, metres (NAD83). */
  originEastingM: number;
  originNorthingM: number;
  /** NAVD88 height of the frame's y = 0, metres. */
  originNavd88M: number;
  /** Metres to add, east and north, to go from NAD83(2011) to WGS84. */
  nad83ToWgs84M: { east: number; north: number };
}

/** The frame of the Chattanooga models (`lupton-building.glb` and the downtown
 *  tiles). The datum figures are PROJ's, for epoch 2025.3; see
 *  `scripts/twin/survey-truth.py`. */
export const CHATT_SURVEY_FRAME: SurveyFrame = {
  utmZone: 16,
  originEastingM: 654184,
  originNorthingM: 3879184,
  originNavd88M: 208.817,
  nad83ToWgs84M: { east: -0.851, north: 0.782 },
};

/** The survey frame of each site that has one, by site slug. A model anchored
 *  in a survey is placed only where its site is listed. */
export const SURVEY_FRAMES: Partial<Record<string, SurveyFrame>> = {
  chatt: CHATT_SURVEY_FRAME,
};

/** A point in the survey frame: x grid east, y up, z grid SOUTH, metres. */
export interface SurveyPoint {
  x: number;
  y: number;
  z: number;
}

export interface SurveyPlacement {
  /** WGS84 degrees. */
  lon: number;
  lat: number;
  /** Height above NAVD88 zero, metres. */
  navd88M: number;
  /** How far grid north is turned CLOCKWISE from true north here, degrees. */
  turnDeg: number;
  /** Ground metres per grid metre: the model's uniform scale. */
  groundScale: number;
}

const DEG = Math.PI / 180;
// GRS80, the ellipsoid NAD83 uses.
const A = 6378137;
const F = 1 / 298.257222101;
const K0 = 0.9996;
const FALSE_EASTING = 500000;

/** Grid easting/northing to NAD83 longitude/latitude (Krüger series; sub-mm
 *  inside a UTM zone). */
function utmToGeodetic(
  zone: number,
  easting: number,
  northing: number
): { lon: number; lat: number; dLon: number } {
  const n = F / (2 - F);
  const rectifying = (A / (1 + n)) * (1 + n ** 2 / 4 + n ** 4 / 64);
  const beta = [
    n / 2 - (2 * n ** 2) / 3 + (37 * n ** 3) / 96,
    n ** 2 / 48 + n ** 3 / 15,
    (17 * n ** 3) / 480,
  ];
  const delta = [
    2 * n - (2 * n ** 2) / 3 - 2 * n ** 3,
    (7 * n ** 2) / 3 - (8 * n ** 3) / 5,
    (56 * n ** 3) / 15,
  ];
  const xi = northing / (K0 * rectifying);
  const eta = (easting - FALSE_EASTING) / (K0 * rectifying);
  let xiP = xi;
  let etaP = eta;
  beta.forEach((b, i) => {
    const j = 2 * (i + 1);
    xiP -= b * Math.sin(j * xi) * Math.cosh(j * eta);
    etaP -= b * Math.cos(j * xi) * Math.sinh(j * eta);
  });
  const chi = Math.asin(Math.sin(xiP) / Math.cosh(etaP));
  let phi = chi;
  delta.forEach((d, i) => {
    phi += d * Math.sin(2 * (i + 1) * chi);
  });
  const dLon = Math.atan2(Math.sinh(etaP), Math.cos(xiP));
  return { lon: zone * 6 - 183 + dLon / DEG, lat: phi / DEG, dLon };
}

/** THE shared placement: where a survey-frame point is on the real map. */
export function placeSurveyPoint(
  frame: SurveyFrame,
  point: SurveyPoint
): SurveyPlacement {
  const nad83 = utmToGeodetic(
    frame.utmZone,
    frame.originEastingM + point.x,
    frame.originNorthingM - point.z
  );
  const { mPerDegLat, mPerDegLon } = metersPerDegree(nad83.lat);
  const phi = nad83.lat * DEG;
  // Second eccentricity squared, for the point scale of a transverse Mercator.
  const ep2 = (F * (2 - F)) / (1 - F) ** 2;
  const c2 = Math.cos(phi) ** 2;
  const gridScale = K0 * (1 + ((1 + ep2 * c2) / 2) * nad83.dLon ** 2 * c2);
  return {
    lon: nad83.lon + frame.nad83ToWgs84M.east / mPerDegLon,
    lat: nad83.lat + frame.nad83ToWgs84M.north / mPerDegLat,
    navd88M: frame.originNavd88M + point.y,
    turnDeg: Math.atan(Math.tan(nad83.dLon) * Math.sin(phi)) / DEG,
    groundScale: 1 / gridScale,
  };
}

/** Walk mode (three.js): position, turn about +Y and uniform scale. */
export interface WalkPlacement {
  x: number;
  y: number;
  z: number;
  /** three.js turns counter-clockwise seen from above, so this is negative
   *  where grid north is east of true north. */
  yawDeg: number;
  scale: number;
}

/**
 * @param proj the scene's projection WITHOUT the OSM `vectorOffsetM` push
 * @param minElevationM the height walk mode calls y = 0 (its terrain's lowest)
 */
export function walkPlacement(
  frame: SurveyFrame,
  anchor: SurveyPoint,
  proj: Projection,
  minElevationM: number
): WalkPlacement {
  const p = placeSurveyPoint(frame, anchor);
  const [x, z] = proj.lonLatToEnu(p.lon, p.lat);
  return {
    x,
    y: p.navd88M - minElevationM,
    z,
    yawDeg: -p.turnDeg,
    scale: p.groundScale,
  };
}

/** The main map (Cesium): a geographic position, a clockwise heading and a
 *  uniform scale. */
export interface AtlasPlacement {
  lon: number;
  lat: number;
  /** Height above the WGS84 ellipsoid, metres. */
  heightM: number;
  headingDeg: number;
  scale: number;
}

/** @param geoidOffsetM the site's ellipsoid-minus-NAVD88 height */
export function atlasPlacement(
  frame: SurveyFrame,
  anchor: SurveyPoint,
  geoidOffsetM: number
): AtlasPlacement {
  const p = placeSurveyPoint(frame, anchor);
  return {
    lon: p.lon,
    lat: p.lat,
    heightM: p.navd88M + geoidOffsetM,
    headingDeg: p.turnDeg,
    scale: p.groundScale,
  };
}
