// Eased offsets for turns. The runner's logic turns at once (the path it records must stay exact);
// what is drawn is the logic plus an offset that carries on from where (and how fast) the picture
// was, and settles to nothing. Pure maths (no three.js) so it can be tested.

/** A value on its way to 0, and how fast it is changing (units/s). */
export type Ease = { x: number; v: number };

/**
 * Advance a critically damped spring towards 0 by dt seconds (rate w, 1/s). Exact for any dt (a
 * long frame can never make it overshoot or blow up), starts with the speed it was given (no kick)
 * and is within 5 % of rest after 4.74 / w seconds.
 */
export const settle = (s: Ease, w: number, dt: number): void => {
  if (dt <= 0) return;
  const e = Math.exp(-w * dt);
  const b = s.v + w * s.x;
  s.x = (s.x + b * dt) * e;
  s.v = (b - w * (s.x / e)) * e;
  if (Math.abs(s.x) < 1e-6 && Math.abs(s.v) < 1e-5) {
    s.x = 0;
    s.v = 0;
  }
};

/** Seconds a spring of rate w takes to come within 5 % of rest (from a standing start). */
export const settleTime = (w: number): number => 4.744 / w;

/**
 * Speed limiter for a swing: the step `want` (radians this frame) is cut to at most `max` rad/s,
 * and may only speed up by `acc` rad/s² from the speed it had (`vel`, rad/s). Slowing down is never
 * limited, so it cannot overshoot. Returns the step to take.
 */
export const limitSwing = (want: number, vel: number, max: number, acc: number, dt: number): number => {
  if (dt <= 0) return want;
  let w = want / dt;
  // (speed already going its way counts; speed the other way does not)
  const have = Math.sign(w) === Math.sign(vel) ? Math.abs(vel) : 0;
  const cap = Math.min(max, have + acc * dt);
  if (w > cap) w = cap;
  else if (w < -cap) w = -cap;
  return w * dt;
};
