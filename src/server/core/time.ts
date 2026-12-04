// UTC day helpers. Daily mazes roll over at UTC midnight.

const MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

const pad = (n: number): string => String(n).padStart(2, '0');

/** YYYY-MM-DD in UTC. */
export const utcDay = (ms: number): string => {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
};

export const isDayString = (s: string): boolean =>
  /^\d{4}-\d{2}-\d{2}$/.test(s) && utcDay(Date.parse(`${s}T00:00:00Z`)) === s;

export const previousDay = (day: string): string =>
  utcDay(Date.parse(`${day}T00:00:00Z`) - 86_400_000);

/** "Dec 9" */
export const dayLabel = (day: string): string => {
  const ms = Date.parse(`${day}T00:00:00Z`);
  const d = new Date(ms);
  return `${MONTHS[d.getUTCMonth()] ?? '???'} ${d.getUTCDate()}`;
};

/** 161234 -> "2:41" */
export const formatMs = (ms: number): string => {
  const total = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(total / 60)}:${pad(total % 60)}`;
};
