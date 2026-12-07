// Core game constants and the trap/action truth table. Shared by client + server.

export type TrapType = 'fire' | 'hole' | 'thorns';
export type Action = 'jump' | 'roll' | 'none';

export const TRAP_TYPES: readonly TrapType[] = ['fire', 'hole', 'thorns'];

export const GRID_SIZE = 11;
export const LIVES_PER_DAY = 3;

/** Movement speeds in cells per second. */
export const WALK_SPEED = 2.2;
export const RUN_SPEED = 4.0;

/** The action must be performed within this many cells before the trap cell's near edge. */
export const ACTION_WINDOW = 0.8;

/** Minimum / maximum traps in a generated daily maze (always even so disguises split 50/50). */
export const MIN_TRAPS = 8;
export const MAX_TRAPS = 10;

/**
 * Bubbles are readable from this many cells away: beyond the 6+ cell straight approach every trap gets,
 * so the claim is up as soon as the trap comes into view and can be weighed while running.
 */
export const BUBBLE_RANGE = 8;

export const correctAction = (t: TrapType): Exclude<Action, 'none'> =>
  t === 'thorns' ? 'roll' : 'jump';

export const survives = (t: TrapType, a: Action): boolean =>
  a === correctAction(t);

/** A disguise is meaningful only if it flips the required action. */
export const isMeaningfulDisguise = (
  real: TrapType,
  looks: TrapType
): boolean => correctAction(real) !== correctAction(looks);

export const TRAP_LABEL: Record<TrapType, string> = {
  fire: 'Fire',
  hole: 'Hole',
  thorns: 'Thorns',
};

export const TRAP_EMOJI: Record<TrapType, string> = {
  fire: '🔥',
  hole: '⚫',
  thorns: '🌿',
};

/** The mascot's name, shown in UI copy. */
export const MASCOT_NAME = 'Pebble';
