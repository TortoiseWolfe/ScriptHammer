/**
 * The walk does not start without the real Lupton Building. No drawn box may
 * stand in for it.
 */
import { render, screen } from '@testing-library/react';
import { Box3, Group, Vector3 } from 'three';
import type { Matrix4, Mesh, Object3D } from 'three';
import { describe, expect, it, vi } from 'vitest';
import {
  BUILDING_FILE,
  STREET_FILE,
  buildBuilding,
  loadBuilding,
} from '../building';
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
    await original<typeof import('three/examples/jsm/loaders/GLTFLoader.js')>();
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

  it('credits the photo the red-brick wall was measured from', () => {
    render(<LuptonWalk />);
    expect(
      screen.getByRole('link', { name: 'Mapillary photo by jarielj' })
    ).toBeTruthy();
    expect(screen.getByRole('link', { name: 'CC BY-SA 4.0' })).toBeTruthy();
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

  it('cuts the plot out of the street ground, and nothing else', async () => {
    const building = await loadBuilding(readModel);
    building.group.updateMatrixWorld(true);
    const cut = meshes(building.group.getObjectByName('ground_around_block')!);
    const file = await readModel(STREET_FILE);
    const whole = meshes(file.getObjectByName('ground_around_block')!);
    const before = whole.flatMap((m, i) => flat(m, cut[i].matrixWorld));
    const after = cut.flatMap((m) => flat(m, m.matrixWorld));
    expect(after.flat(2).every(Number.isFinite)).toBe(true);

    const { x0, x1, z0, z1 } = BUILDING.plot;
    let inside = 0;
    let wrong = 0;
    for (let x = x0 - 6.137; x < x1 + 6; x += 0.9)
      for (let z = z0 - 6.071; z < z1 + 6; z += 0.9) {
        const plot = x > x0 && x < x1 && z > z0 && z < z1;
        const was = covered(before, x, z);
        if (plot && was) inside++;
        if (covered(after, x, z) !== (plot ? false : was)) wrong++;
      }
    expect(inside).toBeGreaterThan(100); // there was ground to cut
    expect(wrong).toBe(0);
  });
});

function meshes(root: Object3D): Mesh[] {
  const found: Mesh[] = [];
  root.traverse((o) => {
    if ((o as Mesh).isMesh) found.push(o as Mesh);
  });
  return found;
}

/** A mesh's triangles seen from above, as corners [x, z]. */
function flat(mesh: Mesh, at: Matrix4): number[][][] {
  const position = mesh.geometry.getAttribute('position');
  const index = mesh.geometry.index;
  const count = index ? index.count : position.count;
  const corner = (i: number) => {
    const v = new Vector3()
      .fromBufferAttribute(position, index ? index.getX(i) : i)
      .applyMatrix4(at);
    return [v.x, v.z];
  };
  return Array.from({ length: count / 3 }, (_, t) =>
    [0, 1, 2].map((k) => corner(t * 3 + k))
  );
}

function covered(triangles: number[][][], x: number, z: number): boolean {
  return triangles.some(([a, b, c]) => {
    const side = (p: number[], q: number[]) =>
      (q[0] - p[0]) * (z - p[1]) - (q[1] - p[1]) * (x - p[0]);
    const s = [side(a, b), side(b, c), side(c, a)];
    return s.every((v) => v > 1e-9) || s.every((v) => v < -1e-9);
  });
}
