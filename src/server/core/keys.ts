// Redis key builders (single place so the data model in docs/SPEC.md 14.4 stays greppable).

export const K = {
  secret: 'secret:seed',
  maze: (mazeId: string) => `maze:${mazeId}`,
  mazeDay: (day: string) => `maze:day:${day}`,
  postDay: (day: string) => `post:day:${day}`,
  postOfMaze: (mazeId: string) => `post:maze:${mazeId}`,
  mazeOfPost: (postId: string) => `postmaze:${postId}`,
  lockPost: (key: string) => `lock:post:${key}`,
  sticky: (mazeId: string) => `sticky:${mazeId}`,
  stickyText: (mazeId: string) => `sticky:text:${mazeId}`,
  stickyLast: (mazeId: string) => `sticky:last:${mazeId}`,

  lives: (mazeId: string, uid: string) => `lives:${mazeId}:${uid}`,
  attempt: (attemptId: string) => `attempt:${attemptId}`,
  attemptLock: (attemptId: string) => `attempt:lock:${attemptId}`,
  attemptRefund: (attemptId: string) => `attempt:refund:${attemptId}`,
  active: (mazeId: string, uid: string) => `active:${mazeId}:${uid}`,
  /** Refunded lives on a maze (capped: start + abort must not become a free bubble shuffle). */
  refunds: (mazeId: string, uid: string) => `refunds:${mazeId}:${uid}`,
  /** Bubbles of the last refunded attempt: the next start serves exactly these again. */
  reserve: (mazeId: string, uid: string) => `reserve:${mazeId}:${uid}`,

  commentSeq: (mazeId: string) => `seq:comment:${mazeId}`,
  comment: (mazeId: string, commentId: string) =>
    `comment:${mazeId}:${commentId}`,
  /** Bubble queue for a trap: member = commentId (zero-padded => creation order), score = views. */
  cviews: (mazeId: string, trapId: number) => `cviews:${mazeId}:${trapId}`,
  ghostDone: (mazeId: string, uid: string) => `ghost:done:${mazeId}:${uid}`,
  /** Per maze: field = ghost uid, value = the one trap id they whispered on (one whisper per ghost). */
  ghostOnce: (mazeId: string) => `ghost:once:${mazeId}`,
  /** Set while/after a player was served true trap types (blocks life refunds). */
  ghostMark: (mazeId: string, uid: string) => `ghost:mark:${mazeId}:${uid}`,

  saved: (mazeId: string) => `saved:${mazeId}`,
  conned: (mazeId: string) => `conned:${mazeId}`,
  lb: (mazeId: string) => `lb:${mazeId}`,
  stats: (mazeId: string) => `stats:${mazeId}`,
  played: (mazeId: string) => `played:${mazeId}`,
  escaped: (mazeId: string) => `escaped:${mazeId}`,
  user: (uid: string) => `user:${uid}`,
  subscribed: (uid: string) => `sub:${uid}`,
  result: (mazeId: string, uid: string) => `result:${mazeId}:${uid}`,
  share: (mazeId: string, uid: string) => `share:${mazeId}:${uid}`,
  shareCount: (mazeId: string, uid: string) => `sharecount:${mazeId}:${uid}`,
} as const;
