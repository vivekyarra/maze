// The eased offsets that turn an instant logic turn into one smooth motion on screen.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { limitSwing, settle, settleTime, type Ease } from './ease';

const DEG = Math.PI / 180;

const play = (s: Ease, w: number, seconds: number, dt: number): { maxStep: number; overshoot: number } => {
  let maxStep = 0;
  let overshoot = 0;
  const sign = Math.sign(s.x) || 1;
  for (let t = 0; t < seconds - 1e-9; t += dt) {
    const x0 = s.x;
    settle(s, w, dt);
    maxStep = Math.max(maxStep, Math.abs(s.x - x0));
    overshoot = Math.max(overshoot, -s.x * sign);
  }
  return { maxStep, overshoot };
};

describe('settle (eased turn offset)', () => {
  it('a quarter turn on the spot eases in, never snaps, and is done in 150 to 220 ms', () => {
    const w = 26;
    const s: Ease = { x: Math.PI / 2, v: 0 };
    settle(s, w, 1 / 60);
    // the first frame is a small step (an exponential chase would take its biggest step here)
    assert.ok(Math.PI / 2 - s.x < 8 * DEG, `first step ${((Math.PI / 2 - s.x) / DEG).toFixed(1)} deg`);
    const r = play({ x: Math.PI / 2, v: 0 }, w, 1, 1 / 60);
    assert.ok(r.maxStep < 30 * DEG, 'never 30 degrees in a frame');
    assert.equal(r.overshoot, 0);
    assert.ok(settleTime(w) > 0.15 && settleTime(w) < 0.22, `settles in ${settleTime(w)}`);
    const s3: Ease = { x: 1, v: 0 };
    play(s3, w, settleTime(w), 1 / 240);
    assert.ok(Math.abs(s3.x - 0.05) < 0.01, `about 5 % left after settleTime: ${s3.x}`);
  });

  it('a turn-round is one spin of 250 to 350 ms with no step over 30 degrees a frame', () => {
    const w = 16;
    assert.ok(settleTime(w) > 0.25 && settleTime(w) < 0.35);
    assert.ok(play({ x: Math.PI, v: 0 }, w, 1, 1 / 60).maxStep < 30 * DEG);
    // a slow phone (30 fps): bigger steps, still no overshoot
    const slow = play({ x: Math.PI, v: 0 }, w, 1, 1 / 30);
    assert.ok(slow.maxStep < 60 * DEG);
    assert.equal(slow.overshoot, 0);
  });

  it('is exact for any frame time: one long frame equals many short ones, and never blows up', () => {
    const a: Ease = { x: 0.3, v: -4 };
    const b: Ease = { x: 0.3, v: -4 };
    settle(a, 12, 0.05);
    for (let i = 0; i < 50; i++) settle(b, 12, 0.001);
    assert.ok(Math.abs(a.x - b.x) < 1e-9 && Math.abs(a.v - b.v) < 1e-7, `${a.x} vs ${b.x}`);
    const c: Ease = { x: 1, v: 100 };
    settle(c, 30, 5);
    assert.equal(c.x, 0);
    assert.equal(c.v, 0);
  });

  it('carries the speed it is given (momentum through a turn) and then comes to rest', () => {
    // turned right round at 4 cells/s: the drawn Pebble is still moving the old way at first
    const s: Ease = { x: 0, v: 8 };
    settle(s, 12, 1 / 600);
    assert.ok(s.v > 7.5 && s.x > 0 && s.x < 0.02, 'velocity continuous at the start');
    let peak = 0;
    for (let i = 0; i < 6000; i++) {
      settle(s, 12, 1 / 600);
      peak = Math.max(peak, s.x);
    }
    // the most he lags his logic position: v / (w e)
    assert.ok(Math.abs(peak - 8 / (12 * Math.E)) < 1e-3, `peak lag ${peak}`);
    assert.equal(s.x, 0);
  });
});

describe('limitSwing (camera swing limiter)', () => {
  const dt = 1 / 60;
  it('lets a slow swing through untouched', () => {
    assert.equal(limitSwing(0.05, 3, 12.6, 250, dt), 0.05);
  });
  it('caps the speed and eases in from rest', () => {
    // from rest: at most acc * dt of speed in the first frame
    assert.ok(Math.abs(limitSwing(1, 0, 12.6, 250, dt) - 250 * dt * dt) < 1e-12);
    // at speed: never more than max
    assert.ok(Math.abs(limitSwing(1, 12.6, 12.6, 250, dt) - 12.6 * dt) < 1e-12);
    assert.ok(Math.abs(limitSwing(-1, -12.6, 12.6, 250, dt) + 12.6 * dt) < 1e-12);
  });
  it('never limits slowing down, and a change of side starts from rest', () => {
    assert.equal(limitSwing(0.001, 12, 12.6, 250, dt), 0.001);
    assert.ok(Math.abs(limitSwing(-1, 12, 12.6, 250, dt) + 250 * dt * dt) < 1e-12);
  });
  it('a full turn-round sweep: smooth start, never a whip, done within 0.6 s', () => {
    let yaw = 0;
    let vel = 0;
    let maxStep = 0;
    let maxGain = 0;
    let t = 0;
    while (Math.PI - yaw > 5 * DEG && t < 2) {
      const want = (Math.PI - yaw) * (1 - Math.exp(-8 * dt));
      const step = limitSwing(want, vel, 12.6, 250, dt);
      maxGain = Math.max(maxGain, step / dt - vel);
      vel = step / dt;
      yaw += step;
      maxStep = Math.max(maxStep, step);
      t += dt;
    }
    assert.ok(maxStep <= 12.6 * dt + 1e-9, 'never over 12 degrees a frame');
    assert.ok(maxGain <= 250 * dt + 1e-9, 'speed builds up over a few frames');
    assert.ok(t < 0.6, `swing took ${t.toFixed(2)} s`);
  });
});
