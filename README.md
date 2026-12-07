# Trust Me — a daily maze where every trap lies

A Devvit Web game for Reddit's *Game of the Day* hackathon. One short maze a day, the same for everyone. Every trap might be wearing a disguise, and the only help comes from **ghosts**: real players who already used their lives, know the truth, and may be lying.

## ▶ For judges

**Play in the browser (no Reddit account needed):** https://vivekyarra.github.io/maze/

That demo runs the real game server inside the page, so it plays exactly like the Reddit post. Progress is kept in your browser; open `https://vivekyarra.github.io/maze/?reset` to start fresh. The ghost names in the demo are sample players.

| | Phone | Keyboard |
|---|---|---|
| Walk | hold anywhere · or tap 🚶 | `W` / `↑` |
| Run | tap 🏃 | `Shift` + `W` |
| Turn | swipe ⬅ ➡ | `A` `D` / `←` `→` |
| Jump (🔥 fire, ⚫ hole) | swipe ⬆ | `Space` |
| Roll (🌿 thorns) | swipe ⬇ | `S` / `↓` |

A trap's **look can be a lie**: a "fire" may really be thorns. Each trap shows a whisper bubble from a ghost. Trust it, or trust your eyes. You get 3 lives a day. After that, become a ghost: you see the true traps and get **one** whisper: pick any one trap and tell the next players the truth, or a lie.

A clean run takes about 30 seconds at a sprint, under a minute at a walk (17×17 maze of long, straight lanes, 6–8 traps with 6 on the route, every trap in sight 12+ cells ahead, and a forgiving jump/roll window).

## How it works

- **Server-held secrets.** Each maze is generated on the server from the date. Runners only receive what traps *look like*. The server resolves each trap the moment you step into it, so DevTools can't reveal the answer.
- **Fair lies.** A disguise only flips the required move (fire ↔ thorns, hole ↔ thorns). About 10% of traps are disguised (one per daily maze, never among the first three on the route), so most of the maze is what it looks like and the disguised trap is where trusting a ghost pays off.
- **Anti-cheat finish.** The client sends the path it walked. The server checks it against the walls, checks every trap was survived in this attempt, and checks the time is physically possible.
- **Ghost queue.** Each whisper goes to the next runner who hasn't seen it, and you never see your own. Each day crowns a 😇 Saviour and a 😈 Con Artist.
- **No external assets.** The 3D world (three.js), textures, the mascot Pebble, and all sounds are generated in code.

## Project layout

```
src/shared/    rules, maze generator + quality gate, API types
src/server/    Hono server: game logic, Redis store, scheduler, menu, triggers
src/client/    splash + game entrypoints, three.js engine, UI, audio
web/           GitHub Pages demo: runs the real /api router in the browser
tools/         config validator, size check, local server, build configs
submission/    Devpost text and launch checklist
```

## Develop

```bash
npm ci
```
```bash
npm run check
```
```bash
npm run local
```

`npm run check` runs type checks, lint, unit tests and the build (CI also validates `devvit.json` and bundle sizes). `npm run local` serves the game against an in-memory store. On Reddit: `npm run deploy` uploads and `npx devvit playtest <subreddit>` playtests. Publishing is intentionally disabled (`npm run launch` exits).

Work happens on feature branches and lands on `main` through pull requests with green CI.
