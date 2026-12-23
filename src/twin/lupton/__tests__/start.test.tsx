/**
 * The walk does not start without the real Lupton Building. No drawn box may
 * stand in for it.
 */
import { render, screen } from '@testing-library/react';
import { Box3, Group, Vector3 } from 'three';
import { describe, expect, it, vi } from 'vitest';
import { BUILDING_FILE, buildBuilding, loadBuilding } from '../building';
import LuptonWalk from '../LuptonWalk.client';
import { BUILDING, DIMENSIONS, PARTS, STREET } from '../scene';
import { LuptonWorld } from '../world';
import { readModel } from './models';

vi.mock('@react-three/fiber', () => ({
  Canvas: () => null,
  useFrame: () => {},
  useThree: () => undefined,
}));
// The server has no building file.
vi.mock('three/examples/jsm/loaders/GLTFLoader.js', async (original) => {
  const real =
    await original<
      typeof import('three/examples/jsm/loaders/GLTFLoader.js')
    >();
  class Missing extends real.GLTFLoader {
    override loadAsync(url: string): Promise<never> {
      return Promise.reject(new Error(`404 ${url}`));
    }
  }
  return { GLTFLoader: Missing };
});

describe('without the building model', () => {
  it('says so, and never starts the walk', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    render(<LuptonWalk />);
    expect((await screen.findByRole('alert')).textContent).toContain(
      'did not start'
    );
    expect(window.__lupton).toBeUndefined();
  });

  it('refuses a world with no building, and a file that is not it', async () => {
    expect(() => new LuptonWorld(undefined as never)).toThrow(/building model/);
    expect(() => buildBuilding(new Group())).toThrow(/building model/);
    await expect(
      loadBuilding(() => Promise.reject(new Error('not there')))
    ).rejects.toThrow('not there');
  });
});

describe('with the real files', () => {
  it('stands the inside up within the real building', async () => {
    const model = await readModel(BUILDING_FILE);
    const facade = model.getObjectByName('LOT_lupton__2_facade')!;
    const building = await loadBuilding(readModel);
    building.group.updateMatrixWorld(true);
    // Door axes: x across the front, y from the sidewalk, z out to the street.
    const box = new Box3().setFromObject(
      building.group.getObjectByName(facade.name)!
    );
    box.translate(new Vector3(0, -STREET, 0));
    expect(box.min.x).toBeCloseTo(-7.51, 1);
    expect(box.max.x).toBeCloseTo(7.51, 1);
    expect(box.max.y).toBeCloseTo(29.21, 1);
    expect(box.min.z).toBeCloseTo(-DIMENSIONS.buildingDepth.value, 0);
    for (const part of [...PARTS[1], ...PARTS[3]]) {
      if (part.hidden) continue;
      expect(part.min[0], part.id).toBeGreaterThan(box.min.x);
      expect(part.max[0], part.id).toBeLessThan(box.max.x);
      expect(part.min[2], part.id).toBeGreaterThan(box.min.z);
      // Nothing drawn here reaches out past the real front door.
      expect(part.max[2], part.id).toBeLessThan(0);
    }
    const ground = PARTS[1].filter((p) => !p.hidden);
    for (const part of ground)
      expect(part.max[2], part.id).toBeLessThan(BUILDING.doorZ + 0.001);
  });
});
