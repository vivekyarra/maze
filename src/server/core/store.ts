// The slice of Devvit's RedisClient that the game logic depends on. Signatures are identical to
// `redis` from '@devvit/web/server', so it can be passed straight in. NOTE: Devvit redis has no lists;
// queues are zsets (score = sequence).

export type ZMember = { member: string; score: number };

export type StoreSetOptions = { nx?: boolean; xx?: boolean; expiration?: Date };

export type StoreZRangeOptions = {
  by: 'rank' | 'score' | 'lex';
  reverse?: boolean;
  limit?: { offset: number; count: number };
};

export type Store = {
  get(key: string): Promise<string | undefined>;
  /** One round trip for many keys; null for missing keys. */
  mGet(keys: string[]): Promise<(string | null)[]>;
  set(key: string, value: string, options?: StoreSetOptions): Promise<string>;
  del(...keys: string[]): Promise<void>;
  incrBy(key: string, value: number): Promise<number>;
  expire(key: string, seconds: number): Promise<void>;
  hGet(key: string, field: string): Promise<string | undefined>;
  hGetAll(key: string): Promise<Record<string, string>>;
  hMGet(key: string, fields: string[]): Promise<(string | null)[]>;
  hSet(key: string, fieldValues: { [field: string]: string }): Promise<number>;
  hSetNX(key: string, field: string, value: string): Promise<number>;
  hIncrBy(key: string, field: string, value: number): Promise<number>;
  hDel(key: string, fields: string[]): Promise<number>;
  zAdd(key: string, ...members: ZMember[]): Promise<number>;
  zRange(
    key: string,
    start: number | string,
    stop: number | string,
    options?: StoreZRangeOptions
  ): Promise<ZMember[]>;
  zScore(key: string, member: string): Promise<number | undefined>;
  zRank(key: string, member: string): Promise<number | undefined>;
  zIncrBy(key: string, member: string, value: number): Promise<number>;
  zCard(key: string): Promise<number>;
  zRem(key: string, members: string[]): Promise<number>;
};
