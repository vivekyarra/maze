import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { isTurnBackStroke } from './touch';

describe('turn-back stroke (U-turn)', () => {
  it('a normal or long straight swipe is just a turn', () => {
    assert.equal(isTurnBackStroke(60, 60), false);
    assert.equal(isTurnBackStroke(300, 300), false);
  });
  it('a U-shaped stroke (out, then back) turns round', () => {
    assert.equal(isTurnBackStroke(10, 80), true);
    assert.equal(isTurnBackStroke(-20, 120), true);
  });
  it('a small wobble back or a short hook is not', () => {
    assert.equal(isTurnBackStroke(60, 80), false);
    assert.equal(isTurnBackStroke(-30, 40), false);
  });
});
