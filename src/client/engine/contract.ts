// Contract between the 3D engine (src/client/three, src/client/input, src/client/engine)
// and the UI/orchestration layer (src/client/game.ts, src/client/ui, src/client/audio, src/client/net).
import type { Action, TrapType } from '../../shared/rules';
import type { Cell, RunnerMaze, Trap } from '../../shared/maze/types';
import type { Bubble, TrapVerdict } from '../../shared/api';

export type MoveMode = 'stop' | 'walk' | 'run';

/** Sound cue names the engine emits; the audio module synthesizes them. */
export type Sfx =
  | 'step'
  | 'jump'
  | 'roll'
  | 'bump'
  | 'turn'
  | 'nope'
  | 'death-fire'
  | 'death-hole'
  | 'death-thorns'
  | 'bubble'
  | 'escape'
  | 'ghost'
  | 'reveal';

export type HintKind = 'move' | 'turn' | 'trap' | null;

export type EngineCallbacks = {
  /**
   * Called the moment the mascot crosses into a trap cell. The engine keeps
   * moving into the cell (holding the jump/roll pose if the promise is slow)
   * and plays survival or death once it resolves. Rejecting = network failure
   * (engine freezes; UI handles it).
   */
  resolveTrap: (trapId: number, action: Action) => Promise<{ survived: boolean; trueType: TrapType }>;
  /**
   * Optional head start: fired when a jump/roll locks onto the trap ahead (about a cell before it).
   * The action can no longer change, so the UI may send the request now and hand its answer to the
   * resolveTrap call that follows, so the verdict is usually back before he reaches the centre and he
   * never stops there waiting. No visible side effects here; those stay in resolveTrap.
   */
  prefetchTrap?: (trapId: number, action: Action) => void;
  /** Fired after the ~1.5 s death moment (slow-mo, morph to true form) has played. */
  onDeathDone: (trapId: number, trueType: TrapType) => void;
  /** Mascot reached the exit cell. path = every cell visited in order, start..exit (consecutive, adjacent). */
  onEscape: (path: Cell[]) => void;
  /**
   * Fired after the ~2.5 s escape celebration (run through the glowing arch, camera swings to
   * Pebble's front, happy dance + jump, confetti/sparkle burst) has played. UI shows the result card then.
   * onEscape fires first (immediately) so the finish request runs during the celebration.
   */
  onEscapeCelebrationDone: () => void;
  /** Engine-side move-mode changes (keyboard, hold-to-walk ending, wall stop) so HUD buttons stay in sync. */
  onMoveModeChange: (mode: MoveMode, holding: boolean) => void;
  /** Contextual one-line hint to show (null hides). Engine decides when, UI renders it. */
  onHint: (hint: HintKind) => void;
  /** First movement of the attempt (UI starts the visual timer). */
  onFirstMove: () => void;
  onSfx: (sfx: Sfx, intensity?: number) => void;
  /** Footstep cadence etc. can be derived; pause key pressed (Esc). */
  onPauseRequest: () => void;
};

export type Engine = {
  /** Build the 3D maze. Call once per maze. */
  load: (maze: RunnerMaze) => void;
  /**
   * Resolves once the loaded maze has been drawn for the first time (shaders are compiled off the
   * main thread where the browser allows it). Optional: engines without it are ready after `load`.
   */
  whenReady?: () => Promise<void>;
  /** Reset the mascot to the entrance and show these bubbles over the traps. */
  startRun: (bubbles: Bubble[]) => void;
  /** Flip a trap's bubble to its 😇/😈 verdict (after resolveTrap). */
  showVerdict: (verdict: TrapVerdict) => void;
  setMoveMode: (mode: MoveMode) => void;
  getMoveMode: () => MoveMode;
  setPaused: (paused: boolean) => void;
  /** Disable all player input (result card open etc). */
  setInputEnabled: (enabled: boolean) => void;
  setReducedMotion: (reduced: boolean) => void;

  /** Ghost mode: pale-blue tint, translucent mascot, x-ray true types on all traps. */
  enterGhostMode: (traps: Trap[]) => void;
  /** Smoothly glide the ghost camera to stand in front of this trap (resolves when arrived). */
  ghostFocusTrap: (trapId: number) => Promise<void>;
  /** Ghost overview: camera shows the whole maze from above (end of ghost flow). */
  ghostOverview: () => Promise<void>;
  exitGhostMode: () => void;
  /**
   * Out of lives: the waiting Pebble (ready-screen hero shot) turns into his translucent ghost.
   * Optional: engines without it keep the live mascot.
   */
  setSpirit?: (on: boolean) => void;
  /** CSS pixels at the top of the view hidden under the HUD bar: speech bubbles never rise into it. */
  setTopInset?: (px: number) => void;

  /** Mini-map data for ghost mode HUD (top-left). Returns a canvas the UI can place. */
  getMiniMap: () => HTMLCanvasElement;

  resize: () => void;
  dispose: () => void;
};

export type CreateEngine = (container: HTMLElement, callbacks: EngineCallbacks) => Engine;
