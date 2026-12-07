# Trust Me — a daily maze where every trap lies

**Links**
- App listing: `https://developers.reddit.com/apps/trust-me-maze` _(fill in after `npm run deploy`)_
- Subreddit: `r/TrustMeMaze` _(fill in)_
- Play in the browser (no account needed): https://vivekyarra.github.io/maze/
- Demo post: `https://www.reddit.com/r/TrustMeMaze/comments/…` _(fill in — created from the mod menu: "Trust Me: create demo maze post")_

> **Judges:** open the demo post → **ENTER**. Trust a stranger or your own eyes. After your 3 lives, **Become a Ghost** to see the truth and leave one whisper for the next player.

## Inspiration
Every daily puzzle asks *"can you solve it?"*. We wanted one that asks *"who do you believe?"*. The best moments on Reddit are strangers helping strangers — and strangers trolling strangers. Trust Me turns that into a 90-second game: a maze where every trap is disguised as something else, and the only help comes from ghosts — real Redditors who already used up their lives, can see the truth, and may be telling it… or conning you.

## What it does
- **One maze a day, the same for everyone.** A new post appears at 00:01 UTC with a freshly generated 11×11 maze ("The Crooked Mile", "The Liar's Walk"…).
- **Three traps, two moves.** 🔥 Fire and ⚫ Holes need a **jump** (swipe up). 🌿 Thorns need a **roll** (swipe down). But one trap in each maze wears a disguise: a "fire" may really be thorns. There are no tells — the disguised trap is pixel-identical. The first three traps are always honest, so you learn the moves before the maze starts lying.
- **Ghost whispers.** Above every trap floats a speech bubble from a real Redditor: *"u/meera_k: it's thorns!"*. They know the truth. Do you trust them?
- **3 lives = 3 attempts.** Die and the trap reveals its true form, and the bubble flips: *😈 u/meera_k conned you* or *😇 u/rahul saved you*. Your memory carries across your three attempts; the fastest escape goes on the daily leaderboard.
- **Become a Ghost.** Out of lives? You now see the maze's real traps and get exactly one whisper: pick the one trap that matters most and tell the next players the truth or a lie, your choice.
- **Daily titles.** Each maze crowns a 😇 **Saviour** (most players saved) and a 😈 **Con Artist** (most players conned), shown on the feed card, the result card and the stickied comment.
- **One end card.** Time, lives, rank, *who you trusted*, today's titles, **Share to comments** (spoiler-free), **Join the subreddit**, streak.

## How we built it
- **Devvit Web** (0.15) with a Hono server, Redis and the Reddit API; client built with Vite + TypeScript.
- **three.js** third-person maze with an original mascot, **Pebble**, animated procedurally (waddle, run lean, squash-and-stretch jump, curl-up roll, comic deaths). All textures and sounds are generated in code — no external assets, no external fetches.
- **Server-held secrets.** The maze, including every trap's true type, is generated on the server from the date plus a secret seed. Runners only ever receive what traps *look like*; each trap is resolved by the server the moment you step into it, so the lie survives DevTools.
- **Fair bubble queue.** Every ghost whisper is shown to the next runner who hasn't seen it (first come, first served); once all are used they're recycled by fewest views; you never see your own. Every bubble is a real player: no bots, no pretend ghosts. A trap nobody has whispered on yet has no bubble.
- **Anti-cheat finish.** The client submits the path it walked; the server validates it against the walls, checks that every trap on the path was survived in this attempt and that the time is physically possible.
- **Multi-touch controls** designed for one thumb: hold anywhere to walk (or tap frosted-glass Walk/Run buttons for hands-free movement), swipe to turn, jump and roll — even while another finger is holding.

## Challenges we ran into
- Making a lie fair: disguises only flip the required action (fire↔hole would fool nobody), and the honest/disguised split is balanced so what a trap *looks like* carries no information.
- Keeping movement fluid on a grid: logical turns snap at cell centres but the mascot and camera take a short eased arc, with buffered swipes so you never have to stop at a junction.
- Hiding latency: trap resolution happens on the server mid-jump; the mascot hangs in the air for a beat of suspense if the network is slow.

## Accomplishments we're proud of
- A game where *other Redditors are the content*: every bubble is a real person, every death has a culprit with a profile link.
- Zero tutorial screens: the first 20 seconds teach everything with one-line contextual hints.

## What's next
- Player-built mazes with the same 10% disguise rule.
- Rotating themes (Hedge Maze, Desert Ruins, Night Garden).
- Weekly Saviour / Con Artist flair.
