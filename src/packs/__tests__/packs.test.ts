import { describe, it, expect } from 'vitest';
import { PALETTES, applyProfile, gradeForMode } from '../themes';
import { makeGradeUniforms } from '@/post/shaders';

// (The riverfront tour moved from src/packs/tours.ts into data — sites/chatt.json,
// baked into the manifest's site block. Its content is locked by
// scripts/bake/__tests__/golden-chatt.test.ts.)
describe('packs', () => {
  it('has two palette profiles that differ in saturation, fov, blur', () => {
    expect(PALETTES.trueToLife.gradeSat).toBeLessThan(PALETTES.toy.gradeSat);
    expect(PALETTES.trueToLife.maxBlur).toBeLessThan(PALETTES.toy.maxBlur);
    expect(PALETTES.trueToLife.fov).not.toBe(PALETTES.toy.fov);
  });
  it('applyProfile scales the day/night base (single owner)', () => {
    const out = applyProfile(
      { saturation: 1.3, contrast: 1.1, vignette: 0.4 },
      PALETTES.toy
    );
    expect(out.saturation).toBeGreaterThan(1.3); // toy pushes saturation up
  });
});

describe('gradeForMode', () => {
  it('walk mode is neutral, with no warmth', () => {
    expect(gradeForMode('walk')).toEqual({
      saturation: 1.02,
      contrast: 0.98,
      vignette: 0,
      warmth: 0,
    });
  });

  it('every other mode keeps the look that has been on screen', () => {
    const shipped = makeGradeUniforms();
    expect(gradeForMode('overview')).toEqual({
      saturation: shipped.saturation.value,
      contrast: shipped.contrast.value,
      vignette: shipped.vignette.value,
      warmth: shipped.warmth.value,
    });
  });
});
