/**
 * The loaded floor: the meshes, the walker's collision world and the sliding
 * doors. One floor exists at a time; `load` throws the old one away.
 *
 * The walker is the twin's own `EmbodiedController`; nothing here moves a body.
 */
import {
  BoxGeometry,
  CanvasTexture,
  EdgesGeometry,
  Group,
  LineBasicMaterial,
  LineSegments,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  PlaneGeometry,
  SRGBColorSpace,
  type Object3D,
} from 'three';
import { EmbodiedController } from '@/lib/cod';
import { liftDoorOpenness, type Ride } from './ride';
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
  leaves: [Mesh, Mesh];
  blocker: Mesh;
  /** Collider ids while the door is shut, null while it is open. */
  ids: number[] | null;
  open: number;
}

function partMesh(part: Part): Mesh {
  const [x0, y0, z0] = part.min;
  const [x1, y1, z1] = part.max;
  const geometry = new BoxGeometry(x1 - x0, y1 - y0, z1 - z0);
  const glass = /^L3-window-((north|south)-)?\d+$/.test(part.id);
  const material = glass
    ? new MeshBasicMaterial({ color: part.color })
    : new MeshLambertMaterial({ color: part.color });
  const mesh = new Mesh(geometry, material);
  mesh.name = part.id;
  mesh.position.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
  mesh.updateMatrixWorld(true);
  return mesh;
}

function sign(text: string, at: Vec3, width: number, turn = 0): Mesh | null {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.fillStyle = '#1f2a30';
  ctx.fillRect(0, 0, 512, 128);
  ctx.fillStyle = '#f4e3bd';
  ctx.font = 'bold 72px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 256, 68, 480);
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  const mesh = new Mesh(
    new PlaneGeometry(width, width / 4),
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
          sign('1010', [0, STREET + 3.4, 0.08], 1.8),
          sign('ELEVATOR', [4.49, 2.75, -21], 1.4, west),
          sign('1', [4.49, 1.9, -19.4], 0.9, west),
        ]
      : [
          sign('SUITE 300', [3.01, 1.75, -13.2], 0.8, Math.PI / 2),
          sign('3', [4.49, 1.9, -19.4], 0.9, west),
          sign('STAIRS', [4.46, 2.4, -9.95], 0.7, west),
        ];
  return made.filter((m): m is Mesh => m !== null);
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
  controller!: EmbodiedController;
  private doors: LiveDoor[] = [];

  constructor(level: Level = 1, at: Vec3 = SPAWN) {
    this.load(level, at);
  }

  /** Replace the loaded floor and stand the walker at `at` (their feet). */
  load(level: Level, at: Vec3): void {
    this.unload();
    this.level = level;

    const solids: { mesh: Mesh; surface: string }[] = [];
    const edge = new LineBasicMaterial({
      color: '#2a241d',
      transparent: true,
      opacity: 0.35,
    });
    for (const part of PARTS[level]) {
      const mesh = partMesh(part);
      if (part.solid) solids.push({ mesh, surface: 'concrete' });
      if (part.hidden) continue;
      this.group.add(mesh);
      const lines = new LineSegments(new EdgesGeometry(mesh.geometry), edge);
      lines.position.copy(mesh.position);
      this.group.add(lines);
    }
    for (const s of signs(level)) this.group.add(s);

    this.controller = EmbodiedController.fromMeshes(solids, {
      radius: 0.3,
      walkSpeed: 2.4,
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
    const slab = (run: number, thick: number) =>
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
      this.group.add(mesh);
      return mesh;
    };
    const blocker = new Mesh(slab(door.width, 0.12), new MeshBasicMaterial());
    blocker.position.set(door.x, door.y + door.height / 2, door.z);
    const live: LiveDoor = {
      door,
      leaves: [leaf(), leaf()],
      blocker,
      ids: this.controller.addCollider(blocker, 'concrete'),
      open: 0,
    };
    this.placeLeaves(live);
    return live;
  }

  private placeLeaves({ door, leaves, open }: LiveDoor) {
    const { x, y, z, width, height, across } = door;
    leaves.forEach((leaf, i) => {
      const side = i === 0 ? -1 : 1;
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
    disposeTree(this.group);
    for (const live of this.doors) disposeTree(live.blocker);
    this.group.clear();
    this.doors = [];
  }

  dispose(): void {
    this.unload();
  }
}
