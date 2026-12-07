// Core game constants and the trap/action truth table. Shared by client + server.

export type TrapType = 'fire' | 'hole' | 'thorns';
export type Action = 'jump' | 'roll' | 'none';

export const TRAP_TYPES: readonly TrapType[] = ['fire', 'hole', 'thorns'];

/**
 * Cells per side of the daily maze. 17 (not 15): every trap needs a 12-cell straight approach plus the
 * trap cell and a straight cell after it (14 steps in one line), and a 17-cell row is 16 steps, so lanes
 * have 2 cells of slack for varied trap positions, connectors and decoy branches; on 15 every trap lane
 * would have to run exactly wall to wall.
 */
export const GRID_SIZE = 17;
export const LIVES_PER_DAY = 3;

/** Movement speeds in cells per second. */
export const WALK_SPEED = 2.2;
export const RUN_SPEED = 4.0;

/** The action must be performed within this many cells before the trap cell's near edge. */
export const ACTION_WINDOW = 0.8;

/** Minimum / maximum traps in a generated daily maze. */
export const MIN_TRAPS = 8;
export const MAX_TRAPS = 10;

/** Disguised traps per daily maze (about 10%): one, always on the route, after the teaching traps. */
export const DISGUISED_TRAPS = 1;

/**
 * The first traps on the route teach the game: always honest, the first looks like fire (jump), the
 * second like thorns (roll), and the house spirit tells the truth on them.
 */
export const TEACHING_TRAPS = 3;

/**
 * Bubbles are readable from this many cells away: the whole 12+ cell straight approach every trap gets
 * (3 s at a run), so the claim is up as soon as the trap comes into view and can be weighed while running.
 */
export const BUBBLE_RANGE = 12;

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
