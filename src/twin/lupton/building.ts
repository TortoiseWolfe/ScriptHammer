/**
 * The real Lupton Building and the street around it, from the two model files
 * the Chattanooga atlas uses. Nothing else plays the outside of the building or
 * its entrance: the walk does not start without the building file.
 */
import {
  BufferAttribute,
  BufferGeometry,
  Group,
  Mesh,
  PlaneGeometry,
  Quaternion,
  Vector3,
  type Material,
  type MeshStandardMaterial,
  type Object3D,
} from 'three';
import { BUILDING, LEVEL_BASE, STREET, type Level } from './scene';

export const BUILDING_FILE = 'twins/chatt/venue/lupton-building.glb';
export const STREET_FILE = 'twins/chatt/venue/lupton-street.glb';

/** The building in the file, by name. */
const FACADE = 'LOT_lupton__2_facade';
/** The street file's ground that runs under the building. */
const GROUND = 'ground_around_block';

/**
 * Both files are placed on the atlas. This is the front door there: the middle
 * of it, on the sidewalk, and the turn that faces it out to the street.
 */
const DOOR_AT = new Vector3(53.9723, -0.655, -88.4575);
const DOOR_TURN = new Quaternion(0, -0.8373785, 0, 0.5466235);

export interface Building {
  /** The front door's sidewalk is at (0, STREET, 0) on the first floor. */
  group: Group;
  /** The front door's two leaves, left then right, hinged at the jambs. */
  leaves: [Object3D, Object3D];
  /** Move the models so that floor `level` sits at y = 0. */
  show: (level: Level) => void;
}

/** Turn an atlas-placed model so it stands where the walk's front door is. */
function place(model: Object3D): Group {
  const turned = new Group();
  turned.quaternion.copy(DOOR_TURN).invert();
  turned.position
    .copy(DOOR_AT)
    .applyQuaternion(turned.quaternion)
    .negate()
    .add(new Vector3(0, STREET, 0));
  turned.add(model);
  return turned;
}

/** The corners of triangle `i`, where they stand, with y from the sidewalk. */
function corners(mesh: Mesh, i: number): Vector3[] {
  const position = mesh.geometry.getAttribute('position');
  return [0, 1, 2].map((k) => {
    const v = new Vector3()
      .fromBufferAttribute(position, i * 3 + k)
      .applyMatrix4(mesh.matrixWorld);
    v.y -= STREET;
    return v;
  });
}

/** A corner being cut: where it stands, and how much of each original corner. */
interface Cut {
  x: number;
  z: number;
  w: [number, number, number];
}

/** The part of the polygon where `side` is not negative. */
function half(polygon: Cut[], side: (c: Cut) => number): Cut[] {
  const kept: Cut[] = [];
  polygon.forEach((a, i) => {
    const b = polygon[(i + 1) % polygon.length];
    const [sa, sb] = [side(a), side(b)];
    if (sa >= 0) kept.push(a);
    if (sa >= 0 !== sb >= 0) {
      const t = sa / (sa - sb);
      const mix = (from: number, to: number) => from + (to - from) * t;
      kept.push({
        x: mix(a.x, b.x),
        z: mix(a.z, b.z),
        w: [mix(a.w[0], b.w[0]), mix(a.w[1], b.w[1]), mix(a.w[2], b.w[2])],
      });
    }
  });
  return kept;
}

/**
 * The street's ground runs on under the building and rises above the floor
 * just inside the door. Cut the building's own plot out of it.
 */
function clearPlot(mesh: Mesh) {
  const { x0, x1, z0, z1 } = BUILDING.plot;
  const geometry = mesh.geometry.index
    ? mesh.geometry.toNonIndexed()
    : mesh.geometry;
  mesh.geometry = geometry;
  const triangles: Cut['w'][][] = [];
  const whose: number[] = [];
  for (let i = 0; i < geometry.getAttribute('position').count / 3; i++) {
    const tri: Cut[] = corners(mesh, i).map((v, k) => ({
      x: v.x,
      z: v.z,
      w: [k === 0 ? 1 : 0, k === 1 ? 1 : 0, k === 2 ? 1 : 0],
    }));
    const across = half(
      half(tri, (c) => c.x - x0),
      (c) => x1 - c.x
    );
    for (const piece of [
      half(tri, (c) => x0 - c.x),
      half(tri, (c) => c.x - x1),
      half(across, (c) => c.z - z1),
      half(across, (c) => z0 - c.z),
    ])
      for (let k = 1; k + 1 < piece.length; k++) {
        triangles.push([piece[0].w, piece[k].w, piece[k + 1].w]);
        whose.push(i);
      }
  }
  const made = new BufferGeometry();
  for (const [name, from] of Object.entries(geometry.attributes)) {
    const size = from.itemSize;
    const to = new Float32Array(triangles.length * 3 * size);
    triangles.forEach((weights, i) =>
      weights.forEach((w, k) => {
        for (let c = 0; c < size; c++)
          to[(i * 3 + k) * size + c] = w.reduce(
            (sum, part, j) =>
              sum + part * from.getComponent(whose[i] * 3 + j, c),
            0
          );
      })
    );
    made.setAttribute(name, new BufferAttribute(to, size));
  }
  mesh.geometry = made;
}

/** The triangles in `picked`, as a geometry of their own. */
function take(geometry: BufferGeometry, picked: number[]): BufferGeometry {
  const made = new BufferGeometry();
  for (const [name, from] of Object.entries(geometry.attributes)) {
    const size = from.itemSize;
    const to = new Float32Array(picked.length * 3 * size);
    picked.forEach((triangle, i) => {
      for (let k = 0; k < 3; k++)
        for (let c = 0; c < size; c++)
          to[(i * 3 + k) * size + c] = from.getComponent(triangle * 3 + k, c);
    });
    made.setAttribute(name, new BufferAttribute(to, size));
  }
  return made;
}

/**
 * The model's door is drawn shut and in one piece. Move its own frames, rails
 * and handles onto two hinged leaves, and cut its one pane of glass into the
 * two leaves and the light above them, so it can open.
 */
function hingeDoor(root: Object3D, group: Group): [Object3D, Object3D] {
  const { doorZ, doorHalf, leafTop, glass } = BUILDING;
  const leaves = [-1, 1].map((side) => {
    const leaf = new Group();
    leaf.name = side < 0 ? 'front-door-left' : 'front-door-right';
    leaf.position.set(side * doorHalf, STREET, doorZ);
    group.add(leaf);
    return leaf;
  }) as [Group, Group];

  const meshes: Mesh[] = [];
  root.traverse((o) => {
    if ((o as Mesh).isMesh) meshes.push(o as Mesh);
  });

  const moved = [0, 0];
  let pane: Material | undefined;
  for (const mesh of meshes) {
    const material = mesh.material as Material;
    const isGlass = material.name === 'SH_lupton_glass';
    if (!isGlass && !/^SH_lupton_(frame|steel)$/.test(material.name)) continue;
    const geometry = mesh.geometry.index
      ? mesh.geometry.toNonIndexed()
      : mesh.geometry;
    mesh.geometry = geometry;

    const stays: number[] = [];
    const swings: [number[], number[]] = [[], []];
    for (let i = 0; i < geometry.getAttribute('position').count / 3; i++) {
      const at = corners(mesh, i);
      const near = (half: number) =>
        at.every(
          (v) => Math.abs(v.x) <= half && Math.abs(v.z - doorZ) < glass.slack
        );
      if (isGlass && near(doorHalf + 0.01)) {
        pane = material;
      } else if (
        !isGlass &&
        near(doorHalf - 0.055) &&
        at.every((v) => v.y <= leafTop)
      ) {
        swings[at[0].x + at[1].x + at[2].x < 0 ? 0 : 1].push(i);
      } else stays.push(i);
    }

    swings.forEach((picked, side) => {
      if (!picked.length) return;
      moved[side] += picked.length;
      const part = new Mesh(
        take(geometry, picked)
          .applyMatrix4(mesh.matrixWorld)
          .translate(
            -leaves[side].position.x,
            -leaves[side].position.y,
            -leaves[side].position.z
          ),
        material
      );
      leaves[side].add(part);
    });
    mesh.geometry = take(geometry, stays);
  }

  if (!moved[0] || !moved[1] || !pane)
    throw new Error(
      'The building model has no front door where one is expected'
    );

  const sheet = (x0: number, x1: number, y0: number, y1: number) => {
    const mesh = new Mesh(new PlaneGeometry(x1 - x0, y1 - y0), pane);
    mesh.position.set((x0 + x1) / 2, (y0 + y1) / 2, glass.z - doorZ);
    return mesh;
  };
  const split = leafTop + 0.01;
  leaves[0].add(sheet(0, doorHalf, glass.from, split));
  leaves[1].add(sheet(-doorHalf, 0, glass.from, split));
  const above = sheet(-doorHalf, doorHalf, split, glass.to);
  above.position.add(new Vector3(0, STREET, doorZ));
  group.add(above);
  return leaves;
}

/**
 * Up close, the files' mirror-smooth glass turns the sun into a white blot that
 * reads as a fault. Spread the shine; the files themselves are not changed.
 */
function soften(root: Object3D) {
  root.traverse((o) => {
    const material = (o as Mesh).material as MeshStandardMaterial | undefined;
    if (material?.isMeshStandardMaterial)
      material.roughness = Math.max(material.roughness, 0.4);
  });
}

/** Stand the two models up for the walk. Throws if this is not the building. */
export function buildBuilding(model: Object3D, street?: Object3D): Building {
  if (!model?.getObjectByName(FACADE))
    throw new Error(`The Lupton building model is missing (no ${FACADE})`);
  const group = new Group();
  const placed = place(model);
  group.add(placed);
  group.updateMatrixWorld(true);
  const leaves = hingeDoor(placed, group);
  soften(group);
  if (street) {
    const around = place(street);
    group.add(around);
    group.updateMatrixWorld(true);
    soften(around);
    around.getObjectByName(GROUND)?.traverse((o) => {
      if ((o as Mesh).isMesh) clearPlot(o as Mesh);
    });
  }
  return {
    group,
    leaves,
    show: (level) => {
      group.position.y = -LEVEL_BASE[level];
    },
  };
}

/**
 * Load both files with `read`, which is handed a path under `public/`. Any
 * failure is the caller's to show: there is no stand-in to fall back to.
 */
export async function loadBuilding(
  read: (file: string) => Promise<Object3D>
): Promise<Building> {
  const [model, street] = await Promise.all([
    read(BUILDING_FILE),
    read(STREET_FILE),
  ]);
  return buildBuilding(model, street);
}
