import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  Manifest,
  TerrainGrid,
  WarehouseModelsInfo,
} from '@/lib/manifest';
import WarehouseModels from '../WarehouseModels';

// The loader throws during render when a file cannot be fetched or read. The
// rest of the component needs no 3D renderer, so the DOM one can mount it.
vi.mock('@react-three/drei', async () => {
  const { Group } = await import('three');
  const scene = new Group();
  return {
    useGLTF: (url: string) => {
      if (url.endsWith('broken.glb')) throw new Error('404');
      return { scene };
    },
  };
});
vi.mock('../terrainSample', () => ({
  elevationAt: () => 0,
  minElevation: () => 0,
}));

const info = {
  models: ['first', 'broken', 'last'].map((slug) => ({
    slug,
    file: `${slug}.glb`,
    x: 0,
    z: 0,
  })),
} as unknown as WarehouseModelsInfo;

describe('WarehouseModels', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('a file that will not load costs that model and no other', async () => {
    // React reports the caught error, and the DOM renderer objects to the 3D
    // element names. Neither is what this test is about.
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const placed: string[] = [];

    render(
      <WarehouseModels
        slug="chatt"
        info={info}
        grid={{} as TerrainGrid}
        manifest={{} as Manifest}
        registerCollider={(slug, group) => {
          if (group) placed.push(slug);
        }}
      />
    );

    await waitFor(() => expect(placed).toEqual(['first', 'last']));
    expect(warn).toHaveBeenCalledWith(
      'Model "broken" did not load',
      expect.any(Error)
    );
  });
});
