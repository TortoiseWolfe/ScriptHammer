/**
 * The loaded floor: the meshes, the walker's collision world and the doors.
 * One floor exists at a time; `load` throws the old one away. The building
 * around it is the real model (building.ts), and stays.
 *
 * The walker is the twin's own `EmbodiedController`; nothing here moves a body.
 */
import {
  BoxGeometry,
  CanvasTexture,
  CylinderGeometry,
  EdgesGeometry,
  Group,
  LineBasicMaterial,
  LineSegments,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  MeshPhongMaterial,
  PlaneGeometry,
  RepeatWrapping,
  SphereGeometry,
  SRGBColorSpace,
  type Object3D,
} from 'three';
import { EmbodiedController } from '@/lib/cod';
import type { Building } from './building';
import { liftDoorOpenness, type Ride } from './ride';
import { paint, TILE } from './surfaces';
import {
  DOORS,
  PARTS,
  SPAWN,
  STREET,
  type Door,
  type DoorId,
  type Level,
  type Part,
  type Vec3,
} from './scene';

interface LiveDoor {
  door: Door;
  leaves: [Object3D, Object3D];
  blocker: Mesh;
  /** Collider ids while the door is shut, null while it is open. */
  ids: number[] | null;
  open: number;
}

function shapeOf(part: Part) {
  const [x, y, z] = part.max.map((high, i) => high - part.min[i]);
  if (part.shape === 'round') return new CylinderGeometry(x / 2, x / 2, y, 20);
  if (part.shape === 'tube-z')
    return new CylinderGeometry(x / 2, x / 2, z, 20).rotateX(Math.PI / 2);
  if (part.shape === 'tube-x')
    return new CylinderGeometry(y / 2, y / 2, x, 12).rotateZ(Math.PI / 2);
  return new BoxGeometry(x, y, z);
}

/** Lay a tiled surface by world metres, so neighbouring boxes line up. */
function tile(mesh: Mesh) {
  const { position, normal, uv } = mesh.geometry.attributes;
  for (let i = 0; i < uv.count; i++) {
    const x = position.getX(i) + mesh.position.x;
    const y = position.getY(i) + mesh.position.y;
    const z = position.getZ(i) + mesh.position.z;
    const [u, v] =
      Math.abs(normal.getX(i)) > 0.5
        ? [z, y]
        : Math.abs(normal.getY(i)) > 0.5
          ? [x, z]
          : [x, y];
    uv.setXY(i, u / TILE, v / TILE);
  }
}

function partMesh(part: Part, surfaces: Map<string, CanvasTexture>): Mesh {
  const [x0, y0, z0] = part.min;
  const [x1, y1, z1] = part.max;
  let map = part.texture ? surfaces.get(part.texture) : undefined;
  if (part.texture && !map) {
    const canvas = paint(part.texture);
    if (canvas) {
      map = new CanvasTexture(canvas);
      map.colorSpace = SRGBColorSpace;
      map.wrapS = map.wrapT = RepeatWrapping;
      map.anisotropy = 8;
      surfaces.set(part.texture, map);
    }
  }
  const look = {
    // Plaster is a near-white grain over the wall's own colour.
    color: map && part.texture !== 'plaster' ? '#ffffff' : part.color,
    map: map ?? null,
    transparent: part.opacity !== undefined,
    opacity: part.opacity ?? 1,
    depthWrite: part.opacity === undefined,
  };
  const material =
    part.glow || part.opacity !== undefined
      ? new MeshBasicMaterial(look)
      : part.texture === 'planks'
        ? // The old floor is polished: it catches the lamps.
          new MeshPhongMaterial({
            ...look,
            specular: '#3a2c22',
            shininess: 45,
          })
        : new MeshLambertMaterial(look);
  const mesh = new Mesh(shapeOf(part), material);
  mesh.name = part.id;
  mesh.position.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
  mesh.rotation.y = part.yaw ?? 0;
  if (map) tile(mesh);
  mesh.updateMatrixWorld(true);
  return mesh;
}

function sign(
  text: string,
  at: Vec3,
  width: number,
  turn = 0,
  [paper, ink] = ['#1f2a30', '#f4e3bd']
): Mesh | null {
  const canvas = document.createElement('canvas');
  // One character, a floor number, gets a square plate it can fill.
  const wide = text.length > 1;
  canvas.width = wide ? 512 : 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.fillStyle = paper;
  ctx.fillRect(0, 0, canvas.width, 128);
  ctx.fillStyle = ink;
  ctx.font = `bold ${wide ? 72 : 108}px sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, canvas.width / 2, 68, canvas.width - 32);
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  const mesh = new Mesh(
    new PlaneGeometry(width, wide ? width / 4 : width),
    new MeshBasicMaterial({ map: texture })
  );
  mesh.position.set(...at);
  mesh.rotation.y = turn;
  return mesh;
}

function signs(level: Level): Mesh[] {
  const west = -Math.PI / 2; // faces -x
  const made =
    level === 1
      ? [
          sign('ELEVATOR', [4.49, 2.75, -21], 1.4, west),
          sign('1', [4.49, 1.9, -19.4], 0.4, west),
        ]
      : [
          // The painted floor number is from a computer rendering: a guess.
          sign('3', [4.49, 1.9, -19.4], 0.4, west),
          sign('EXIT', [-0.77, 2.34, -12.93], 0.5, west, [
            '#f2efe6',
            '#c8261c',
          ]),
        ];
  return made.filter((m): m is Mesh => m !== null);
}

/** A plain 1.75 m person, feet at the origin: for judging sizes, not scenery. */
export function figure(): Group {
  const person = new Group();
  person.name = 'figure-1.75m';
  const add = (
    geometry: BoxGeometry | CylinderGeometry | SphereGeometry,
    x: number,
    y: number
  ) => {
    const mesh = new Mesh(
      geometry,
      new MeshLambertMaterial({ color: '#2d3142' })
    );
    mesh.position.set(x, y, 0);
    person.add(mesh);
  };
  for (const x of [-0.1, 0.1])
    add(new CylinderGeometry(0.08, 0.06, 0.86, 12), x, 0.43);
  add(new CylinderGeometry(0.22, 0.17, 0.64, 16), 0, 1.18);
  for (const x of [-0.27, 0.27])
    add(new CylinderGeometry(0.05, 0.04, 0.66, 10), x, 1.14);
  add(new SphereGeometry(0.125, 16, 12), 0, 1.625);
  return person;
}

function disposeTree(root: Object3D) {
  root.traverse((o) => {
    const mesh = o as Mesh;
    mesh.geometry?.dispose();
    const material = mesh.material as MeshBasicMaterial | undefined;
    material?.map?.dispose();
    material?.dispose();
  });
}

export class LuptonWorld {
  /** Add this to the scene once; its contents change with the floor. */
  readonly group = new Group();
  level: Level = 1;
  /** Walking speed in m/s, from the next `load` on. */
  pace = 2.4;
  controller!: EmbodiedController;
  private doors: LiveDoor[] = [];

  constructor(
    readonly building: Building,
    level: Level = 1,
    at: Vec3 = SPAWN
  ) {
    if (!building)
      throw new Error('The walk needs the Lupton building model to start');
    this.load(level, at);
  }

  /** Replace the loaded floor and stand the walker at `at` (their feet). */
  load(level: Level, at: Vec3): void {
    this.unload();
    this.level = level;
    this.building.show(level);
    this.group.add(this.building.group);

    const solids: { mesh: Mesh; surface: string }[] = [];
    const surfaces = new Map<string, CanvasTexture>();
    for (const part of PARTS[level]) {
      const mesh = partMesh(part, surfaces);
      if (part.solid) solids.push({ mesh, surface: 'concrete' });
      if (!part.hidden) this.group.add(mesh);
    }
    for (const s of signs(level)) this.group.add(s);

    this.controller = EmbodiedController.fromMeshes(solids, {
      radius: 0.3,
      walkSpeed: this.pace,
      stepHeight: 0.25,
      jump: 0,
      spawn: { x: at[0], y: at[1], z: at[2] },
    });
    // The controller always owns a bike; this walk has no use for one.
    this.controller.parkBike(1000, -100, 1000);

    this.doors = DOORS[level].map((door) => this.hang(door));
    this.controller.commitColliders();
  }

  private hang(door: Door): LiveDoor {
    const slab = (run: number, thick: number): BoxGeometry =>
      door.across === 'x'
        ? new BoxGeometry(run, door.height, thick)
        : new BoxGeometry(thick, door.height, run);
    const leaf = () => {
      const mesh = new Mesh(
        slab(door.width / 2, 0.06),
        new MeshLambertMaterial({
          color: door.color,
          transparent: door.glass,
          opacity: door.glass ? 0.45 : 1,
        })
      );
      const lines = new LineSegments(
        new EdgesGeometry(mesh.geometry),
        new LineBasicMaterial({ color: '#2a241d' })
      );
      mesh.add(lines);
      if (door.bar) {
        // On the room side, which is the -x face of a door running along z.
        const bar = new Mesh(
          new BoxGeometry(0.05, 0.05, (door.width / 2) * 0.82),
          new MeshLambertMaterial({ color: '#c4c9ce' })
        );
        bar.position.set(-0.06, 1.05 - door.height / 2, 0);
        mesh.add(bar);
      }
      this.group.add(mesh);
      return mesh;
    };
    const blocker = new Mesh(slab(door.width, 0.12), new MeshBasicMaterial());
    blocker.position.set(door.x, door.y + door.height / 2, door.z);
    const live: LiveDoor = {
      door,
      leaves: door.model ? this.building.leaves : [leaf(), leaf()],
      blocker,
      ids: this.controller.addCollider(blocker, 'concrete'),
      open: 0,
    };
    this.placeLeaves(live);
    return live;
  }

  private placeLeaves({ door, leaves, open }: LiveDoor) {
    const { x, y, z, width, height, across, model } = door;
    leaves.forEach((leaf, i) => {
      const side = i === 0 ? -1 : 1;
      // The model's leaves hang on hinges and swing out to the street.
      if (model) {
        leaf.rotation.y = (side * open * Math.PI) / 2;
        return;
      }
      const slide = side * (width / 4 + (open * width) / 2);
      leaf.position.set(
        across === 'x' ? x + slide : x,
        y + height / 2,
        across === 'z' ? z + slide : z
      );
    });
  }

  openness(id: DoorId): number {
    return this.doors.find((d) => d.door.id === id)?.open ?? 0;
  }

  /** Slide the doors: by the walker's distance, or by the lift ride. */
  update(dt: number, ride: Ride, reducedMotion: boolean): void {
    const p = this.controller.position;
    let rebuilt = false;
    for (const live of this.doors) {
      const { door } = live;
      const scripted =
        door.id === 'lift' ? liftDoorOpenness(ride, reducedMotion) : null;
      if (scripted !== null) live.open = scripted;
      else {
        const near = Math.hypot(p.x - door.x, p.z - door.z) < door.openWithin;
        const goal = near ? 1 : 0;
        const step = reducedMotion ? 1 : dt * 2.5;
        live.open +=
          Math.sign(goal - live.open) *
          Math.min(step, Math.abs(goal - live.open));
      }
      this.placeLeaves(live);

      const passable = live.open >= 0.7;
      if (passable && live.ids) {
        this.controller.removeColliders(live.ids);
        live.ids = null;
        rebuilt = true;
      } else if (!passable && !live.ids) {
        live.ids = this.controller.addCollider(live.blocker, 'concrete');
        rebuilt = true;
      }
    }
    if (rebuilt) this.controller.commitColliders();
  }

  private unload() {
    if (!this.controller) return;
    this.controller.dispose();
    this.group.remove(this.building.group);
    disposeTree(this.group);
    for (const live of this.doors) disposeTree(live.blocker);
    this.group.clear();
    this.doors = [];
  }

  dispose(): void {
    this.unload();
    disposeTree(this.building.group);
  }
}
