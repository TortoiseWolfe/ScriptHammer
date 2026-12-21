import { describe, it, expect, beforeEach } from 'vitest';
import { PerspectiveCamera } from 'three';
import { FLY_FOV_MAX, FLY_FOV_MIN, Rig, WALK_FOV, dragArmed } from '../Rig';

function makeRig() {
  const cam = new PerspectiveCamera(34, 1.6, 1, 2400);
  // dom stub: only addEventListener/removeEventListener/requestPointerLock are touched, and only in bind()
  const dom = {
    addEventListener() {},
    removeEventListener() {},
    requestPointerLock() {},
  } as unknown as HTMLElement;
  return new Rig(cam, dom);
}

describe('Rig', () => {
  let rig: ReturnType<typeof makeRig>;
  beforeEach(() => {
    rig = makeRig();
  });

  it('starts in tour mode', () => {
    expect(rig.mode).toBe('tour');
  });

  it('switches modes and fires onModeInternal', () => {
    let seen = '';
    rig.onModeInternal = (m) => {
      seen = m;
    };
    rig.setMode('walk');
    expect(rig.mode).toBe('walk');
    expect(seen).toBe('walk');
  });

  it('tour is interruptible: a WASD press breaks tour into orbit', () => {
    rig.setWaypoints([
      { pos: [0, 10, 0], look: [0, 0, 0], dwell: 4, name: 'A', blurb: '' },
    ]);
    expect(rig.mode).toBe('tour');
    // simulate the keydown handler path the bound listener would call
    rig.handleKey('KeyW', true);
    expect(rig.mode).toBe('orbit');
  });

  it('board stores a follow target and unboard clears it', () => {
    const trolley = { position: { x: 1, y: 0, z: 2 }, heading: 0 };
    rig.board(trolley);
    expect(rig.followObj).toBe(trolley);
    rig.unboard();
    expect(rig.followObj).toBeNull();
  });

  it('follow mode CHASES a boarded moving object (#Ride — the twin wires the trolley here)', () => {
    const trolley = { position: { x: 0, y: 0, z: 0 }, heading: 0 };
    rig.setMode('follow');
    rig.board(trolley);
    // settle behind the stationary target first
    for (let i = 0; i < 120; i++) rig.update(0.05);
    const d0 = Math.hypot(
      rig.cam.position.x - trolley.position.x,
      rig.cam.position.z - trolley.position.z
    );
    // drive the target away; the camera must give chase (stay within a
    // bounded trail distance rather than being left behind)
    for (let i = 0; i < 240; i++) {
      trolley.position.x += 12 * 0.05; // 12 m/s east
      rig.update(0.05);
    }
    const d1 = Math.hypot(
      rig.cam.position.x - trolley.position.x,
      rig.cam.position.z - trolley.position.z
    );
    expect(d1).toBeLessThan(d0 + 25); // chased, not parked at the origin
    expect(Math.abs(rig.cam.position.x)).toBeGreaterThan(30); // actually moved east
  });

  it('update(dt) advances without throwing in each mode', () => {
    for (const m of ['orbit', 'follow', 'walk'] as const) {
      rig.setMode(m);
      expect(() => rig.update(0.016)).not.toThrow();
    }
  });

  it('WASD pans the orbit focus across the ground (#216)', () => {
    // #216 — orbit used to have a fixed pivot, so you couldn't reach the far end.
    rig.setMode('orbit');
    rig.focus.set(0, 0, 0);
    const z0 = rig.focus.z;
    rig.handleKey('KeyW', true); // hold "forward"
    // several frames of pan
    for (let i = 0; i < 30; i++) rig.update(0.05);
    // the pivot must have translated in the ground plane (not stayed fixed)
    const moved = Math.abs(rig.focus.z - z0) > 1 || Math.abs(rig.focus.x) > 1;
    expect(moved).toBe(true);
  });

  // #259 iter 6 — drag dead-zone so a stationary click stays pickable (R3F
  // drops a mesh onClick when the camera orbits between pointerdown and click).
  describe('drag dead-zone', () => {
    it('dragArmed only past the threshold', () => {
      expect(dragArmed(100, 100, 102, 101)).toBe(false); // ~2px
      expect(dragArmed(100, 100, 100, 104)).toBe(false); // 4px, under 5
      expect(dragArmed(100, 100, 110, 100)).toBe(true); // 10px
      expect(dragArmed(100, 100, 100, 100, 0)).toBe(false); // zero travel
    });

    it('a stationary click applies NO camera rotation', () => {
      rig.setMode('orbit');
      const theta0 = rig.tTheta;
      const phi0 = rig.tPhi;
      rig._down({ clientX: 400, clientY: 300 } as MouseEvent);
      // jitter within the dead-zone
      rig._move({ clientX: 402, clientY: 301 } as MouseEvent);
      rig._move({ clientX: 401, clientY: 302 } as MouseEvent);
      expect(rig.tTheta).toBe(theta0);
      expect(rig.tPhi).toBe(phi0);
      expect(rig._dragArmed).toBe(false);
    });

    it('a supra-threshold drag DOES orbit and arms', () => {
      rig.setMode('orbit');
      const theta0 = rig.tTheta;
      rig._down({ clientX: 400, clientY: 300 } as MouseEvent);
      rig._move({ clientX: 440, clientY: 300 } as MouseEvent); // 40px → arms
      rig._move({ clientX: 480, clientY: 300 } as MouseEvent); // keeps dragging
      expect(rig._dragArmed).toBe(true);
      expect(rig.tTheta).not.toBe(theta0);
    });

    it('mouseup disarms so the next click is clean', () => {
      rig.bind(); // _mu is assigned in bind()
      rig.setMode('orbit');
      rig._down({ clientX: 0, clientY: 0 } as MouseEvent);
      rig._move({ clientX: 50, clientY: 0 } as MouseEvent); // arm
      expect(rig._dragArmed).toBe(true);
      rig._mu!();
      expect(rig._dragArmed).toBe(false);
      expect(rig.dragging).toBe(false);
    });
  });

  describe('fly camera (photo tool)', () => {
    function flying() {
      const r = makeRig();
      r.setMode('walk');
      r.cam.position.set(100, 50, -200);
      r.yaw = 0;
      r.pitch = 0;
      r.enterFly();
      return r;
    }

    it('only takes off from walk mode', () => {
      expect(rig.enterFly()).toBe(false);
      rig.setMode('orbit');
      expect(rig.enterFly()).toBe(false);
      expect(rig.fly).toBe(false);
    });

    it('has no gravity: an idle camera stays exactly where it is, however long it hangs', () => {
      const r = flying();
      for (let i = 0; i < 600; i++) r.update(0.05);
      expect(r.cam.position.y).toBe(50);
      expect(r.cam.position.x).toBe(100);
      expect(r.cam.position.z).toBe(-200);
    });

    it('never calls the walk physics or the ground sampler', () => {
      const r = flying();
      let walked = 0;
      let grounded = 0;
      r.walkMove = () => {
        walked++;
        return { x: 0, y: 0, z: 0 };
      };
      r.groundHeight = () => {
        grounded++;
        return 0;
      };
      r.collide = () => {
        grounded++;
      };
      r.setVKey('KeyW', true);
      for (let i = 0; i < 20; i++) r.update(0.05);
      expect(walked).toBe(0);
      expect(grounded).toBe(0);
    });

    it('W moves along the view: level at pitch 0, climbing when you look up', () => {
      const r = flying();
      r.setVKey('KeyW', true);
      r.update(0.05); // 80 m/s * 0.05 s = 4 m, north (-z) at yaw 0
      expect(r.cam.position.z).toBeCloseTo(-204, 6);
      expect(r.cam.position.y).toBeCloseTo(50, 6);
      r.pitch = Math.PI / 4;
      r.update(0.05);
      expect(r.cam.position.y).toBeGreaterThan(52);
    });

    it('Space rises and C descends, straight up and down, whatever the pitch', () => {
      const r = flying();
      r.pitch = -1;
      r.setVKey('Space', true);
      // update() caps a frame at 0.05 s: 80 m/s * 0.05 s = 4 m.
      r.update(0.05);
      expect(r.cam.position.y).toBeCloseTo(54, 6);
      expect(r.cam.position.x).toBeCloseTo(100, 6);
      r.setVKey('Space', false);
      r.setVKey('KeyC', true);
      r.update(0.05);
      r.update(0.05);
      expect(r.cam.position.y).toBeCloseTo(46, 6);
    });

    it('Shift is fast and Q is the slow framing move', () => {
      const dist = (keys: string[]) => {
        const r = flying();
        for (const k of keys) r.setVKey(k, true);
        r.update(0.05);
        return Math.abs(r.cam.position.z - -200);
      };
      const normal = dist(['KeyW']);
      const fast = dist(['KeyW', 'ShiftLeft']);
      const fine = dist(['KeyW', 'KeyQ']);
      expect(fast).toBeGreaterThan(normal * 4);
      expect(fine).toBeLessThan(normal / 5);
      expect(fine).toBeGreaterThan(0);
      // Q beats Shift so a held pair never surprises the photographer.
      expect(dist(['KeyW', 'KeyQ', 'ShiftLeft'])).toBeCloseTo(fine, 9);
    });

    it('the wheel is the lens, clamped to the photo range, and does not touch the orbit radius', () => {
      const r = flying();
      const radius = r.tRadius;
      const wheel = (dy: number) =>
        r._wheel({ deltaY: dy, preventDefault() {} } as unknown as WheelEvent);
      for (let i = 0; i < 80; i++) wheel(-100);
      expect(r.viewFov).toBe(FLY_FOV_MIN);
      r.update(0.05);
      expect(r.cam.fov).toBe(FLY_FOV_MIN);
      for (let i = 0; i < 160; i++) wheel(100);
      expect(r.viewFov).toBe(FLY_FOV_MAX);
      expect(r.tRadius).toBe(radius);
    });

    it('landing puts the look, the lens and the walk physics back exactly as they were', () => {
      const r = makeRig();
      r.setMode('walk');
      r.yaw = 1.1;
      r.pitch = -0.3;
      r.cam.fov = WALK_FOV;
      let calls = 0;
      r.walkMove = () => {
        calls++;
        return { x: 7, y: 8, z: 9 };
      };
      r.enterFly();
      r.yaw = -2;
      r.pitch = 1.4;
      r.setVKey('Space', true);
      r.update(0.5);
      r.zoomFov(-1);
      r.update(0.05);
      expect(calls).toBe(0);
      r.exitFly();
      expect(r.fly).toBe(false);
      expect(r.yaw).toBe(1.1);
      expect(r.pitch).toBe(-0.3);
      expect(r.cam.fov).toBe(WALK_FOV);
      r.update(0.05);
      expect(calls).toBe(1);
      expect(r.cam.position.x).toBe(7); // walk puts the camera at the controller's eye again
      expect(r.cam.position.y).toBe(8);
    });

    it('leaving walk mode lands first, so a mode key cannot strand a free camera', () => {
      const r = flying();
      r.setMode('orbit');
      expect(r.fly).toBe(false);
    });

    it('the photo camera may look nearly straight down; walking keeps its tighter limit', () => {
      const r = flying();
      r.locked = true;
      r._move({
        movementX: 0,
        movementY: -2000,
        clientX: 0,
        clientY: 0,
      } as MouseEvent);
      expect(r.pitch).toBeCloseTo(1.5, 6);
      r._move({
        movementX: 0,
        movementY: 9000,
        clientX: 0,
        clientY: 0,
      } as MouseEvent);
      expect(r.pitch).toBeCloseTo(-1.5, 6);
      r.exitFly();
      r._move({
        movementX: 0,
        movementY: 9000,
        clientX: 0,
        clientY: 0,
      } as MouseEvent);
      expect(r.pitch).toBeCloseTo(-1.2, 6);
    });
  });

  describe('held pose (?pose= spawn)', () => {
    it('parks the camera exactly there with no gravity until a move key', () => {
      const r = makeRig();
      r.setMode('walk');
      let walked = 0;
      r.walkMove = () => {
        walked++;
        return { x: 0, y: 0, z: 0 };
      };
      r.holdAt(10, 300, -40, 0.5, -0.2, 50);
      for (let i = 0; i < 100; i++) r.update(0.05);
      expect(walked).toBe(0);
      expect(r.cam.position.y).toBe(300);
      expect(r.cam.fov).toBe(50);
      expect(r.yaw).toBe(0.5);
    });

    it('look keys do not release it, but the first move key does — once, at the held spot', () => {
      const r = makeRig();
      r.setMode('walk');
      r.walkMove = () => ({ x: 1, y: 2, z: 3 });
      const seen: Array<{ x: number; y: number; z: number }> = [];
      r.onHoldRelease = (p) => seen.push(p);
      r.holdAt(10, 300, -40, 0, 0, 50);
      r.setVKey('KeyV', true);
      r.update(0.05);
      expect(seen).toHaveLength(0);
      r.setVKey('KeyW', true);
      r.update(0.05);
      r.update(0.05);
      expect(seen).toEqual([{ x: 10, y: 300, z: -40 }]);
      expect(r.hold).toBeNull();
      expect(r.cam.fov).toBe(WALK_FOV); // back to the walking lens
      expect(r.cam.position.y).toBe(2); // and the controller owns the camera again
    });

    it('survives a mode round-trip with its look intact', () => {
      const r = makeRig();
      r.holdAt(0, 100, 0, 1.25, -0.4, 60);
      r.setMode('orbit');
      r.setMode('walk');
      expect(r.yaw).toBe(1.25);
      expect(r.pitch).toBe(-0.4);
    });
  });
});
