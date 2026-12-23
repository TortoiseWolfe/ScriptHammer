// The walk-mode side of model placement, kept out of the components so it can
// be tested without a WebGL scene.
import { createProjection } from '@/lib/enu';
import type {
  Manifest,
  WarehouseModelEntry,
  WarehouseModelsInfo,
} from '@/lib/manifest';
import { SURVEY_FRAMES, walkPlacement } from '@/lib/survey-placement';

/**
 * models.json is anchored in the NARROW box frame; walk mode draws the wide
 * atlasBox frame. An imported model's anchor is reprojected (narrow → lon/lat →
 * wide). One of ours is placed from its survey anchor instead, through the
 * same function the atlas uses, with a fixed height rather than a terrain seat.
 *
 * Ours skips `vectorOffsetM`. That push lines OpenStreetMap vectors up with the
 * ground picture; a survey anchor is not an OSM vector, and the atlas has no
 * push, so keeping it would put the two viewers that far apart.
 */
export function toWideModels(
  info: WarehouseModelsInfo,
  manifest: Pick<Manifest, 'box' | 'atlasBox' | 'vectorOffsetM'>,
  minElevationM: number
): WarehouseModelsInfo {
  const wideBox = manifest.atlasBox ?? manifest.box;
  const narrowProj = createProjection(manifest.box, manifest.vectorOffsetM);
  const wideProj = createProjection(wideBox, manifest.vectorOffsetM);
  const groundProj = createProjection(wideBox);
  const frame = SURVEY_FRAMES[info.site];
  return {
    ...info,
    models: info.models.map((e) => {
      if (e.survey && frame) {
        return {
          ...e,
          ...walkPlacement(frame, e.survey, groundProj, minElevationM),
        };
      }
      const [lon, lat] = narrowProj.enuToLonLat(e.x, e.z);
      const [x, z] = wideProj.lonLatToEnu(lon, lat);
      return { ...e, x, z };
    }),
  };
}

/** Where the model's group goes. A fixed `y` is the height of the model's own
 *  origin; otherwise the model is seated by its lowest point on the terrain. */
export function modelPosition(
  entry: WarehouseModelEntry,
  groundY: number,
  bottomY: number
): [number, number, number] {
  const seated = groundY - bottomY * (entry.scale ?? 1);
  return [entry.x, (entry.y ?? seated) + (entry.yOffset ?? 0), entry.z];
}
