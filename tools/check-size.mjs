// Enforces bundle budgets (gzip): splash < 30 KB, game < 300 KB — well inside the spec's 60 KB / 1.5 MB.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import path from 'node:path';

const dir = path.resolve('dist/client');
if (!existsSync(dir)) {
  console.error('dist/client missing — run npm run build first');
  process.exit(1);
}
const gz = (f) => gzipSync(readFileSync(path.join(dir, f))).length;
const files = readdirSync(dir).filter((f) => statSync(path.join(dir, f)).isFile() && !f.endsWith('.map'));

// Resolve each html entry's local js/css graph (vite emits flat [name].js chunks).
const graph = (entry) => {
  const seen = new Set();
  const visit = (f) => {
    if (seen.has(f) || !existsSync(path.join(dir, f))) return;
    seen.add(f);
    const src = readFileSync(path.join(dir, f), 'utf8');
    for (const m of src.matchAll(/(?:src|href)="\/?([^"]+\.(?:js|css))"|from\s*["']\.\/([^"']+\.js)["']|import\(["']\.\/([^"']+\.js)["']\)|import\s*["']\.\/([^"']+\.js)["']/g)) {
      const ref = m[1] ?? m[2] ?? m[3] ?? m[4];
      if (ref) visit(path.basename(ref));
    }
  };
  visit(entry);
  return [...seen];
};

// Spec limits are 60 KB / 1.5 MB; these tighter budgets (≈1.5× today's size) catch regressions early.
const budgets = { 'splash.html': 30 * 1024, 'game.html': 300 * 1024 };
let failed = false;
for (const [entry, limit] of Object.entries(budgets)) {
  if (!files.includes(entry)) continue;
  const parts = graph(entry);
  const total = parts.reduce((s, f) => s + gz(f), 0);
  const ok = total <= limit;
  failed ||= !ok;
  console.log(`${ok ? '✓' : '✗'} ${entry}: ${(total / 1024).toFixed(1)} KB gz (limit ${(limit / 1024).toFixed(0)} KB) [${parts.join(', ')}]`);
}
process.exit(failed ? 1 : 0);
