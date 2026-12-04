// In-memory Store for unit tests and local dev. Mirrors the Redis semantics the game relies on.
import type {
  Store,
  StoreSetOptions,
  StoreZRangeOptions,
  ZMember,
} from './store';

type Entry =
  | { kind: 'string'; value: string }
  | { kind: 'hash'; value: Map<string, string> }
  | { kind: 'zset'; value: Map<string, number> };

const cmp = (a: ZMember, b: ZMember): number =>
  a.score - b.score || (a.member < b.member ? -1 : a.member > b.member ? 1 : 0);

const parseBound = (v: number | string, fallback: number): number => {
  if (typeof v === 'number') return v;
  if (v === '-inf') return -Infinity;
  if (v === '+inf' || v === 'inf') return Infinity;
  const n = Number(v);
  return Number.isNaN(n) ? fallback : n;
};

/** Serialisable copy of the whole store (used by the browser demo to persist in localStorage). */
export type MemorySnapshot = {
  v: 1;
  entries: Array<
    | { k: string; t: 'string'; v: string; e?: number }
    | { k: string; t: 'hash'; v: Array<[string, string]>; e?: number }
    | { k: string; t: 'zset'; v: Array<[string, number]>; e?: number }
  >;
};

export type MemoryStore = Store & {
  clear(): void;
  keys(): string[];
  snapshot(): MemorySnapshot;
  restore(snap: MemorySnapshot): void;
};

export const createMemoryStore = (
  clock: () => number = Date.now
): MemoryStore => {
  const data = new Map<string, Entry>();
  const expiresAt = new Map<string, number>();

  const live = (key: string): Entry | undefined => {
    const exp = expiresAt.get(key);
    if (exp !== undefined && exp <= clock()) {
      data.delete(key);
      expiresAt.delete(key);
      return undefined;
    }
    return data.get(key);
  };

  const wrongType = (key: string): Error =>
    new Error(`WRONGTYPE for key ${key}`);

  const getString = (key: string): string | undefined => {
    const e = live(key);
    if (e === undefined) return undefined;
    if (e.kind !== 'string') throw wrongType(key);
    return e.value;
  };

  const getHash = (
    key: string,
    create: boolean
  ): Map<string, string> | undefined => {
    const e = live(key);
    if (e === undefined) {
      if (!create) return undefined;
      const value = new Map<string, string>();
      data.set(key, { kind: 'hash', value });
      return value;
    }
    if (e.kind !== 'hash') throw wrongType(key);
    return e.value;
  };

  const getZ = (
    key: string,
    create: boolean
  ): Map<string, number> | undefined => {
    const e = live(key);
    if (e === undefined) {
      if (!create) return undefined;
      const value = new Map<string, number>();
      data.set(key, { kind: 'zset', value });
      return value;
    }
    if (e.kind !== 'zset') throw wrongType(key);
    return e.value;
  };

  const sorted = (key: string): ZMember[] => {
    const z = getZ(key, false);
    if (z === undefined) return [];
    return [...z.entries()]
      .map(([member, score]) => ({ member, score }))
      .sort(cmp);
  };

  const incr = (raw: string | undefined, by: number): number => {
    const cur = raw === undefined ? 0 : Number(raw);
    if (!Number.isFinite(cur)) throw new Error('ERR value is not an integer');
    return cur + by;
  };

  return {
    clear: () => {
      data.clear();
      expiresAt.clear();
    },
    keys: () => [...data.keys()].filter((k) => live(k) !== undefined),
    snapshot: () => {
      const entries: MemorySnapshot['entries'] = [];
      for (const k of [...data.keys()]) {
        const entry = live(k);
        if (entry === undefined) continue;
        const exp = expiresAt.get(k);
        const e = exp === undefined ? {} : { e: exp };
        if (entry.kind === 'string')
          entries.push({ k, t: 'string', v: entry.value, ...e });
        else if (entry.kind === 'hash')
          entries.push({ k, t: 'hash', v: [...entry.value], ...e });
        else entries.push({ k, t: 'zset', v: [...entry.value], ...e });
      }
      return { v: 1, entries };
    },
    restore: (snap) => {
      data.clear();
      expiresAt.clear();
      for (const item of snap.entries) {
        if (item.t === 'string')
          data.set(item.k, { kind: 'string', value: item.v });
        else if (item.t === 'hash')
          data.set(item.k, { kind: 'hash', value: new Map(item.v) });
        else data.set(item.k, { kind: 'zset', value: new Map(item.v) });
        if (item.e !== undefined) expiresAt.set(item.k, item.e);
      }
    },

    get: async (key) => getString(key),
    mGet: async (keys) =>
      keys.map((k) => {
        const e = live(k);
        return e?.kind === 'string' ? e.value : null;
      }),
    set: async (key: string, value: string, options?: StoreSetOptions) => {
      const exists = live(key) !== undefined;
      if (options?.nx === true && exists) return '';
      if (options?.xx === true && !exists) return '';
      data.set(key, { kind: 'string', value });
      expiresAt.delete(key);
      if (options?.expiration) expiresAt.set(key, options.expiration.getTime());
      return 'OK';
    },
    del: async (...keys) => {
      for (const k of keys) {
        data.delete(k);
        expiresAt.delete(k);
      }
    },
    incrBy: async (key, value) => {
      const next = incr(getString(key), value);
      const e = live(key);
      data.set(key, { kind: 'string', value: String(next) });
      if (e === undefined) expiresAt.delete(key);
      return next;
    },
    expire: async (key, seconds) => {
      if (live(key) !== undefined) expiresAt.set(key, clock() + seconds * 1000);
    },

    hGet: async (key, field) => getHash(key, false)?.get(field),
    hMGet: async (key, fields) => {
      const h = getHash(key, false);
      return fields.map((f) => h?.get(f) ?? null);
    },
    hGetAll: async (key) =>
      Object.fromEntries(getHash(key, false)?.entries() ?? []),
    hSet: async (key, fieldValues) => {
      const h = getHash(key, true);
      if (h === undefined) return 0;
      let added = 0;
      for (const [f, v] of Object.entries(fieldValues)) {
        if (!h.has(f)) added++;
        h.set(f, v);
      }
      return added;
    },
    hSetNX: async (key, field, value) => {
      const h = getHash(key, true);
      if (h === undefined || h.has(field)) return 0;
      h.set(field, value);
      return 1;
    },
    hIncrBy: async (key, field, value) => {
      const h = getHash(key, true);
      if (h === undefined) return 0;
      const next = incr(h.get(field), value);
      h.set(field, String(next));
      return next;
    },

    hDel: async (key, fields) => {
      const h = getHash(key, false);
      if (h === undefined) return 0;
      let n = 0;
      for (const f of fields) if (h.delete(f)) n++;
      return n;
    },

    zAdd: async (key, ...members) => {
      const z = getZ(key, true);
      if (z === undefined) return 0;
      let added = 0;
      for (const m of members) {
        if (!z.has(m.member)) added++;
        z.set(m.member, m.score);
      }
      return added;
    },
    zRange: async (key, start, stop, options?: StoreZRangeOptions) => {
      let items = sorted(key);
      const by = options?.by ?? 'rank';
      const reverse = options?.reverse === true;
      if (by === 'rank') {
        if (reverse) items = items.reverse();
        const n = items.length;
        let s = Number(start);
        let e = Number(stop);
        if (s < 0) s = Math.max(0, n + s);
        if (e < 0) e = n + e;
        return items.slice(s, e + 1);
      }
      if (by === 'score') {
        // With REV, redis takes (max, min).
        const lo = parseBound(reverse ? stop : start, -Infinity);
        const hi = parseBound(reverse ? start : stop, Infinity);
        let hit = items.filter((m) => m.score >= lo && m.score <= hi);
        if (reverse) hit = hit.reverse();
        const off = options?.limit?.offset ?? 0;
        const count = options?.limit?.count ?? hit.length;
        return hit.slice(off, off + count);
      }
      throw new Error('MemoryStore: lex ranges are not supported');
    },
    zScore: async (key, member) => getZ(key, false)?.get(member),
    zRank: async (key, member) => {
      const i = sorted(key).findIndex((m) => m.member === member);
      return i === -1 ? undefined : i;
    },
    zIncrBy: async (key, member, value) => {
      const z = getZ(key, true);
      if (z === undefined) return 0;
      const next = (z.get(member) ?? 0) + value;
      z.set(member, next);
      return next;
    },
    zCard: async (key) => getZ(key, false)?.size ?? 0,
    zRem: async (key, members) => {
      const z = getZ(key, false);
      if (z === undefined) return 0;
      let n = 0;
      for (const m of members) if (z.delete(m)) n++;
      return n;
    },
  };
};
