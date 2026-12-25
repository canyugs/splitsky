# SPLITSKY 裂空氣球

An original balloon-splitting arcade game built with HTML5 Canvas and vanilla JavaScript, in a single `index.html` with no dependencies. It plays on desktop (keyboard) and mobile (touch, portrait or landscape).

**Play:** https://canyugs.github.io/splitsky/

## How to play

Pilot a small robot along the ground and fire a beam straight up. A hit splits a balloon into two smaller ones that fly apart. The smallest size pops for good. Clear every balloon before the timer runs out, and don't let one touch you.

- 4 balloon sizes. Smaller balloons bounce lower and score more (50 / 80 / 120 / 200).
- 10 levels with rising difficulty and platforms that block shots and bounce balloons.
- Lives, a short invincibility after a hit, a per-level timer, and a time bonus on clear.
- Power-ups (20% drop chance): rapid fire, double shot, shield, time stop, extra life.
- High score and mute setting are saved in `localStorage`. All sound is synthesized with the Web Audio API.

## Controls

| Action | Keyboard | Touch |
| --- | --- | --- |
| Move | ← → or A / D | ◀ ▶ pad (slide your thumb between them) |
| Fire | Space, ↑, W, J or Z | 射擊 button |
| Pause | P or Esc | ⏸ button |
| Mute | M | 🔊 button |
| Fullscreen | F | ⛶ button (where the browser supports it) |
| Confirm / start | Enter | Tap the screen |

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

The smoke test covers movement, shooting, splitting, scoring, every power-up, losing lives, time-up, level clear, pause, mute, a bot that clears all 10 levels, and mobile layouts at 390×844, 844×390, 360×640 and 667×375 (button sizes, no overlap with the canvas, touch input, no scroll or zoom).

## Deployment (CI/CD)

`.github/workflows/ci-deploy.yml` runs on every push and pull request to `main`:

1. **test**: `npm ci`, `npm run lint`, then `npm test` against the runner's preinstalled Chrome. Screenshots are uploaded as a build artifact.
2. **deploy** (pushes to `main` only, after tests pass): copies `index.html` into `_site/` and publishes it to GitHub Pages with `actions/deploy-pages`.

One-time setup for a new copy of the repo: **Settings → Pages → Build and deployment → Source: GitHub Actions**. After that, every push to `main` that passes tests goes live within a minute or two.

## License

MIT
