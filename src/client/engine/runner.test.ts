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

  describe('a slow verdict never stops him at the trap centre', () => {
    /** Run the corridor at full speed, jump the trap, answer `delayMs` after he enters it. */
    const cross = (delayMs: number, survived: boolean) => {
      const { grid, traps, exit } = corridor();
      const log: string[] = [];
      let now = 0;
      let enteredAt = -1;
      const r = createRunner(grid, traps, exit, events(log, { enterTrap: () => (enteredAt = now) }));
      r.reset({ x: 0, y: 4 }, 0);
      r.setMode('run');
      let answered = false;
      let minSpeed = Infinity;
      let waited = 0;
      for (let i = 0; i < 300 && !log.some((l) => l.startsWith('die') || l === 'escape'); i++) {
        now = (i / 60) * 1000;
        r.doAction('jump');
        if (enteredAt >= 0 && !answered && now - enteredAt >= delayMs) {
          r.resolveTrap(7, { survived, trueType: 'fire' });
          answered = true;
        }
        r.update(1 / 60);
        if (enteredAt >= 0 && !answered) minSpeed = Math.min(minSpeed, r.speed());
        if (r.waiting()) waited++;
      }
      return { r, log, minSpeed, waited };
    };

    it('a verdict a little late: he keeps full speed', () => {
      const { log, minSpeed, waited } = cross(150, true);
      assert.ok(log.includes('survive 7'), log.join(', '));
      assert.ok(minSpeed > 3.5, `slowed to ${minSpeed}`);
      assert.equal(waited, 0);
    });

    it('a verdict quite late: he eases off but never stops', () => {
      const { log, minSpeed, waited } = cross(300, true);
      assert.ok(log.includes('survive 7'), log.join(', '));
      assert.ok(minSpeed > 0.5, `slowed to ${minSpeed}`);
      assert.equal(waited, 0);
    });

    it('a very late verdict: he waits past the centre, then carries on', () => {
      const { log, waited } = cross(1000, true);
      assert.ok(waited > 0);
      assert.ok(log.includes('survive 7') && log.includes('escape'), log.join(', '));
    });

    it('a death that lands past the centre plays on the trap itself', () => {
      const { r, log } = cross(300, false);
      assert.ok(log.includes('die 7'), log.join(', '));
      assert.ok(Math.abs(r.visual().y - 2) < 1e-6, `died at y=${r.visual().y}`);
      assert.ok(r.takeSnap().y < 0, 'the renderer eases him back onto the trap');
    });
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
  it('a turn-back hands the renderer the momentum to carry: no jump in place, twice the speed in velocity', () => {
    const { grid, traps, exit } = corridor();
    const r = createRunner(grid, traps, exit, events([]));
    r.reset({ x: 0, y: 4 }, 0);
    r.setMode('walk');
    run(r, 0.45);
    r.takeSnap();
    const spd = r.speed();
    assert.ok(spd > 2, 'walking');
    r.turnBack(); // north (0, -1) -> south (0, 1)
    const snap = r.takeSnap();
    assert.ok(Math.abs(snap.x) < 1e-9 && Math.abs(snap.y) < 1e-9, 'no jump in position');
    assert.ok(Math.abs(snap.vx) < 1e-9, 'nothing sideways');
    assert.ok(Math.abs(snap.vy - -2 * spd) < 1e-9, `old velocity minus new = ${-2 * spd}, got ${snap.vy}`);
    // consumed: the next call is empty
    const again = r.takeSnap();
    assert.deepEqual({ ...again }, { x: 0, y: 0, vx: 0, vy: 0 });
  });

  /** A plus: corridors from the centre (2,2) of a 5x5 out to all four edges. */
  const plus = () => {
    const size = 5;
    const open = new Array<number>(size * size).fill(0);
    const link = (x: number, y: number, d: 0 | 1 | 2 | 3): void => {
      const DX = [0, 1, 0, -1][d] ?? 0;
      const DY = [-1, 0, 1, 0][d] ?? 0;
      open[y * size + x] = (open[y * size + x] ?? 0) | (1 << d);
      open[(y + DY) * size + x + DX] = (open[(y + DY) * size + x + DX] ?? 0) | (1 << ((d + 2) % 4));
    };
    for (let k = 0; k < 2; k++) {
      link(2, 4 - k, 0);
      link(2, 2 - k, 0);
      link(k, 2, 1);
      link(2 + k, 2, 1);
    }
    return { size, open, grid: createGrid(size, open) };
  };

  it('a late swipe just past the centre pivots at once and hands over the overshoot and the momentum', () => {
    const { grid } = plus();
    let turned = '';
    const r = createRunner(grid, [], { x: 9, y: 9 }, { ...events([]), turned: (k) => (turned = k) });
    r.reset({ x: 2, y: 4 }, 0);
    r.setMode('run');
    // run north to just past the centre of the crossing (2,2)
    for (let i = 0; i < 600 && !(r.cell().y === 2 && r.visual().y < 2 - 0.05); i++) r.update(1 / 120);
    r.takeSnap();
    const at = { ...r.visual() };
    const spd = r.speed();
    r.swipeTurn('left');
    assert.equal(turned, 'pivot');
    assert.equal(r.dir(), 3, 'heading west at once');
    const after = { ...r.visual() };
    const snap = r.takeSnap();
    // logic + snap = where he was drawn: the renderer eases the difference away
    assert.ok(Math.abs(after.x + snap.x - at.x) < 1e-9 && Math.abs(after.y + snap.y - at.y) < 1e-9);
    assert.ok(Math.abs(snap.y - (at.y - 2)) < 1e-9 && snap.y < 0, 'the overshoot north of the centre');
    // old velocity (0, -spd) minus new velocity (-spd, 0)
    assert.ok(Math.abs(snap.vx - spd) < 1e-9 && Math.abs(snap.vy - -spd) < 1e-9);
  });

  it('standing turns hand over no momentum', () => {
    const { grid } = plus();
    const r = createRunner(grid, [], { x: 9, y: 9 }, events([]));
    r.reset({ x: 2, y: 2 }, 0);
    r.swipeTurn('right');
    r.turnBack();
    const snap = r.takeSnap();
    assert.equal(snap.vx, 0);
    assert.equal(snap.vy, 0);
  });

  it('the recorded path stays a chain of adjacent open cells through arcs, late pivots and turn-backs', () => {
    const { grid } = plus();
    const r = createRunner(grid, [], { x: 9, y: 9 }, events([]));
    r.reset({ x: 2, y: 4 }, 0);
    r.setMode('run');
    // a deterministic mix of every kind of turn, fired at awkward moments
    let seed = 12345;
    const rnd = (): number => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
    let reach = 0;
    for (let i = 0; i < 6000; i++) {
      const k = rnd();
      if (k < 0.02) r.swipeTurn('left');
      else if (k < 0.04) r.swipeTurn('right');
      else if (k < 0.05) r.turnBack();
      else if (k < 0.052) r.setMode(rnd() < 0.5 ? 'walk' : 'run');
      r.update(1 / 60);
      const s = r.takeSnap();
      reach = Math.max(reach, Math.hypot(s.x, s.y));
    }
    assert.ok(reach <= 0.72, `no snap further than the cell he is in (${reach})`);
    const path = r.path();
    assert.ok(path.length > 20, `moved about (${path.length} cells)`);
    for (let i = 1; i < path.length; i++) {
      const a = path[i - 1];
      const b = path[i];
      assert.ok(a && b);
      const d = b.y < a.y ? 0 : b.x > a.x ? 1 : b.y > a.y ? 2 : 3;
      assert.equal(Math.abs(a.x - b.x) + Math.abs(a.y - b.y), 1, `step ${i} is to a neighbour`);
      assert.ok(grid.open(a.x, a.y, d), `step ${i} goes through an opening`);
    }
  });
});
