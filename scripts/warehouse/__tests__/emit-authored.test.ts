// @vitest-environment node
/**
 * A sync must keep our own models, and switching an imported model off must keep
 * its file and its credit. These run the real emit-models.ts, in a temporary
 * folder laid out like the repository, because the thing that used to destroy an
 * authored model is that script's sweep.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createProjection } from '../../bake/enu';

const ROOT = process.cwd();
const TSX = createRequire(import.meta.url).resolve('tsx/cli');
const chatt = JSON.parse(
  readFileSync(path.join(ROOT, 'sites', 'chatt.json'), 'utf8')
);
const proj = createProjection(chatt.box, chatt.vectorOffsetM);

const ALPHA = { id: 'aaaa1111-0000', lat: 35.0461, lon: -85.3093 };
const BETA = { id: 'bbbb2222-0000', lat: 35.0502, lon: -85.3081 };
const ALPHA_BOX = 11;
const BETA_BOX = 22;
const NAMED_BOX = 33;

function ring(at: { lat: number; lon: number }): number[] {
  const [x, z] = proj.lonLatToEnu(at.lon, at.lat);
  return [x - 2, z - 2, x + 2, z - 2, x + 2, z + 2, x - 2, z + 2];
}

const ours = {
  slug: 'ours-alpha-hall',
  file: 'ours-alpha-hall.glb',
  title: 'Alpha Hall, rebuilt',
  creator: 'Us',
  url: 'https://example.org/alpha',
  licence: 'CC BY 4.0',
  neighborhood: 'city-center',
  survey: { x: 53.97, y: 0, z: -88.46 },
  replaces: 'alpha-hall',
  hideBuildingIds: [NAMED_BOX],
};

interface Out {
  hideBuildingIds: number[];
  models: { slug: string; source?: string; warehouseId?: string; x: number }[];
  retired?: { slug: string; show: string; creator: string }[];
}

let dirs: string[] = [];
afterEach(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
  dirs = [];
});

function site(files: {
  authored?: object[];
  sources?: Record<string, string>;
  omitOurFile?: boolean;
}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'emit-'));
  dirs.push(dir);
  const put = (file: string, body: unknown) => {
    const full = path.join(dir, file);
    mkdirSync(path.dirname(full), { recursive: true });
    writeFileSync(full, typeof body === 'string' ? body : JSON.stringify(body));
  };
  put('sites/chatt.json', {
    box: chatt.box,
    vectorOffsetM: chatt.vectorOffsetM,
  });
  put('scripts/warehouse/curated-chatt.json', {
    neighborhoods: [
      { key: 'city-center', label: 'City Center', ids: [ALPHA.id, BETA.id] },
    ],
  });
  put('scripts/warehouse/overrides-chatt.json', {});
  put('sites/_warehouse/inventory.json', {
    models: [
      { id: ALPHA.id, title: 'Alpha Hall', creator: 'A', location: ALPHA },
      { id: BETA.id, title: 'Beta House', creator: 'B', location: BETA },
    ],
  });
  put('public/twins/chatt/buildings.json', [
    { id: ALPHA_BOX, ring: ring(ALPHA) },
    { id: BETA_BOX, ring: ring(BETA) },
  ]);
  const models = 'public/twins/chatt/models';
  put(`${models}/alpha-hall.glb`, 'glb');
  put(`${models}/beta-house.glb`, 'glb');
  put(`${models}/left-over.glb`, 'glb');
  if (!files.omitOurFile) put(`${models}/${ours.file}`, 'glb');
  if (files.authored) {
    put('scripts/warehouse/authored-chatt.json', { models: files.authored });
  }
  if (files.sources) {
    put('scripts/warehouse/model-source-chatt.json', {
      models: files.sources,
    });
  }
  return {
    sync: () =>
      execFileSync(
        process.execPath,
        [TSX, path.join(ROOT, 'scripts/warehouse/emit-models.ts')],
        { cwd: dir, stdio: 'pipe' }
      ),
    has: (file: string) => existsSync(path.join(dir, models, file)),
    out: (): Out =>
      JSON.parse(readFileSync(path.join(dir, models, 'models.json'), 'utf8')),
    written: () => existsSync(path.join(dir, models, 'models.json')),
  };
}

const slugs = (list: { slug: string }[] = []) => list.map((m) => m.slug);

describe('warehouse sync with models of our own', () => {
  it('keeps our file and still sweeps one nothing lists', () => {
    const s = site({ authored: [ours], sources: { 'alpha-hall': 'ours' } });
    s.sync();
    expect(s.has('ours-alpha-hall.glb')).toBe(true);
    expect(s.has('left-over.glb')).toBe(false);
  }, 30_000);

  it('keeps our file even while the imported model is still the one drawn', () => {
    const s = site({ authored: [ours] });
    s.sync();
    expect(s.has('ours-alpha-hall.glb')).toBe(true);
    const out = s.out();
    expect(slugs(out.models)).toEqual(['alpha-hall', 'beta-house']);
    expect(out.retired).toBeUndefined();
    expect(out.hideBuildingIds).toEqual([ALPHA_BOX, BETA_BOX]);
  }, 30_000);

  it('"ours" draws our model, hides only the boxes it names, and keeps the import', () => {
    const s = site({ authored: [ours], sources: { 'alpha-hall': 'ours' } });
    s.sync();
    const out = s.out();
    expect(slugs(out.models)).toEqual(['beta-house', 'ours-alpha-hall']);
    const mine = out.models[1];
    expect(mine.source).toBe('authored');
    expect(mine.warehouseId).toBeUndefined();
    expect(out.retired).toMatchObject([
      { slug: 'alpha-hall', show: 'ours', creator: 'A' },
    ]);
    expect(s.has('alpha-hall.glb')).toBe(true);
    expect(out.hideBuildingIds).toEqual([BETA_BOX, NAMED_BOX]);
  }, 30_000);

  it('"outline" draws neither, leaves the box, and keeps file and credit', () => {
    const s = site({ sources: { 'beta-house': 'outline' } });
    s.sync();
    const out = s.out();
    expect(slugs(out.models)).toEqual(['alpha-hall']);
    expect(out.retired).toMatchObject([
      { slug: 'beta-house', show: 'outline', creator: 'B' },
    ]);
    expect(out.hideBuildingIds).toEqual([ALPHA_BOX]);
    expect(s.has('beta-house.glb')).toBe(true);
  }, 30_000);

  it('stops, sweeping nothing, when one of our files is missing', () => {
    const s = site({ authored: [ours], omitOurFile: true });
    expect(s.sync).toThrow(/ours-alpha-hall\.glb is not in/);
    expect(s.has('left-over.glb')).toBe(true);
    expect(s.written()).toBe(false);
  }, 30_000);

  it('stops on "ours" with no model of ours to draw', () => {
    const s = site({ sources: { 'alpha-hall': 'ours' } });
    expect(s.sync).toThrow(/no authored model replaces it/);
    expect(s.written()).toBe(false);
  }, 30_000);

  it('stops on a setting for a model that does not exist', () => {
    const s = site({ sources: { 'alpha-hal': 'outline' } });
    expect(s.sync).toThrow(/is not an imported model/);
  }, 30_000);
});

describe('the committed settings', () => {
  const read = (file: string) =>
    JSON.parse(readFileSync(path.join(ROOT, file), 'utf8'));
  const settings: Record<string, string> = read(
    'scripts/warehouse/model-source-chatt.json'
  ).models;
  const served: Out = read('public/twins/chatt/models/models.json');
  const imported = served.models.filter((m) => m.source !== 'authored');

  it('cover every imported model and match what is served', () => {
    const listed = (wanted: (v: string) => boolean) =>
      Object.keys(settings)
        .filter((k) => wanted(settings[k]))
        .sort();
    expect(listed((v) => v === 'imported')).toEqual(slugs(imported).sort());
    expect(listed((v) => v !== 'imported')).toEqual(
      slugs(served.retired).sort()
    );
  });
});
