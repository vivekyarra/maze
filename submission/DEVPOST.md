# Trust Me — a daily maze where every trap lies

**Links**
- App listing: `https://developers.reddit.com/apps/trust-me-maze` _(fill in after `npm run deploy`)_
- Subreddit: `r/TrustMeMaze` _(fill in)_
- Play in the browser (no account needed): https://vivekyarra.github.io/maze/
- Demo post: `https://www.reddit.com/r/TrustMeMaze/comments/…` _(fill in — created from the mod menu: "Trust Me: create demo maze post")_

> **Judges:** open the demo post → tap ▶. Trust a stranger or your own eyes. After your 3 lives, **Become a Ghost** to see the truth and leave one whisper for the next player.

## Inspiration
Every daily puzzle asks *"can you solve it?"*. We wanted one that asks *"who do you believe?"*. The best moments on Reddit are strangers helping strangers, and strangers trolling strangers. Trust Me turns that into a two-minute daily run: a maze you sprint through, where the only advice comes from ghosts. They are real Redditors who already used up their lives today, can see the truth, and may be telling it… or conning you.

## What it does
- **One maze a day, the same for everyone.** A new post appears every day at 00:01 UTC with a freshly generated 17×17 maze and its own name ("The Crooked Mile", "The Liar's Walk"…). Long straight lanes: you see every trap about 3 seconds before you reach it, Subway Surfers style.
- **Three traps, two moves.** 🔥 Fire and 🕳️ holes need a **jump** (swipe up). 🌿 Thorns need a **roll** (swipe down). Swipe left or right to turn; draw a quick U-turn stroke to turn round anywhere.
- **One trap lies.** Each maze hides exactly one disguised trap: a "fire" that is really thorns. It looks identical. The first three traps are always honest, so you learn the moves before the maze starts lying.
- **Ghost whispers.** Over a trap may float a speech bubble from a real player: *u/meera_k: 🌿*. Every bubble is a real person. No bots, no fake players, no filler.
- **3 lives.** Die and the trap shows its true form, and the card tells you who to blame: *😈 conned by u/meera_k* or *😇 should have trusted u/rahul*. Tap their name to open their profile, follow or message them, or **post the card to the comments** (it mentions them). The fastest escape of the day goes on the leaderboard.
- **Become a Ghost.** Out of lives? You glide through the maze seeing the real traps, and get **one** whisper: pick the one trap that matters and tell the next players the truth, or a lie.
- **Daily titles.** Each maze crowns a 😇 **Saviour** (most players saved) and a 😈 **Con Artist** (most players conned).
- **Clear end cards.** Escape: time, rank, hearts, streak, the ghosts who helped or lied, today's titles, post to Reddit, play again, join the subreddit. Death: one clear story of what happened and who whispered it.

## How we built it
- **Devvit Web** (0.15) with a Hono server, Redis, the scheduler (daily post) and the Reddit API; client built with Vite + TypeScript.
- **three.js** third-person maze with an original mascot, **Pebble**, animated procedurally (waddle, run, jump, roll, comic deaths). All textures and sounds are generated in code: no external assets, no external requests.
- **A generator with rules.** Every daily maze passes a quality gate: long straight approach to every trap, no trap right after a corner, side branches, dead ends and loops but no shortcuts, all three trap kinds on the route, never three of the same in a row.
- **Server-held secrets.** The maze and every trap's true type are generated on the server from the date plus a secret seed. Players only ever receive what traps *look like*; each trap is resolved by the server the moment you step into it, so the lie survives DevTools.
- **Fair bubble queue.** Each whisper goes to the next runner who hasn't seen it; once all are used they're recycled by fewest views; you never see your own.
- **Anti-cheat finish.** The client submits the path it walked; the server validates it against the walls, checks every trap on it was survived in this attempt and that the time is physically possible.
- **Touch first.** Hold to walk or tap Walk/Run for hands-free movement; swipe to turn, jump and roll, even while another finger is holding. Keyboard on desktop (W, A/D, Q to turn round, Space, S).
- **No words needed.** The UI is icons and animated gesture hints: usernames, numbers and the maze name are the only text.

## Challenges we ran into
- Making a lie fair: a disguise always flips the move you need (fire↔hole would fool nobody), and there is only one per maze, so most of the run is a clean runner and the lie is an event.
- Seeing far enough to decide while sprinting: 12+ cell sightlines meant a bigger maze, per-device fog and a camera that looks ahead on long straights, while staying smooth on phones (adaptive quality tiers).
- Hiding latency: trap resolution happens on the server mid-jump; Pebble hangs in the air for a beat of suspense if the network is slow.

## Accomplishments we're proud of
- A game where *other Redditors are the content*: every bubble is a real person, every death has a culprit with a profile link.
- Zero tutorial screens: the maze itself teaches (honest traps first) with wordless, contextual gesture hints.

## What's next
- Player-built mazes with the same one-in-ten disguise rule.
- Rotating themes (Hedge Maze, Desert Ruins, Night Garden).
- Weekly Saviour / Con Artist flair.
