# TRUST ME — Complete Build Spec

> **For Claude Code:** This file is the single source of truth. Build this game as a **Devvit Web** app for Reddit's *Game of the Day Hackathon*, working autonomously milestone by milestone (Section 17). When something is ambiguous, pick the option that makes **the first 60 seconds on a phone feel great and simple**. Ship a working build after every milestone. Never run `devvit publish` / `npm run launch`.

---

## 0. One-line pitch

**A daily maze where every trap lies about what it is — and the only help comes from ghosts: real Redditors who already used up their lives, can see the truth, and may be telling it… or conning you.**

The core feeling: *"u/rahul says it's thorns. It looks like fire. Do I trust a stranger or my own eyes?"*

---

## 1. Hackathon facts (do not violate)

| Item | Value |
|---|---|
| Event | Reddit's Game of the Day Hackathon — `redditgameofday2026.devpost.com` |
| Deadline | **Dec 8, 2026, 6:00 PM PST = Dec 9, 2026, 7:30 AM IST** |
| Judging | Dec 9–16 · Winners Dec 17 |
| Target | **Best Daily Game — $15,000** (also: 10× Honorable Mentions $1,000) |
| Must | Run on **Devvit Web** inside Reddit. Not on Reddit = cannot place. |
| Submit | App listing link (developers.reddit.com) + subreddit + **public demo post**. Judges score **from the demo post only** → self-explanatory. Optional feedback survey. |
| Publishing | **Do NOT publish.** Upload + playtest only (`npm run deploy` = upload is fine; `npm run launch` publishes — never run it). |
| IP | No Snoo, no Reddit trademarks as characters, **no character resembling any existing copyrighted character.** |

**Judging criteria:** Delightful UX · Polish · Reddit-y (community, own identity, brings people together — not *about* Reddit) · Daily Content.
**Judges reward:** fast onboarding with contextual hints (no walls of text), clear visual identity, legible accessible UI, fair & calibrated daily content, focused play, ONE clear end card with stats/streak/comment/subscribe.
**Judges penalize:** "AI slop" look, UI not fitting the viewport, on-the-nose Reddit theming, common ideas/clones, games not running on Reddit.

---

## 2. Research summary (why this idea)

- Analysed ~240 GitHub repos created for this hackathon + winners of the last three Reddit hackathons (Fun & Games 2025, Daily Games 2026, Games with a Hook 2026) + r/Devvit and r/GamesOnReddit feeds.
- **Crowded categories to avoid:** laser/light/circuit grids (~60), route/path puzzles (Tiltyard, The Quiet Route, Tap-Tap, One Stop Left, Switchboard, Packet Router…), detective/mystery (~24), guess-the-subreddit, crowd-polls, shared villages.
- **Closest existing ideas:** "find the liar" games (One Lie, Hallucination Daily) and "race past ghosts" (Chrono Loop, Updraft, Skip Stones). **Nobody combines a first-person maze, traps that lie, and stranger-ghosts who may lie.**
- **Winner patterns:** a crisp core action, strong visual identity, polish, other real players' presence, and a reason to return daily (Soul Thieves — $15k grand prize — one-touch controls + other Redditors + player-owned content; BridgeDit, Delta-V, Hearthvale, Sketchy Solutions).

---

## 3. The game in one minute (what a judge experiences)

1. Feed card: a pixel-art maze entrance, **"TRUST ME — Today's Maze · Dec 9"**, "318 entered · 41 escaped · ❤️❤️❤️", button **[ ENTER ]**.
2. Tap → third-person view behind a small, chubby, round mascot standing in a grey concrete maze on sand. Two glass buttons pulse: **Walk / Run**. Hint: *"Hold to walk · swipe to turn."*
3. They walk, swipe to turn at a corner, and see the first trap ahead — it **looks like fire**. Floating above it: a speech bubble **"u/meera_k: it's thorns!"**
4. They decide: swipe **up** (jump — right for fire/hole) or **down** (roll — right for thorns). Wrong → funny pixel death, the trap **reveals its true form**, and the bubble flips to show **"😈 u/meera_k conned you"** or **"😇 u/meera_k saved you"**.
5. Run ends (escaped or died) → ONE result card: time, lives left, rank, **who saved / conned you (usernames → profiles)**, today's 😇 Saviour and 😈 Con Artist, buttons **Try again (2 ❤️ left)** · **Share to comments**.
6. When all 3 lives are used → **[ Become a Ghost ]**: they see the true maze and write bubbles for the next players.

---

## 4. Core rules

### 4.1 One maze a day
- One new maze every day (UTC midnight), the **same for everyone**.
- Each daily maze has its own Reddit post (auto-created). Old posts stay playable (their own maze, their own ghosts).

### 4.2 Lives = attempts
- **3 lives per player per maze per day.**
- **Every attempt uses one life**, whether you die (get conned) or reach the exit.
- Dying ends that attempt immediately (next attempt starts from the entrance).
- Finishing records your time; you may use remaining lives to try for a faster time. **Best completion time counts** for the leaderboard.
- After all 3 lives are used → you can only be a **ghost** for that maze (Section 6).

### 4.3 Traps — only three kinds
| Real trap | Correct action | Look |
|---|---|---|
| 🔥 **Fire** | **Jump** (swipe up) | flames on the floor tile |
| ⚫ **Hole** | **Jump** (swipe up) | a dark pit in the floor tile |
| 🌿 **Thorns** | **Roll** (swipe down) | thorny vines grown in a **half-circle arch** over the path (you roll under) |

### 4.4 The lie
- **Every trap you see is a real trap.** No fake/harmless traps. No traps hidden in normal floor.
- But a trap may **appear as a different trap type** than it really is (its *disguise*).
- **No tells, no hints, ever.** Disguised traps are pixel-identical to honest ones (prevents anyone solving the pattern and posting it online).
- Because fire and hole share the same action (jump), a fire↔hole disguise wouldn't fool anyone. The generator therefore uses **meaningful disguises only**:
  - looks Fire or Hole → really **Thorns** (jumping kills)
  - looks Thorns → really **Fire** or **Hole** (rolling kills)
- Daily maze: **~10% of traps disguised**: exactly one, on the route, chosen by the seeded RNG. The first three traps on the route are always honest and teach the moves (first fire = jump, then thorns = roll).
- After you die, that trap is **revealed** (true form shown) — but only for the rest of that attempt's death screen; the next attempt starts fresh (you remember it yourself — that's the skill/memory across your 3 lives).

### 4.5 Maze size & pacing (daily maze)
- Grid **13 × 13 cells** (odd size, perfect maze via seeded recursive backtracker), plus 3–6 extra loops (remove walls) so there are choices.
- **10–14 traps**, placed only on corridor cells (never at junctions, never adjacent to another trap, never in the first 3 cells).
- Target completion: **2–4 minutes** for a first-time player.
- One entrance, one exit (exit = glowing archway).

---

## 5. Controls (simple, iPhone-grade)

### 5.1 Principles
- Everything is one-handed-possible and two-handed-comfortable. **Dual touch works:** one finger holding to move while another finger swipes.
- No menus during play. Only: two glass buttons + pause icon.

### 5.2 Moving forward (three equivalent ways)
1. **Glass button "Walk"** (bottom-right, 64 px circle, frosted translucent glass like iOS, icon: 🚶): tap → walk continuously, hands-free. Tap again → stop.
2. **Glass button "Run"** (above Walk, 64 px, icon: 🏃): tap → run continuously, hands-free. Tap again → stop. (Tapping Walk while running switches to walking, and vice versa.)
3. **Hold anywhere on the play area** → walk while held; lift finger → stop. (Hold doesn't conflict with buttons.)

| | Speed |
|---|---|
| Walk | 2.2 cells/s |
| Run | 4.0 cells/s (better times, less time to read bubbles & react) |

- **Movement never auto-stops at traps.** Stopping is the player's job (tap the button again / lift the finger). Walls stop you (bump animation).

### 5.3 Turning, jumping, rolling (swipes — work while moving and while holding with another finger)
- **Swipe left / right** → turn 90° at the next junction or corner. Turns are **buffered**: a swipe made up to 1 cell before a junction is applied at the junction. Swipe when standing still at a junction = turn in place. Swipe in a straight corridor with no opening = small "no way" head-shake, ignored.
- **Swipe up** → **jump** (clears fire/hole). **Swipe down** → **roll** (passes under thorns).
- Swipe detection: ≥ 40 px travel in ≤ 350 ms; dominant axis wins. Track each pointer separately (multi-touch): a pointer that started on a glass button or as a hold is never treated as a swipe.
- Desktop: **W / ↑ (hold)** walk, **Shift + W** run, **A/D or ←/→** turn, **Space** jump, **S / ↓ (tap)** roll, **Esc** pause. (Map ↑ to hold-walk and Space to jump to avoid conflict.)

### 5.4 Trap resolution (fair & readable)
- Traps occupy one cell. The action must be **performed while the mascot is within the last 0.8 cell before the trap cell** (the "action window", shown subtly by the trap glowing slightly when you're in range). Jump/roll animations last long enough to fully cross the trap cell.
- Jumping/rolling outside a window is allowed (just an animation, no effect).
- Entering a trap cell with **no action** or the **wrong action** → death. Correct action → safe.
- Stopped in front of a trap? You can stand and think as long as you want (timer keeps running). Then act: a jump/roll from standstill moves you across the trap cell.

### 5.5 Onboarding (no tutorial screens)
- First visit: glass buttons pulse once; one in-world hint line at the bottom: *"Hold or tap 🚶 to walk · swipe ⬅ ➡ to turn"*.
- First trap approach: a hint near it: *"Swipe ⬆ to jump · ⬇ to roll"* + small icons of which trap needs which.
- Never more than one hint at a time; hints never return after they're used.

---

## 6. Ghosts

### 6.1 Who can be a ghost
- **Only players who have used all 3 lives on that maze.** Ghost mode is unlocked on that maze for the rest of the day (and on old mazes forever after using their lives).

### 6.2 Ghost mode flow (fast, focused)
1. Tap **[ Become a Ghost ]** → the view turns into a pale-blue ghost tint; a mini-map (top-left) shows the whole maze with trap dots.
2. The ghost is **placed automatically in front of the first trap** (camera behind a translucent version of the mascot).
3. The ghost sees **both**: what the trap *looks like* (to runners) and what it *really is* (shown as an x-ray outline / label "REALLY: Thorns").
4. Three glass buttons: **🔥 Fire · ⚫ Hole · 🌿 Thorns** = what your bubble will claim. Truth or lie — the ghost's free choice. Also **Skip**.
5. The ghost glides trap to trap and may skip any of them; **one whisper per ghost per maze**, on the trap of their choice. Placing it ends the tour.
6. End: "Your whisper is in the maze. Come back later to see who you saved — or conned." + Share button.

### 6.3 Bubbles (what runners see)
- Each trap shows **one floating speech bubble** above it: pixel speech bubble with **"u/username: fire"** (+ the claimed trap icon). Visible from ~4 cells away, always facing the camera, readable (≥ 14 px equivalent).
- **Assignment queue per trap:** comments are served in order of creation (first ghost first).
  - When a runner starts an attempt, the server assigns, for each trap, the **next unused comment** (excluding the runner's own comments).
  - **A comment counts as "used" as soon as it is shown to one runner** (assigned = seen).
  - When all comments on a trap are used, **reuse**: assign the comment with the fewest views (never the runner's own).
  - If a trap has **no ghost comments at all**, show a bubble from a clearly labelled **house spirit** — `🕯 The Old Keeper (game character)` — whose claim is always truthful on the first three route traps and on the disguised trap, and truthful 50% of the time (seeded) elsewhere. House spirits are never presented as real users and vanish as soon as real comments exist.
- Runners **never see their own comments**.

### 6.4 Ghost outcomes & daily titles
- For each runner × trap with an assigned real comment, record the outcome when the runner reaches the trap:
  - Comment **true** and runner **survived** that trap → **+1 saved** for the ghost.
  - Comment **false** and runner **died** at that trap → **+1 conned** for the ghost.
- Each day exactly two titles (per maze post):
  - 😇 **Today's Saviour** = ghost with most "saved".
  - 😈 **Today's Con Artist** = ghost with most "conned".
- Shown on the splash card, the result card, and in the app's stickied comment on the daily post. Names change every day.
- No trust %, no honesty history anywhere (keeps lying attractive and every bubble uncertain).

---

## 7. Scoring, leaderboard, streak
- **Leaderboard (per maze/day): fastest completion time** (server-measured, see 14.5). Ties → fewer lives used.
- Show top 10 + your rank on the result card.
- **Streak:** consecutive UTC days on which you played the daily maze (any attempt).
- Result card also shows: 😇 Saviour and 😈 Con Artist of the day.

---

## 8. Social layer (strangers → friends)
- Every username shown (bubbles, result reveals, leaderboard, titles) is **tappable → opens that user's Reddit profile** (`navigateTo('https://www.reddit.com/user/<name>')`).
- Result card section **"Who you trusted"**: list of the bubbles you met this attempt with outcome: `😇 u/rahul — saved you (Floor trap 3)` / `😈 u/meera_k — conned you (trap 7)`.
- **Share to comments** (only on explicit tap, posted as the user via `runAs: 'USER'`), spoiler-free:
  `🧱 Trust Me · Dec 9 — escaped in 2:41 with ❤️❤️ · conned by u/meera_k 😈 · saved by u/rahul 😇`
- The daily post's stickied app comment: "Who conned you today? Tell the maze 👇" + current Saviour & Con Artist (updated when they change).

---

## 9. Player-made mazes (STRETCH — build after the daily game is polished)
- **Maze Builder** (top-down editor, unlocked after finishing or using all lives on today's maze): 9×9 to 13×13 grid. Tools: wall, start, exit, trap (choose **real type** + **looks-like type**), eraser.
- **10% rule:** about 10% of the builder's traps may be disguised (looks ≠ real, meaningful disguises only, see 4.4): at least 1 and at most `max(1, round(traps / 10))`, never among the first three traps on the route. Traps 4–16. Publish button stays disabled with a live icon counter until the rule holds.
- **Must beat your own maze once** (normal play mode, no bubbles) to publish.
- Builder may leave **their own bubbles** on their traps (truth or lie).
- Publishing creates a new Reddit post: **"Trust Me: {maze name} by u/{builder}"** playable by anyone, with 3 lives per player per day, ghosts and bubbles exactly like the daily maze.
- Builder stats: how many players entered, escaped, died. "Deadliest maze" list (top 5) in the Story/Leaderboard screen.

---

## 10. Look & feel

### 10.1 Camera & view
- **Third-person, behind the mascot** (camera ~1.6 cells behind, slightly above, looking forward), like standing inside a movie maze: **tall walls** block the view, you only see the corridor ahead and the openings.
- We mostly see the mascot's **back**; when turning we see a **slight side view**; jump/roll show quick side angles via camera easing.
- Field of view ~70°, fog after ~6 cells to keep it mysterious and fast on mobile.

### 10.2 Pixel style (3D with pixel look)
- Render the 3D scene to a **low-resolution render target (~1/3 of screen resolution)** and upscale with **nearest-neighbour** filtering → crisp pixel look.
- All textures **procedurally generated pixel textures** (16×16 / 32×32 canvases, nearest filtering). No external image files, no fetches.
- **Day-1 theme ("Concrete Garden"):** tall **grey cement walls** (blocky, with subtle cracks and stains), **sand** floor, **small grass tufts** and tiny plants along wall bases, soft sky. Later days can rotate themes (Hedge maze, Desert ruins, Night garden) — Day 1 theme must be finished first.
- Trap visuals must be unmistakable at a glance (silhouette + color + animation): Fire = orange flicker flames; Hole = black pit with dark gradient rim; Thorns = green-brown vine **arch** spanning the corridor.
- Ghost bubbles: cream pixel speech bubble with dark outline, username in bold, claim icon.

### 10.3 Mascot (original — Claude Code designs it)
- **Small, chubby, round, friendly cartoon character.** Simple shapes: a round body, round head (or one round body-head), stubby arms and legs, big readable silhouette from behind.
- **No accessories** (no bag, hat, items).
- Must be **completely original — must not resemble any existing copyrighted character** (no famous mascot's colors + shape combination). Choose a distinctive color (e.g. warm terracotta/sand or soft mint) that contrasts with grey walls and sand floor.
- Built in code as a low-poly/voxel model (spheres/boxes) with pixel textures. Animations (procedural): idle bob, walk waddle, run (lean forward), turn (body rotates, quick side view), **jump** (squash–stretch arc), **roll** (curls into a ball and rolls), bump into wall, **death** variants (fire: comic singe & soot puff; hole: falls with a "plop"; thorns: snagged & tumbles) — funny, never gory.
- Give it a name in the UI (Claude Code picks a short original name).

### 10.4 Audio (WebAudio synthesized, muted until first tap)
- Footsteps (walk/run tempo), jump boing, roll whoosh, wall bump, trap-specific death sounds (crackle, plop, rustle), bubble pop-in, escape fanfare, ghost shimmer. Soft ambient loop. Mute toggle persisted (localStorage in try/catch).

---

## 11. Screens

1. **Splash (inline feed card, `splash.html`, no 3D, < 60 KB):** pixel maze entrance art, title, date, "{entered} entered · {escaped} escaped", your hearts (❤️❤️❤️ / used), today's 😇/😈 if any, **[ ENTER ]** → `requestExpandedMode(event, 'game')`. If lives used up: **[ BECOME A GHOST ]** + your best time.
2. **Game (`game.html`, three.js):** HUD minimal — top-left hearts, top-center timer, top-right pause; bottom-right glass Walk/Run buttons. Nothing else.
3. **Death moment (1.5 s):** slow-mo, trap morphs to its true form, label "IT WAS THORNS", bubble flips to 😇/😈 verdict on the ghost. Then result card.
4. **Result card (ONE screen):** Escaped/Conned headline · time · lives left · rank today · **Who you trusted** list · today's Saviour & Con Artist · buttons: **Try again (N ❤️)** / **Become a Ghost** (when 0 lives) · **Share to comments** · **Join r/{sub}** (if not subscribed). Small links: Leaderboard · Build a maze (stretch).
5. **Ghost mode** (6.2).
6. **Leaderboard** (top 10 times + titles).
7. **Pause:** Resume · Restart attempt? (No — restarting would waste a life; only Resume / Sound / How to play) · Exit.
8. **Maze Builder** (stretch, Section 9).

Viewport: fit all devices without scrolling; portrait-first; letterbox with themed borders on wide screens. Text ≥ 14 px, contrast ≥ 4.5:1, tap targets ≥ 48 px, `prefers-reduced-motion` reduces camera shake & slow-mo.

---

## 12. Daily posts & season
- Scheduler task at **00:01 UTC**: create today's post **"🧱 Trust Me — Maze of {Mon D}: {generated name}"** (fun names like "The Crooked Mile", seeded word lists), store `post:day:{YYYY-MM-DD}`, add stickied app comment. Idempotent.
- On app install: create today's post.
- Moderator menu items: "Trust Me: create today's maze post", "Trust Me: create demo post" (for the judges' demo).

---

## 13. Getting real ghosts before judging (critical for winning)
- Judges usually play alone. Signs only shine if real people played earlier.
- **Demo post plan:** create a dedicated demo maze post ~3 days before the deadline; recruit 20–40 real players (developer's friends; Feedback Friday post on r/Devvit; post on r/GamesOnReddit; maze shares) so the demo maze has many real ghost bubbles with real usernames, honest and lying.
- House spirits (6.3) cover any empty trap.
- Judges can experience ghost mode themselves after their 3 lives (fast: 3 short attempts are fine).
- Include a judges' note in README/Devpost: "Use your 3 lives, then Become a Ghost to see the truth."

---

## 14. Technical architecture

### 14.1 Stack
- Start from the official template **`https://github.com/reddit/devvit-template-threejs`** (Devvit Web 0.15.x, Vite, TypeScript, Hono server). If it doesn't fit, use `devvit-template-react` and add `three`.
- Entry points (`devvit.json → post.entrypoints`): `default` = `splash.html` (inline), `game` = `game.html`. Open the game with `requestExpandedMode(event, 'game')` from `@devvit/web/client` (trusted click).
- Server: Hono under `/api/*` (client) and `/internal/*` (menu, scheduler, triggers). Use `redis`, `reddit`, `context` from `@devvit/web/server`.
- **No external HTTP fetches.** Everything bundled (fetch-domain approvals are slow and often rejected).
- Use `showToast` / `navigateTo` from `@devvit/web/client`; never `alert` / `window.location`.

### 14.2 Folder layout
```
src/
  client/
    splash.html splash.ts splash.css
    game.html game.ts game.css
    three/ scene.ts pixelPass.ts textures.ts maze3d.ts mascot.ts traps3d.ts bubbles.ts camera.ts
    input/ touch.ts (multi-pointer: holds, swipes, buttons) keyboard.ts
    ui/ hud.ts result.ts ghost.ts leaderboard.ts builder.ts (stretch)
    audio/ synth.ts
    net/ api.ts
  shared/
    maze/ generate.ts (seeded) rng.ts types.ts validate.ts
    rules.ts (speeds, windows, trap/action table)
  server/
    index.ts
    routes/ api.ts menu.ts scheduler.ts triggers.ts
    core/ daily.ts attempts.ts bubbles.ts ghosts.ts titles.ts leaderboard.ts posts.ts builder.ts
```

### 14.3 Secrecy (anti-cheat — the lie must survive DevTools)
- The **server** generates/stores the full maze including **true trap types** (seed = date + server secret stored in Redis `secret:seed`, created once).
- The **runner client** receives only: walls, entrance/exit, trap cells, **apparent** trap types, assigned bubbles. Never the true types.
- When the mascot reaches a trap's action window → on entering the trap cell the client calls `POST /api/attempt/:id/trap` with `{trapId, action: 'jump'|'roll'|'none'}` → server answers `{survived, trueType}`. Client plays the animation (keep a short "suspense" beat ~150 ms so latency feels intentional; if the response is slow, hold the mid-air pose).
- Ghosts receive true types only via ghost endpoints, and only if the server confirms 0 lives left.

### 14.4 Redis data model
```
secret:seed                              -> string
maze:{mazeId}                            -> json {walls, start, exit, traps:[{id,cell,trueType,looksType}], name, createdAt, builderUid?}
maze:day:{YYYY-MM-DD}                    -> mazeId ; post:maze:{mazeId} -> postId
lives:{mazeId}:{uid}                     -> int used (0..3)
attempt:{attemptId}                      -> json {mazeId, uid, startedAt, bubbles:{trapId:commentId}, trapsPassed:[], status}  EX 3600
bubbles:{mazeId}:{trapId}                -> list of commentId (creation order)
comment:{commentId}                      -> json {uid, name, mazeId, trapId, claim, isTrue, views}
cviews:{mazeId}:{trapId}                 -> zset commentId by views (for reuse)
ghost:done:{mazeId}:{uid}:{trapId}       -> "1" (the trap the ghost whispered on)
ghost:once:{mazeId} field {uid}          -> trapId (one whisper per ghost per maze, claimed atomically)
saved:{mazeId}                           -> zset uid by count ; conned:{mazeId} -> zset uid by count
lb:{mazeId}                              -> zset uid by bestMs*10 + livesUsed
stats:{mazeId}                           -> hash {entered, escaped, deaths}
user:{uid}                               -> hash {name, streak, bestStreak, lastDay}
```

### 14.5 API
| Method | Path | Purpose |
|---|---|---|
| GET | `/api/init?mazeId` | user, maze (runner-safe view), livesUsed, best, stats, titles, streak, isSubscribed |
| POST | `/api/attempt/start` | consume a life, create attempt, assign bubbles (queue rules 6.3), server start time → `{attemptId, bubbles}` |
| POST | `/api/attempt/:id/trap` | resolve a trap `{trapId, action}` → `{survived, trueType}`; records saved/conned outcome; on death ends attempt |
| POST | `/api/attempt/:id/finish` | must have passed all traps on a valid path; server computes time = now − startedAt (reject < minimum possible time) → `{ms, rank, newBest}` |
| GET | `/api/leaderboard?mazeId` | top 10 + my rank + titles |
| GET | `/api/ghost/maze?mazeId` | (0 lives only) true trap types + which traps I already commented |
| POST | `/api/ghost/comment` | `{mazeId, trapId, claim}` → stored; `isTrue` computed server-side |
| POST | `/api/share` | post the spoiler-free result comment as the user (explicit tap only) |
| POST | `/api/subscribe` | subscribe the user (explicit tap only) |
| POST | `/api/builder/publish` | (stretch) validate the 10% disguise rule + solved proof → create maze + post |

### 14.6 devvit.json essentials
```json
{
  "name": "trust-me-maze",
  "post": { "dir": "dist/client", "entrypoints": {
    "default": { "inline": true, "entry": "splash.html" },
    "game": { "entry": "game.html" } } },
  "server": { "dir": "dist/server", "entry": "index.cjs" },
  "permissions": { "redis": true, "reddit": { "scope": "user" } },
  "scheduler": { "tasks": { "daily-maze": { "endpoint": "/internal/scheduler/daily-maze", "cron": "1 0 * * *" } } },
  "menu": { "items": [
    { "label": "Trust Me: create today's maze post", "location": "subreddit", "forUserType": "moderator", "endpoint": "/internal/menu/today" },
    { "label": "Trust Me: create demo maze post", "location": "subreddit", "forUserType": "moderator", "endpoint": "/internal/menu/demo" } ] },
  "triggers": { "onAppInstall": "/internal/triggers/on-app-install" }
}
```
Validate against `node_modules/@devvit/shared-types/schemas/config-file.v1.json`. Check installed typings for exact APIs (`@devvit/web/client`: `requestExpandedMode`, `navigateTo`, `showToast`; `@devvit/web/server`: `redis`, `reddit`, `context`).

### 14.7 Performance
- Splash < 60 KB gz. Game bundle < 1.5 MB. 60 fps target on mid-range Android: instanced wall meshes, fog, low-res render target, ≤ 150 particles.
- Graceful errors: if the trap request fails, retry once, then show "Lost connection — your life wasn't used" and refund the life server-side if the attempt never resolved.

---

## 15. Accessibility & tone checklist
- [ ] Tap targets ≥ 48 px, text ≥ 14 px, contrast ≥ 4.5:1.
- [ ] Traps distinguishable by **shape + animation**, not only color.
- [ ] Reduced-motion respected. Sound muted until first interaction.
- [ ] Deaths are comic, never gory. Usernames shown with "u/" and link to profiles; no other personal data.
- [ ] Con-artist framing stays playful ("😈 conned you!"), never insulting.

---

## 16. Testing
- `npm run build`, `npm run test:types`, `npm run lint` pass.
- Unit tests (`npm run test:unit`): maze generator determinism & solvability; traps never adjacent/at junctions; ~10% meaningful disguises (one per daily maze); bubble queue (first-come order, seen = used, reuse by fewest views, never own, house spirit fallback); trap resolution table; saved/conned counting; finish validation; lives never exceed 3.
- Manual via `npm run dev` (devvit playtest) on phone (Reddit iOS/Android app) and desktop: dual touch (hold + swipe), glass buttons toggle, turning buffer, first-run hints, death → result → try again → ghost mode → bubbles appear for a second account.

---

## 17. Milestones (≈ 4.5 days — execute in order)

**M0 — Setup (½ day):** clone template, rename `trust-me-maze`, devvit.json, folders, palette, pixel render pass.

**M1 — Feel (1 day) ← most important:** 3D pixel maze (Concrete Garden), mascot with animations, camera, multi-touch input (hold, glass buttons, swipes), turning buffer, walls, traps visuals, local trap resolution. Walking the maze must feel great.

**M2 — Rules + server (1 day):** server-generated daily maze with secret true types, lives/attempts, trap resolution endpoint, death reveal, finish, timer, result card, leaderboard, streak, splash card, daily scheduler post.

**M3 — Ghosts (1 day):** ghost mode flow, comments, bubble queue & reuse, house spirits, saved/conned, daily Saviour & Con Artist, "Who you trusted" reveal, profile links, share to comments, subscribe.

**M4 — Polish (½ day):** audio, death comedy, hints, accessibility, performance, copy. Then create the demo post and start recruiting players.

**M5 — Stretch:** Maze Builder (Section 9). Cut first if time runs short.

---

## 18. Submission package (`/submission/`)
1. Subreddit **r/TrustMeMaze** (or available variant) — banner/icon in the pixel style, 3-line "How to play" pinned post.
2. `npm run login` (or `npx devvit login --copy-paste` in a cloud machine) → `npm run deploy` (upload) → `npm run dev` / `devvit playtest r/TrustMeMaze` → install → moderator menu "create demo maze post". **Never `npm run launch`.**
3. `submission/DEVPOST.md`: Inspiration, What it does, How we built it (Devvit Web, three.js pixel render, server-held secret traps, bubble queue), Challenges, Accomplishments, What's next (builder, themes). Links: app listing, subreddit, demo post. 60-second video (show a real con + a real save) and 3 screenshots (splash, trap with bubble, result reveal).
4. README "For judges": "Open the demo post → ENTER. Trust a stranger or your eyes. After your 3 lives, become a ghost."
5. Fill the optional developer feedback survey.

---

## 19. Definition of done
A judge on a phone opens the demo post, is walking within 5 seconds, meets a trap with a real stranger's bubble within 20 seconds, dies or survives with a clear reveal ("😈 u/meera_k conned you"), sees one clean result card, tries again with their remaining lives, then becomes a ghost and understands the whole loop — with no console errors, no external fetches, the app unpublished, and a new maze post appearing every day.
