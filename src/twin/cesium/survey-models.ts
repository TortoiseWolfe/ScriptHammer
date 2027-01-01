// The atlas side of the shared placement (see src/lib/survey-placement.ts):
// models.json entries that carry a survey anchor are drawn on the globe. Every
// other entry is skipped, as the atlas has never drawn the imported models.
import * as Cesium from 'cesium';
import {
  siteAssetUrl,
  type WarehouseModelEntry,
  type WarehouseModelsInfo,
} from '@/lib/manifest';
import {
  atlasPlacement,
  SURVEY_FRAMES,
  type AtlasPlacement,
} from '@/lib/survey-placement';

/** World transform for a survey-axes glTF loaded with `upAxis: Y`,
 *  `forwardAxis: X` (glTF +x east, +y up, +z south before the turn). */
export function surveyModelMatrix(p: AtlasPlacement): Cesium.Matrix4 {
  const frame = Cesium.Transforms.headingPitchRollToFixedFrame(
    Cesium.Cartesian3.fromDegrees(p.lon, p.lat, p.heightM),
    new Cesium.HeadingPitchRoll(Cesium.Math.toRadians(p.headingDeg), 0, 0)
  );
  return Cesium.Matrix4.multiplyByUniformScale(
    frame,
    p.scale,
    new Cesium.Matrix4()
  );
}

export async function addSurveyModels(
  viewer: Cesium.Viewer,
  slug: string,
  info: WarehouseModelsInfo,
  geoidOffsetM: number,
  isDisposed: () => boolean
): Promise<void> {
  const frame = SURVEY_FRAMES[info.site];
  if (!frame) return;
  const ours = info.models.filter(
    (
      e
    ): e is WarehouseModelEntry & {
      survey: NonNullable<WarehouseModelEntry['survey']>;
    } => e.survey !== undefined
  );
  await Promise.all(
    ours.map(async (entry) => {
      try {
        const model = await Cesium.Model.fromGltfAsync({
          url: siteAssetUrl(slug, `models/${entry.file}`),
          modelMatrix: surveyModelMatrix(
            atlasPlacement(frame, entry.survey, geoidOffsetM)
          ),
          upAxis: Cesium.Axis.Y,
          forwardAxis: Cesium.Axis.X,
        });
        if (isDisposed()) {
          model.destroy();
          return;
        }
        viewer.scene.primitives.add(model);
      } catch (e) {
        // One bad file must not take the map down.
        console.warn(`[atlas] model "${entry.slug}" not drawn:`, e);
      }
    })
  );
}
