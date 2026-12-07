// Runner movement edge cases found in the end-to-end QA pass.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { Action } from '../../shared/rules';
import { createGrid } from './grid';
import { createRunner, type RunnerEvents } from './runner';

/** A 1-wide corridor going north: (0,4) start .. (0,0) exit, trap 7 at (0,2) that looks like fire. */
const corridor = () => {
  const size = 5;
  const open = new Array<number>(size * size).fill(0);
  for (let y = 0; y < size; y++) open[y * size] = (y > 0 ? 1 << 0 : 0) | (y < size - 1 ? 1 << 2 : 0);
  return { grid: createGrid(size, open), traps: [{ id: 7, x: 0, y: 2, looks: 'fire' as const }], exit: { x: 0, y: 0 } };
};

const events = (log: string[], hooks: Partial<RunnerEvents> = {}): RunnerEvents => ({
  firstMove: () => log.push('firstMove'),
  turned: () => undefined,
  bump: () => log.push('bump'),
  nope: () => undefined,
  action: () => undefined,
  queued: () => undefined,
  enterCell: () => undefined,
  enterTrap: (id, a) => {
    log.push(`enterTrap ${id} ${a}`);
    hooks.enterTrap?.(id, a);
  },
  die: (id) => log.push(`die ${id}`),
  survive: (id) => log.push(`survive ${id}`),
  escape: () => log.push('escape'),
  escapeArrived: () => undefined,
  freeze: () => log.push('freeze'),
  modeChange: () => undefined,
});

const run = (r: { update: (dt: number) => void }, seconds: number): void => {
  for (let t = 0; t < seconds; t += 1 / 60) r.update(1 / 60);
};

describe('runner', () => {
  it('a hold released inside a trap cell still carries Pebble to the verdict (no soft-lock)', () => {
    const { grid, traps, exit } = corridor();
    const log: string[] = [];
    let entered: { id: number; a: Action } | null = null;
    const r = createRunner(grid, traps, exit, events(log, { enterTrap: (id, a) => (entered = { id, a }) }));
    r.reset({ x: 0, y: 4 }, 0);
    r.setHold(true, false);
    for (let i = 0; i < 600 && entered === null; i++) r.update(1 / 60);
    assert.deepEqual(entered, { id: 7, a: 'none' });
    // the server says "dead" at once and the UI disables input, which ends the hold
    r.resolveTrap(7, { survived: false, trueType: 'fire' });
    r.setHold(false, false);
    run(r, 2);
    assert.ok(log.includes('die 7'), log.join(', '));
    assert.equal(r.isDead(), true);
  });

  it('the same holds when the verdict arrives late (after the finger lifted)', () => {
    const { grid, traps, exit } = corridor();
    const log: string[] = [];
    let entered = false;
    const r = createRunner(grid, traps, exit, events(log, { enterTrap: () => (entered = true) }));
    r.reset({ x: 0, y: 4 }, 0);
    r.setHold(true, false);
    for (let i = 0; i < 600 && !entered; i++) r.update(1 / 60);
    r.setHold(false, false);
    run(r, 0.5);
    r.resolveTrap(7, { survived: true, trueType: 'fire' });
    run(r, 1);
    assert.ok(log.includes('survive 7'), log.join(', '));
    // once across, letting go stops him again
    assert.ok(r.speed() < 0.01);
  });

  it('stands still when nothing is held and no trap is being crossed', () => {
    const { grid, traps, exit } = corridor();
    const r = createRunner(grid, traps, exit, events([]));
    r.reset({ x: 0, y: 4 }, 0);
    run(r, 1);
    assert.equal(r.speed(), 0);
    assert.deepEqual(r.cell(), { x: 0, y: 4 });
  });

  it('turns back anywhere mid-corridor and walks back the way it came', () => {
    const { grid, traps, exit } = corridor();
    const log: string[] = [];
    let turned = '';
    const r = createRunner(grid, traps, exit, { ...events(log), turned: (k) => (turned = k) });
    r.reset({ x: 0, y: 4 }, 0);
    r.setMode('walk');
    run(r, 0.45); // part-way into the corridor, nowhere near a dead end
    const before = r.visual();
    const y0 = before.y;
    r.turnBack();
    assert.equal(turned, 'reverse');
    assert.equal(r.dir(), 2);
    const snap = r.takeSnap();
    assert.ok(Math.abs(snap.x) < 1e-9 && Math.abs(snap.y) < 1e-9, 'no jump in position');
    run(r, 0.3);
    assert.ok(r.visual().y > y0, 'moving back south');
    assert.ok(!log.some((l) => l.startsWith('enterTrap')));
  });

  it('refuses to turn back while crossing a trap', () => {
    const { grid, traps, exit } = corridor();
    let entered = false;
    let turned = '';
    const r = createRunner(grid, traps, exit, { ...events([], { enterTrap: () => (entered = true) }), turned: (k) => (turned = k) });
    r.reset({ x: 0, y: 4 }, 0);
    r.setHold(true, false);
    for (let i = 0; i < 600 && !entered; i++) r.update(1 / 60);
    r.turnBack();
    assert.equal(turned, '');
    assert.equal(r.dir(), 0);
  });

  it('a turn-back stroke folds in the left/right the same stroke already made', () => {
    // a T: the corridor north from (1,2) meets an east-west corridor at (1,1)
    const size = 3;
    const open = new Array<number>(size * size).fill(0);
    const link = (x: number, y: number, d: 0 | 1 | 2 | 3): void => {
      const DX = [0, 1, 0, -1][d] ?? 0;
      const DY = [-1, 0, 1, 0][d] ?? 0;
      open[y * size + x] = (open[y * size + x] ?? 0) | (1 << d);
      open[(y + DY) * size + x + DX] = (open[(y + DY) * size + x + DX] ?? 0) | (1 << ((d + 2) % 4));
    };
    link(1, 2, 0);
    link(1, 1, 1);
    link(1, 1, 3);
    const r = createRunner(createGrid(size, open), [], { x: 2, y: 0 }, events([]));
    r.reset({ x: 1, y: 1 }, 0); // standing at the junction, facing north (a wall)
    r.swipeTurn('left'); // standing: pivots west at once
    assert.equal(r.dir(), 3);
    r.turnBack(0); // the same stroke went long: face opposite of north
    assert.equal(r.dir(), 2);
    r.setMode('walk');
    run(r, 0.6);
    assert.ok(r.visual().y > 1, 'walks back south');
  });
});
