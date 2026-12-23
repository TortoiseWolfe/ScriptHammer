'use client';

/**
 * Walk from the front door of the Lupton Building to the third-floor meeting
 * room. Looking and walking are the twin's own `Rig`, `EmbodiedController` and
 * camera feel; this file adds the lift, touch look and the scan guide.
 */
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import Link from 'next/link';
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type MutableRefObject,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { Group, PerspectiveCamera } from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { getAssetUrl } from '@/config/project.config';
import { useReducedMotion } from '@/hooks/useReducedMotion';
import { useCameraFeel } from '@/lib/cod';
import { makeWalkMove } from '@/stage/embodiedWalk';
import { Rig } from '@/stage/Rig';
import { loadBuilding, type Building } from './building';
import { loadGuide, type Guide } from './guide';
import { idleRide, pressFloor, stepRide, type Phase, type Ride } from './ride';
import {
  BUILDING,
  DIMENSIONS,
  INNER_Z,
  insideLiftCar,
  listGuesses,
  SPAWN,
  verticalFov,
  type Level,
} from './scene';
import { figure, LuptonWorld } from './world';

interface Hud {
  level: Level;
  phase: Phase;
  inCar: boolean;
}

interface Controls {
  press: (level: Level) => void;
  hold: (code: string, down: boolean) => void;
}

declare global {
  interface Window {
    /** Read and aim the walker from a test or the console. */
    __lupton?: Hud & {
      x: number;
      z: number;
      yaw: number;
      liftDoor: number;
      look: (yaw: number, pitch?: number) => void;
      /** Put the walker on a floor at this spot; street level by default. */
      stand: (x: number, z: number, level?: Level, y?: number) => void;
      /** Stand a 1.75 m person there, to judge sizes by. */
      figure: (x: number, z: number) => void;
      /** Stop the clock and walk at `pace` m/s, to draw one frame at a time. */
      record: (pace: number) => void;
      /** After `record`, draw the next frame, `dt` seconds on. */
      frame: (dt: number) => void;
      lens: number;
    };
  }
}

function placeName({ level, inCar, phase }: Hud, x: number, z: number): string {
  if (phase === 'closing') return 'Doors closing';
  if (phase === 'moving') return 'Riding the elevator';
  if (phase === 'opening') return 'Doors opening';
  if (inCar) return `In the elevator, floor ${level}`;
  if (level === 3)
    return x > -0.6 && z < -DIMENSIONS.classroomDepth.value
      ? 'Third-floor hallway'
      : 'The meeting room';
  if (z > BUILDING.doorZ) return 'Outside the front door';
  return z > INNER_Z - 0.2 ? 'Front stair' : 'First-floor lobby';
}

function Walker({
  building,
  controls,
  reducedMotion,
  guideLayer,
  onHud,
  onRecord,
}: {
  building: Building;
  controls: MutableRefObject<Controls | null>;
  reducedMotion: boolean;
  guideLayer: Group;
  onHud: (hud: Hud, place: string) => void;
  onRecord: () => void;
}) {
  const camera = useThree((s) => s.camera) as PerspectiveCamera;
  const canvas = useThree((s) => s.gl.domElement);
  const aspect = useThree((s) => s.size.width / s.size.height);
  const advance = useThree((s) => s.advance);
  const { apply } = useCameraFeel();
  const reducedRef = useRef(reducedMotion);
  reducedRef.current = reducedMotion;
  const holder = useMemo(() => new Group(), []);
  const live = useRef<{
    rig: Rig;
    world: LuptonWorld;
    ride: Ride;
    last: string;
  } | null>(null);

  useEffect(() => {
    const rig = new Rig(camera, canvas);
    rig.setMode('walk');
    rig.yaw = 0;
    rig.pitch = 0.05;
    rig.bind();
    const world = new LuptonWorld(building, 1, SPAWN);
    holder.add(world.group);
    const state = { rig, world, ride: idleRide(1), last: '' };
    live.current = state;

    const attach = () => {
      const move = makeWalkMove(state.world.controller, {
        viewRef: { current: 'first' },
        stepAudio: () => false,
        emitDust: () => {},
        tickDust: () => {},
        applyCameraFeel: apply,
        reducedMotion: () => reducedRef.current,
      });
      // Feet stay put while the lift is busy; looking around still works.
      rig.walkMove = (dt, r) =>
        state.ride.phase === 'idle'
          ? move(dt, r)
          : move(dt, {
              yaw: r.yaw,
              pitch: r.pitch,
              down: () => false,
            } as never);
    };
    attach();
    (state as typeof state & { attach: () => void }).attach = attach;

    const inCar = () =>
      insideLiftCar(
        state.world.controller.position.x,
        state.world.controller.position.z
      );
    controls.current = {
      press: (level) => {
        state.ride = pressFloor(state.ride, level, inCar());
      },
      hold: (code, down) => rig.setVKey(code, down),
    };

    const arrows: Record<string, string> = {
      ArrowUp: 'KeyW',
      ArrowDown: 'KeyS',
    };
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
      const down = e.type === 'keydown';
      if (arrows[e.code]) rig.setVKey(arrows[e.code], down);
      if (e.code.startsWith('Arrow')) e.preventDefault();
      if (down && (e.code === 'Digit3' || e.code === 'Numpad3'))
        controls.current?.press(3);
      if (down && (e.code === 'Digit1' || e.code === 'Numpad1'))
        controls.current?.press(1);
    };
    const release = () => {
      rig.clearVKeys();
      rig.keys = {};
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('keyup', onKey);
    window.addEventListener('blur', release);

    // Touch drag to look; the Rig only knows mouse look.
    let finger: { id: number; x: number; y: number } | null = null;
    const start = (e: PointerEvent) => {
      if (e.pointerType === 'touch' && !finger)
        finger = { id: e.pointerId, x: e.clientX, y: e.clientY };
    };
    const drag = (e: PointerEvent) => {
      if (!finger || e.pointerId !== finger.id) return;
      rig.yaw -= (e.clientX - finger.x) * 0.0044;
      rig.pitch = Math.max(
        -1.2,
        Math.min(1, rig.pitch - (e.clientY - finger.y) * 0.0044)
      );
      finger = { id: e.pointerId, x: e.clientX, y: e.clientY };
    };
    const end = (e: PointerEvent) => {
      if (finger?.id === e.pointerId) finger = null;
    };
    canvas.style.touchAction = 'none';
    canvas.addEventListener('pointerdown', start);
    canvas.addEventListener('pointermove', drag);
    canvas.addEventListener('pointerup', end);
    canvas.addEventListener('pointercancel', end);

    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keyup', onKey);
      window.removeEventListener('blur', release);
      canvas.removeEventListener('pointerdown', start);
      canvas.removeEventListener('pointermove', drag);
      canvas.removeEventListener('pointerup', end);
      canvas.removeEventListener('pointercancel', end);
      rig.dispose();
      holder.remove(world.group);
      world.dispose();
      controls.current = null;
      live.current = null;
      delete window.__lupton;
    };
  }, [building, camera, canvas, apply, controls, holder]);

  // A natural lens in place of the rig's wide game one.
  useEffect(() => {
    const rig = live.current?.rig;
    if (!rig) return;
    rig.walkFov = rig.viewFov = camera.fov = verticalFov(aspect);
    camera.updateProjectionMatrix();
  }, [aspect, camera, building]);

  useFrame(({ clock }, delta) => {
    const state = live.current as
      | (NonNullable<typeof live.current> & { attach: () => void })
      | null;
    if (!state) return;
    const { rig, world } = state;
    const dt = Math.min(delta, 0.05);
    const reduced = reducedRef.current;

    // The ride runs on real time so it lasts as long on a slow machine.
    state.ride = stepRide(state.ride, Math.min(delta, 0.25), reduced);
    if (state.ride.level !== world.level) {
      const p = world.controller.position;
      world.load(state.ride.level, [p.x, 0, p.z]);
      state.attach();
    }
    world.update(dt, state.ride, reduced);
    if (state.ride.phase === 'idle') {
      if (rig.down('ArrowLeft')) rig.yaw += 1.8 * dt;
      if (rig.down('ArrowRight')) rig.yaw -= 1.8 * dt;
    }
    rig.update(dt);
    if (state.ride.phase === 'moving' && !reduced)
      camera.position.y += Math.sin(clock.elapsedTime * 40) * 0.006;
    guideLayer.userData.level = world.level;

    const { x, z } = world.controller.position;
    const hud: Hud = {
      level: world.level,
      phase: state.ride.phase,
      inCar: insideLiftCar(x, z),
    };
    const place = placeName(hud, x, z);
    const key = `${hud.level}${hud.phase}${hud.inCar}${place}`;
    if (key !== state.last) {
      state.last = key;
      onHud(hud, place);
    }
    window.__lupton = {
      ...hud,
      x,
      z,
      yaw: rig.yaw,
      liftDoor: world.openness('lift'),
      lens: camera.fov,
      look: (yaw, pitch = 0) => {
        rig.yaw = yaw;
        rig.pitch = pitch;
      },
      stand: (x, z, level = 1, y = SPAWN[1]) => {
        world.load(level, [x, y, z]);
        state.ride = idleRide(level);
        state.attach();
      },
      figure: (x, z) => {
        const person = figure();
        person.position.set(x, SPAWN[1], z);
        world.group.add(person);
      },
      record: (pace) => {
        // Or the stopped clock restarts itself and counts real time.
        clock.autoStart = false;
        onRecord();
        const p = world.controller.position;
        world.pace = pace;
        world.load(world.level, [p.x, p.y, p.z]);
        state.attach();
      },
      frame: (dt) => advance(clock.elapsedTime + dt),
    };
  });

  return <primitive object={holder} />;
}

function HoldButton({
  code,
  label,
  glyph,
  controls,
}: {
  code: string;
  label: string;
  glyph: string;
  controls: MutableRefObject<Controls | null>;
}) {
  const set = (down: boolean) => (e: ReactPointerEvent) => {
    e.preventDefault();
    controls.current?.hold(code, down);
  };
  return (
    <button
      type="button"
      className="btn btn-square min-h-11 min-w-11 touch-none select-none"
      aria-label={label}
      onPointerDown={set(true)}
      onPointerUp={set(false)}
      onPointerLeave={set(false)}
      onPointerCancel={set(false)}
      onContextMenu={(e) => e.preventDefault()}
    >
      <span aria-hidden="true">{glyph}</span>
    </button>
  );
}

export default function LuptonWalk() {
  const controls = useRef<Controls | null>(null);
  const reducedMotion = useReducedMotion();
  const [hud, setHud] = useState<Hud>({
    level: 1,
    phase: 'idle',
    inCar: false,
  });
  const [place, setPlace] = useState('Outside the front door');
  const [guideOn, setGuideOn] = useState(false);
  const [recording, setRecording] = useState(false);
  const [scan, setScan] = useState<File | null>(null);
  const [alignment, setAlignment] = useState<File | null>(null);
  const [guide, setGuide] = useState<Guide | null>(null);
  const [guideError, setGuideError] = useState('');
  const guideLayer = useMemo(() => new Group(), []);
  const [building, setBuilding] = useState<Building | null>(null);
  const [missing, setMissing] = useState(false);

  // No model, no walk: nothing drawn here stands in for the building.
  useEffect(() => {
    let stale = false;
    const loader = new GLTFLoader();
    loadBuilding(async (file) => {
      return (await loader.loadAsync(getAssetUrl(file))).scene;
    }).then(
      (loaded) => {
        if (!stale) setBuilding(loaded);
      },
      (error: Error) => {
        console.error(error);
        if (!stale) setMissing(true);
      }
    );
    return () => {
      stale = true;
    };
  }, []);

  useEffect(() => {
    if (!scan) return;
    let stale = false;
    setGuideError('');
    loadGuide(scan, alignment).then(
      (loaded) => {
        if (stale) return;
        setGuide(loaded);
        setGuideOn(true);
      },
      (error: Error) => {
        if (stale) return;
        setGuide(null);
        setGuideError(error.message);
      }
    );
    return () => {
      stale = true;
    };
  }, [scan, alignment]);

  useEffect(() => {
    if (!guide) return;
    guideLayer.add(guide.points);
    return () => {
      guideLayer.remove(guide.points);
      guide.points.geometry.dispose();
    };
  }, [guide, guideLayer]);

  // The alignment is to the third-floor windows, so the scan belongs up there.
  guideLayer.visible = guideOn && hud.level === 3;

  const press = (level: Level) => controls.current?.press(level);
  const keepKeys = (e: React.KeyboardEvent) => {
    if (e.code === 'Space' || e.code === 'Enter') e.stopPropagation();
  };

  return (
    <main className="bg-base-300 text-base-content fixed inset-0 z-[60]">
      {/* No tone mapping: a wall draws in the color its file states. */}
      <Canvas
        flat
        // A prop, so a redraw of the page cannot restart the clock.
        frameloop={recording ? 'never' : 'always'}
        camera={{
          fov: verticalFov(16 / 9),
          near: 0.08,
          far: 600,
          position: [SPAWN[0], SPAWN[1] + 1.7, SPAWN[2]],
        }}
        dpr={[1, 1.5]}
        aria-label="3D walk through the Lupton Building"
        role="img"
      >
        <color attach="background" args={['#9fc3df']} />
        <hemisphereLight args={['#ffffff', '#b09c82', 1.6]} />
        {/* With the sky light, a wall facing the street draws at about the
          color its file states. */}
        <directionalLight position={[2, 4, 9]} intensity={2.2} />
        <pointLight position={[5.6, 2.4, -21]} intensity={4} distance={5} />
        <pointLight position={[1, 3, -18]} intensity={9} distance={11} />
        <pointLight position={[0, 2.8, -9]} intensity={9} distance={11} />
        <pointLight position={[0, 1.6, -3]} intensity={5} distance={8} />
        {building && (
          <Walker
            building={building}
            controls={controls}
            reducedMotion={reducedMotion}
            guideLayer={guideLayer}
            onRecord={() => setRecording(true)}
            onHud={(next, name) => {
              setHud(next);
              setPlace(name);
            }}
          />
        )}
        <primitive object={guideLayer} />
      </Canvas>

      <div
        className="pointer-events-none absolute inset-0 flex flex-col justify-between gap-2 p-3"
        onKeyDown={keepKeys}
        onKeyUp={keepKeys}
      >
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="bg-base-100 pointer-events-auto max-w-sm rounded-lg p-3 shadow">
            <h1 className="text-base font-bold">Inside the Lupton Building</h1>
            <p role="status" aria-live="polite" className="font-semibold">
              {building ? place : missing ? '' : 'Loading the Lupton Building…'}
            </p>
            {missing && (
              <p role="alert" className="text-error font-semibold">
                The walk did not start: the model of the Lupton Building did not
                load.
              </p>
            )}
            <details className="text-sm">
              <summary className="min-h-11 cursor-pointer content-center">
                Controls, and what is a guess
              </summary>
              <p>
                Walk with W A S D or the up and down arrows. Turn with the left
                and right arrows, by dragging, or by clicking the view. In the
                elevator press 3 or 1.
              </p>
              <p className="mt-2">
                Outside is a model of the real building and of Georgia Avenue.
                The meeting room is read by eye from a 3D scan of it. No picture
                shows the hallway, so it is left bare. Past the front door, the
                lobby, stair and elevator are still rough guesses.
              </p>
              <ul
                // It scrolls, so the keyboard has to be able to reach it.
                tabIndex={0}
                aria-label="Guessed sizes"
                className="mt-2 max-h-40 list-disc overflow-y-auto pl-5"
              >
                {listGuesses().map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            </details>
            <Link
              href="/chatt/"
              className="link inline-flex min-h-11 items-center text-sm"
            >
              Back to the city
            </Link>
            <p className="text-xs">
              Map data © OpenStreetMap contributors, ODbL. Ground and heights:
              USGS 3DEP, public domain. Red-brick wall measured from a{' '}
              <a
                className="link"
                href="https://www.mapillary.com/app/?pKey=1434098191883653"
              >
                Mapillary photo by jarielj
              </a>
              , 4 August 2026,{' '}
              <a
                className="link"
                href="https://creativecommons.org/licenses/by-sa/4.0/"
              >
                CC BY-SA 4.0
              </a>
              .
            </p>
          </div>

          <details className="bg-base-100 pointer-events-auto max-w-xs rounded-lg p-3 text-sm shadow">
            <summary className="min-h-11 cursor-pointer content-center font-semibold">
              Scan guide
            </summary>
            <label className="flex min-h-11 items-center gap-2">
              <input
                type="checkbox"
                className="toggle"
                checked={guideOn}
                disabled={!guide}
                onChange={(e) => {
                  setGuideOn(e.target.checked);
                  e.target.blur();
                }}
              />
              Show the scan
            </label>
            <label className="mt-2 block">
              Thinned scan (.ply)
              <input
                type="file"
                accept=".ply"
                className="file-input file-input-sm mt-1 min-h-11 w-full"
                onChange={(e) => {
                  setScan(e.target.files?.[0] ?? null);
                  e.target.blur();
                }}
              />
            </label>
            <label className="mt-2 block">
              Alignment (.json)
              <input
                type="file"
                accept=".json"
                className="file-input file-input-sm mt-1 min-h-11 w-full"
                onChange={(e) => {
                  setAlignment(e.target.files?.[0] ?? null);
                  e.target.blur();
                }}
              />
            </label>
            <p role="status" className="mt-2">
              {guideError || guide?.message || 'No scan loaded.'}
              {guide && hud.level !== 3 ? ' It shows on the third floor.' : ''}
            </p>
          </details>
        </div>

        <div className="flex flex-wrap items-end justify-between gap-2">
          <div className="pointer-events-auto grid grid-cols-3 gap-1">
            <span />
            <HoldButton
              code="KeyW"
              label="Walk forward"
              glyph="▲"
              controls={controls}
            />
            <span />
            <HoldButton
              code="ArrowLeft"
              label="Turn left"
              glyph="↶"
              controls={controls}
            />
            <HoldButton
              code="KeyS"
              label="Walk back"
              glyph="▼"
              controls={controls}
            />
            <HoldButton
              code="ArrowRight"
              label="Turn right"
              glyph="↷"
              controls={controls}
            />
          </div>

          {hud.inCar && (
            <div
              role="group"
              aria-label="Elevator buttons"
              className="bg-base-100 pointer-events-auto flex items-center gap-2 rounded-lg p-3 shadow"
            >
              <span className="text-sm font-semibold">Elevator</span>
              {([3, 1] as const).map((level) => (
                <button
                  key={level}
                  type="button"
                  className="btn btn-circle btn-primary min-h-11 min-w-11"
                  aria-label={`Floor ${level}`}
                  disabled={hud.phase !== 'idle' || hud.level === level}
                  onClick={() => press(level)}
                >
                  {level}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </main>
  );
}
