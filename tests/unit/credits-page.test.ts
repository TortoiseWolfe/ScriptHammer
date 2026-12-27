import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

/**
 * The 3D Warehouse models are off the live site (#714).
 *
 * Their licence bars use "in a mapping or geographic application", so the twin draws its
 * buildings from open data only. These tests keep the two halves together: no model ships,
 * and nothing on the site still says one does.
 */
const ROOT = process.cwd();
const TWIN = join(ROOT, 'public', 'twins', 'chatt');
const read = (...parts: string[]) => readFileSync(join(...parts), 'utf8');

describe('no 3D Warehouse model ships (#714)', () => {
  it('publishes an empty model list and hides no open-data building', () => {
    const list = JSON.parse(read(TWIN, 'models', 'models.json')) as {
      models: unknown[];
      hideBuildingIds?: number[];
    };
    expect(list.models).toEqual([]);
    expect(list.hideBuildingIds ?? []).toEqual([]);
  });

  it('has no model file beside the list', () => {
    expect(readdirSync(join(TWIN, 'models'))).toEqual(['models.json']);
  });

  it('hands the game no model to fetch', () => {
    const city = JSON.parse(read(TWIN, 'city.json')) as {
      heroes: unknown[];
      source: string;
    };
    expect(city.heroes).toEqual([]);
    expect(city.source).not.toMatch(/3D Warehouse/i);
  });

  it('drops the credit from the map and the credits page', () => {
    const manifest = JSON.parse(read(TWIN, 'manifest.json')) as {
      provenance?: string;
    };
    expect(manifest.provenance).toMatch(/OpenStreetMap/);
    expect(manifest.provenance).not.toMatch(/3D Warehouse/i);
    expect(read(ROOT, 'src', 'app', 'credits', 'page.tsx')).not.toMatch(
      /3D Warehouse/i
    );
  });
});
