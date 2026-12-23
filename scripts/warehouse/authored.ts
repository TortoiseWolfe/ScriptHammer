// Our own models, and the one setting per model that says what a viewer draws.
//
// Two committed files drive this, both read by emit-models.ts:
//
//   authored-<site>.json      the models we built: where each goes, its credit,
//                             and which imported model it replaces (if any)
//   model-source-<site>.json  per imported model: 'imported' (draw the 3D
//                             Warehouse model), 'ours' (draw the authored model
//                             that replaces it) or 'outline' (draw neither, so
//                             the map's plain box shows)
//
// Switching a model off never deletes its file or its credit.
//
// Everything here THROWS on a mistake, and emit-models.ts calls it before it
// touches any file: a model that is named but missing stops the sync, and no
// stand-in is drawn for it.

export const MODEL_SOURCES = ['imported', 'ours', 'outline'] as const;
export type ModelSource = (typeof MODEL_SOURCES)[number];

export interface AuthoredModel {
  slug: string;
  /** File name inside public/twins/<site>/models/. */
  file: string;
  title: string;
  creator: string;
  url: string;
  licence: string;
  neighborhood: string;
  /** The model's origin in the laser survey's frame (src/lib/survey-placement).
   *  Give this OR lat and lon. */
  survey?: { x: number; y: number; z: number };
  lat?: number;
  lon?: number;
  yawDeg?: number;
  /** Slug of the imported model this one stands in for. */
  replaces?: string;
  /** OSM way ids whose plain boxes step aside for this model. Always written
   *  out: a replacement building can stand where a neighbour's mis-drawn box
   *  reaches, so a radius around the anchor cannot be trusted. */
  hideBuildingIds: number[];
}

const fail = (message: string): never => {
  throw new Error(message);
};

const isNumber = (v: unknown): v is number =>
  typeof v === 'number' && Number.isFinite(v);

export function parseAuthored(
  raw: unknown,
  known: { importedSlugs: Set<string>; neighborhoods: Set<string> }
): AuthoredModel[] {
  const list = (raw as { models?: unknown })?.models;
  if (!Array.isArray(list)) fail('authored models: need a models[] array');
  const seen = new Set<string>();
  return (list as AuthoredModel[]).map((m) => {
    const where = `authored model "${m.slug ?? '?'}"`;
    for (const key of [
      'slug',
      'file',
      'title',
      'creator',
      'url',
      'licence',
      'neighborhood',
    ] as const) {
      if (typeof m[key] !== 'string' || !m[key].trim()) {
        fail(`${where}: needs ${key}`);
      }
    }
    if (!/^[^/\\]+\.glb$/.test(m.file)) {
      fail(`${where}: file must be a .glb file name with no folder`);
    }
    // Our Lupton Building cannot be "lupton-building": the imported one is.
    if (
      known.importedSlugs.has(m.slug) ||
      known.importedSlugs.has(m.file.replace(/\.glb$/, ''))
    ) {
      fail(`${where}: slug or file name is already an imported model's`);
    }
    if (seen.has(m.slug) || seen.has(m.file)) {
      fail(`${where}: slug or file name is used twice`);
    }
    seen.add(m.slug).add(m.file);
    if (!known.neighborhoods.has(m.neighborhood)) {
      fail(`${where}: unknown neighborhood "${m.neighborhood}"`);
    }
    const hasSurvey =
      m.survey !== undefined &&
      isNumber(m.survey.x) &&
      isNumber(m.survey.y) &&
      isNumber(m.survey.z);
    const hasGeo = isNumber(m.lat) && isNumber(m.lon);
    if (hasSurvey === hasGeo) {
      fail(`${where}: needs either survey {x,y,z} or lat and lon, not both`);
    }
    if (m.replaces !== undefined && !known.importedSlugs.has(m.replaces)) {
      fail(
        `${where}: replaces "${m.replaces}", which is not an imported model`
      );
    }
    if (
      !Array.isArray(m.hideBuildingIds) ||
      !m.hideBuildingIds.every((id) => Number.isInteger(id))
    ) {
      fail(`${where}: needs hideBuildingIds (integer OSM ids, may be empty)`);
    }
    return m;
  });
}

/** Returns the setting for any imported slug; unlisted means 'imported'. */
export function parseModelSources(
  raw: unknown,
  known: { importedSlugs: Set<string>; authored: AuthoredModel[] }
): (slug: string) => ModelSource {
  const map = (raw as { models?: Record<string, unknown> })?.models;
  if (!map || typeof map !== 'object') fail('model sources: need models{}');
  for (const [slug, value] of Object.entries(map!)) {
    if (!known.importedSlugs.has(slug)) {
      fail(`model sources: "${slug}" is not an imported model`);
    }
    if (!MODEL_SOURCES.includes(value as ModelSource)) {
      fail(
        `model sources: "${slug}" is "${String(value)}"; use ${MODEL_SOURCES.join(', ')}`
      );
    }
    if (value === 'ours' && !known.authored.some((a) => a.replaces === slug)) {
      fail(
        `model sources: "${slug}" is "ours" but no authored model replaces it`
      );
    }
  }
  return (slug) => (map![slug] as ModelSource | undefined) ?? 'imported';
}
