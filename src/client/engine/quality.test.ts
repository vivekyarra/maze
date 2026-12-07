// The adaptive quality governor against simulated devices: steps down quickly enough, comes back up
// once, never see-saws, and survives stalls.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createGovernor, initialTier, pixelRatioFor, tierAt, TOP_TIER, TIERS, type Governor } from './quality';

/** Feed `seconds` of frames whose duration comes from `cost(tier, scale)`. Returns change times. */
const simulate = (g: Governor, seconds: number, cost: (tier: number, scale: number) => number): number[] => {
  const changes: number[] = [];
  for (let t = 0; t < seconds; ) {
    const dt = cost(g.tier(), g.scale());
    t += dt;
    if (g.frame(dt)) changes.push(t);
  }
  return changes;
};

/** A device whose frame time scales with pixels and tier cost (ms at tier/scale 1). */
const device =
  (msPerTier: readonly number[]) =>
  (tier: number, scale: number): number =>
    ((msPerTier[tier] ?? 16) * (0.35 + 0.65 * scale * scale)) / 1000;

describe('quality governor', () => {
  it('a fast device stays on its tier and never climbs past the top', () => {
    const g = createGovernor(TOP_TIER);
    simulate(g, 120, () => 1 / 60);
    assert.equal(g.tier(), TOP_TIER);
    assert.equal(g.scale(), 1);
  });

  it('a hopeless device (10 fps everywhere) reaches the bottom tier within 30 s', () => {
    const g = createGovernor(TOP_TIER);
    const changes = simulate(g, 30, () => 0.1);
    assert.equal(g.tier(), 0);
    assert.ok(changes.length >= TOP_TIER, `changes: ${changes.join(', ')}`);
  });

  it('a mid device settles on the first tier that holds 50+ fps and stays there', () => {
    // high 40 fps, medium 52 fps, low 70 fps, minimal 90 fps (at full scale)
    const g = createGovernor(TOP_TIER);
    const cost = device([11, 14, 19, 25]);
    simulate(g, 90, cost);
    const settled = { tier: g.tier(), scale: g.scale() };
    const later = simulate(g, 120, cost);
    assert.deepEqual({ tier: g.tier(), scale: g.scale() }, settled, `kept changing at ${later.join(', ')}`);
    assert.ok(cost(g.tier(), g.scale()) <= 1 / 45, `still over budget: ${JSON.stringify(settled)}`);
  });

  it('steps back up once after a long comfortable stretch, and never again if that was a mistake', () => {
    let fast = true;
    const g = createGovernor(1);
    simulate(g, 30, () => 1 / 60);
    assert.equal(g.tier(), 2, 'one step up after ~20 s of comfort');
    fast = false;
    simulate(g, 10, () => (fast ? 1 / 60 : 1 / 40));
    assert.equal(g.tier() < 2 || g.scale() < 1, true, 'the step up was undone');
    const after = { tier: g.tier(), scale: g.scale() };
    simulate(g, 120, () => 1 / 60);
    assert.deepEqual({ tier: g.tier(), scale: g.scale() }, after, 'no see-saw: never tries again');
  });

  it('isolated stalls (GC, uploads) do not cost quality; a run of them drops a whole tier', () => {
    const g = createGovernor(TOP_TIER);
    let n = 0;
    simulate(g, 60, () => (++n % 90 === 0 ? 0.4 : 1 / 60));
    assert.equal(g.tier(), TOP_TIER);
    assert.equal(g.scale(), 1);
    const stalled = simulate(g, 3, () => 0.4);
    assert.equal(stalled.length > 0, true);
    assert.equal(g.tier(), TOP_TIER - 1);
  });

  it('a pinned tier never moves', () => {
    const g = createGovernor(TOP_TIER);
    g.lock(1);
    simulate(g, 30, () => 0.2);
    assert.equal(g.tier(), 1);
    g.lock(null);
    assert.equal(g.locked(), false);
  });
});

describe('quality tiers', () => {
  it('starts low on weak phones and high on desktops', () => {
    const phone = { devicePixelRatio: 3, screenMin: 390, screenMax: 844, cores: 6, memoryGb: 4, coarsePointer: true };
    assert.equal(initialTier(phone), 1);
    assert.equal(initialTier({ ...phone, cores: 2 }), 0);
    const desk = { devicePixelRatio: 1, screenMin: 1080, screenMax: 1920, cores: 16, memoryGb: 16, coarsePointer: false };
    assert.equal(initialTier(desk), TOP_TIER);
  });

  it('keeps every drawing buffer inside the tier budget and the 0.5..2 ratio range', () => {
    for (const t of TIERS) {
      for (const [w, h, dpr] of [
        [390, 844, 3],
        [1920, 1080, 1],
        [2560, 1440, 2],
        [320, 480, 1],
      ] as const) {
        const pr = pixelRatioFor(t, dpr, w, h);
        assert.ok(pr >= 0.5 && pr <= 2, `${t.name} ${w}x${h}@${dpr}: ${pr}`);
        if (pr > 0.5) assert.ok(w * h * pr * pr <= t.pixelBudget * 1.06, `${t.name} ${w}x${h}@${dpr}: ${pr}`);
      }
    }
    assert.equal(tierAt(99).name, 'high');
    assert.equal(tierAt(-3).name, 'minimal');
  });
});

describe('sight per tier', () => {
  it('every tier keeps a trap 12 cells (36 units) ahead out of the solid haze; slower tiers see less far', () => {
    // the camera sits about 5 units behind Pebble: the trap is 41 units from the lens
    const TRAP = 41;
    for (let i = 0; i <= TOP_TIER; i++) {
      const t = tierAt(i);
      const haze = (TRAP - t.fogNear) / (t.fogFar - t.fogNear);
      assert.ok(haze < 0.55, `${t.name}: a trap 12 cells ahead is ${Math.round(haze * 100)}% hazed`);
      assert.ok(t.grassFar <= t.fogFar && t.shadowSpan > 9, t.name);
      if (i > 0) {
        const lower = tierAt(i - 1);
        assert.ok(lower.fogNear < t.fogNear && lower.fogFar < t.fogFar && lower.grassFar < t.grassFar && lower.shadowSpan <= t.shadowSpan, t.name);
      }
    }
    assert.equal(TIERS.length, TOP_TIER + 1);
  });
});
