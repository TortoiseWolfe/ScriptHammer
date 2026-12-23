/**
 * The inside of the Lupton Building, 1010 Georgia Avenue: street door,
 * front stair, first-floor lobby, lift, third-floor hallway and meeting room.
 * The meeting room is read from a 3D scan of it; the rest is plain boxes.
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

import type { Surface } from './surfaces';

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
const SCAN = 'read by eye from a 3D scan of the room, good to about 0.3 m';
const NO_HALL = 'no picture shows the hallway: bare walls';
const CARRIED = 'material carried over from the scanned room: not seen here';
const SIDE_WINDOW =
  'the scan shows windows on this wall; where along it is a guess';
const NO_SOURCE = 'no source: a plausible size';
const MODEL = 'read off the building model file the atlas uses';

export const DIMENSIONS = {
  buildingWidth: measured(14.99, MODEL),
  buildingDepth: measured(51.6, MODEL),
  insideWidth: guessed(13.03, PLAN),
  wallThickness: guessed(0.3, NO_SOURCE),
  frontDoorWidth: measured(1.92, MODEL),
  frontDoorHeight: measured(2.55, MODEL),
  frontDoorSetBack: measured(1.01, MODEL),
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
  classroomDepth: guessed(8.0, SCAN),
  loungeWidth: guessed(5.8, SCAN),
  loungeReach: guessed(14.3, SCAN),
  suiteDoorZ: guessed(-12.93, SCAN),
  suiteDoorWidth: guessed(1.85, SCAN),
  sideWindowWidth: guessed(1.25, SCAN),
  windowSill: guessed(0.45, SCAN),
  northSill: guessed(0.93, SCAN),
  windowHeight: measured(2.43, PHOTOS),
} satisfies Record<string, Dimension>;

/** Third-floor front windows as [left, right] in x, as the model has them. */
export const FRONT_WINDOWS: ReadonlyArray<readonly [number, number]> = [
  [-5.75, -3.3],
  [-1.28, 1.15],
  [3.15, 5.63],
];

/**
 * What the walk takes from the real building model: its front door, in metres
 * from the middle of the door at the sidewalk, and its third-floor windows.
 */
export const BUILDING = {
  doorZ: -1.01,
  doorHalf: 0.96,
  leafTop: 2.48,
  /** The door's one pane, which also fills the light above the leaves. */
  glass: { z: -1.04, from: 0.04, to: 5.09, slack: 0.1 },
  /** Half the width of the recess the door is set back in. */
  recessHalf: 1.07,
  /** The stone floor of that recess, above the sidewalk. */
  recessFloor: 0.04,
  thirdWindows: { from: 11.0, to: 13.43 },
  /** The building's own plot, where the street's ground is cut away. */
  plot: { x0: -7.45, x1: 7.35, z0: -51.6, z1: 0 },
} as const;

/**
 * Third-floor side windows, as distances along z, read from the scan. North is
 * the lounge side, which is inferred. The first south window is the arched one.
 */
export const NORTH_WINDOWS: readonly number[] = [-13.19, -10.64, -7.54];
export const SOUTH_WINDOWS: readonly number[] = [-5.14, -1.53];

/** The two rows of timber posts (x), and where along the room they stand (z). */
export const COLUMN_ROWS = [-2.3, 2.55] as const;
export const COLUMN_Z: readonly number[] = [-3.7, -7.45, -11.2];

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
  /** Turn about the upright axis through the box's centre. */
  yaw?: number;
  /** An upright post, or a tube lying front to back or across. */
  shape?: 'round' | 'tube-z' | 'tube-x';
  /** A drawn surface, painted by the page (never a picture of the place). */
  texture?: Surface;
  /** Drawn at full colour whatever the light. */
  glow?: boolean;
  /** Below 1, you see through it. */
  opacity?: number;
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
  /** A push bar across each leaf. */
  bar?: boolean;
  /** The building model draws it: two hinged leaves, not two sliding ones. */
  model?: boolean;
  guess: boolean;
  basis: string;
}

const d = DIMENSIONS;
const HALF = d.buildingWidth.value / 2;
const IN = d.insideWidth.value / 2;
const T = d.wallThickness.value;
const DOOR_HALF = BUILDING.doorHalf;
const DOOR_Z = BUILDING.doorZ;
/** Where the model's third-floor front windows are set, behind its face. */
const REVEAL = 0.28;

/** The pavement, below the first floor. */
export const STREET = -d.streetBelowFirstFloor.value;
const ENTRY = d.entryWidth.value / 2;
const ENTRY_BACK = DOOR_Z - d.entryDepth.value;
const STAIR = d.stairWidth.value / 2;
const STEPS = d.stairSteps.value;
const TREAD = d.stairTread.value;
const RISE = d.streetBelowFirstFloor.value / STEPS;
const STAIR_TOP = ENTRY_BACK - (STEPS - 1) * TREAD;
export const INNER_Z = STAIR_TOP - 0.26;

/**
 * How high each floor stands above the first. The third floor comes from the
 * model: its front windows there begin at 11.0 m above the sidewalk.
 */
export const LEVEL_BASE: Record<Level, number> = {
  1: 0,
  3:
    BUILDING.thirdWindows.from -
    d.windowSill.value -
    d.streetBelowFirstFloor.value,
};

const LIFT_X = d.liftDoorX.value;
const LIFT_Z = -d.liftFromFront.value;
const CAR_NEAR = LIFT_X + 0.2;
const CAR_FAR = CAR_NEAR + d.liftCarDepth.value;
const CAR_HALF = d.liftCarWidth.value / 2;
const LIFT_DOOR_HALF = d.liftDoorWidth.value / 2;

/** East face of the wall that keeps the upper hallway narrow. */
const HALL_WEST = 3.0;
/** Inside face of the classroom's back wall. */
const ROOM_BACK = -d.classroomDepth.value;
const LEG_EDGE = -IN + d.loungeWidth.value;
const LEG_BACK = -d.loungeReach.value;
const BACK = -d.lobbyBack.value;

/** Where the walker starts: on the pavement, facing the front door. */
export const SPAWN: Vec3 = [0, STREET, 7];

export function insideLiftCar(x: number, z: number): boolean {
  return x > CAR_NEAR + 0.15 && x < CAR_FAR && Math.abs(z - LIFT_Z) < CAR_HALF;
}

type Span = [number, number];
type Extra = Partial<
  Pick<
    Part,
    | 'solid'
    | 'hidden'
    | 'car'
    | 'guess'
    | 'basis'
    | 'yaw'
    | 'shape'
    | 'texture'
    | 'glow'
    | 'opacity'
  >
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
  const paint: Extra = { texture: 'plaster' };
  // The piece over the door laps into both sides, so no seam shows light.
  const lap = 0.005;
  box(
    'liftwall-near',
    x,
    [0, ceiling],
    [LIFT_Z + LIFT_DOOR_HALF, z[1]],
    wallColor,
    paint
  );
  box(
    'liftwall-far',
    x,
    [0, ceiling],
    [z[0], LIFT_Z - LIFT_DOOR_HALF],
    wallColor,
    paint
  );
  box(
    'liftwall-top',
    x,
    [h, ceiling],
    [LIFT_Z - LIFT_DOOR_HALF - lap, LIFT_Z + LIFT_DOOR_HALF + lap],
    wallColor,
    paint
  );
  // Skirting, as along the room's cream walls.
  for (const [end, from, to] of [
    ['near', LIFT_Z + LIFT_DOOR_HALF, z[1]],
    ['far', z[0], LIFT_Z - LIFT_DOOR_HALF],
  ] as const)
    box(
      `skirting-lift-${end}`,
      [LIFT_X - 0.02, LIFT_X],
      [0, 0.1],
      [from, to],
      FRAME,
      { ...DECOR, basis: CARRIED }
    );
  // Beside the door, on the hallway side of the shaft.
  box(
    'call-panel',
    [LIFT_X - 0.03, LIFT_X],
    [1.05, 1.4],
    [LIFT_Z + LIFT_DOOR_HALF + 0.2, LIFT_Z + LIFT_DOOR_HALF + 0.32],
    '#2b2e33',
    { ...DECOR, basis: 'a call panel, from a written description of a photo' }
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
  const wall = '#cbbd9f';
  const north = d.lobbyNorthSide.value;
  const dark = '#3d3a37';

  // Outside is the real building and street (building.ts). These boxes only
  // stop the walker there; none of them is drawn.
  const stop: Extra = { hidden: true, guess: false, basis: MODEL };
  const none = '#000000';
  const out = BUILDING.recessHalf;
  box(
    'pavement',
    [-HALF, HALF],
    [STREET - 0.2, STREET],
    [DOOR_Z - 0.1, 9],
    none,
    stop
  );
  box('edge-front', [-HALF, HALF], [STREET, STREET + 2], [9, 9.2], none, {
    hidden: true,
  });
  box('edge-left', [-HALF - 0.2, -HALF], [STREET, STREET + 2], [0, 9], none, {
    hidden: true,
  });
  box('edge-right', [HALF, HALF + 0.2], [STREET, STREET + 2], [0, 9], none, {
    hidden: true,
  });
  box(
    'front-l',
    [-HALF, -out],
    [STREET, ceiling],
    [DOOR_Z - 0.1, 0],
    none,
    stop
  );
  box('front-r', [out, HALF], [STREET, ceiling], [DOOR_Z - 0.1, 0], none, stop);

  // Inside the door from here on. Entry, just behind it.
  const behind = DOOR_Z - 0.06;
  const entryZ: Span = [ENTRY_BACK, behind];
  for (const [side, sign] of [
    ['l', -1],
    ['r', 1],
  ] as const) {
    const at: Span = sign < 0 ? [-ENTRY, -DOOR_HALF] : [DOOR_HALF, ENTRY];
    box(
      `door-wall-${side}`,
      at,
      [STREET, ceiling],
      [DOOR_Z - 0.2, behind],
      wall
    );
  }
  box(
    'door-wall-over',
    [-DOOR_HALF, DOOR_HALF],
    [STREET + BUILDING.glass.to, ceiling],
    [DOOR_Z - 0.2, behind],
    wall
  );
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
    [INNER_Z, behind],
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
    wall,
    { texture: 'plaster' }
  );
  box(
    'lobby-front-r',
    [STAIR, LIFT_X],
    [0, ceiling],
    [INNER_Z - 0.2, INNER_Z],
    wall,
    { texture: 'plaster' }
  );
  // No picture shows what the lobby is made of: the room's own boards and
  // timber ceiling are carried down to it.
  const carried: Extra = { basis: CARRIED };
  box('lobby-floor', [north, LIFT_X], [-0.2, 0], lobbyZ, '#86461f', {
    ...carried,
    texture: 'planks',
  });
  box(
    'lobby-ceiling',
    [north, LIFT_X],
    [ceiling, ceiling + 0.2],
    lobbyZ,
    '#6f5b48',
    { ...DECOR, ...carried, texture: 'ceiling' }
  );
  box('lobby-north', [north - 0.2, north], [0, ceiling], lobbyZ, wall, {
    texture: 'plaster',
  });
  box('lobby-end', [north, LIFT_X], [0, ceiling], [BACK - 0.2, BACK], wall, {
    texture: 'plaster',
  });
  const trim: Extra = { ...DECOR, ...carried };
  box('skirting-north', [north, north + 0.02], [0, 0.1], lobbyZ, FRAME, trim);
  box(
    'skirting-end',
    [north, LIFT_X],
    [0, 0.1],
    [BACK, BACK + 0.02],
    FRAME,
    trim
  );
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

/** Which way a thing faces, and the point it stands on. */
interface Place {
  x: number;
  z: number;
  /** Turn about the upright axis. 0 faces +z, the street. */
  yaw: number;
}

/**
 * Boxes placed in a thing's own frame: `u` across it, `v` towards its front.
 * The box turns about its own centre, so the walker collides with what is drawn.
 */
function placed(box: Box, name: string, at: Place, basis: string) {
  const cos = Math.cos(at.yaw);
  const sin = Math.sin(at.yaw);
  return (
    piece: string,
    [u, v]: [number, number],
    [w, deep]: [number, number],
    y: Span,
    color: string,
    extra: Extra = DECOR
  ) => {
    const x = at.x + u * cos + v * sin;
    const z = at.z - u * sin + v * cos;
    box(
      `${name}-${piece}`,
      [x - w / 2, x + w / 2],
      y,
      [z - deep / 2, z + deep / 2],
      color,
      { basis, yaw: at.yaw, ...extra }
    );
  };
}

const CHROME = '#b9bfc4';

/**
 * What the walker collides with: one plain block per piece of furniture, never
 * drawn. It climbs thin slabs such as seats and table tops.
 */
const BLOCK: Extra = { hidden: true };
const BLOCK_Y: Span = [0, 1.3];

/** A white wheeled table with black chairs behind it (they face the street). */
function table(
  box: Box,
  name: string,
  at: Place,
  length: number,
  chairs: readonly number[]
) {
  const put = placed(box, name, at, SCAN);
  put('block', [0, -0.22], [length, 1.04], BLOCK_Y, CHROME, BLOCK);
  put('top', [0, 0], [length, 0.6], [0.72, 0.76], '#ece9e2');
  for (const [i, u] of [-length / 2 + 0.16, length / 2 - 0.16].entries()) {
    put(`leg-${i}`, [u, 0], [0.06, 0.06], [0.06, 0.72], CHROME);
    put(`foot-${i}`, [u, 0], [0.07, 0.55], [0.03, 0.08], CHROME);
  }
  chairs.forEach((u, i) => {
    put(`seat-${i}`, [u, -0.52], [0.44, 0.42], [0.43, 0.48], '#1f2023');
    put(`back-${i}`, [u, -0.73], [0.42, 0.05], [0.58, 0.88], '#1f2023');
    for (const [j, side] of [-0.19, 0.19].entries()) {
      put(`rail-${i}-${j}`, [u + side, -0.71], [0.03, 0.03], [0, 0.6], CHROME);
      put(`prop-${i}-${j}`, [u + side, -0.36], [0.03, 0.03], [0, 0.43], CHROME);
    }
  });
}

/** A dark high-backed armchair on a chrome frame. */
function armchair(box: Box, name: string, at: Place) {
  const put = placed(box, name, at, SCAN);
  put('block', [0, -0.02], [0.9, 0.86], BLOCK_Y, CHROME, BLOCK);
  const cloth = '#262b3a';
  put('seat', [0, 0.02], [0.66, 0.68], [0.22, 0.46], cloth);
  put('back', [0, -0.36], [0.78, 0.16], [0.36, 1.12], cloth);
  for (const [i, u] of [-0.39, 0.39].entries()) {
    put(`arm-${i}`, [u, -0.02], [0.12, 0.74], [0.22, 0.66], cloth);
    put(`runner-${i}`, [u, 0], [0.04, 0.78], [0, 0.04], CHROME);
    put(`post-${i}`, [u, 0.3], [0.04, 0.04], [0, 0.22], CHROME);
  }
}

/** A small round black side table. */
function sideTable(box: Box, name: string, x: number, z: number) {
  const put = placed(box, name, { x, z, yaw: 0 }, SCAN);
  put('block', [0, 0], [0.4, 0.4], BLOCK_Y, CHROME, BLOCK);
  const black = '#17181a';
  const round: Extra = { solid: false, shape: 'round' };
  put('top', [0, 0], [0.42, 0.42], [0.58, 0.62], black, round);
  put('stem', [0, 0], [0.07, 0.07], [0.03, 0.58], black, round);
  put('foot', [0, 0], [0.34, 0.34], [0, 0.03], black, round);
}

/** A large black screen, on a wheeled stand if it has no wall behind it. */
function screen(box: Box, name: string, at: Place, y: Span, stand: boolean) {
  const put = placed(box, name, at, SCAN);
  if (stand) put('block', [0, 0], [1.1, 0.6], BLOCK_Y, CHROME, BLOCK);
  put('frame', [0, 0], [1.6, 0.07], y, '#1c1d20');
  put('glass', [0, 0.04], [1.54, 0.01], [y[0] + 0.03, y[1] - 0.03], '#07090c', {
    solid: false,
    glow: true,
  });
  if (!stand) return;
  const black = '#1b1c1f';
  for (const [i, u] of [-0.5, 0.5].entries()) {
    put(`post-${i}`, [u, -0.05], [0.07, 0.07], [0.08, y[0] + 0.4], black);
    put(`foot-${i}`, [u, 0], [0.08, 0.62], [0.04, 0.1], black);
  }
  put('shelf', [0, -0.05], [1.07, 0.05], [0.45, 0.51], black);
}

/** A wall running front to back with window openings in it. */
function sideWall(
  box: Box,
  side: 'north' | 'south',
  z: Span,
  centres: readonly number[],
  level: { sill: number; head: number; ceiling: number },
  { arched, redder }: { arched?: number; redder?: number } = {}
) {
  const { sill, head, ceiling } = level;
  const out = side === 'north' ? -1 : 1;
  const at = (a: number, b: number): Span => (out < 0 ? [-b, -a] : [a, b]);
  const x = at(IN, HALF);
  const half = d.sideWindowWidth.value / 2;
  const seen: Extra = { basis: SCAN, texture: 'brick' };
  const trim: Extra = { ...DECOR, basis: SIDE_WINDOW };
  // Behind `redder` more of the brick shows through the whitewash.
  const wall = (id: string, y: Span, along: Span) => {
    const cut = redder ?? z[0];
    if (along[0] < cut)
      box(`${id}-bare`, x, y, [along[0], Math.min(cut, along[1])], BRICK, {
        ...seen,
        texture: 'redbrick',
      });
    if (along[1] > cut)
      box(id, x, y, [Math.max(cut, along[0]), along[1]], BRICK, seen);
  };
  wall(`${side}-below`, [0, sill], z);
  wall(`${side}-above`, [head, ceiling], z);
  let from = z[0];
  [...centres]
    .sort((a, b) => a - b)
    .forEach((centre, i) => {
      const a = centre - half;
      const b = centre + half;
      wall(`${side}-pier-${i}`, [sill, head], [from, a]);
      box(
        `window-${side}-${i}`,
        at(IN + 0.2, IN + 0.22),
        [sill, head],
        [a, b],
        '#bfd6e8',
        { basis: SIDE_WINDOW, glow: true }
      );
      const face = at(IN + 0.14, IN + 0.2);
      const mid = (sill + head) / 2;
      box(`${side}-sill-${i}`, face, [sill, sill + 0.08], [a, b], FRAME, trim);
      box(
        `${side}-rail-${i}`,
        face,
        [mid - 0.04, mid + 0.04],
        [a, b],
        FRAME,
        trim
      );
      box(`${side}-head-${i}`, face, [head - 0.07, head], [a, b], FRAME, trim);
      box(
        `${side}-jamb-${i}-a`,
        face,
        [sill, head],
        [a, a + 0.07],
        FRAME,
        trim
      );
      box(
        `${side}-jamb-${i}-b`,
        face,
        [sill, head],
        [b - 0.07, b],
        FRAME,
        trim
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
              at(IN, IN + 0.14),
              [head - drop, head],
              [span[0], span[1]],
              BRICK,
              { ...trim, texture: 'brick' }
            );
          }
        }
      }
      from = b;
    });
  wall(`${side}-pier-${centres.length}`, [sill, head], [from, z[1]]);
}

const BRICK = '#d3cabb';
const FRAME = '#e9e6dd';

/** The front wall's three pairs of tall windows, and what is outside them. */
function frontWall(box: Box, sill: number, head: number, ceiling: number) {
  const front: Span = [-T, REVEAL - T];
  const windows: Extra = { guess: false, basis: PHOTOS, texture: 'brick' };
  const trim: Extra = { ...DECOR, basis: SCAN };
  box('front-below', [-HALF, HALF], [0, sill], front, BRICK, windows);
  box('front-above', [-HALF, HALF], [head, ceiling], front, BRICK, windows);
  let left = -HALF;
  const inner: Span = [-T + 0.04, -T + 0.1];
  const mid = (sill + head) / 2;
  FRONT_WINDOWS.forEach(([a, b], i) => {
    box(`front-pier-${i}`, [left, a], [sill, head], front, BRICK, windows);
    box(
      `window-${i}`,
      [a, b],
      [sill, head],
      [-T / 2 - 0.02, -T / 2],
      '#cfe2ee',
      { guess: false, basis: PHOTOS, opacity: 0.16 }
    );
    for (const [name, x] of [
      ['left', a + 0.05],
      ['mullion', (a + b) / 2],
      ['right', b - 0.05],
    ] as const) {
      const wide = name === 'mullion' ? 0.11 : 0.05;
      box(
        `window-${name}-${i}`,
        [x - wide, x + wide],
        [sill, head],
        inner,
        FRAME,
        trim
      );
    }
    for (const [name, y] of [
      ['sill', sill + 0.05],
      ['rail', mid],
      ['head', head - 0.05],
    ] as const)
      box(
        `window-${name}-${i}`,
        [a, b],
        [y - 0.05, y + 0.05],
        inner,
        FRAME,
        trim
      );
    left = b;
  });
  box('front-pier-3', [left, HALF], [sill, head], front, BRICK, windows);
}

/** Wooden joists across, beams front to back, round timber posts under them. */
function timberwork(box: Box, ceiling: number) {
  const wood = '#6a5744';
  const scanned: Extra = { ...DECOR, basis: SCAN };
  const boards: Extra = { ...scanned, texture: 'ceiling' };
  box(
    'suite-ceiling',
    [-IN, IN],
    [ceiling, ceiling + 0.2],
    [ROOM_BACK, -T],
    '#6f5b48',
    boards
  );
  box(
    'lounge-ceiling',
    [-IN, LEG_EDGE],
    [ceiling, ceiling + 0.2],
    [LEG_BACK, ROOM_BACK],
    '#6f5b48',
    boards
  );
  for (let i = 0; -0.75 - i * 1.02 > LEG_BACK; i++) {
    const z = -0.75 - i * 1.02;
    box(
      `joist-${i}`,
      [-IN, z > ROOM_BACK ? IN : LEG_EDGE],
      [ceiling - 0.2, ceiling],
      [z - 0.08, z + 0.08],
      wood,
      scanned
    );
  }
  const under = ceiling - 0.42;
  const [north, south] = COLUMN_ROWS;
  box(
    'beam-north',
    [north - 0.12, north + 0.12],
    [under, ceiling - 0.2],
    [LEG_BACK, -T],
    wood,
    scanned
  );
  box(
    'beam-south',
    [south - 0.12, south + 0.12],
    [under, ceiling - 0.2],
    [ROOM_BACK, -T],
    wood,
    scanned
  );
  box(
    'beam-back',
    [LEG_EDGE, IN],
    [under, ceiling - 0.2],
    [ROOM_BACK, ROOM_BACK + 0.24],
    wood,
    scanned
  );
  const post: Extra = { basis: SCAN, shape: 'round', texture: 'post' };
  const paint = '#c9bfa9';
  COLUMN_Z.forEach((z, i) => {
    for (const [row, x] of [
      ['north', north],
      ['south', south],
    ] as const) {
      // Only the north row runs on into the lounge.
      if (row === 'south' && z < ROOM_BACK) continue;
      box(
        `column-${row}-${i}`,
        [x - 0.12, x + 0.12],
        [0, under],
        [z - 0.12, z + 0.12],
        paint,
        post
      );
    }
  });
  box('pilaster-south', [IN - 0.14, IN], [0, ceiling], [-7.62, -7.34], paint, {
    basis: SCAN,
    texture: 'post',
  });
}

/** Where the round duct turns from the lounge across the classroom (z). */
const DUCT_TURN = -3.8;

/** The silver duct, the black pipes and the hanging tube lights. */
function services(box: Box, ceiling: number) {
  const scanned: Extra = { ...DECOR, basis: SCAN };
  const pipe = '#17181a';
  const duct = '#aab1b7';
  const run: Span = [LEG_EDGE - 0.69, LEG_EDGE - 0.27];
  box('duct', run, [2.5, 2.92], [LEG_BACK, DUCT_TURN], duct, {
    ...scanned,
    shape: 'tube-z',
  });
  box(
    'duct-across',
    [run[0], 2.4],
    [2.5, 2.92],
    [DUCT_TURN - 0.21, DUCT_TURN + 0.21],
    duct,
    { ...scanned, shape: 'tube-x' }
  );
  // Sprinkler pipes across the classroom, between the joists.
  [-1.26, -3.3, -6.36].forEach((z, i) =>
    box(
      `pipe-across-${i}`,
      [-IN, IN],
      [3.02, 3.09],
      [z - 0.035, z + 0.035],
      pipe,
      { ...scanned, shape: 'tube-x' }
    )
  );
  box(
    'pipe-lounge',
    [LEG_EDGE - 0.2, LEG_EDGE - 0.1],
    [2.8, 2.9],
    [LEG_BACK, ROOM_BACK],
    pipe,
    { ...scanned, shape: 'tube-z' }
  );
  box(
    'pipe-back',
    [LEG_EDGE, IN],
    [2.62, 2.72],
    [ROOM_BACK + 0.28, ROOM_BACK + 0.38],
    pipe,
    { ...scanned, shape: 'tube-x' }
  );
  // Long single tubes, all front to back, in the grid the scan shows from below.
  const grid: ReadonlyArray<readonly [readonly number[], readonly number[]]> = [
    [
      [-5.38, -3.76, -2.1, 0.65, 2.73, 4.77],
      [-2.2, -5.8],
    ],
    [
      [-5.1, -3.4, -1.7],
      [-9.4, -12.9],
    ],
  ];
  const lamps = grid.flatMap(([across, along]) =>
    across.flatMap((x) => along.map((z) => [x, z] as const))
  );
  lamps.forEach(([x, z], i) => {
    box(
      `light-${i}`,
      [x - 0.05, x + 0.05],
      [2.42, 2.49],
      [z - 1.15, z + 1.15],
      '#fffaf0',
      { ...scanned, glow: true }
    );
    for (const [j, end] of [-0.9, 0.9].entries())
      box(
        `cord-${i}-${j}`,
        [x - 0.005, x + 0.005],
        [2.49, ceiling],
        [z + end - 0.005, z + end + 0.005],
        pipe,
        scanned
      );
  });
}

/** Everything standing in the room, placed as the scan shows it. */
function furniture(box: Box) {
  const three = [-0.55, 0, 0.55];
  // Two tables end to end, then three, then three, each row running across.
  for (const [row, z, from, count] of [
    ['a', -3.7, -1.72, 2],
    ['b', -5.13, -2.52, 3],
    ['c', -6.47, -2.46, 3],
  ] as const) {
    for (let i = 0; i < count; i++) {
      const at = { x: from + 0.86 + i * 1.72, z, yaw: 0 };
      table(box, `table-${row}${i}`, at, 1.7, three);
    }
  }
  // Three tables angled by each side wall.
  for (const [name, x, z, yaw, seats] of [
    ['north-0', -4.56, -3.27, 0.52, three],
    ['north-1', -4.63, -4.83, 0.52, three],
    ['north-2', -5.03, -6.17, 0.52, three],
    ['south-0', 3.22, -2.98, -0.7, [0]],
    ['south-1', 4.02, -4.43, -0.59, three],
    ['south-2', 4.06, -6.13, -0.59, three],
  ] as const)
    table(box, `table-${name}`, { x, z, yaw }, 1.65, seats);

  // Screens on stands between the window pairs, a small cart between them.
  screen(
    box,
    'tv-south',
    { x: 1.97, z: -0.72, yaw: Math.PI },
    [0.85, 1.78],
    true
  );
  screen(
    box,
    'tv-north',
    { x: -1.81, z: -0.72, yaw: Math.PI },
    [0.88, 1.82],
    true
  );
  const cart = placed(box, 'cart', { x: -0.35, z: -0.75, yaw: 0 }, SCAN);
  cart('block', [0, 0], [0.62, 0.45], BLOCK_Y, CHROME, BLOCK);
  cart('shelf', [0, 0], [0.62, 0.45], [0.72, 0.76], FRAME);
  cart('case', [0, 0], [0.5, 0.36], [0.76, 1.0], '#c9c7c0');
  for (const [i, u] of [-0.27, 0.27].entries())
    cart(`leg-${i}`, [u, 0], [0.04, 0.04], [0, 0.72], CHROME);

  // The rolling whiteboard in the front north corner.
  const board = placed(
    box,
    'whiteboard',
    { x: -5.45, z: -1.4, yaw: 2.36 },
    SCAN
  );
  board('block', [0, 0], [1.45, 0.4], BLOCK_Y, CHROME, BLOCK);
  board('panel', [0, 0], [1.35, 0.05], [0.68, 1.82], '#f7f7f4');
  for (const [i, u] of [-0.72, 0.72].entries()) {
    board(`post-${i}`, [u, 0], [0.05, 0.05], [0.05, 1.86], CHROME);
    board(`foot-${i}`, [u, 0], [0.07, 0.6], [0.03, 0.08], CHROME);
  }

  // Three armchairs under the lounge windows, two against the cream wall.
  [-10.08, -11.33, -12.67].forEach((z, i) =>
    armchair(box, `armchair-north-${i}`, { x: -IN + 0.58, z, yaw: Math.PI / 2 })
  );
  [-9.37, -11.36].forEach((z, i) =>
    armchair(box, `armchair-inner-${i}`, {
      x: LEG_EDGE - 0.5,
      z,
      yaw: -Math.PI / 2,
    })
  );
  sideTable(box, 'side-north-0', -IN + 0.42, -10.7);
  sideTable(box, 'side-north-1', -IN + 0.42, -12.0);
  sideTable(box, 'side-inner', LEG_EDGE - 0.34, -10.0);
  const plant = placed(
    box,
    'plant',
    { x: LEG_EDGE - 0.34, z: -10, yaw: 0 },
    SCAN
  );
  plant('pot', [0, 0], [0.16, 0.16], [0.62, 0.76], FRAME, {
    solid: false,
    shape: 'round',
  });
  plant('leaves', [0, 0], [0.24, 0.24], [0.76, 0.94], '#4d7a3c', {
    solid: false,
    shape: 'round',
  });
}

/** The dark red-brown wood of the room's doors. */
const DOOR_WOOD = '#56271c';

/** The cream walls: what hangs on them, and the doors at the lounge's end. */
function creamWalls(box: Box) {
  const flat: Extra = { ...DECOR, basis: SCAN };
  const face = (name: string, z: Span, y: Span, color: string, out = 0.03) =>
    box(name, [LEG_EDGE - out, LEG_EDGE], y, z, color, flat);
  screen(
    box,
    'tv-inner',
    { x: LEG_EDGE - 0.05, z: -10.05, yaw: -Math.PI / 2 },
    [0.9, 1.82],
    false
  );
  face('plaque-inner', [-11.72, -11.34], [1.5, 1.92], '#35589a');
  face('plaque-inner-card', [-11.64, -11.42], [1.6, 1.82], FRAME, 0.04);
  face('switch', [-11.62, -11.54], [1.14, 1.28], FRAME);
  face('fire-pull', [-11.48, -11.39], [1.14, 1.3], '#c22d22', 0.05);
  face('thermostat', [-11.33, -11.2], [1.18, 1.27], FRAME);
  face('extinguisher', [-9.1, -8.96], [0.85, 1.35], '#c4271d', 0.14);
  box(
    'clock',
    [LEG_EDGE - 0.04, LEG_EDGE],
    [2.2, 2.4],
    [-8.6, -8.4],
    FRAME,
    flat
  );
  face('skirting-a', [-12.0, ROOM_BACK], [0, 0.1], FRAME, 0.02);

  // The front face of the inside corner: a screen and a blue plaque.
  const wall: Span = [ROOM_BACK, ROOM_BACK + 0.03];
  screen(
    box,
    'tv-back',
    { x: 1.2, z: ROOM_BACK + 0.05, yaw: 0 },
    [0.92, 1.84],
    false
  );
  box('plaque-back', [-0.35, 0.03], [1.5, 1.9], wall, '#35589a', flat);
  box(
    'plaque-back-card',
    [-0.27, -0.05],
    [1.6, 1.8],
    [ROOM_BACK, ROOM_BACK + 0.04],
    FRAME,
    flat
  );
  box(
    'skirting-back',
    [LEG_EDGE, IN],
    [0, 0.1],
    [ROOM_BACK, ROOM_BACK + 0.02],
    FRAME,
    flat
  );

  // Closed doors on the lounge's end wall: a pair, and a single one.
  const end: Span = [LEG_BACK, LEG_BACK + 0.04];
  const maroon = DOOR_WOOD;
  for (const [name, x] of [
    ['end-door-a', [-4.07, -3.135]],
    ['end-door-b', [-3.105, -2.17]],
    ['end-door-c', [-1.75, -0.85]],
  ] as const) {
    box(name, [x[0], x[1]], [0, 2.12], end, maroon, flat);
    box(
      `${name}-handle`,
      [x[1] - 0.16, x[1] - 0.06],
      [1.0, 1.06],
      [LEG_BACK, LEG_BACK + 0.09],
      CHROME,
      flat
    );
  }
}

/** Lift landing, a bare hallway, and the meeting room as the scan shows it. */
function thirdFloor(): Part[] {
  const { parts, box } = build(3);
  const ceiling = d.upperCeiling.value;
  const sill = d.windowSill.value;
  const head = Math.min(sill + d.windowHeight.value, ceiling - 0.08);
  const cream = '#ece4d0';
  const floor = '#86461f';
  const scanned: Extra = { basis: SCAN };
  const plaster: Extra = { basis: SCAN };
  // No picture shows the hallway, so it is bare: floor, walls and a ceiling.
  const unseen: Extra = { basis: NO_HALL, texture: 'plaster' };
  const carried: Extra = { basis: CARRIED };
  const doorFrom = d.suiteDoorZ.value - d.suiteDoorWidth.value / 2;
  const doorTo = d.suiteDoorZ.value + d.suiteDoorWidth.value / 2;
  const inner: Span = [LEG_EDGE, LEG_EDGE + 0.15];
  const vestibule = doorTo + 0.6;

  const hall: Span = [BACK, vestibule];
  box('hall-floor', [inner[0], LIFT_X], [-0.2, 0], hall, floor, {
    ...carried,
    texture: 'planks',
  });
  box(
    'hall-ceiling',
    [inner[1], LIFT_X],
    [ceiling, ceiling + 0.2],
    hall,
    '#6f5b48',
    { ...DECOR, ...carried, texture: 'ceiling' }
  );
  box(
    'hall-end',
    [HALL_WEST, LIFT_X],
    [0, ceiling],
    [BACK - 0.2, BACK],
    cream,
    unseen
  );
  box(
    'hall-west',
    [HALL_WEST - 0.15, HALL_WEST],
    [0, ceiling],
    [BACK, LEG_BACK - 0.2],
    cream,
    unseen
  );
  box(
    'hall-back',
    [inner[1], HALL_WEST],
    [0, ceiling],
    [LEG_BACK - 0.2, LEG_BACK],
    cream,
    unseen
  );
  box(
    'hall-front',
    [inner[1], LIFT_X],
    [0, ceiling],
    [vestibule, vestibule + 0.15],
    cream,
    unseen
  );
  lift(box, ceiling, hall, cream);
  const trim: Extra = { ...DECOR, ...carried };
  for (const [id, x, z] of [
    ['end', [HALL_WEST, LIFT_X], [BACK, BACK + 0.02]],
    ['west', [HALL_WEST, HALL_WEST + 0.02], [BACK, LEG_BACK - 0.2]],
    ['back', [inner[1], HALL_WEST], [LEG_BACK, LEG_BACK + 0.02]],
    ['front', [inner[1], LIFT_X], [vestibule - 0.02, vestibule]],
  ] as [string, Span, Span][])
    box(`skirting-hall-${id}`, x, [0, 0.1], z, FRAME, trim);

  // The room is L-shaped: the classroom across the front, and a lounge leg
  // running back along the north side.
  box('suite-floor', [-IN, IN], [-0.2, 0], [ROOM_BACK, -T], floor, {
    ...scanned,
    texture: 'planks',
  });
  box(
    'lounge-floor',
    [-IN, LEG_EDGE],
    [-0.2, 0],
    [LEG_BACK, ROOM_BACK],
    floor,
    { ...scanned, texture: 'planks' }
  );

  box(
    'room-back',
    [inner[1], IN],
    [0, ceiling],
    [ROOM_BACK - 0.15, ROOM_BACK],
    cream,
    plaster
  );
  box(
    'lounge-inner-near',
    inner,
    [0, ceiling],
    [doorTo, ROOM_BACK],
    cream,
    plaster
  );
  box(
    'lounge-inner-far',
    inner,
    [0, ceiling],
    [LEG_BACK, doorFrom],
    cream,
    plaster
  );
  box(
    'lounge-inner-top',
    inner,
    [2.12, ceiling],
    [doorFrom, doorTo],
    cream,
    plaster
  );
  for (const [name, z] of [
    ['door-frame-a', [doorFrom - 0.07, doorFrom]],
    ['door-frame-b', [doorTo, doorTo + 0.07]],
  ] as const)
    box(name, [LEG_EDGE - 0.03, LEG_EDGE], [0, 2.19], [z[0], z[1]], '#1b1614', {
      ...DECOR,
      ...scanned,
    });
  box(
    'door-frame-top',
    [LEG_EDGE - 0.03, LEG_EDGE],
    [2.12, 2.19],
    [doorFrom, doorTo],
    '#1b1614',
    { ...DECOR, ...scanned }
  );
  box(
    'lounge-end',
    [-IN, inner[1]],
    [0, ceiling],
    [LEG_BACK - 0.2, LEG_BACK],
    cream,
    plaster
  );

  const level = { head, ceiling };
  sideWall(
    box,
    'north',
    [LEG_BACK, -T],
    NORTH_WINDOWS,
    { ...level, sill: d.northSill.value },
    { redder: ROOM_BACK - 0.3 }
  );
  sideWall(
    box,
    'south',
    [ROOM_BACK - 0.15, -T],
    SOUTH_WINDOWS,
    { ...level, sill },
    { arched: SOUTH_WINDOWS[0] }
  );
  frontWall(box, sill, head, ceiling);
  timberwork(box, ceiling);
  services(box, ceiling);
  creamWalls(box);
  furniture(box);
  return parts;
}

/** The walk's lens: a natural one, 60 degrees from side to side. */
export const LENS_ACROSS = 60;

/**
 * The vertical field of view, in degrees, that gives `LENS_ACROSS` on a screen
 * of this shape. A tall phone screen is held to 65 so it does not bend.
 */
export function verticalFov(aspect: number): number {
  const across = (LENS_ACROSS * Math.PI) / 360;
  const degrees = (Math.atan(Math.tan(across) / aspect) * 360) / Math.PI;
  return Math.min(65, Math.max(30, degrees));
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
      z: DOOR_Z,
      width: d.frontDoorWidth.value,
      height: d.frontDoorHeight.value,
      openWithin: 2.6,
      color: '#000000',
      model: true,
      basis:
        "the leaves are the building model's own; that they swing out is a guess",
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
      x: LEG_EDGE + 0.075,
      z: d.suiteDoorZ.value,
      across: 'z',
      width: d.suiteDoorWidth.value,
      height: 2.12,
      color: DOOR_WOOD,
      bar: true,
      basis: 'the maroon push-bar doors under the exit sign in the scan',
    }),
  ],
};

/** Every guess in the scene, one line each, for the page and the report. */
export function listGuesses(): string[] {
  return Object.entries(DIMENSIONS)
    .filter(([, dim]) => dim.guess)
    .map(([name, dim]) => `${name} = ${dim.value}: ${dim.basis}`);
}
