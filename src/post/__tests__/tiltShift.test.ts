import { describe, it, expect } from 'vitest';
import { PerspectiveCamera, Scene, Vector2, type WebGLRenderer } from 'three';
import type { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { texelFor, lensClamp, buildComposer } from '../tiltShift';
import { gradeForMode } from '@/packs/themes';

describe('tiltShift helpers', () => {
  it('computes texel size from pixel dims', () => {
    const t = texelFor(1000, 500);
    expect(t.x).toBeCloseTo(0.001, 6);
    expect(t.y).toBeCloseTo(0.002, 6);
  });
  it('clamps lens focus to [0.2,0.8] and blur to [0,6]', () => {
    expect(lensClamp(1.2, 99)).toEqual({ focus: 0.8, blur: 6 });
    expect(lensClamp(-1, -1)).toEqual({ focus: 0.2, blur: 0 });
  });
});

// What the screen is drawn with is the LAST pass's own uniforms, so that is
// what these read. Reading the settings we hand in proved nothing: they never
// arrived.
describe('the grade reaches the pass that is drawn', () => {
  // The only two things the composer asks a renderer for before drawing.
  const renderer = {
    getPixelRatio: () => 1,
    getSize: (v: Vector2) => v.set(800, 600),
  } as unknown as WebGLRenderer;
  const build = () => {
    const rig = buildComposer(renderer, new Scene(), new PerspectiveCamera(), {
      width: 800,
      height: 600,
    });
    const grade = rig.composer.passes.at(-1) as ShaderPass;
    const drawn = () =>
      Object.fromEntries(
        ['saturation', 'contrast', 'vignette', 'warmth'].map((k) => [
          k,
          grade.uniforms[k].value,
        ])
      );
    return { rig, drawn };
  };

  it('walk mode is drawn neutral', () => {
    const { rig, drawn } = build();
    rig.setGrade(gradeForMode('walk'));
    expect(drawn()).toEqual(gradeForMode('walk'));
  });

  it('leaving walk mode draws the miniature look again', () => {
    const { rig, drawn } = build();
    const before = drawn();
    rig.setGrade(gradeForMode('walk'));
    rig.setGrade(gradeForMode('overview'));
    expect(drawn()).toEqual(before);
  });
});
