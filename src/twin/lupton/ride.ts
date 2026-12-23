/**
 * The lift ride as a small state machine: doors close, the car moves, doors
 * open. `level` is the floor that is loaded, and it changes while the doors are
 * shut.
 */
import type { Level } from './scene';

export type Phase = 'idle' | 'closing' | 'moving' | 'opening';

export interface Ride {
  phase: Phase;
  level: Level;
  target: Level;
  /** Seconds spent in this phase. */
  t: number;
}

export function idleRide(level: Level = 1): Ride {
  return { phase: 'idle', level, target: level, t: 0 };
}

/** Reduced motion: the doors are instant and the wait is short. */
export function phaseSeconds(phase: Phase, reducedMotion: boolean): number {
  if (phase === 'moving') return reducedMotion ? 0.8 : 2.5;
  if (phase === 'idle') return Infinity;
  return reducedMotion ? 0 : 1.2;
}

export function pressFloor(ride: Ride, target: Level, inCar: boolean): Ride {
  if (ride.phase !== 'idle' || !inCar || target === ride.level) return ride;
  return { phase: 'closing', level: ride.level, target, t: 0 };
}

export function stepRide(ride: Ride, dt: number, reducedMotion: boolean): Ride {
  if (ride.phase === 'idle') return ride;
  let { phase, level } = ride as { phase: Phase; level: Level };
  let t = ride.t + dt;
  while (phase !== 'idle' && t >= phaseSeconds(phase, reducedMotion)) {
    t -= phaseSeconds(phase, reducedMotion);
    if (phase === 'closing') phase = 'moving';
    else if (phase === 'moving') {
      phase = 'opening';
      level = ride.target;
    } else phase = 'idle';
  }
  return { phase, level, target: ride.target, t: phase === 'idle' ? 0 : t };
}

/**
 * How far open the lift doors are during a ride, 0 to 1, or null when the ride
 * is over and the doors follow the walker like any other door.
 */
export function liftDoorOpenness(
  ride: Ride,
  reducedMotion: boolean
): number | null {
  if (ride.phase === 'idle') return null;
  if (ride.phase === 'moving') return 0;
  const part = Math.min(1, ride.t / phaseSeconds(ride.phase, reducedMotion));
  return ride.phase === 'closing' ? 1 - part : part;
}
