/**
 * The route, walked headless with the real controller: front door, lobby, lift,
 * ride, third-floor hallway, meeting room.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import { loadBuilding, type Building } from '../building';
import { idleRide, pressFloor, stepRide, type Ride } from '../ride';
import {
  BUILDING,
  DIMENSIONS,
  DOORS,
  insideLiftCar,
  LEVEL_BASE,
  listGuesses,
  PARTS,
  STREET,
  type Level,
  type Vec3,
} from '../scene';
import { LuptonWorld } from '../world';
import { readModel } from './models';

const DT = 1 / 60;
const AHEAD = 0; // facing -z
const BACK = Math.PI; // facing +z

let building: Building;
beforeAll(async () => {
  building = await loadBuilding(readModel);
});
const open = (level?: Level, at?: Vec3) =>
  new LuptonWorld(building, level, at);

/** Walk for `seconds` facing `yaw`, with the doors working as they do live. */
function walk(
  world: LuptonWorld,
  yaw: number,
  seconds: number,
  ride: Ride = idleRide(world.level),
  forward = 1
) {
  for (let t = 0; t < seconds; t += DT) {
    world.update(DT, ride, false);
    world.controller.setInput({
      forward,
      right: 0,
      jump: false,
      sprint: false,
      crouch: false,
      prone: false,
      mount: false,
      yaw,
    });
    world.controller.step(DT);
  }
  return world.controller.position;
}

/** Walk in a straight line to (x, z), and fail if something is in the way. */
function walkTo(world: LuptonWorld, x: number, z: number) {
  for (let i = 0; i < 1200; i++) {
    const p = world.controller.position;
    if (Math.hypot(x - p.x, z - p.z) < 0.15) return p;
    walk(world, Math.atan2(p.x - x, p.z - z), DT);
  }
  const at = world.controller.position;
  throw new Error(`never got to (${x}, ${z}): at (${at.x}, ${at.z})`);
}

/** Press 3 in the car and run the ride, changing floor when it does. */
function ride3(world: LuptonWorld) {
  let ride = pressFloor(idleRide(1), 3, true);
  while (ride.phase !== 'idle') {
    ride = stepRide(ride, DT, false);
    const p = world.controller.position;
    if (ride.level !== world.level) world.load(ride.level, [p.x, 0, p.z]);
    world.update(DT, ride, false);
  }
}

describe('the scene data', () => {
  it('marks every dimension, box and door as measured or guessed, with why', () => {
    const all = [
      ...Object.values(DIMENSIONS),
      ...PARTS[1],
      ...PARTS[3],
      ...DOORS[1],
      ...DOORS[3],
    ];
    for (const item of all) {
      expect(typeof item.guess).toBe('boolean');
      expect(item.basis.length).toBeGreaterThan(5);
    }
    expect(listGuesses().join('\n')).toContain('lobbyCeiling');
    expect(listGuesses().join('\n')).not.toContain('buildingWidth');
  });

  it('gives each box a real size and a unique name', () => {
    const parts = [...PARTS[1], ...PARTS[3]];
    expect(new Set(parts.map((p) => p.id)).size).toBe(parts.length);
    for (const p of parts)
      p.max.forEach((high, i) => expect(high).toBeGreaterThan(p.min[i]));
  });
});

describe('walking the route', () => {
  it('walks from the pavement up the stair, into the lift and to the room', () => {
    const world = open();
    expect(world.controller.position.y).toBeCloseTo(STREET, 1);
    const top = walkTo(world, 0, -6.5);
    expect(top.y).toBeCloseTo(0, 1);
    walkTo(world, 0, -21);
    const car = walkTo(world, 5.6, -21);
    expect(insideLiftCar(car.x, car.z)).toBe(true);

    ride3(world);
    expect(world.level).toBe(3);

    walkTo(world, 3.6, -21);
    // Along the hallway, through the maroon doors, and down to the windows.
    walkTo(world, 3.6, -12.93);
    walkTo(world, -1.7, -12.93);
    walkTo(world, -3.4, -12.4);
    walkTo(world, -3.2, -8.4);
    const end = walkTo(world, -3.1, -2.2);
    expect(end.y).toBeCloseTo(0, 1);
    world.dispose();
  });

  it('walks back down the stair to the pavement', () => {
    const world = open(1, [0, 0, -6.5]);
    const p = walkTo(world, 0, 2);
    expect(p.y).toBeCloseTo(STREET, 1);
    world.dispose();
  });

  it('cannot walk through the wall beside the front door', () => {
    const world = open(1, [-4, STREET, 3]);
    expect(walk(world, AHEAD, 4).z).toBeGreaterThan(0);
    world.dispose();
  });

  it('is held by a shut door', () => {
    const world = open(1, [0, STREET, 1]);
    for (let t = 0; t < 2; t += DT) {
      // No update(): the door is never told anyone is near.
      world.controller.setInput({
        forward: 1,
        right: 0,
        jump: false,
        sprint: false,
        crouch: false,
        prone: false,
        mount: false,
        yaw: AHEAD,
      });
      world.controller.step(DT);
    }
    expect(world.controller.position.z).toBeGreaterThan(BUILDING.doorZ);
    world.dispose();
  });

  it("swings the model's own front door out to the street", () => {
    const world = open(1, [0, STREET, 0.5]);
    const [left, right] = building.leaves;
    expect(left.rotation.y).toBeCloseTo(0);
    walk(world, AHEAD, 1, idleRide(1), 0);
    expect(left.rotation.y).toBeCloseTo(-Math.PI / 2);
    expect(right.rotation.y).toBeCloseTo(Math.PI / 2);
    world.dispose();
  });

  it('lifts the model so the third floor meets its windows', () => {
    const world = open(3, [0, 0, -7.6]);
    expect(building.group.position.y).toBeCloseTo(-LEVEL_BASE[3]);
    const sill = BUILDING.thirdWindows.from + STREET - LEVEL_BASE[3];
    expect(sill).toBeCloseTo(DIMENSIONS.windowSill.value);
    world.load(1, [0, 0, -7.6]);
    expect(building.group.position.y).toBeCloseTo(0);
    world.dispose();
  });

  it('holds the walker in the car while the doors are shut', () => {
    const world = open(1, [5.6, 0, -21]);
    const riding: Ride = { phase: 'moving', level: 1, target: 3, t: 0 };
    expect(walk(world, Math.PI / 2, 2, riding).x).toBeGreaterThan(4.7);
    world.dispose();
  });

  it('keeps the walker inside the hallway, and the table solid', () => {
    const hall = open(3, [3.75, 0, -16]);
    expect(walk(hall, Math.PI / 2, 3).x).toBeGreaterThan(3);
    expect(walk(hall, -Math.PI / 2, 3).x).toBeLessThan(4.5);
    hall.dispose();
    const room = open(3, [0, 0, -7.6]);
    // The chairs behind the back row hold.
    expect(walk(room, BACK, 3).z).toBeLessThan(-7.3);
    expect(room.controller.position.y).toBeCloseTo(0, 1);
    room.dispose();
  });

  it('walks down the lounge leg, and not into the inside of the L', () => {
    const world = open(3, [-3.2, 0, -7.6]);
    walkTo(world, -3.4, -8.6);
    walkTo(world, -3.4, -12.4);
    walkTo(world, -3.4, -8.6);
    // Turned south, the leg's inner wall holds.
    expect(walk(world, -Math.PI / 2, 3).x).toBeLessThan(-0.9);
    world.dispose();
    const corner = open(3, [0, 0, -7.6]);
    expect(walk(corner, AHEAD, 3).z).toBeGreaterThan(-8);
    corner.dispose();
  });

  it('has windows on both side walls', () => {
    const count = (side: string) =>
      PARTS[3].filter((p) => new RegExp(`^L3-window-${side}-\\d+$`).test(p.id))
        .length;
    expect(count('north')).toBe(3);
    expect(count('south')).toBe(2);
  });
});

describe('the lift ride', () => {
  it('only starts from inside the car, for another floor', () => {
    expect(pressFloor(idleRide(1), 3, false).phase).toBe('idle');
    expect(pressFloor(idleRide(1), 1, true).phase).toBe('idle');
    expect(pressFloor(idleRide(1), 3, true).phase).toBe('closing');
  });

  it('closes, moves, opens, and changes floor behind shut doors', () => {
    let ride = pressFloor(idleRide(1), 3, true);
    const seen: string[] = [];
    while (ride.phase !== 'idle') {
      ride = stepRide(ride, 0.1, false);
      const now = `${ride.phase}${ride.level}`;
      if (seen[seen.length - 1] !== now) seen.push(now);
    }
    expect(seen).toEqual(['closing1', 'moving1', 'opening3', 'idle3']);
  });

  it('skips the door animations for reduced motion', () => {
    let ride = stepRide(pressFloor(idleRide(1), 3, true), 0.016, true);
    expect(ride.phase).toBe('moving');
    ride = stepRide(ride, 0.8, true);
    expect(ride).toMatchObject({ phase: 'idle', level: 3 });
  });
});
