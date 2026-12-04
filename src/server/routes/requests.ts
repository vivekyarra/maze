// Request-body parsing for /api/*. Everything from the network is `unknown` until validated here.
import type {
  FinishRequest,
  GhostCommentRequest,
  TrapRequest,
} from '../../shared/api';
import { fail } from '../core/errors';
import { isAction, isRecord, isTrapType, parseCell } from '../core/parse';
import type { Cell } from '../../shared/maze/types';

export const parseTrapRequest = (body: unknown): TrapRequest => {
  if (!isRecord(body)) return fail(400, 'Expected a JSON object');
  const { trapId, action } = body;
  if (typeof trapId !== 'number' || !Number.isInteger(trapId))
    return fail(400, 'trapId must be an integer');
  if (!isAction(action))
    return fail(400, "action must be 'jump', 'roll' or 'none'");
  return { trapId, action };
};

export const parseFinishRequest = (body: unknown): FinishRequest => {
  if (!isRecord(body) || !Array.isArray(body['path']))
    return fail(400, 'path must be an array of cells');
  if (body['path'].length > 5000) return fail(400, 'path is too long');
  const path: Cell[] = [];
  for (const raw of body['path']) {
    const cell = parseCell(raw);
    if (cell === null) return fail(400, 'path cells must be {x, y} integers');
    path.push(cell);
  }
  return { path };
};

export const parseGhostCommentRequest = (
  body: unknown
): GhostCommentRequest => {
  if (!isRecord(body)) return fail(400, 'Expected a JSON object');
  const { trapId, claim } = body;
  if (typeof trapId !== 'number' || !Number.isInteger(trapId))
    return fail(400, 'trapId must be an integer');
  if (!isTrapType(claim))
    return fail(400, "claim must be 'fire', 'hole' or 'thorns'");
  return { trapId, claim };
};
