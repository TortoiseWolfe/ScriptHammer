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
  const base = { saturation: 1.34, contrast: 1.07, vignette: 0.34 };
  const shipped = makeGradeUniforms().warmth.value;

  it('walk mode adds no warmth, so colours read as surveyed', () => {
    expect(gradeForMode('walk', base, PALETTES.trueToLife).warmth).toBe(0);
  });

  it('every other mode keeps the shipped look', () => {
    for (const p of Object.values(PALETTES)) {
      expect(gradeForMode('overview', base, p)).toEqual({
        ...applyProfile(base, p),
        warmth: shipped,
      });
    }
  });

  it('leaving walk mode puts the warmth back', () => {
    // setGrade merges, so replay that: overview, street, overview.
    const uniforms: Record<string, number> = {};
    for (const mode of ['overview', 'walk', 'overview']) {
      Object.assign(uniforms, gradeForMode(mode, base, PALETTES.trueToLife));
    }
    expect(uniforms.warmth).toBe(shipped);
  });
});
