/**
 * The rough inside of the Lupton Building, 1010 Georgia Avenue: street door,
 * front stair, first-floor lobby, lift, third-floor hallway and Suite 300, as
 * plain boxes.
 *
 * Coordinates are metres. x runs left to right as you face the building from the
 * street (so +x is south), y is up, and z = 0 is the outside of the front wall
 * with the inside at negative z. The floor you stand on after the front stair is
 * y = 0 on every level, because only one level is ever loaded.
 *
 * Every dimension and every box says whether it is a guess and what it rests on.
 * The outline and front windows come from measurements. The stair, lift and
 * column sizes come from a plan of the level BELOW the first floor, so using
 * them on the first and third floors is a guess.
 */

export type Level = 1 | 3;
export type DoorId = 'front' | 'inner' | 'lift' | 'suite';
export type Vec3 = [number, number, number];

export interface Dimension {
  value: number;
  guess: boolean;
  basis: string;
}

const measured = (value: number, basis: string): Dimension => ({
  value,
  guess: false,
  basis,
});
const guessed = (value: number, basis: string): Dimension => ({
  value,
  guess: true,
  basis,
});

const LIDAR = 'county laser survey, 2015 and 2025 flights (they differ 0.6 m)';
const PHOTOS = 'window positions read off the front photograph';
const PLAN =
  'a ground-level plan, good to 5 percent, carried up from the level below';
const PICTURE = 'read from one picture of the real space';
const SCAN = 'a 3D scan of the room, good to about 0.5 m';
const SIDE_WINDOW =
  'the scan shows windows on this wall; where along it is a guess';
const NO_SOURCE = 'no source: a plausible size';

export const DIMENSIONS = {
  buildingWidth: measured(14.85, LIDAR),
  buildingDepth: measured(51.6, LIDAR),
  insideWidth: guessed(13.03, PLAN),
  wallThickness: guessed(0.3, NO_SOURCE),
  frontDoorWidth: guessed(2.36, 'one photograph; a second one is 0.65 m off'),
  frontDoorHeight: guessed(3.0, NO_SOURCE),
  entryWidth: guessed(3.0, PLAN),
  entryDepth: guessed(2.06, PLAN),
  streetBelowFirstFloor: guessed(2.1, 'about 12 steps of 0.175 m'),
  stairSteps: guessed(12, PICTURE),
  stairTread: guessed(0.28, NO_SOURCE),
  stairWidth: guessed(2.39, PLAN),
  lobbyCeiling: guessed(3.6, NO_SOURCE),
  lobbyNorthSide: guessed(-2.5, NO_SOURCE),
  lobbyBack: guessed(26, NO_SOURCE),
  liftFromFront: guessed(
    21,
    'an unlabelled shaft on the plan, taken as a lift'
  ),
  liftDoorX: guessed(4.5, 'south side, door facing north, from the same shaft'),
  liftCarDepth: guessed(1.8, PLAN),
  liftCarWidth: guessed(2.2, PLAN),
  liftDoorWidth: guessed(1.1, NO_SOURCE),
  liftDoorHeight: guessed(2.3, NO_SOURCE),
  upperCeiling: guessed(3.35, 'floor to floor is about 3.85 m on the photos'),
  partitionX: guessed(2.85, PICTURE),
  classroomDepth: guessed(7.6, SCAN),
  loungeWidth: guessed(5.5, SCAN),
  loungeReach: guessed(14.6, SCAN),
  suiteDoorX: guessed(
    3.6,
    'a dark red door in a room picture; which wall it is in is a guess'
  ),
  suiteDoorWidth: guessed(1.1, NO_SOURCE),
  columnSpacing: guessed(4.0, PLAN),
  sideWindowWidth: guessed(1.2, NO_SOURCE),
  windowSill: guessed(0.79, 'third-floor level itself is a guess (9.5 m up)'),
  windowHeight: measured(2.43, PHOTOS),
} satisfies Record<string, Dimension>;

/** Third-floor front windows as [left, right] in x, from the photograph. */
export const FRONT_WINDOWS: ReadonlyArray<readonly [number, number]> = [
  [1.725, 4.175],
  [6.196, 8.633],
  [10.625, 13.109],
].map(([a, b]) => [a - 14.85 / 2, b - 14.85 / 2] as const);

/**
 * Third-floor side windows, as distances along z. The scan shows at least
 * this many on each wall; north is the lounge side, which is inferred.
 */
export const NORTH_WINDOWS: readonly number[] = [-12.6, -8.6, -4.6];
export const SOUTH_WINDOWS: readonly number[] = [-2.4, -5.4];

export interface Part {
  id: string;
  level: Level;
  min: Vec3;
  max: Vec3;
  color: string;
  /** Blocks the walker. */
  solid: boolean;
  /** Collides but is not drawn (the edge of the pavement). */
  hidden?: boolean;
  /** Belongs to the lift car (drawn the same on both floors). */
  car?: boolean;
  guess: boolean;
  basis: string;
}

export interface Door {
  id: DoorId;
  level: Level;
  /** Centre of the opening, on the floor. */
  x: number;
  y: number;
  z: number;
  /** The axis the opening runs along. */
  across: 'x' | 'z';
  width: number;
  height: number;
  /** The walker this close opens it. */
  openWithin: number;
  color: string;
  glass: boolean;
  guess: boolean;
  basis: string;
}

const d = DIMENSIONS;
const HALF = d.buildingWidth.value / 2;
const IN = d.insideWidth.value / 2;
const T = d.wallThickness.value;
const DOOR_HALF = d.frontDoorWidth.value / 2;

/** The pavement, below the first floor. */
export const STREET = -d.streetBelowFirstFloor.value;
const ENTRY = d.entryWidth.value / 2;
const ENTRY_BACK = -T - d.entryDepth.value;
const STAIR = d.stairWidth.value / 2;
const STEPS = d.stairSteps.value;
const TREAD = d.stairTread.value;
const RISE = d.streetBelowFirstFloor.value / STEPS;
const STAIR_TOP = ENTRY_BACK - (STEPS - 1) * TREAD;
const INNER_Z = STAIR_TOP - 0.26;

const LIFT_X = d.liftDoorX.value;
const LIFT_Z = -d.liftFromFront.value;
const CAR_NEAR = LIFT_X + 0.2;
const CAR_FAR = CAR_NEAR + d.liftCarDepth.value;
const CAR_HALF = d.liftCarWidth.value / 2;
const LIFT_DOOR_HALF = d.liftDoorWidth.value / 2;

const PARTITION = d.partitionX.value;
const HALL_WEST = PARTITION + 0.15;
/** Inside face of the classroom's back wall. */
const ROOM_BACK = -d.classroomDepth.value;
const LEG_EDGE = -IN + d.loungeWidth.value;
const LEG_BACK = -d.loungeReach.value;
const SUITE_X = d.suiteDoorX.value;
const SUITE_DOOR_HALF = d.suiteDoorWidth.value / 2;
const BACK = -d.lobbyBack.value;

/** Where the walker starts: on the pavement, facing the front door. */
export const SPAWN: Vec3 = [0, STREET, 3.8];

export function insideLiftCar(x: number, z: number): boolean {
  return x > CAR_NEAR + 0.15 && x < CAR_FAR && Math.abs(z - LIFT_Z) < CAR_HALF;
}

type Span = [number, number];
type Extra = Partial<
  Pick<Part, 'solid' | 'hidden' | 'car' | 'guess' | 'basis'>
>;
type Box = (
  id: string,
  x: Span,
  y: Span,
  z: Span,
  color: string,
  extra?: Extra
) => void;

function build(level: Level) {
  const parts: Part[] = [];
  const box: Box = (id, x, y, z, color, extra = {}) => {
    parts.push({
      id: `L${level}-${id}`,
      level,
      min: [x[0], y[0], z[0]],
      max: [x[1], y[1], z[1]],
      color,
      solid: true,
      guess: true,
      basis: NO_SOURCE,
      ...extra,
    });
  };
  return { parts, box };
}

const DECOR: Extra = { solid: false };

/** The lift wall with its doorway, and the car behind it. */
function lift(box: Box, ceiling: number, z: Span, wallColor: string) {
  const x: Span = [LIFT_X, CAR_NEAR];
  const h = d.liftDoorHeight.value;
  box(
    'liftwall-near',
    x,
    [0, ceiling],
    [LIFT_Z + LIFT_DOOR_HALF, z[1]],
    wallColor
  );
  box(
    'liftwall-far',
    x,
    [0, ceiling],
    [z[0], LIFT_Z - LIFT_DOOR_HALF],
    wallColor
  );
  box(
    'liftwall-top',
    x,
    [h, ceiling],
    [LIFT_Z - LIFT_DOOR_HALF, LIFT_Z + LIFT_DOOR_HALF],
    wallColor
  );
  const car = { car: true };
  const wood = '#8a6f4d';
  const across: Span = [LIFT_Z - CAR_HALF, LIFT_Z + CAR_HALF];
  box('car-floor', [LIFT_X, CAR_FAR], [-0.2, 0], across, '#5b4a3a', car);
  box('car-ceiling', [CAR_NEAR, CAR_FAR], [2.6, 2.8], across, '#d8d2c4', {
    ...car,
    ...DECOR,
  });
  box(
    'car-left',
    [CAR_NEAR, CAR_FAR],
    [0, 2.8],
    [across[0] - 0.2, across[0]],
    wood,
    car
  );
  box(
    'car-right',
    [CAR_NEAR, CAR_FAR],
    [0, 2.8],
    [across[1], across[1] + 0.2],
    wood,
    car
  );
  box('car-back', [CAR_FAR, CAR_FAR + 0.2], [0, 2.8], across, wood, car);
  box('car-rail', [CAR_FAR - 0.08, CAR_FAR], [0.95, 1.02], across, '#e3b341', {
    ...car,
    ...DECOR,
  });
}

/** Street door, entry, front stair and first-floor lobby. */
function groundFloor(): Part[] {
  const { parts, box } = build(1);
  const ceiling = d.lobbyCeiling.value;
  const doorTop = STREET + d.frontDoorHeight.value;
  const stone = '#b9a88f';
  const wall = '#cbbd9f';
  const dark = '#3d3a37';
  const front: Span = [-T, 0];
  const photo = { guess: false, basis: LIDAR };
  const north = d.lobbyNorthSide.value;

  box('pavement', [-HALF, HALF], [STREET - 0.2, STREET], [-T, 5], '#77736c');
  box('edge-front', [-HALF, HALF], [STREET, STREET + 2], [5, 5.2], stone, {
    hidden: true,
  });
  box('edge-left', [-HALF - 0.2, -HALF], [STREET, STREET + 2], [0, 5], stone, {
    hidden: true,
  });
  box('edge-right', [HALF, HALF + 0.2], [STREET, STREET + 2], [0, 5], stone, {
    hidden: true,
  });

  box('front-l', [-HALF, -DOOR_HALF], [STREET, ceiling], front, stone, photo);
  box('front-r', [DOOR_HALF, HALF], [STREET, ceiling], front, stone, photo);
  box(
    'front-over-door',
    [-DOOR_HALF, DOOR_HALF],
    [doorTop, ceiling],
    front,
    stone
  );
  for (const [i, x] of [
    [-6.6, -2.1],
    [2.1, 6.6],
  ].entries()) {
    box(
      `shopfront-${i}`,
      x as Span,
      [STREET + 0.6, STREET + 3.4],
      [0, 0.04],
      '#2f4750',
      DECOR
    );
  }
  // The storeys above, only so the door reads as part of a tall building.
  box('upper', [-HALF, HALF], [ceiling, 24.6 + STREET], front, stone, {
    ...DECOR,
    ...photo,
  });
  [5.9, 10.29, 14.14, 17.99, 21.59].forEach((sill, row) => {
    FRONT_WINDOWS.forEach(([a, b], col) => {
      box(
        `upper-window-${row}-${col}`,
        [a, b],
        [sill + STREET, sill + STREET + d.windowHeight.value],
        [0, 0.05],
        '#35505c',
        {
          ...DECOR,
          guess: row === 0,
          basis: row === 0 ? 'second-floor height assumed' : PHOTOS,
        }
      );
    });
  });

  // Entry, just inside the street door.
  const entryZ: Span = [ENTRY_BACK, -T];
  box(
    'entry-floor',
    [-ENTRY, ENTRY],
    [STREET - 0.2, STREET],
    entryZ,
    '#4a4642'
  );
  for (const [side, sign] of [
    ['l', -1],
    ['r', 1],
  ] as const) {
    const at = (a: number, b: number): Span => (sign < 0 ? [-b, -a] : [a, b]);
    box(
      `entry-${side}`,
      at(ENTRY, ENTRY + 0.15),
      [STREET, ceiling],
      entryZ,
      wall
    );
    box(
      `entry-return-${side}`,
      at(STAIR, ENTRY),
      [STREET, ceiling],
      [ENTRY_BACK - 0.15, ENTRY_BACK],
      wall
    );
    box(
      `stairwall-${side}`,
      at(STAIR, STAIR + 0.15),
      [STREET, ceiling],
      [INNER_Z, ENTRY_BACK - 0.15],
      wall
    );
  }

  // Dark stone steps with a handrail each side.
  for (let i = 0; i < STEPS - 1; i++) {
    const z: Span = [ENTRY_BACK - (i + 1) * TREAD, ENTRY_BACK - i * TREAD];
    const top = STREET + (i + 1) * RISE;
    box(
      `step-${i}`,
      [-STAIR, STAIR],
      [STREET - 0.2, top],
      z,
      i % 2 ? dark : '#464340',
      {
        basis: PICTURE,
      }
    );
    for (const [side, x] of [
      ['l', -STAIR + 0.06],
      ['r', STAIR - 0.11],
    ] as const) {
      box(
        `handrail-${side}-${i}`,
        [x, x + 0.05],
        [top + 0.85, top + 0.9],
        z,
        '#b08d57',
        DECOR
      );
    }
  }
  box(
    'landing',
    [-STAIR, STAIR],
    [STREET - 0.2, 0],
    [INNER_Z - 0.2, STAIR_TOP],
    dark
  );
  box(
    'stair-ceiling',
    [-ENTRY, ENTRY],
    [ceiling, ceiling + 0.2],
    [INNER_Z, -T],
    '#e6e0d2',
    DECOR
  );
  box(
    'inner-over',
    [-STAIR, STAIR],
    [2.4, ceiling],
    [INNER_Z - 0.2, INNER_Z],
    wall
  );

  // First-floor lobby.
  const lobbyZ: Span = [BACK, INNER_Z - 0.2];
  box(
    'lobby-front-l',
    [north, -STAIR],
    [0, ceiling],
    [INNER_Z - 0.2, INNER_Z],
    wall
  );
  box(
    'lobby-front-r',
    [STAIR, LIFT_X],
    [0, ceiling],
    [INNER_Z - 0.2, INNER_Z],
    wall
  );
  box('lobby-floor', [north, LIFT_X], [-0.2, 0], lobbyZ, '#9c8f7a');
  box(
    'lobby-ceiling',
    [north, LIFT_X],
    [ceiling, ceiling + 0.2],
    lobbyZ,
    '#e6e0d2',
    DECOR
  );
  box('lobby-north', [north - 0.2, north], [0, ceiling], lobbyZ, wall);
  box('lobby-end', [north, LIFT_X], [0, ceiling], [BACK - 0.2, BACK], wall);
  box(
    'back-glass',
    [-0.9, 0.9],
    [0, 2.5],
    [BACK, BACK + 0.04],
    '#bfe1f2',
    DECOR
  );
  box(
    'back-glass-bar',
    [-0.04, 0.04],
    [0, 2.5],
    [BACK + 0.04, BACK + 0.06],
    '#4a3b2c',
    DECOR
  );
  box(
    'kitchen-counter',
    [north, north + 0.65],
    [0, 0.92],
    [-19, -16],
    '#6b4f36'
  );
  box(
    'kitchen-cabinets',
    [north, north + 0.35],
    [1.5, 2.3],
    [-19, -16],
    '#d8d2c4',
    DECOR
  );
  box('lobby-bench', [north, north + 0.55], [0, 0.48], [-11, -8.8], '#6b4f36');
  for (const [i, z] of [-8, -14, -20].entries()) {
    box(
      `ring-light-${i}`,
      [0.4, 1.6],
      [ceiling - 0.35, ceiling - 0.3],
      [z - 0.6, z + 0.6],
      '#fff3d1',
      DECOR
    );
  }
  lift(box, ceiling, lobbyZ, '#a8977a');
  return parts;
}

/** A wall running front to back with window openings in it. */
function sideWall(
  box: Box,
  side: 'north' | 'south',
  z: Span,
  centres: readonly number[],
  level: { sill: number; head: number; ceiling: number; brick: string },
  arched?: number
) {
  const { sill, head, ceiling, brick } = level;
  const out = side === 'north' ? -1 : 1;
  const at = (a: number, b: number): Span =>
    out < 0 ? [-b, -a] : [a, b];
  const x = at(IN, HALF);
  const half = d.sideWindowWidth.value / 2;
  const seen = { basis: SCAN };
  box(`${side}-below`, x, [0, sill], z, brick, seen);
  box(`${side}-above`, x, [head, ceiling], z, brick, seen);
  let from = z[0];
  [...centres]
    .sort((a, b) => a - b)
    .forEach((centre, i) => {
      const a = centre - half;
      const b = centre + half;
      box(`${side}-pier-${i}`, x, [sill, head], [from, a], brick, seen);
      box(
        `window-${side}-${i}`,
        at(IN + 0.3, IN + 0.32),
        [sill, head],
        [a, b],
        '#bfe1f2',
        { basis: SIDE_WINDOW }
      );
      if (centre === arched) {
        // Brick steps in the top corners stand in for the arch.
        for (const [step, [drop, reach]] of [
          [0.45, 0.14],
          [0.22, 0.32],
        ].entries()) {
          for (const [end, span] of [
            ['a', [a, a + reach]],
            ['b', [b - reach, b]],
          ] as const) {
            box(
              `arch-${step}-${end}`,
              at(IN + 0.26, IN + 0.3),
              [head - drop, head],
              [span[0], span[1]],
              brick,
              { ...DECOR, basis: SIDE_WINDOW }
            );
          }
        }
      }
      from = b;
    });
  box(
    `${side}-pier-${centres.length}`,
    x,
    [sill, head],
    [from, z[1]],
    brick,
    seen
  );
}

/** Lift landing, hallway on the south side, and Suite 300. */
function thirdFloor(): Part[] {
  const { parts, box } = build(3);
  const ceiling = d.upperCeiling.value;
  const sill = d.windowSill.value;
  const head = Math.min(sill + d.windowHeight.value, ceiling - 0.08);
  const brick = '#a65f48';
  const cream = '#e4d9c0';
  const timber = '#8a5a33';
  const floor = '#93704c';
  const boards = '#b99068';
  const front: Span = [-T, 0];
  const windows = { guess: false, basis: PHOTOS };
  const seen = { basis: PICTURE };
  const scanned = { basis: SCAN };
  // The room's own back wall, 0.15 m thick, behind its inside face.
  const backWall: Span = [ROOM_BACK - 0.15, ROOM_BACK];

  // Hallway.
  const hallZ: Span = [BACK, backWall[0]];
  box('hall-floor', [PARTITION, LIFT_X], [-0.2, 0], [BACK, ROOM_BACK], '#6d6558');
  box(
    'hall-ceiling',
    [HALL_WEST, LIFT_X],
    [ceiling, ceiling + 0.2],
    hallZ,
    '#eee8da',
    DECOR
  );
  box('hall-end', [HALL_WEST, LIFT_X], [0, ceiling], [BACK - 0.2, BACK], cream);
  box('hall-west', [PARTITION, HALL_WEST], [0, ceiling], hallZ, cream);
  box(
    'stair-door',
    [LIFT_X - 0.03, LIFT_X],
    [0, 2.2],
    [-10.5, -9.4],
    '#8d8f92',
    DECOR
  );
  lift(box, ceiling, hallZ, '#c9bb9d');

  // Suite 300 is L-shaped: a classroom across the front, and a lounge leg
  // running back along the north side.
  box('suite-floor', [-IN, IN], [-0.2, 0], [ROOM_BACK, -T], floor, scanned);
  box(
    'lounge-floor',
    [-IN, LEG_EDGE],
    [-0.2, 0],
    [LEG_BACK, ROOM_BACK],
    floor,
    scanned
  );
  box(
    'suite-ceiling',
    [-IN, IN],
    [ceiling, ceiling + 0.2],
    [ROOM_BACK, -T],
    boards,
    { ...DECOR, ...seen }
  );
  box(
    'lounge-ceiling',
    [-IN, LEG_EDGE],
    [ceiling, ceiling + 0.2],
    [LEG_BACK, ROOM_BACK],
    boards,
    { ...DECOR, ...seen }
  );

  // The back of the classroom, with the red door's opening into the hallway.
  const before = SUITE_X - SUITE_DOOR_HALF;
  const after = SUITE_X + SUITE_DOOR_HALF;
  box('room-back-north', [LEG_EDGE, before], [0, ceiling], backWall, cream);
  box('room-back-south', [after, IN], [0, ceiling], backWall, cream);
  box(
    'room-back-top',
    [before, after],
    [d.liftDoorHeight.value, ceiling],
    backWall,
    cream
  );
  box(
    'lounge-inner',
    [LEG_EDGE, LEG_EDGE + 0.15],
    [0, ceiling],
    [LEG_BACK, backWall[0]],
    cream,
    scanned
  );
  box(
    'lounge-end',
    [-IN, LEG_EDGE + 0.15],
    [0, ceiling],
    [LEG_BACK - 0.2, LEG_BACK],
    brick,
    scanned
  );
  box(
    'fire-pull',
    [before - 0.3, before - 0.2],
    [1.15, 1.35],
    [ROOM_BACK, ROOM_BACK + 0.04],
    '#c22d22',
    { ...DECOR, ...seen }
  );

  const level = { sill, head, ceiling, brick };
  sideWall(box, 'north', [LEG_BACK, -T], NORTH_WINDOWS, level);
  sideWall(
    box,
    'south',
    [backWall[0], -T],
    SOUTH_WINDOWS,
    level,
    SOUTH_WINDOWS[1]
  );

  // Round timber columns in two rows, drawn square, with the beams on them.
  const gap = d.columnSpacing.value;
  for (let i = 0; i < 3; i++) {
    const z = -2.6 - i * gap;
    const inClassroom = z > ROOM_BACK;
    for (const [row, x] of [
      ['north', -2.35],
      ['south', 2.75],
    ] as const) {
      // Only the north row runs on into the lounge.
      if (row === 'south' && !inClassroom) continue;
      box(
        `column-${row}-${i}`,
        [x - 0.14, x + 0.14],
        [0, ceiling],
        [z - 0.14, z + 0.14],
        timber,
        { basis: PLAN }
      );
    }
    box(
      `beam-${i}`,
      [-IN, inClassroom ? IN : LEG_EDGE],
      [ceiling - 0.28, ceiling],
      [z - 0.12, z + 0.12],
      timber,
      { ...DECOR, ...seen }
    );
  }
  box(
    'duct',
    [-4.6, -4.1],
    [ceiling - 0.62, ceiling - 0.3],
    [LEG_BACK, -0.8],
    '#b9bec4',
    { ...DECOR, ...seen }
  );
  box(
    'sprinkler',
    [1.6, 1.66],
    [ceiling - 0.36, ceiling - 0.3],
    [ROOM_BACK, -0.5],
    '#b3372c',
    { ...DECOR, ...seen }
  );
  for (const [i, [x, from, to]] of [
    [-1.2, -7, -1.5],
    [1.2, -7, -1.5],
    [-3.8, -13.5, -8.5],
  ].entries()) {
    box(
      `light-${i}`,
      [x - 0.06, x + 0.06],
      [ceiling - 0.4, ceiling - 0.34],
      [from, to],
      '#fff6dc',
      { ...DECOR, ...seen }
    );
  }

  // Front wall: a band under the windows, a band over, and the piers between.
  box('front-below', [-HALF, HALF], [0, sill], front, brick, windows);
  box('front-above', [-HALF, HALF], [head, ceiling], front, brick, windows);
  let left = -HALF;
  FRONT_WINDOWS.forEach(([a, b], i) => {
    box(`front-pier-${i}`, [left, a], [sill, head], front, brick, windows);
    box(
      `window-${i}`,
      [a, b],
      [sill, head],
      [-T / 2 - 0.02, -T / 2],
      '#bfe1f2',
      windows
    );
    box(
      `window-bar-${i}`,
      [(a + b) / 2 - 0.09, (a + b) / 2 + 0.09],
      [sill, head],
      [-T / 2 - 0.05, -T / 2 - 0.02],
      '#4a3b2c',
      DECOR
    );
    box(
      `window-rail-${i}`,
      [a, b],
      [(sill + head) / 2 - 0.04, (sill + head) / 2 + 0.04],
      [-T / 2 - 0.05, -T / 2 - 0.02],
      '#4a3b2c',
      DECOR
    );
    left = b;
  });
  box('front-pier-3', [left, HALF], [sill, head], front, brick, windows);

  // Televisions on stands between the window pairs.
  for (const [i, x] of [-2.25, 2.2].entries()) {
    box(
      `tv-stand-${i}`,
      [x - 0.06, x + 0.06],
      [0, 1.1],
      [-0.86, -0.74],
      '#3a3d40',
      seen
    );
    box(
      `tv-${i}`,
      [x - 0.65, x + 0.65],
      [1.1, 1.85],
      [-0.84, -0.76],
      '#15171a',
      { ...DECOR, ...seen }
    );
  }

  // A classroom table running towards the windows. Furniture is invented.
  box('table-top', [-0.65, 0.65], [0.72, 0.8], [-5.6, -2.4], '#5a3b24');
  box('table-base', [-0.3, 0.3], [0, 0.72], [-5.0, -3.0], '#3f2a1a');
  [-5.0, -4.0, -3.0].forEach((z, i) => {
    for (const [side, x, back] of [
      ['north', -1.0, -1.22],
      ['south', 1.0, 1.22],
    ] as const) {
      box(
        `chair-${side}-${i}`,
        [x - 0.23, x + 0.23],
        [0, 0.46],
        [z - 0.23, z + 0.23],
        '#2f4750'
      );
      box(
        `chair-${side}-${i}-back`,
        [back - 0.04, back + 0.04],
        [0.46, 0.95],
        [z - 0.23, z + 0.23],
        '#2f4750'
      );
    }
  });

  // Armchairs down the lounge leg.
  [-9.6, -11.4, -13.2].forEach((z, i) => {
    box(
      `armchair-${i}`,
      [-6.1, -5.3],
      [0, 0.45],
      [z - 0.4, z + 0.4],
      '#6b4a3a'
    );
    box(
      `armchair-${i}-back`,
      [-6.3, -6.1],
      [0, 0.95],
      [z - 0.4, z + 0.4],
      '#6b4a3a'
    );
  });
  return parts;
}

export const PARTS: Record<Level, Part[]> = {
  1: groundFloor(),
  3: thirdFloor(),
};

const door = (
  given: Pick<Door, 'id' | 'level' | 'x' | 'z' | 'width' | 'height' | 'color'> &
    Partial<Door>
): Door => ({
  y: 0,
  across: 'x',
  openWithin: 2,
  glass: false,
  guess: true,
  basis: NO_SOURCE,
  ...given,
});

const liftDoor = (level: Level) =>
  door({
    id: 'lift',
    level,
    x: LIFT_X + 0.1,
    z: LIFT_Z,
    across: 'z',
    width: d.liftDoorWidth.value,
    height: d.liftDoorHeight.value,
    openWithin: 2.3,
    color: '#5d6166',
    basis: 'a dark lift door, position from the plan',
  });

export const DOORS: Record<Level, Door[]> = {
  1: [
    door({
      id: 'front',
      level: 1,
      x: 0,
      y: STREET,
      z: -T / 2,
      width: d.frontDoorWidth.value,
      height: d.frontDoorHeight.value,
      openWithin: 2.6,
      color: '#4b5b63',
      glass: true,
    }),
    door({
      id: 'inner',
      level: 1,
      x: 0,
      z: INNER_Z - 0.1,
      width: d.stairWidth.value,
      height: 2.4,
      openWithin: 1.9,
      color: '#8fb6c6',
      glass: true,
      basis: PICTURE,
    }),
    liftDoor(1),
  ],
  3: [
    liftDoor(3),
    door({
      id: 'suite',
      level: 3,
      x: SUITE_X,
      z: ROOM_BACK - 0.075,
      across: 'x',
      width: d.suiteDoorWidth.value,
      height: d.liftDoorHeight.value,
      color: '#6e1f1f',
      basis: 'a dark red door in a room picture; its position is guessed',
    }),
  ],
};

/** Every guess in the scene, one line each, for the page and the report. */
export function listGuesses(): string[] {
  return Object.entries(DIMENSIONS)
    .filter(([, dim]) => dim.guess)
    .map(([name, dim]) => `${name} = ${dim.value}: ${dim.basis}`);
}
