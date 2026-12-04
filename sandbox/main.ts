// Engine sandbox: builds today's-style maze, fakes the server, exposes test buttons.
import { createEngine, engineDebug } from '../src/client/engine/index';
import type { MoveMode } from '../src/client/engine/contract';
import { generateMaze } from '../src/shared/maze/generate';
import { toRunnerMaze, type Trap } from '../src/shared/maze/types';
import { survives, type TrapType } from '../src/shared/rules';
import type { Bubble } from '../src/shared/api';

const params = new URLSearchParams(location.search);
const seed = params.get('seed') ?? 'sandbox-2026-12-09';
const full = generateMaze(seed);
const maze = toRunnerMaze(full);
if (params.has('clean')) document.body.classList.add('clean');
// ?truth=fake -> 50/50 fake truth; default uses the generated real type
const fakeTruth = params.get('truth') === 'fake';

const stage = document.getElementById('stage');
const info = document.getElementById('info');
const hud = document.getElementById('hud');
const mapHost = document.getElementById('map');
if (!stage || !info || !hud || !mapHost) throw new Error('sandbox dom');

const log: string[] = [];
const note = (s: string): void => {
  log.push(s);
  if (log.length > 6) log.shift();
};

const NAMES = ['meera_k', 'rahul', 'pixel_moth', 'quietfox', 'dune_runner', 'OldSalt42', 'tiny_tank', 'lumen'];
const TYPES: TrapType[] = ['fire', 'hole', 'thorns'];
const bubbles: Bubble[] = full.traps.map((t, i) => {
  const house = i % 4 === 3;
  const honest = i % 2 === 0;
  const claim: TrapType = honest ? t.real : (TYPES.find((x) => x !== t.real && (t.real === 'thorns' ? x !== 'thorns' : x === 'thorns')) ?? 'fire');
  return { trapId: t.id, commentId: house ? `house:${t.id}` : `c${t.id}`, username: NAMES[i % NAMES.length] ?? 'someone', claim, isHouse: house };
});

let mode: MoveMode = 'stop';
performance.mark('sb-create');
const engine = createEngine(stage, {
  resolveTrap: (trapId, action) =>
    new Promise((res) => {
      const t = full.traps.find((x) => x.id === trapId);
      const real: TrapType = fakeTruth ? (Math.random() < 0.5 ? 'thorns' : 'fire') : (t?.real ?? 'fire');
      const survived = survives(real, action);
      note(`trap ${trapId} ${action} -> ${survived ? 'survived' : 'died'} (${real})`);
      setTimeout(() => {
        res({ survived, trueType: real });
        const b = bubbles.find((x) => x.trapId === trapId);
        if (b) {
          const honest = b.claim === real;
          engine.showVerdict({
            trapId,
            username: b.username,
            isHouse: b.isHouse,
            claim: b.claim,
            honest,
            outcome: honest && survived ? 'saved' : !honest && !survived ? 'conned' : 'neutral',
          });
        }
      }, 200);
    }),
  onDeathDone: (id, tt) => note(`death done ${id} ${tt}`),
  onEscape: (path) => note(`ESCAPE path=${path.length}`),
  onEscapeCelebrationDone: () => note('celebration done'),
  onMoveModeChange: (m, holding) => {
    mode = m;
    note(`mode ${m}${holding ? ' (hold)' : ''}`);
  },
  onHint: (h) => note(`hint ${h}`),
  onFirstMove: () => note('first move'),
  onSfx: (s) => {
    if (s !== 'step') note(`sfx ${s}`);
  },
  onPauseRequest: () => note('pause request'),
});
performance.mark('sb-load');
engine.load(maze);
performance.mark('sb-loaded');
void engine.whenReady?.().then(() => performance.mark('sb-ready'));
if (!params.has('ready')) engine.startRun(bubbles);
mapHost.appendChild(engine.getMiniMap());
// like the real UI: the minimap is only shown in ghost mode
const showMap = (on: boolean): void => {
  mapHost.style.display = on || params.has('map') ? '' : 'none';
};
showMap(false);
const dbg = engineDebug.get(engine);

let ghostIdx = 0;
const traps: Trap[] = full.traps;
const buttons: [string, () => void][] = [
  ['Walk', () => engine.setMoveMode(mode === 'walk' ? 'stop' : 'walk')],
  ['Run', () => engine.setMoveMode(mode === 'run' ? 'stop' : 'run')],
  ['◀', () => dbg?.turn('left')],
  ['▶', () => dbg?.turn('right')],
  ['Jump', () => dbg?.act('jump')],
  ['Roll', () => dbg?.act('roll')],
  ['Restart', () => engine.startRun(bubbles)],
  ['Ghost', () => {
    engine.enterGhostMode(traps);
    showMap(true);
    ghostIdx = 0;
    const first = traps[0];
    if (first) void engine.ghostFocusTrap(first.id);
  }],
  ['Next', () => {
    ghostIdx = (ghostIdx + 1) % traps.length;
    const t = traps[ghostIdx];
    if (t) void engine.ghostFocusTrap(t.id);
  }],
  ['Overview', () => void engine.ghostOverview()],
  ['Unghost', () => {
    engine.exitGhostMode();
    showMap(false);
  }],
];
for (const [label, fn] of buttons) {
  const b = document.createElement('button');
  b.textContent = label;
  b.addEventListener('click', fn);
  hud.appendChild(b);
}

setInterval(() => {
  const s = dbg?.state();
  if (!s) return;
  info.textContent = `fps ${s.fps.toFixed(0)} pr ${s.pixelRatio}\ncell ${s.cell.x},${s.cell.y} dir ${s.dir} v ${s.speed.toFixed(2)} ${s.mode}\n${log.join('\n')}`;
}, 200);

// handle for automated checks
Object.assign(window, { sb: { engine, dbg, full, maze, bubbles, log } });
