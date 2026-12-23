// The walk-mode side of model placement, kept out of the components so it can
// be tested without a WebGL scene.
import type { Projection } from '@/lib/enu';
import type { WarehouseModelEntry, WarehouseModelsInfo } from '@/lib/manifest';
import { SURVEY_FRAMES, walkPlacement } from '@/lib/survey-placement';

/**
 * models.json is anchored in the NARROW box frame; walk mode draws the wide
 * atlasBox frame. An imported model's anchor is reprojected (narrow → lon/lat →
 * wide). One of ours is placed from its survey anchor instead, through the
 * same function the atlas uses, with a fixed height rather than a terrain seat.
 *
 * Ours is drawn with the site's `vectorOffsetM` push too, because `wideProj`
 * carries it. Walk mode's close-up ground photo is drawn with it, so taking it
 * off our models alone would set them off their own ground (#1653).
 */
export function toWideModels(
  info: WarehouseModelsInfo,
  narrowProj: Projection,
  wideProj: Projection,
  minElevationM: number
): WarehouseModelsInfo {
  const frame = SURVEY_FRAMES[info.site];
  return {
    ...info,
    models: info.models.map((e) => {
      if (e.survey && frame) {
        return {
          ...e,
          ...walkPlacement(frame, e.survey, wideProj, minElevationM),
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
