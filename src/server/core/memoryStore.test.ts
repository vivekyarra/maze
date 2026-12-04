import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createMemoryStore } from './memoryStore';

describe('MemoryStore', () => {
  it('supports nx/expiration, counters and hashes', async () => {
    let t = 1000;
    const s = createMemoryStore(() => t);
    assert.equal(await s.set('k', 'a', { nx: true }), 'OK');
    assert.equal(await s.set('k', 'b', { nx: true }), '');
    assert.equal(await s.get('k'), 'a');
    await s.set('e', 'x', { expiration: new Date(t + 5000) });
    t += 4999;
    assert.equal(await s.get('e'), 'x');
    t += 2;
    assert.equal(await s.get('e'), undefined);
    assert.equal(await s.incrBy('n', 2), 2);
    assert.equal(await s.incrBy('n', -3), -1);
    await s.expire('n', 1);
    t += 1500;
    assert.equal(await s.get('n'), undefined);
    assert.equal(await s.hSetNX('h', 'f', '1'), 1);
    assert.equal(await s.hSetNX('h', 'f', '2'), 0);
    assert.equal(await s.hIncrBy('h', 'c', 3), 3);
    assert.deepEqual(await s.hGetAll('h'), { f: '1', c: '3' });
    assert.equal(await s.hDel('h', ['f']), 1);
  });

  it('orders zsets by score then member and supports rank/score ranges', async () => {
    const s = createMemoryStore();
    await s.zAdd(
      'z',
      { member: 'b', score: 2 },
      { member: 'a', score: 2 },
      { member: 'c', score: 1 }
    );
    assert.deepEqual(
      (await s.zRange('z', 0, -1, { by: 'rank' })).map((m) => m.member),
      ['c', 'a', 'b']
    );
    assert.deepEqual(
      (await s.zRange('z', 0, 0, { by: 'rank', reverse: true })).map(
        (m) => m.member
      ),
      ['b']
    );
    assert.deepEqual(
      (
        await s.zRange('z', 0, 100, {
          by: 'score',
          limit: { offset: 1, count: 1 },
        })
      ).map((m) => m.member),
      ['a']
    );
    assert.equal(await s.zRank('z', 'b'), 2);
    assert.equal(await s.zScore('z', 'a'), 2);
    assert.equal(await s.zIncrBy('z', 'c', 5), 6);
    assert.equal(await s.zCard('z'), 3);
    assert.equal(await s.zRem('z', ['a', 'zz']), 1);
  });
});

describe('MemoryStore snapshot', () => {
  it('round-trips strings, hashes, zsets and expiry', async () => {
    let now = 1000;
    const a = createMemoryStore(() => now);
    await a.set('s', 'x', { expiration: new Date(5000) });
    await a.hSet('h', { f: '1' });
    await a.zAdd('z', { member: 'm', score: 2 });
    const b = createMemoryStore(() => now);
    b.restore(JSON.parse(JSON.stringify(a.snapshot())));
    assert.equal(await b.get('s'), 'x');
    assert.equal(await b.hGet('h', 'f'), '1');
    assert.equal(await b.zScore('z', 'm'), 2);
    now = 6000;
    assert.equal(await b.get('s'), undefined);
  });
});
