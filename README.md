# SPLITSKY 裂空球

An original ball-splitting arcade game built with HTML5 Canvas and vanilla JavaScript, in a single `index.html` with no dependencies. It plays on desktop (keyboard) and mobile (touch, portrait or landscape).

**Play:** https://canyugs.github.io/splitsky/

## How to play

Pilot a small robot along the ground and fire a beam straight up. A hit splits a ball into two smaller ones that fly apart. The smallest size pops for good. Clear every ball before the timer runs out, and don't let one touch you.

- 4 ball sizes. Smaller balls bounce lower and score more (50 / 80 / 120 / 200).
- 10 levels with rising difficulty and platforms that block shots and bounce balls. Every ball is on screen from the start. New ones only come from splits, and a level clears as soon as the last ball is gone.
- Lives, a short invincibility after a hit, a tight per-level timer, and a time bonus on clear.
- Power-ups (12% drop chance on Normal): rapid fire, double shot, shield, time stop, and a rare extra life.
- Three difficulties, chosen on the title screen. Each keeps its own high score.
- High scores, the chosen difficulty and the sound settings are saved in `localStorage`.
- All sound is synthesized with the Web Audio API. Balls bounce at a pitch that matches their size, each power-up has its own sound, and there are warnings before a power-up ends and in the last 10 seconds.
- Original background music, also synthesized live. One theme in three arrangements (title, levels 1-5, and a tenser one for levels 6-10), 40 bars before it repeats. It speeds up in the last 10 seconds, sounds muffled during a time stop, and steps back for important sounds. Music and effects have separate switches.

## Difficulty

| | Normal | Hard | Hell |
| --- | --- | --- | --- |
| Lives (max) | 3 (5) | 3 (4) | 1 (1) |
| Ball speed | ×1.0 | ×1.15 | ×1.3 |
| Level timer | 100% | 85% | 75% |
| Power-up drop chance | 12% | 9% | 7% |
| Extra life item | rare | rare | none |
| Invincibility after a hit | 1.5 s | 1.2 s | 1.0 s |

## Controls

Keyboard (desktop):

| Action | Keys |
| --- | --- |
| Move | ← → or A / D |
| Fire | Space, ↑, W, J or Z |
| Pause | P or Esc |
| Mute everything / restore | M |
| Fullscreen | F |
| Choose difficulty (title) | ← → or 1 / 2 / 3 |
| Confirm / start | Enter or Space |

The same four icon buttons sit outside the game on every device, below it or beside it on a phone in landscape:

| Button | What it does |
| --- | --- |
| ? | Short help: how to play, the power-ups, and the controls for your device |
| Speaker | Silences everything, or restores it (same as M) |
| Gear | Settings: music and effects switches, fullscreen, and the touch controls on phones |
| Pause | Pauses and continues. Hidden when there is nothing to pause. |

Opening help or settings during play pauses the game, and closing the panel leaves it on the pause screen. Close a panel with its button, Esc, or a tap outside it.

Music (音樂) and effects (音效) have separate switches in the settings. The speaker button restores each to its own switch. Everything is saved in `localStorage`. Browsers only allow sound after the first key press or tap, so the title music starts then.

Touch (phones and tablets) has no fixed move or fire buttons. The whole screen, including the free area under the game in portrait, is the touch surface. Pick one of three control modes in the settings. The choice and sensitivities are saved in `localStorage`, and each mode shows a short hint until you have used it once.

| Mode | Move | Fire |
| --- | --- | --- |
| Drag + auto fire (default) | Slide a finger left or right anywhere. The robot follows the finger's relative movement (adjustable sensitivity), so the finger never covers it. | Automatic while a finger is down, stops on release |
| Drag + tap | The first finger slides to move | Tap with any other finger (multi-touch). A quick tap with the moving finger also fires. |
| Tilt + tap | Tilt the phone left or right, with a dead zone and adjustable sensitivity. Works in portrait and landscape. | Tap anywhere |

Tilt uses `DeviceOrientationEvent`. On iOS the browser asks for motion permission when you pick the mode, or on the first tap of a later visit. If permission is denied or the device has no sensor, the game says so and switches back to drag + auto fire.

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

The smoke test covers movement, shooting, splitting, scoring, every power-up, losing lives, time-up, level clear, pause, mute, difficulty presets and per-difficulty high scores, ball counts (no ball ever appears except by splitting), a bot that clears all 10 levels on Normal with the real timer, and all three touch modes with simulated touch and `deviceorientation` events (drag distance, auto fire, multi-touch tap, tilt dead zone and direction, iOS permission granted or denied, no-sensor fallback, saved settings), and mobile layouts at 390×844, 844×390, 360×640 and 667×375 (only the toolbar outside the game, no scroll or zoom), and the toolbar, help panel and title screen on desktop and four phone sizes (every button on the title, playing and pause screens, sound button against the separate switches, nothing overlapping on the title screen). It also renders every sound offline to check that it is audible and never clips, counts which sounds each game event plays, and checks bounce throttling, mute, pause and recovery after the audio is suspended. The music is rendered offline too (audible, no clipping, no gap or click where the loop starts over, quieter than the effects), and its live schedule, both switches, old saved settings and cost per frame are checked.

Set `SUITE` to `desktop`, `home`, `mobile`, `audio` or `music` to run one part.

## Deployment (CI/CD)

`.github/workflows/ci-deploy.yml` runs on every push and pull request to `main`:

1. **test**: `npm ci`, `npm run lint`, then `npm test` against the runner's preinstalled Chrome. Screenshots are uploaded as a build artifact.
2. **deploy** (pushes to `main` only, after tests pass): copies `index.html` into `_site/` and publishes it to GitHub Pages with `actions/deploy-pages`.

One-time setup for a new copy of the repo: **Settings → Pages → Build and deployment → Source: GitHub Actions**. After that, every push to `main` that passes tests goes live within a minute or two.

## License

MIT
