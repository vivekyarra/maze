// Type guards / parsers for JSON coming out of redis or request bodies. No casts.
import type { Action, TrapType } from '../../shared/rules';
import type { Cell, Dir, MazeFull, Trap } from '../../shared/maze/types';
import type { TrapVerdict } from '../../shared/api';

export const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

export const parseJson = (raw: string | undefined): unknown => {
  if (raw === undefined || raw === '') return undefined;
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed;
  } catch {
    return undefined;
  }
};

export const isTrapType = (v: unknown): v is TrapType =>
  v === 'fire' || v === 'hole' || v === 'thorns';
export const isAction = (v: unknown): v is Action =>
  v === 'jump' || v === 'roll' || v === 'none';
const isDir = (v: unknown): v is Dir =>
  v === 0 || v === 1 || v === 2 || v === 3;
const isInt = (v: unknown): v is number =>
  typeof v === 'number' && Number.isInteger(v);
const isNum = (v: unknown): v is number =>
  typeof v === 'number' && Number.isFinite(v);

export const parseCell = (v: unknown): Cell | null =>
  isRecord(v) && isInt(v['x']) && isInt(v['y'])
    ? { x: v['x'], y: v['y'] }
    : null;

const parseTrap = (v: unknown): Trap | null => {
  if (!isRecord(v)) return null;
  const { id, x, y, looks, real } = v;
  if (
    !isInt(id) ||
    !isInt(x) ||
    !isInt(y) ||
    !isTrapType(looks) ||
    !isTrapType(real)
  )
    return null;
  return { id, x, y, looks, real };
};

/**
 * Stored mazes may be any size the generator supports (the daily GRID_SIZE today, 11x11 for mazes stored
 * before the grid grew), never anything else.
 */
const MIN_MAZE_SIZE = 5;
const MAX_MAZE_SIZE = 31;

export const parseMazeFull = (v: unknown): MazeFull | null => {
  if (!isRecord(v)) return null;
  const {
    id,
    name,
    size,
    open,
    startDir,
    entranceDir,
    exitDir,
    theme,
    day,
    createdAt,
  } = v;
  const start = parseCell(v['start']);
  const exit = parseCell(v['exit']);
  if (
    typeof id !== 'string' ||
    typeof name !== 'string' ||
    !isInt(size) ||
    size < MIN_MAZE_SIZE ||
    size > MAX_MAZE_SIZE ||
    !Array.isArray(open)
  )
    return null;
  if (start === null || exit === null) return null;
  const inside = (c: Cell): boolean =>
    c.x >= 0 && c.y >= 0 && c.x < size && c.y < size;
  if (!inside(start) || !inside(exit)) return null;
  if (
    !isDir(startDir) ||
    !isDir(entranceDir) ||
    !isDir(exitDir) ||
    theme !== 'concrete-garden'
  )
    return null;
  if (!isNum(createdAt) || !Array.isArray(v['traps'])) return null;
  const cells: number[] = [];
  for (const o of open) {
    if (!isInt(o)) return null;
    cells.push(o);
  }
  if (cells.length !== size * size) return null;
  const traps: Trap[] = [];
  for (const t of v['traps']) {
    const trap = parseTrap(t);
    if (trap === null || !inside(trap)) return null;
    traps.push(trap);
  }
  const maze: MazeFull = {
    id,
    name,
    size,
    open: cells,
    start,
    startDir,
    entranceDir,
    exit,
    exitDir,
    traps,
    theme,
    createdAt,
  };
  return typeof day === 'string' ? { ...maze, day } : maze;
};

export type AssignedBubble = {
  trapId: number;
  /** comment id; "house:<trapId>" for the house spirit */
  commentId: string;
  /** uid of the ghost who wrote it; null for the house spirit */
  ghostUid: string | null;
  username: string;
  claim: TrapType;
  isHouse: boolean;
};

export type AttemptMeta = {
  id: string;
  mazeId: string;
  uid: string;
  name: string;
  startedAt: number;
  bubbles: AssignedBubble[];
};

const parseBubble = (v: unknown): AssignedBubble | null => {
  if (!isRecord(v)) return null;
  const { trapId, commentId, ghostUid, username, claim, isHouse } = v;
  if (
    !isInt(trapId) ||
    typeof commentId !== 'string' ||
    typeof username !== 'string'
  )
    return null;
  if (!isTrapType(claim) || typeof isHouse !== 'boolean') return null;
  if (ghostUid !== null && typeof ghostUid !== 'string') return null;
  return { trapId, commentId, ghostUid, username, claim, isHouse };
};

/** A stored list of assigned bubbles (null if anything in it is malformed). */
export const parseBubbles = (v: unknown): AssignedBubble[] | null => {
  if (!Array.isArray(v)) return null;
  const out: AssignedBubble[] = [];
  for (const b of v) {
    const parsed = parseBubble(b);
    if (parsed === null) return null;
    out.push(parsed);
  }
  return out;
};

export const parseAttemptMeta = (v: unknown): AttemptMeta | null => {
  if (!isRecord(v)) return null;
  const { id, mazeId, uid, name, startedAt, bubbles } = v;
  if (
    typeof id !== 'string' ||
    typeof mazeId !== 'string' ||
    typeof uid !== 'string'
  )
    return null;
  if (typeof name !== 'string' || !isNum(startedAt) || !Array.isArray(bubbles))
    return null;
  const out: AssignedBubble[] = [];
  for (const b of bubbles) {
    const parsed = parseBubble(b);
    if (parsed === null) return null;
    out.push(parsed);
  }
  return { id, mazeId, uid, name, startedAt, bubbles: out };
};

export type StoredComment = {
  id: string;
  uid: string;
  name: string;
  mazeId: string;
  trapId: number;
  claim: TrapType;
  isTrue: boolean;
  createdAt: number;
};

export const parseComment = (v: unknown): StoredComment | null => {
  if (!isRecord(v)) return null;
  const { id, uid, name, mazeId, trapId, claim, isTrue, createdAt } = v;
  if (
    typeof id !== 'string' ||
    typeof uid !== 'string' ||
    typeof name !== 'string'
  )
    return null;
  if (typeof mazeId !== 'string' || !isInt(trapId) || !isTrapType(claim))
    return null;
  if (typeof isTrue !== 'boolean' || !isNum(createdAt)) return null;
  return { id, uid, name, mazeId, trapId, claim, isTrue, createdAt };
};

export const parseVerdict = (v: unknown): TrapVerdict | null => {
  if (!isRecord(v)) return null;
  const { trapId, username, isHouse, claim, honest, outcome } = v;
  if (
    !isInt(trapId) ||
    typeof username !== 'string' ||
    typeof isHouse !== 'boolean'
  )
    return null;
  if (!isTrapType(claim) || typeof honest !== 'boolean') return null;
  if (outcome !== 'saved' && outcome !== 'conned' && outcome !== 'neutral')
    return null;
  return { trapId, username, isHouse, claim, honest, outcome };
};

/** First encounter of a trap within an attempt. `at` = epoch ms (orders the "who you trusted" list). */
export type TrapRecord = {
  survived: boolean;
  verdict: TrapVerdict | null;
  at: number;
};

export const parseTrapRecord = (v: unknown): TrapRecord | null => {
  if (!isRecord(v) || typeof v['survived'] !== 'boolean' || !isNum(v['at']))
    return null;
  const raw = v['verdict'];
  if (raw === null)
    return { survived: v['survived'], verdict: null, at: v['at'] };
  const verdict = parseVerdict(raw);
  return verdict === null
    ? null
    : { survived: v['survived'], verdict, at: v['at'] };
};

/** Reddit usernames we are willing to put in a comment (an u/ mention pings that user). */
export const USERNAME_RE = /^[A-Za-z0-9_-]{1,32}$/;

/** The trap that ended a death run and the real player who whispered over it (if any). */
export type StoredDeath = {
  /** what the trap really was */
  real: TrapType;
  /** the whisperer over that trap: a real Reddit username, never the house spirit */
  ghost: { name: string; claim: TrapType; honest: boolean } | null;
};

export type StoredResult = {
  /** latest completed (escaped) attempt summary, used to build the share text */
  escapedMs: number | null;
  livesUsedAtFinish: number;
  conned: string[];
  saved: string[];
  /** Set when the stored result is a death (escapedMs null). Optional: results stored before it existed lack it. */
  death?: StoredDeath;
};

const parseStoredDeath = (v: unknown): StoredDeath | undefined => {
  if (!isRecord(v) || !isTrapType(v['real'])) return undefined;
  const g = v['ghost'];
  const ghost =
    isRecord(g) &&
    typeof g['name'] === 'string' &&
    USERNAME_RE.test(g['name']) &&
    isTrapType(g['claim']) &&
    typeof g['honest'] === 'boolean'
      ? { name: g['name'], claim: g['claim'], honest: g['honest'] }
      : null;
  return { real: v['real'], ghost };
};

export const parseStoredResult = (v: unknown): StoredResult | null => {
  if (!isRecord(v)) return null;
  const { escapedMs, livesUsedAtFinish, conned, saved } = v;
  if (escapedMs !== null && !isNum(escapedMs)) return null;
  if (
    !isNum(livesUsedAtFinish) ||
    !Array.isArray(conned) ||
    !Array.isArray(saved)
  )
    return null;
  const c = conned.filter((x): x is string => typeof x === 'string');
  const s = saved.filter((x): x is string => typeof x === 'string');
  const result: StoredResult = {
    escapedMs,
    livesUsedAtFinish,
    conned: c,
    saved: s,
  };
  const death = escapedMs === null ? parseStoredDeath(v['death']) : undefined;
  return death === undefined ? result : { ...result, death };
};

/** Reads a finite number out of a redis string (hash fields / counters). */
export const toInt = (raw: string | undefined): number => {
  if (raw === undefined) return 0;
  const n = Number(raw);
  return Number.isFinite(n) ? Math.trunc(n) : 0;
};
