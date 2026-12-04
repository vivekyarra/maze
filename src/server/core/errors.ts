// Errors that routes translate into ApiError JSON with the right HTTP status.

export type ErrorStatus = 400 | 401 | 403 | 404 | 409 | 429 | 500;

export class GameError extends Error {
  readonly status: ErrorStatus;

  constructor(status: ErrorStatus, message: string) {
    super(message);
    this.name = 'GameError';
    this.status = status;
  }
}

export const fail = (status: ErrorStatus, message: string): never => {
  throw new GameError(status, message);
};
