# SPLITSKY 裂空球

An original ball-splitting arcade game built with HTML5 Canvas and vanilla JavaScript, in a single `index.html` with no dependencies. It plays on desktop (keyboard) and mobile (touch, portrait or landscape).

**Play:** https://canyugs.github.io/splitsky/

## How to play

Three modes, chosen on the title screen (the last choice is remembered): **經典 (Classic)**, the 10 levels described here, **強化闖關 (Upgrade Run)** and **越打越多 (More and More)**, both described below.

Pilot a small robot along the ground and fire a beam straight up. A hit splits a ball into two smaller ones that fly apart. The smallest size pops for good. Clear every ball before the timer runs out, and don't let one touch you.

- 4 ball sizes. Smaller balls bounce lower and score more (50 / 80 / 120 / 200).
- 10 levels with rising difficulty and platforms that block shots and bounce balls. Every ball is on screen from the start. New ones only come from splits, and a level clears as soon as the last ball is gone.
- Lives, a short invincibility after a hit, a tight per-level timer, and a time bonus on clear.
- Power-ups (12% drop chance on Normal): rapid fire, double shot, shield, time stop, and a rare extra life.
- Two difficulties, Normal (普通) and Challenge (挑戰), chosen on the title screen. Each keeps its own high score.
- High scores, the chosen difficulty and the sound settings are saved in `localStorage`.
- All sound is synthesized with the Web Audio API. Balls bounce at a pitch that matches their size, each power-up has its own sound, and there are warnings before a power-up ends and in the last 10 seconds.
- Original background music, also synthesized live. One theme in three arrangements (title, levels 1-5, and a tenser one for levels 6-10), 40 bars before it repeats. It speeds up in the last 10 seconds, sounds muffled during a time stop, and steps back for important sounds. Music and effects have separate switches.

## Upgrade Run (強化闖關)

A short roguelike run of 6 rooms. Clear a room, pick 1 of 3 upgrades, and see how far one set of lives gets you. Dying ends the run and clears the upgrades.

- Balls and platforms come from a seed, shown on the result screen. Add `?seed=1234` to the address to play a given seed. Every room is checked before it is used: no ball starts on a platform or above the player, nothing can hit the player in the first 1.5 seconds, and no platform layout lets a ball hide.
- No upgrade ever adds a ball. New ones still only come from splits.
- **Dodge**: a short roll that nothing can hurt (0.36 s, then a 1.6 s cooldown, shown by the bar under the robot).
- The best score and room are saved per difficulty, separate from Classic.

| Upgrade | Levels | Effect (level 1) |
| --- | --- | --- |
| 穿透光束 | 2 | The beam goes through platforms and through 1 more ball |
| 裂爆 | 2 | A splitting ball explodes and hits the balls near it |
| 跳電 | 2 | Every 2nd hit jumps to the nearest other ball |
| 光牆 | 2 | A beam that reaches the top stays for a moment as a wall that pops balls |
| 慢動作 | 2 | Popping a smallest ball slows everything down, with an extra, wider beam |
| 殘影 | 2 | A dodge leaves an afterimage that pops balls |
| 連擊 | 2 | Hits in a row make the beam faster and wider |
| 重擊 | 2 | Every 4th hit shrinks a ball by two sizes |
| 聚攏 | 1 | The two halves stay together and are harmless while faint |
| 雙管 | 2 | One more beam at a time |
| 輕裝 | 2 | Shorter dodge cooldown, and an extra beam for 2 s after a dodge |
| 護盾回充 | 1 | Every room starts with a shield |

Everything is data: `ROOM_TABLE` holds the ball mixes and platform counts per room, and `UPS` holds each upgrade's name, icon, texts and numbers per level. `CHAIN` limits effects that trigger other effects.

## More and More (越打越多)

An endless run with a shop. Level 1 opens with 1 ball, and every level opens with one ball more than the last, so level N opens with N. The new one is marked. Lives, coins and abilities carry over until you run out of lives, then coins and abilities are gone.

- Every pop pays 1 coin at once, with nothing to pick up. Clearing a level pays 15 + the level number, plus up to 20 for the time left. If the time runs out, the coins of that try are taken back.
- After every level the shop offers 3 different things, drawn from all items and abilities that would be of use (`DRAW` holds the weights). A draw is repeated if it is only items, if nothing in it is affordable although something else would be, or if it is the same 3 again. Buy as much as you can pay for, or nothing, and keep the rest. What is bought is not replaced until you ask for another selection, which costs 5, then 8, 13, 20 and so on in the same shop.
- Nothing drops on the field. The number of pops grows with every level, so drops would soon hand out more than the shop sells.
- The first 3 levels are slow. Full speed comes at level 4, and then the balls get 10% faster every level. The new balls are mostly small. The speed stops growing at level 74.
- The record compares levels first, then score, and is saved per difficulty.

| Item (next level only, except the life) | Price after level n |
| --- | --- |
| 補命: one more life (not sold on Challenge) | 50, then ×1.8 for each one bought, 999 at most |
| 護盾: stops the next hit | 20 + 8n |
| 開場暫停: balls and timer stand still for the first 5 s | 16 + 6n |
| 加時間: 15 s more | 8 + 2n |

| Ability (kept for the run) | Base price | Ability | Base price |
| --- | --- | --- | --- |
| 閃避 | 30 | 光牆 | 60 |
| 連擊 | 40 | 重擊 | 60 |
| 輕裝 (needs 閃避) | 45 | 雙管 | 65 |
| 聚攏 | 45 | 跳電 | 75 |
| 穿透光束 | 50 | 裂爆 | 80 |
| 慢動作 | 55 | 護盾回充 (every 3rd level) | 130 |
| 殘影 (needs 閃避) | 55 | | |

A second level costs ×1.5. Every ability level already owned adds 60% of the first price, so prices grow in a straight line, and no ability costs more than 100 + 10 per level number (999 at most). That is about 1.5 to 3 levels of coins at any point of a run. On Challenge everything costs ×0.85, because one hit ends the run and no lives are sold. The numbers live in `COINS`, `UP_PRICE`, `ECON`, `GOODS`, `DRAW`, `REROLL`, `SHOP_ADD`, `SHOP_PACE` and `SHOP_TIME`.

Abilities do the same at every level. Later levels get harder because the balls and the field change, not because the player gets weaker.

### Special balls and fields

A special ball takes the place of a plain one, so level N still opens with N balls. Each has its own shape and marks, not only its own color, and each has abilities that help against it and one that does not. The game shows this when it happens, with a short word at the ball (彈開, 貫穿, 線擋住重擊, 衝破).

| From level | New | Rule | Helps | Does not help |
| --- | --- | --- | --- | --- |
| 5 | 硬殼球 (plates and bolts) | The first hit only opens the shell. The halves are plain. | 穿透光束 and 重擊 go through at once, 殘影 opens it | 跳電 and 裂爆 bounce off |
| 8 | 節奏球 (three bars above it) | Bounces low, low, high. The bars show what comes next. The halves keep the rhythm. | 殘影, 光牆 | 慢動作: it keeps its own time |
| 11 | Moving platform (rail and arrows) | Runs along its rail and stops beams | 穿透光束 | |
| 14 | 相連球 (a pair with a line) | Hit one and the line breaks and pulls the other one to that place. The halves are plain. | 跳電 and 裂爆 hit both | 重擊: the line takes the extra force |
| 17 | 俯衝球 (fins and an arrow) | Stops, marks the place of the player with a ring for 0.9 s, then dives there. One ball at a time. The halves are plain. | 閃避, 慢動作 | 光牆: it breaks through |
| 20 | Side wind (arrows, then streaks) | 1.4 s of arrows, then 3 s of wind, from the other side every time | | |

The level that brings something new has one such ball (or one pair) and one short line before the start. The share of special balls grows from 16% at level 5 to 90%. After level 20 nothing new is added: every run deals the mixes of balls (`MIXES`) and fields (`FIELDS`) in an order of its own, and some special balls also wear a shell. Before level 20 the other levels that are divisible by 5 have fixed platforms, and 13, 16 and 18 have the moving one. The numbers live in `BEAT`, `DIVE`, `WIND`, `MOVER`, `shopShare` and `shopOver`.

When every ability is finished the shop sells items only. It still shows three cards; something that is already in hand is dimmed, and 換一批 is off when nothing else is left to show.

## Difficulty

| | Normal (普通) | Challenge (挑戰) |
| --- | --- | --- |
| Lives (max) | 3 (5) | 1 (1) |
| Ball speed | ×1.0 | ×1.3 |
| Level timer | 100% | 75% |
| Power-up drop chance | 12% | 7% |
| Extra life item | rare | none |
| Invincibility after a hit | 1.5 s | 1.0 s |

Up to v1.7 there were three: Hard (困難) was removed and Hell (地獄) was renamed to Challenge. Its records carry over, because it is still saved under the key `hell`. Records from Hard stay in `localStorage` but are not shown, and a save that last used Hard starts on Normal.

## Controls

Keyboard (desktop):

| Action | Keys |
| --- | --- |
| Move | ← → or A / D |
| Fire | Space, ↑, W, J or Z |
| Pause | P or Esc |
| Mute everything / restore | M |
| Fullscreen | F |
| Choose difficulty (title) | ← → or 1 / 2 |
| Switch mode (title) | ↓ or S |
| Dodge (Upgrade Run, or once bought in More and More) | Shift, ↓ or S |
| Pick an upgrade | 1 / 2 / 3, or ← → and Enter |
| Shop: buy / another selection / next level | 1 to 3, or arrows and Enter / R / N |
| Confirm / start | Enter or Space |

The same four icon buttons sit outside the game on every device, below it or beside it on a phone in landscape:

| Button | What it does |
| --- | --- |
| Pause | Pauses and continues. Hidden when there is nothing to pause; its empty place is at the free end of the row, so the other buttons never move. |
| Gear | Settings: music and effects switches, fullscreen, and the touch controls on phones |
| Speaker | Silences everything, or restores it (same as M) |
| ? | Short help: how to play, the power-ups, and the controls for your device |

Opening help or settings during play pauses the game, and closing the panel leaves it on the pause screen. Close a panel with its button, Esc, or a tap outside it.

Music (音樂) and effects (音效) have separate switches in the settings. The speaker button restores each to its own switch. Everything is saved in `localStorage`. Browsers only allow sound after the first key press or tap, so the title music starts then.

Touch (phones and tablets) has no fixed move or fire buttons. The whole screen, including the free area under the game in portrait, is the touch surface. Pick one of two control modes in the settings. The choice and sensitivities are saved in `localStorage`, and each mode shows a short hint until you have used it once.

| Mode | Move | Fire |
| --- | --- | --- |
| Drag + auto fire (default) | Slide a finger left or right anywhere. The robot follows the finger's relative movement (adjustable sensitivity), so the finger never covers it. | Automatic while a finger is down, stops on release |
| Drag + tap | The first finger slides to move | Tap with any other finger (multi-touch). A quick tap with the moving finger also fires. |

In Upgrade Run, and in More and More once the dodge is bought, a quick upward flick dodges, in both modes. It rolls the way the finger or the robot is moving. Tap a card to pick an upgrade.

The game pauses automatically when the tab loses focus.

## Run locally

Open `index.html` in a browser. Nothing to build.

## Tests

```bash
npm ci
npm run lint   # syntax-checks the inline script and basic HTML rules
npm test       # headless Chrome smoke test (desktop and mobile sizes)
```

`npm test` uses `puppeteer-core` with an installed Chrome or Chromium. Set `CHROME_PATH` if it isn't found automatically. Screenshots go to `screenshots/`, or to `SCREENSHOT_DIR` if set.

The smoke test covers movement, shooting, splitting, scoring, every power-up, losing lives, time-up, level clear, pause, mute, difficulty presets and per-difficulty high scores, ball counts (no ball ever appears except by splitting), a bot that clears all 10 levels on Normal with the real timer, both touch modes with simulated touch (drag distance, auto fire, multi-touch tap, saved settings, saves from older versions, including ones with the removed difficulty), and mobile layouts at 390×844, 844×390, 360×640 and 667×375 (only the toolbar outside the game, no scroll or zoom), and the toolbar, help panel and title screen on desktop and four phone sizes (every button on the title, playing and pause screens, sound button against the separate switches, nothing overlapping on the title screen). It also renders every sound offline to check that it is audible and never clips, counts which sounds each game event plays, and checks bounce throttling, mute, pause and recovery after the audio is suspended. The music is rendered offline too (audible, no clipping, no gap or click where the loop starts over, quieter than the effects), and its live schedule, both switches, old saved settings and cost per frame are checked.

Set `SUITE` to `desktop`, `home`, `mobile`, `audio`, `music`, `version`, `rogue`, `roguesim`, `shop` or `shopsim` to run one part. Set `GAME_URL` to test an online copy instead of the local file.

The `version` part serves real builds from a local server with GitHub's 10-minute browser cache. It checks the version label, newer / same / older / unreachable versions, that one tap brings the new version without a reload loop, that saved data survives, and the version rule itself.

The `rogue` part covers Upgrade Run with real input: the mode switch, dodge timing, flicks against drags and taps in both touch modes, choosing by key and tap while the game stands still, the result screen, separate best scores, texts that fit their cards on four screen sizes, and the cost of chain reactions. The `roguesim` part checks 400 seeds (2,400 rooms) against the room rules, lets every ball size bounce around 300 seeds to prove none can hide, and plays whole runs plus every upgrade and every pair of upgrades with a bot (`tests/rogue-bot.js`).

The `shop` part covers More and More with real input: buying by key, tap and mouse, double presses, presses left over from the level, too little money, prices, what is drawn, other selections, texts that fit, items that work once, what carries over, the record, the shop on five screen sizes, its sounds, and the frame rate at level 35 with a slowed CPU. The `shopsim` part checks levels 1 to 40 (ball counts, safe places, idle levels, stuck balls, time limits) and plays 600 runs with a bot that buys nothing, at random, or sensibly, and asks for other selections.

## Versions

The version number lives in `package.json` only. Raise it whenever `index.html` changes:

```bash
npm version minor --no-git-tag-version   # new feature, 1.6.0 -> 1.7.0
npm version patch --no-git-tag-version   # small fix, 1.6.0 -> 1.6.1
```

Do it in the same commit as the game change, or in a later one. CI runs `scripts/check-version.js` and fails, without deploying, if `index.html` has changed since the version was last raised.

`scripts/build.js` writes the online files to `_site/`: `index.html` with the version, commit and time filled in, and `version.json` with the same three values. The title screen shows the version in its corner, and the settings panel shows all three (Taiwan time). A file opened from disk shows 開發版 (development copy).

The online game reads `version.json` past the cache when the title screen loads or comes back from the background. If a newer version is online, a notice appears next to the version number, and one tap loads it. It never reloads by itself, never checks during a game, and ignores failures.

## Deployment (CI/CD)

`.github/workflows/ci-deploy.yml` runs on every push and pull request to `main`:

1. **test**: `npm ci`, `npm run lint`, then `npm test` against the runner's preinstalled Chrome. A separate **version** job checks the version rule. Screenshots are uploaded as a build artifact.
2. **deploy** (pushes to `main` only, after both pass): builds `_site/` with `scripts/build.js` and publishes it to GitHub Pages with `actions/deploy-pages`.

One-time setup for a new copy of the repo: **Settings → Pages → Build and deployment → Source: GitHub Actions**. After that, every push to `main` that passes tests goes live within a minute or two.

## License

MIT
