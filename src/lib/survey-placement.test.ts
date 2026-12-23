// @vitest-environment node
// The line-up test: do both viewers put a survey-frame model where the real map
// has that spot?
//
// WHERE THE TRUTH COMES FROM. tests/fixtures/survey-truth.json is written by
// scripts/twin/survey-truth.py, which converts the six check points with PROJ
// and the EPSG datum transform. None of the code under test is involved. A
// second check below uses the OpenStreetMap outlines the map already draws.
//
// HOW EACH VIEWER IS CHECKED. A model anchored at the frame's origin is placed
// by the code the viewer runs, then the check point is pushed through the
// viewer's own maths (three.js for walk mode, Cesium for the atlas).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as Cesium from 'cesium';
import { Object3D, Vector3 } from 'three';
import { describe, expect, it, vi } from 'vitest';
import {
  addSurveyModels,
  surveyModelMatrix,
} from '@/twin/cesium/survey-models';
import { minElevation } from '@/world/terrainSample';
import { modelPosition, toWideModels } from '@/world/model-placement';
import truth from '../../tests/fixtures/survey-truth.json';
import { createProjection, metersPerDegree } from './enu';
import type { WarehouseModelEntry, WarehouseModelsInfo } from './manifest';
import {
  atlasPlacement,
  CHATT_SURVEY_FRAME,
  placeSurveyPoint,
} from './survey-placement';

const TOLERANCE_M = 0.5;

const twin = (file: string) =>
  JSON.parse(
    readFileSync(join(process.cwd(), 'public/twins/chatt', file), 'utf8')
  );
const manifest = twin('manifest.json');
const narrowProj = createProjection(manifest.box, manifest.vectorOffsetM);
const wideProj = createProjection(manifest.atlasBox, manifest.vectorOffsetM);
// Where the ground picture and the terrain have a spot: no OSM vector push.
const groundProj = createProjection(manifest.atlasBox);
const minElevationM = minElevation(twin('terrain-wide.json'));
const published = twin('models/models.json') as WarehouseModelsInfo;

const CHECK_POINTS = [
  'luptonDoor',
  'republicCentre',
  'maclellan',
  'volunteerLife',
  'readHouse',
  'oceanJourney',
] as const;

function metresApart(
  a: { lon: number; lat: number },
  b: { lon: number; lat: number }
): number {
  const { mPerDegLat, mPerDegLon } = metersPerDegree(a.lat);
  return Math.hypot((a.lon - b.lon) * mPerDegLon, (a.lat - b.lat) * mPerDegLat);
}

/** One of ours, its origin at the survey frame's origin. */
const ours: WarehouseModelEntry = {
  slug: 'ours',
  file: 'ours.glb',
  title: 'Ours',
  creator: 'test',
  warehouseId: '',
  url: '',
  x: 0,
  z: 0,
  survey: { x: 0, y: 0, z: 0 },
};
const oursOnly: WarehouseModelsInfo = { site: 'chatt', models: [ours] };

describe('the shared placement against PROJ', () => {
  it.each(CHECK_POINTS)('%s lands within 0.5 m', (name) => {
    const t = truth.points[name];
    const p = placeSurveyPoint(CHATT_SURVEY_FRAME, { x: t.x, y: 0, z: t.z });
    expect(metresApart(t, p)).toBeLessThan(TOLERANCE_M);
    // Far tighter than asked: the maths itself agrees to a few centimetres.
    expect(metresApart(t, p)).toBeLessThan(0.05);
  });

  it('computes the turn and scale PROJ reports for the origin', () => {
    const p = placeSurveyPoint(CHATT_SURVEY_FRAME, { x: 0, y: 0, z: 0 });
    expect(p.turnDeg).toBeCloseTo(truth.gridConvergenceDeg, 3);
    expect(p.groundScale).toBeCloseTo(1 / truth.pointScale, 6);
  });
});

describe('walk mode puts a model where the ground has that spot', () => {
  const [entry] = toWideModels(oursOnly, manifest, minElevationM).models;
  // What WarehouseModels gives its <group>. Ground and bottom are deliberately
  // nonsense: a survey-placed model must not be seated on the terrain.
  const group = new Object3D();
  group.position.set(...modelPosition(entry, 999, -999));
  group.rotation.set(0, ((entry.yawDeg ?? 0) * Math.PI) / 180, 0);
  group.scale.setScalar(entry.scale ?? 1);
  group.updateMatrixWorld();

  it.each(CHECK_POINTS)('%s lands within 0.5 m', (name) => {
    const t = truth.points[name];
    const got = new Vector3(t.x, 0, t.z).applyMatrix4(group.matrixWorld);
    const [x, z] = groundProj.lonLatToEnu(t.lon, t.lat);
    // Tighter than 0.5 m: the OSM push is 0.5 m and must not come back.
    expect(Math.hypot(got.x - x, got.z - z)).toBeLessThan(0.05);
    expect(got.y).toBeCloseTo(
      CHATT_SURVEY_FRAME.originNavd88M - minElevationM,
      6
    );
  });
});

describe('the atlas puts a model at that spot on the globe', () => {
  // Cesium turns a Y-up glTF to Z-up itself; with forwardAxis X that is the
  // only axis correction it applies.
  const world = Cesium.Matrix4.multiply(
    surveyModelMatrix(
      atlasPlacement(CHATT_SURVEY_FRAME, ours.survey!, manifest.geoidOffsetM)
    ),
    // Cesium's own constant; its type declarations leave it out.
    (Cesium.Axis as unknown as { Y_UP_TO_Z_UP: Cesium.Matrix4 }).Y_UP_TO_Z_UP,
    new Cesium.Matrix4()
  );

  it.each(CHECK_POINTS)('%s lands within 0.5 m', (name) => {
    const t = truth.points[name];
    const c = Cesium.Cartographic.fromCartesian(
      Cesium.Matrix4.multiplyByPoint(
        world,
        new Cesium.Cartesian3(t.x, 0, t.z),
        new Cesium.Cartesian3()
      )
    );
    const got = {
      lon: Cesium.Math.toDegrees(c.longitude),
      lat: Cesium.Math.toDegrees(c.latitude),
    };
    expect(metresApart(t, got)).toBeLessThan(TOLERANCE_M);
    expect(
      Math.abs(
        c.height - (CHATT_SURVEY_FRAME.originNavd88M + manifest.geoidOffsetM)
      )
    ).toBeLessThan(TOLERANCE_M);
  });
});

// Not independent of the check points: they were read off these same outlines
// (moved to the survey's datum). It shows the placement agrees with what the
// map actually draws, which the PROJ check cannot.
describe('the outlines the map already draws', () => {
  const buildings = twin('buildings-wide.json') as {
    id: number;
    lonLat: number[];
  }[];

  function areaCentroid(flat: number[]) {
    const [lon0, lat0] = flat;
    let area = 0;
    let cx = 0;
    let cy = 0;
    for (let i = 0; i < flat.length; i += 2) {
      const j = (i + 2) % flat.length;
      const ax = flat[i] - lon0;
      const ay = flat[i + 1] - lat0;
      const bx = flat[j] - lon0;
      const by = flat[j + 1] - lat0;
      const cross = ax * by - bx * ay;
      area += cross;
      cx += (ax + bx) * cross;
      cy += (ay + by) * cross;
    }
    return { lon: lon0 + cx / (3 * area), lat: lat0 + cy / (3 * area) };
  }

  it.each([
    ['republicCentre', 66951392],
    ['maclellan', 168087417],
    ['volunteerLife', 120904282],
    ['readHouse', 168089140],
    ['oceanJourney', 45095022],
  ] as const)('%s is on its OpenStreetMap outline', (name, id) => {
    const t = truth.points[name];
    const outline = buildings.find((b) => b.id === id)!;
    const p = placeSurveyPoint(CHATT_SURVEY_FRAME, { x: t.x, y: 0, z: t.z });
    expect(metresApart(areaCentroid(outline.lonLat), p)).toBeLessThan(
      TOLERANCE_M
    );
  });
});

describe('nothing that ships today moves', () => {
  it('reprojects every imported model exactly as before', () => {
    expect(published.models.length).toBeGreaterThan(100);
    const wide = toWideModels(published, manifest, minElevationM).models;
    published.models.forEach((e, i) => {
      const [x, z] = wideProj.lonLatToEnu(...narrowProj.enuToLonLat(e.x, e.z));
      expect(wide[i]).toEqual({ ...e, x, z });
    });
  });

  it('seats an imported model on the terrain as before', () => {
    const e = { ...ours, survey: undefined, scale: 2, yOffset: 0.25 };
    expect(modelPosition(e, 10, -1.5)).toEqual([0, 10 + 1.5 * 2 + 0.25, 0]);
  });

  it('draws nothing on the atlas for the published models', async () => {
    const load = vi.spyOn(Cesium.Model, 'fromGltfAsync');
    const warn = vi.spyOn(console, 'warn');
    const add = vi.fn();
    const viewer = { scene: { primitives: { add } } } as never;
    await addSurveyModels(viewer, 'chatt', published, 0, () => false);
    expect(load).not.toHaveBeenCalled();
    expect(add).not.toHaveBeenCalled();
    // An imported model that is picked up fails inside the draw's own
    // try/catch, so the only trace of it is this warning.
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
    load.mockRestore();
  });

  it('draws one of ours on the atlas, at the shared placement', async () => {
    const model = {} as Cesium.Model;
    const load = vi
      .spyOn(Cesium.Model, 'fromGltfAsync')
      .mockResolvedValue(model);
    const add = vi.fn();
    const viewer = { scene: { primitives: { add } } } as never;
    await addSurveyModels(viewer, 'chatt', oursOnly, -29.657, () => false);
    expect(load).toHaveBeenCalledWith(
      expect.objectContaining({
        url: expect.stringContaining('twins/chatt/models/ours.glb'),
        modelMatrix: surveyModelMatrix(
          atlasPlacement(CHATT_SURVEY_FRAME, ours.survey!, -29.657)
        ),
        upAxis: Cesium.Axis.Y,
        forwardAxis: Cesium.Axis.X,
      })
    );
    expect(add).toHaveBeenCalledWith(model);
    load.mockRestore();
  });
});
