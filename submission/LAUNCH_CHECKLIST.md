# Launch checklist (do NOT publish)

Deadline: **Dec 8, 2026, 6:00 PM PST** (Dec 9, 7:30 AM IST).

## 1. Subreddit
- [ ] Create **r/TrustMeMaze** (or the closest free variant) — public.
- [ ] Banner + icon: screenshot of the splash card art / Pebble in the maze.
- [ ] Pinned text post "How to play" (3 lines):
  1. Hold or tap 🚶 to walk, swipe ⬅ ➡ to turn, a U-turn stroke to turn round.
  2. 🔥🕳️ swipe ⬆ to jump · 🌿 swipe ⬇ to roll. One trap a day lies about what it is.
  3. Ghost bubbles are real players. Out of lives? Become a ghost and leave one whisper.

## 2. Upload + playtest (never `npm run launch` — it is disabled on purpose)
```bash
npm ci
```
```bash
npx devvit login --copy-paste
```
```bash
npm run deploy
```
```bash
npx devvit playtest r/TrustMeMaze
```
- [ ] Install the app on r/TrustMeMaze (playtest does this). The install trigger creates today's post.
- [ ] Mod menu (subreddit ⋯) → **Trust Me: create demo maze post** → this is the judges' demo post.
- [ ] Mod menu → **Trust Me: create today's maze post** (idempotent) if no daily post exists.

## 3. Real ghosts before judging (critical)
- [ ] Bubbles only come from real players: a fresh maze has none until people play. Before judging, share the **demo post** with as many real players as you can (friends, r/Devvit Feedback Friday, r/GamesOnReddit).
- [ ] Ask them to use their 3 lives and then **Become a Ghost** (truth or lie — both are fun).
- [ ] Check that bubbles show real usernames on a second account.

## 4. Devpost
- [ ] Include the browser demo link: https://vivekyarra.github.io/maze/
- [ ] Fill links in `submission/DEVPOST.md` and paste it into Devpost.
- [ ] 60-second video: splash → walk → a real *con* → a real *save* → result card → ghost mode.
- [ ] 3 screenshots: splash card, trap with bubble, result reveal.
- [ ] Optional developer feedback survey.

## 5. Final smoke test on a phone (Reddit iOS / Android app)
- [ ] Walking within 5 s of opening the post.
- [ ] Dual touch: hold to walk + swipe to turn/jump.
- [ ] Death → reveal → result card → Try again → after 3 lives Become a Ghost.
- [ ] No console errors; no external network requests.
