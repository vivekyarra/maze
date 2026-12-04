// Pebble — our mascot: one round sunny-yellow ball (the head IS the body) with a cute face,
// two arms with little round hands and two legs with rounded feet. Original design, static SVG.

export type Mood = 'idle' | 'happy' | 'wave' | 'cheer' | 'dazed' | 'ghost';

const INK = '#1E1B18';

type Pal = { body: string; shade: string; limb: string; foot: string; stroke: string; eye: string };
const SUNNY: Pal = { body: '#FFD23F', shade: '#F2B01E', limb: '#FFD23F', foot: '#F58A1F', stroke: INK, eye: '#3A2416' };
const GHOST: Pal = { body: '#CFE9FB', shade: '#A9D8F5', limb: '#CFE9FB', foot: '#A9D8F5', stroke: '#2D5674', eye: '#2D5674' };

const glossy = (x: number, p: Pal): string =>
  `<ellipse cx="${x}" cy="44" rx="6" ry="7.400" fill="${p.eye}"/><circle cx="${x + 2}" cy="41" r="2.300" fill="#fff"/><circle cx="${x - 2}" cy="47" r="1.100" fill="#fff"/>`;

const eyes = (mood: Mood, p: Pal): string => {
  if (mood === 'cheer')
    return `<path d="M30 46q6-9 12 0M58 46q6-9 12 0" fill="none" stroke="${p.eye}" stroke-width="3.800" stroke-linecap="round"/>`;
  if (mood === 'dazed')
    return [36, 64]
      .map(
        (x) =>
          `<circle cx="${x}" cy="44" r="7" fill="#fff" stroke="${p.eye}" stroke-width="2"/><path d="M${x} 44m-4 0a4 4 0 1 1 4 4 2.200 2.200 0 1 1 0-4.400" fill="none" stroke="${p.eye}" stroke-width="2" stroke-linecap="round"/>`
      )
      .join('');
  return glossy(36, p) + glossy(64, p);
};

const mouth = (mood: Mood, p: Pal): string => {
  if (mood === 'cheer' || mood === 'wave' || mood === 'happy')
    return `<path d="M43 55h14q-1 9-7 9t-7-9z" fill="${p.eye}" stroke="${p.eye}" stroke-width="2" stroke-linejoin="round"/><path d="M46.500 60.500q3.500-2.500 7 0-1 3-3.500 3t-3.500-3z" fill="#F07A8A"/>`;
  if (mood === 'dazed')
    return `<path d="M42 59q2.700-3 5.400 0t5.400 0 5.400 0" fill="none" stroke="${p.eye}" stroke-width="2.800" stroke-linecap="round"/>`;
  if (mood === 'ghost') return `<ellipse cx="50" cy="58" rx="3.400" ry="4.200" fill="${p.eye}"/>`;
  return `<path d="M44 55.500q6 6 12 0" fill="none" stroke="${p.eye}" stroke-width="3" stroke-linecap="round"/>`;
};

/** An arm with a little round hand, hinged at the shoulder (22,54); drawn hanging down, then rotated. */
const arm = (side: -1 | 1, pose: 'down' | 'up' | 'wave' | 'limp', p: Pal): string => {
  const sx = side === -1 ? '' : 'translate(100 0) scale(-1 1)';
  const rot = pose === 'up' ? 138 : pose === 'wave' ? 118 : pose === 'limp' ? 6 : 28;
  const cls = pose === 'wave' ? ' class="pb-wave"' : '';
  return (
    `<g transform="${sx}"><g${cls} transform="rotate(${rot} 22 54)">` +
    `<path d="M22 54v21" stroke="${p.stroke}" stroke-width="11.500" stroke-linecap="round"/><path d="M22 54v21" stroke="${p.limb}" stroke-width="5.500" stroke-linecap="round"/>` +
    `<circle cx="22" cy="78" r="6.200" fill="${p.limb}" stroke="${p.stroke}" stroke-width="3"/></g></g>`
  );
};

const leg = (x: number, out: number, p: Pal): string =>
  `<path d="M${x} 76v18" stroke="${p.stroke}" stroke-width="10.500" stroke-linecap="round"/><path d="M${x} 76v18" stroke="${p.shade}" stroke-width="4.800" stroke-linecap="round"/>` +
  `<ellipse cx="${x + out}" cy="98.500" rx="10" ry="6" fill="${p.foot}" stroke="${p.stroke}" stroke-width="3"/>`;

export const pebbleSvg = (mood: Mood = 'idle', cls = 'pebble'): string => {
  const ghost = mood === 'ghost';
  const p = ghost ? GHOST : SUNNY;
  const st = `stroke="${p.stroke}" stroke-width="3.600" stroke-linejoin="round" stroke-linecap="round"`;
  const lPose = mood === 'cheer' ? 'up' : mood === 'dazed' ? 'limp' : 'down';
  const rPose = mood === 'cheer' ? 'up' : mood === 'wave' || ghost ? 'wave' : mood === 'dazed' ? 'limp' : 'down';
  const legs = ghost ? '' : leg(39, -3, p) + leg(61, 3, p);
  const body = ghost
    ? `<path d="M50 12c21 0 36 15 36 35 0 12-5 20-12 26-4 4-5 10-1 17-10 1-17-3-20-9-22 1-39-13-39-34 0-20 15-35 36-35z" fill="${p.body}" ${st} opacity=".92"/>`
    : `<ellipse cx="50" cy="47" rx="36" ry="35" fill="${p.body}" ${st}/>`;
  const under = ghost ? '' : `<path d="M19 60c5 13 17 20 31 20s26-7 31-20c-2 14-14 22-31 22S21 74 19 60z" fill="${p.shade}" opacity=".55"/>`;
  const shine = `<path d="M24 34q5-13 18-17" fill="none" stroke="#fff" stroke-width="4" stroke-linecap="round" opacity=".8"/>`;
  const cheeks = ghost
    ? ''
    : `<ellipse cx="26" cy="55" rx="5.500" ry="3.600" fill="#FF9C8F" opacity=".9"/><ellipse cx="74" cy="55" rx="5.500" ry="3.600" fill="#FF9C8F" opacity=".9"/>`;
  const soot =
    mood === 'dazed'
      ? `<path d="M22 32q7-11 18-14-3 7-1 12-8-1-17 2z" fill="#4a423a" opacity=".5"/><circle cx="70" cy="26" r="4.500" fill="#4a423a" opacity=".42"/><circle cx="30" cy="72" r="3.200" fill="#4a423a" opacity=".32"/>` +
        `<path d="M43 8q4-5 0-9M56 9q5-4 2-9" stroke="#8a8580" stroke-width="2.600" fill="none" stroke-linecap="round" opacity=".85"/>`
      : '';
  return `<svg class="${cls}" viewBox="-4 -2 108 112" aria-hidden="true" focusable="false">
${arm(-1, lPose, p)}${arm(1, rPose, p)}${legs}${body}${under}${shine}${cheeks}<g class="pb-eyes">${eyes(mood, p)}</g>${mouth(mood, p)}${soot}</svg>`;
};
