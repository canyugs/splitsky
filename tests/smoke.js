// Headless smoke test for Splitsky. Run: npm test   (env CHROME_PATH overrides the browser binary)
const puppeteer = require('puppeteer-core');
const path = require('path');
const fs = require('fs');
const URL = 'file://' + path.resolve(__dirname, '..', 'index.html');
const OUT = process.env.SCREENSHOT_DIR || path.resolve(__dirname, '..', 'screenshots');
fs.mkdirSync(OUT, { recursive: true });
function findChrome() {
  const c = [process.env.CHROME_PATH, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser'];
  const hit = c.find(x => x && fs.existsSync(x));
  if (!hit) throw new Error('Chrome not found; set CHROME_PATH');
  return hit;
}
// Bot plays every level against the REAL level timer (it is invincible because it does not dodge,
// and items are cleared so power-ups don't help). A level passes only if it reaches 'clear' before time runs out.
function runBotSim(diff) {
    const G = Splitsky.game, res = [];
    const SZ = Splitsky.SIZES;
    Splitsky.setDifficulty(diff || 'normal');
    for (let lv = 0; lv < Splitsky.LEVELS.length; lv++) {
      Splitsky.loadLevel(lv, false);
      Splitsky.setState('playing');
      const limit = G.timeMax;
      let t = 0, bad = 0;
      const dt = 1 / 60;
      while (G.state === 'playing' && t < 600) {
        G.player.invuln = 999; G.items = [];
        // bot: go under lowest-reachable ball
        let target = null, best = 1e9;
        const blocked = b => G.plats.some(p => b.x >= p.x - 2 && b.x <= p.x + p.w + 2 && p.y > b.y);
        for (const b of G.balls) { const d = Math.abs(b.x - G.player.x) + (470 - b.y) * 0.2 + (blocked(b) ? 500 : 0); if (d < best) { best = d; target = b; } }
        // drive via direct x set (bot), fire through public fire path: simulate key state
        if (target) G.player.x += Math.max(-4, Math.min(4, target.x - G.player.x));
        G.player.cd = Math.min(G.player.cd, 0.16);
        // emulate holding fire
        const ev = G.shots.length === 0;
        if (ev) { G.shots.push({ kind: 'wire', x: G.player.x, top: 470 - 38, base: 470, t: 0 }); }
        Splitsky.update(dt);
        t += dt;
        for (const b of G.balls) {
          const r = SZ[b.s].r;
          if (!isFinite(b.x) || !isFinite(b.y) || b.x < r - 1 || b.x > Splitsky.getW() - r + 1 || b.y > 470 - r + 1 || b.y < 40 + r - 1) bad++;
          for (const p of G.plats) {
            if (b.x > p.x + 2 && b.x < p.x + p.w - 2 && b.y > p.y + 2 && b.y < p.y + p.h - 2) bad++;
          }
        }
      }
      res.push({ lv: lv + 1, state: G.state, simSeconds: Math.round(t), limit, left: Math.round(G.time), bad });
    }
    Splitsky.setDifficulty('normal');
    return res;
  }
const sleep = ms => new Promise(r => setTimeout(r, ms));
const results = [];
function check(name, ok, info = '') { results.push([ok ? 'PASS' : 'FAIL', name, info]); console.log(ok ? 'PASS' : 'FAIL', name, info); }

(async () => {
  const browser = await puppeteer.launch({ executablePath: findChrome(), headless: 'new', args: ['--autoplay-policy=no-user-gesture-required', '--no-sandbox'] });
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.setViewport({ width: 1100, height: 720 });
  await page.goto(URL);
  await sleep(600);
  await page.screenshot({ path: OUT + '/title.png' });
  const g = (fn, ...a) => page.evaluate(fn, ...a);

  check('title state', await g(() => Splitsky.game.state) === 'title');
  await page.keyboard.press('Enter');
  await sleep(200);
  check('enter -> ready', await g(() => Splitsky.game.state) === 'ready');
  await sleep(1700);
  check('ready -> playing', await g(() => Splitsky.game.state) === 'playing');

  // move
  const x0 = await g(() => Splitsky.game.player.x);
  await page.keyboard.down('ArrowLeft'); await sleep(400); await page.keyboard.up('ArrowLeft');
  const x1 = await g(() => Splitsky.game.player.x);
  await page.keyboard.down('KeyD'); await sleep(300); await page.keyboard.up('KeyD');
  const x2 = await g(() => Splitsky.game.player.x);
  check('move left/right', x1 < x0 - 50 && x2 > x1 + 40, `${x0.toFixed(0)}->${x1.toFixed(0)}->${x2.toFixed(0)}`);

  // shoot & split: move player under ball, fire
  await g(() => { const G = Splitsky.game; G.player.invuln = 999; G.balls = [G.balls[0]]; G.balls[0].vx = 0; G.player.x = G.balls[0].x; });
  await page.keyboard.press('Space');
  await sleep(120);
  const shotN = await g(() => Splitsky.game.shots.length);
  await sleep(700);
  const afterSplit = await g(() => Splitsky.game.balls.map(b => [b.s, Math.sign(b.vx)]));
  check('fire creates shot (or already hit)', shotN === 1 || afterSplit.length === 2, 'shots=' + shotN);
  check('split into two smaller, opposite dirs', afterSplit.length === 2 && afterSplit.every(b => b[0] === 1) && afterSplit[0][1] !== afterSplit[1][1], JSON.stringify(afterSplit));
  const sc = await g(() => Splitsky.game.score);
  check('score after pop', sc >= 80, 'score=' + sc);
  await page.screenshot({ path: OUT + '/split.png' });

  // shot limit: normal weapon only 1 wire at a time
  await g(() => { const G = Splitsky.game; G.balls = []; G.balls.push(Splitsky.makeBall(3, 100, 1, 150)); G.player.x = 700; G.player.cd = 0; });
  await page.keyboard.down('Space'); await sleep(300);
  const nShots = await g(() => Splitsky.game.shots.length);
  await page.keyboard.up('Space');
  check('normal weapon max 1 shot', nShots <= 1, 'shots=' + nShots);

  // items
  for (const ty of ['rapid', 'double', 'shield', 'freeze', 'life']) {
    const before = await g(() => ({ lives: Splitsky.game.lives }));
    await g(t => { const G = Splitsky.game; G.items = []; Splitsky.spawnItem(G.player.x, 200, t); }, ty);
    await sleep(1300);
    const st = await g(() => { const G = Splitsky.game; return { w: G.player.weapon, sh: G.player.shield, fz: G.freezeT, lives: G.lives, items: G.items.length }; });
    const ok = { rapid: st.w === 'rapid', double: st.w === 'double', shield: st.sh, freeze: st.fz > 0, life: st.lives === before.lives + 1 }[ty];
    check('item ' + ty, ok && st.items === 0, JSON.stringify(st));
    if (ty === 'rapid') {
      await g(() => { Splitsky.game.shots = []; });
      await page.keyboard.down('Space'); await sleep(350);
      const n = await g(() => Splitsky.game.shots.length);
      await page.keyboard.up('Space');
      check('rapid fires multiple bolts', n >= 2 && n <= 6, 'shots=' + n);
    }
    if (ty === 'double') {
      await g(() => { Splitsky.game.shots = []; Splitsky.game.player.cd = 0; Splitsky.game.player.x = 700; });
      await page.keyboard.down('Space'); await sleep(400);
      const n = await g(() => Splitsky.game.shots.length);
      await page.keyboard.up('Space');
      check('double allows 2 wires', n === 2, 'shots=' + n);
    }
    if (ty === 'freeze') {
      const p1 = await g(() => Splitsky.game.balls.map(b => b.x + ',' + b.y).join());
      await sleep(300);
      const p2 = await g(() => Splitsky.game.balls.map(b => b.x + ',' + b.y).join());
      check('freeze stops balls', p1 === p2);
      await page.screenshot({ path: OUT + '/freeze.png' });
    }
  }

  // shield absorbs hit
  await g(() => { const G = Splitsky.game; G.freezeT = 0; G.player.invuln = 0; G.player.shield = true; G.balls = [Splitsky.makeBall(1, G.player.x, 1, 448)]; });
  await sleep(100);
  let s = await g(() => { const G = Splitsky.game; return { lives: G.lives, sh: G.player.shield, inv: G.player.invuln }; });
  const livesBefore = s.lives;
  check('shield absorbs hit', !s.sh && s.inv > 0, JSON.stringify(s));
  // real hit
  await g(() => { const G = Splitsky.game; G.player.invuln = 0; G.balls = [Splitsky.makeBall(1, G.player.x, 1, 448)]; });
  await sleep(100);
  s = await g(() => { const G = Splitsky.game; return { lives: G.lives, inv: G.player.invuln, w: G.player.weapon }; });
  check('hit removes a life + invuln', s.lives === livesBefore - 1 && s.inv > 1.0, JSON.stringify(s));
  await sleep(300);
  s = await g(() => Splitsky.game.lives);
  check('invulnerable: no repeated damage', s === livesBefore - 1, 'lives=' + s);

  // level clear via shooting the last small ball
  await g(() => { const G = Splitsky.game; G.player.invuln = 999; G.player.weapon = 'normal'; G.shots = []; G.player.cd = 0; G.balls = [Splitsky.makeBall(0, G.player.x, 1, 300)]; G.balls[0].vx = 0; });
  await page.keyboard.press('Space');
  await sleep(600);
  check('last pop -> clear', await g(() => Splitsky.game.state) === 'clear');
  await sleep(1200);
  await page.screenshot({ path: OUT + '/clear.png' });
  await page.keyboard.press('Enter');
  await sleep(200);
  s = await g(() => ({ st: Splitsky.game.state, lv: Splitsky.game.level, balls: Splitsky.game.balls.length }));
  check('enter -> next level', s.st === 'ready' && s.lv === 1 && s.balls === 2, JSON.stringify(s));

  // pause
  await sleep(1800);
  await page.keyboard.press('KeyP');
  await sleep(100);
  const pb = await g(() => Splitsky.game.balls.map(b => b.y).join());
  await sleep(300);
  const pa = await g(() => Splitsky.game.balls.map(b => b.y).join());
  check('pause freezes game', await g(() => Splitsky.game.state) === 'paused' && pa === pb);
  await page.screenshot({ path: OUT + '/paused.png' });
  await page.keyboard.press('KeyP');
  await sleep(100);
  check('unpause', await g(() => Splitsky.game.state) === 'playing');

  // mute toggle persists
  await page.keyboard.press('KeyM');
  check('mute persisted', await g(() => localStorage.getItem('splitsky.muted')) === 'true');
  await page.keyboard.press('KeyM');

  // timeup
  await g(() => { Splitsky.game.time = 0.2; Splitsky.game.player.invuln = 999; });
  await sleep(400);
  const lv0 = await g(() => Splitsky.game.lives);
  check('time up state', await g(() => Splitsky.game.state) === 'timeup');
  await sleep(2300);
  s = await g(() => ({ st: Splitsky.game.state, time: Splitsky.game.time, lv: Splitsky.game.level }));
  check('time up -> restart level', s.st === 'ready' && s.lv === 1 && s.time > 40, JSON.stringify(s));

  // spawn validity for all levels
  const spawn = await g(() => {
    const out = [];
    Splitsky.LEVELS.forEach((L, i) => {
      for (const b of L.balls) {
        const r = Splitsky.SIZES[b[0]].r, y = 40 + r + 30;
        for (const p of L.plats) {
          const px = Math.max(p[0], Math.min(b[1], p[0] + p[2])), py = Math.max(p[1], Math.min(y, p[1] + p[3]));
          if ((b[1] - px) ** 2 + (y - py) ** 2 < r * r) out.push(`L${i + 1} ball@${b[1]} overlaps plat`);
        }
      }
      for (const p of L.plats) if (p[1] + p[3] > 470 - 60 && p[1] > 60) out.push(`L${i + 1} plat too low`);
    });
    return out;
  });
  check('level spawns valid', spawn.length === 0, spawn.join('; '));

  // headless bot simulation: every level clearable, physics stays sane
  const sim = await g(runBotSim, 'normal');
  console.log('INFO bot on normal:', sim.map(r => `L${r.lv}:${r.simSeconds}/${r.limit}s`).join(' '));
  for (const r of sim) check(`bot clears level ${r.lv} (normal, real timer)`, r.state === 'clear' && r.bad === 0, JSON.stringify(r));
  for (const dk of ['hard', 'hell']) {
    const sr = await g(runBotSim, dk);
    console.log(`INFO bot on ${dk}:`, sr.map(r => `L${r.lv}:${r.state === 'clear' ? 'clear ' + r.simSeconds + '/' + r.limit + 's' : r.state}`).join(' '));
    check(`bot physics sane on ${dk}`, sr.every(r => r.bad === 0));
  }

  // difficulty presets
  const dres = await g(() => {
    const G = Splitsky.game, out = {};
    for (const k of ['normal', 'hard', 'hell']) {
      Splitsky.setDifficulty(k); Splitsky.startGame();
      const items = new Set(); for (let i = 0; i < 400; i++) { Splitsky.spawnItem(300, 300); items.add(G.items.pop().type); }
      out[k] = { lives: G.lives, time: G.timeMax, life: items.has('life') };
    }
    // ball speed: same start, simulate 0.5s
    const pos = {};
    for (const k of ['normal', 'hell']) {
      Splitsky.setDifficulty(k); Splitsky.startGame(); Splitsky.setState('playing');
      G.balls = [Splitsky.makeBall(2, 100, 1, 200)]; G.player.invuln = 999; G.player.x = 700;
      for (let i = 0; i < 30; i++) Splitsky.update(1 / 60);
      pos[k] = G.balls[0].x - 100;
    }
    out.speedRatio = pos.hell / pos.normal;
    Splitsky.setDifficulty('normal'); Splitsky.setState('title');
    return out;
  });
  check('normal: 3 lives, life item possible', dres.normal.lives === 3 && dres.normal.life, JSON.stringify(dres.normal));
  check('hard: 3 lives, shorter timer', dres.hard.lives === 3 && dres.hard.time < dres.normal.time, JSON.stringify(dres.hard));
  check('hell: 1 life, no life item, shortest timer', dres.hell.lives === 1 && !dres.hell.life && dres.hell.time < dres.hard.time, JSON.stringify(dres.hell));
  check('hell balls ~1.3x faster', Math.abs(dres.speedRatio - 1.3) < 0.05, 'ratio=' + dres.speedRatio.toFixed(3));
  // title: arrow keys change difficulty, best score is per difficulty
  await page.keyboard.press('ArrowRight'); await sleep(50);
  check('title -> right selects hard', await g(() => Splitsky.game.diff) === 'hard');
  await page.keyboard.press('ArrowRight'); await sleep(50);
  await page.screenshot({ path: OUT + '/title-hell.png' });
  check('title -> right selects hell', await g(() => Splitsky.game.diff) === 'hell');
  const perDiff = await g(() => { const G = Splitsky.game; G.score = 777; G.best = 0; localStorage.removeItem('splitsky.best.hell'); localStorage.setItem('splitsky.best.normal', '5'); G.newBest = false;
    // saveBest via victory path
    Splitsky.loadLevel(0, false); G.score = 777; Splitsky.setState('playing'); G.balls = []; G.wavesLeft = 0; for (let i = 0; i < 240; i++) Splitsky.update(1 / 60);
    return { hell: +localStorage.getItem('splitsky.best.hell'), normal: +localStorage.getItem('splitsky.best.normal') }; });
  check('best score saved per difficulty', perDiff.hell >= 777 && perDiff.normal === 5, JSON.stringify(perDiff));
  await g(() => { localStorage.removeItem('splitsky.best.normal'); Splitsky.setDifficulty('normal'); Splitsky.setState('title'); });
  await page.keyboard.press('ArrowLeft'); await page.keyboard.press('ArrowLeft'); await sleep(50);
  await g(() => Splitsky.setDifficulty('normal'));
  // waves: late levels drop new balloons from both sides
  const wv = await g(() => { const G = Splitsky.game; Splitsky.loadLevel(9, false); Splitsky.setState('playing'); G.player.invuln = 999; G.player.x = 400;
    const n0 = G.balls.length, left0 = G.wavesLeft; for (let i = 0; i < 60 * 11; i++) { G.player.invuln = 999; Splitsky.update(1 / 60); }
    const side = G.balls.filter(b => b.y < 200 && (b.x < 60 || b.x > Splitsky.getW() - 60)).length;
    return { n0, n: G.balls.length, left0, left: G.wavesLeft }; });
  check('side wave spawns a pair', wv.left === wv.left0 - 1 && wv.n >= wv.n0 + 2, JSON.stringify(wv));

  // victory & best score
  await g(() => { const G = Splitsky.game; G.score = 12345; G.best = 0; localStorage.removeItem('splitsky.best.normal'); Splitsky.loadLevel(9, false); Splitsky.setState('playing'); G.wavesLeft = 0; G.player.invuln = 999; G.player.x = 150; G.balls = [Splitsky.makeBall(0, G.player.x, 1, 300)]; G.balls[0].vx = 0; G.shots = []; G.player.cd = 0; });
  await page.keyboard.press('Space');
  await sleep(700);
  check('final level clear', await g(() => Splitsky.game.state) === 'clear', await g(() => JSON.stringify({st:Splitsky.game.state,b:Splitsky.game.balls.map(b=>[b.s,b.x|0,b.y|0]),p:Splitsky.game.player.x|0,sh:Splitsky.game.shots.length,lv:Splitsky.game.level})));
  await sleep(1000);
  await page.keyboard.press('Enter');
  await sleep(300);
  check('victory screen', await g(() => Splitsky.game.state) === 'victory');
  const bestLS = await g(() => +localStorage.getItem('splitsky.best.normal'));
  check('best saved to localStorage', bestLS >= 12345, 'best=' + bestLS);
  await sleep(900);
  await page.screenshot({ path: OUT + '/victory.png' });
  await page.keyboard.press('Enter');
  await sleep(200);
  check('victory -> title', await g(() => Splitsky.game.state) === 'title');

  // game over
  await page.keyboard.press('Enter'); await sleep(1800);
  await g(() => { const G = Splitsky.game; G.lives = 1; G.player.invuln = 0; G.player.shield = false; G.balls.push(Splitsky.makeBall(1, G.player.x, 1, 448)); });
  await sleep(200);
  check('game over', await g(() => Splitsky.game.state) === 'gameover');
  await sleep(1100);
  await page.screenshot({ path: OUT + '/gameover.png' });

  // gameplay screenshot on a busy level
  await g(() => { Splitsky.loadLevel(7, false); Splitsky.setState('playing'); Splitsky.game.player.invuln = 0; Splitsky.game.player.shield = true; Splitsky.game.player.weapon = 'double'; Splitsky.game.player.weaponT = 15; Splitsky.game.score = 4280; Splitsky.game.lives = 3; });
  await sleep(1600);
  await g(() => { const G = Splitsky.game; G.player.invuln = 999; G.player.x = G.balls[1].x; G.player.cd = 0; });
  await page.keyboard.press('Space');
  await sleep(500);
  await g(() => { const G = Splitsky.game; Splitsky.spawnItem(600, 300, 'rapid'); G.player.x = 300; G.player.cd = 0; G.player.invuln = 0; });
  await page.keyboard.press('Space');
  await sleep(180);
  await page.screenshot({ path: OUT + '/gameplay.png' });

  check('no JS errors (desktop)', errors.length === 0, errors.join(' | '));

  // ---------- mobile ----------
  const m = await browser.newPage();
  const merr = [];
  m.on('pageerror', e => merr.push(e.message));
  m.on('console', msg => { if (msg.type() === 'error') merr.push(msg.text()); });
  const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';
  await m.emulate({ viewport: { width: 390, height: 844, deviceScaleFactor: 3, isMobile: true, hasTouch: true, isLandscape: false }, userAgent: UA });
  await m.goto(URL); await sleep(500);
  const layout = () => m.evaluate(() => {
    const R = id => { const r = document.getElementById(id).getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height, vis: r.width > 0 && r.height > 0 }; };
    return { touch: document.body.classList.contains('touch'), W: Splitsky.getW(), vw: innerWidth, vh: innerHeight,
      cv: R('cv'), bL: R('bL'), bR: R('bR'), bF: R('bF'), bPause: R('bPause'), bMute: R('bMute') };
  });
  const inside = (r, L) => r.x >= 0 && r.y >= 0 && r.x + r.w <= L.vw + 0.5 && r.y + r.h <= L.vh + 0.5;
  const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  const checkLayout = (name, L) => {
    const btns = ['bL', 'bR', 'bF', 'bPause', 'bMute'];
    const bad = btns.filter(k => !L[k].vis || !inside(L[k], L) || overlap(L[k], L.cv));
    check(name + ': canvas + all buttons visible, inside viewport, none covering the game', L.touch && inside(L.cv, L) && bad.length === 0, 'bad=' + bad.join(',') + ' cv=' + JSON.stringify(L.cv));
    check(name + ': big touch targets (>=64px)', ['bL', 'bR', 'bF'].every(k => L[k].w >= 64 && L[k].h >= 64), ['bL', 'bR', 'bF'].map(k => `${k}:${L[k].w | 0}x${L[k].h | 0}`).join(' '));
  };
  let L = await layout();
  checkLayout('portrait 390x844', L);
  check('portrait uses narrower world (600) for a bigger picture', L.W === 600 && L.cv.h > 300, `W=${L.W} canvas=${L.cv.w | 0}x${L.cv.h | 0}`);
  check('viewport meta blocks zoom', await m.evaluate(() => /user-scalable=no/.test(document.querySelector('meta[name=viewport]').content) && getComputedStyle(document.body).touchAction === 'none'));
  await m.screenshot({ path: OUT + '/mobile-portrait-title.png' });

  await m.touchscreen.tap(L.cv.x + L.cv.w / 2, L.cv.y + L.cv.h / 2);
  await sleep(200);
  check('mobile tap starts', await m.evaluate(() => Splitsky.game.state) === 'ready');
  await sleep(1700);
  const cdp = await m.target().createCDPSession();
  const touchAt = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts });
  const mid = r => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });
  // hold right
  const mx0 = await m.evaluate(() => Splitsky.game.player.x);
  await touchAt('touchStart', [mid(L.bR)]); await sleep(400); await touchAt('touchEnd', []); await sleep(50);
  const mx1 = await m.evaluate(() => Splitsky.game.player.x);
  check('mobile hold right moves', mx1 > mx0 + 40, `${mx0.toFixed(0)}->${mx1.toFixed(0)}`);
  await sleep(200);
  check('mobile release stops', Math.abs(await m.evaluate(() => Splitsky.game.player.x) - mx1) < 1);
  // slide from left to right without lifting the finger
  const s0 = await m.evaluate(() => Splitsky.game.player.x);
  await touchAt('touchStart', [mid(L.bL)]); await sleep(300);
  const s1 = await m.evaluate(() => Splitsky.game.player.x);
  await touchAt('touchMove', [mid(L.bR)]); await sleep(450);
  const s2 = await m.evaluate(() => Splitsky.game.player.x);
  await touchAt('touchEnd', []);
  check('slide on move pad switches direction', s1 < s0 - 20 && s2 > s1 + 40, `${s0 | 0}->${s1 | 0}->${s2 | 0}`);
  // move + fire at the same time (two fingers)
  await m.evaluate(() => { const G = Splitsky.game; G.player.invuln = 999; G.shots = []; G.player.cd = 0; });
  const t0 = await m.evaluate(() => Splitsky.game.player.x);
  await touchAt('touchStart', [{ ...mid(L.bL), id: 1 }]); await sleep(150);
  await touchAt('touchStart', [{ ...mid(L.bL), id: 1 }, { ...mid(L.bF), id: 2 }]); await sleep(120);
  const twoShots = await m.evaluate(() => Splitsky.game.shots.length + Splitsky.game.score);
  await touchAt('touchEnd', []); await sleep(50);
  const t1 = await m.evaluate(() => Splitsky.game.player.x);
  check('multi-touch: move and fire together', t1 < t0 - 20 && twoShots > 0, `x ${t0 | 0}->${t1 | 0}`);
  // scrolling / zoom gestures do nothing
  await touchAt('touchStart', [{ x: 200, y: 700 }]); await touchAt('touchMove', [{ x: 200, y: 300 }]); await touchAt('touchEnd', []);
  check('no page scroll on swipe', await m.evaluate(() => window.scrollY === 0 && document.scrollingElement.scrollTop === 0));
  // fire splits
  await sleep(600);
  await m.evaluate(() => { const G = Splitsky.game; G.balls = [Splitsky.makeBall(2, G.player.x, 1, 150)]; G.balls[0].vx = 0; G.player.invuln = 999; G.shots = []; G.player.cd = 0; });
  await m.touchscreen.tap(mid(L.bF).x, mid(L.bF).y);
  await sleep(700);
  check('mobile fire splits', await m.evaluate(() => Splitsky.game.balls.length) === 2, await m.evaluate(() => JSON.stringify({ st: Splitsky.game.state, b: Splitsky.game.balls.map(b => [b.s, b.x | 0, b.y | 0]), p: Splitsky.game.player.x | 0, sh: Splitsky.game.shots.length, lives: Splitsky.game.lives })));
  await m.evaluate(() => { Splitsky.game.player.invuln = 0; });
  await sleep(100);
  await m.screenshot({ path: OUT + '/mobile-portrait.png' });
  await m.touchscreen.tap(mid(L.bPause).x, mid(L.bPause).y); await sleep(150);
  check('mobile pause button', await m.evaluate(() => Splitsky.game.state) === 'paused');
  await m.touchscreen.tap(L.cv.x + L.cv.w / 2, L.cv.y + L.cv.h / 2); await sleep(150);
  check('mobile tap resumes', await m.evaluate(() => Splitsky.game.state) === 'playing');
  const mutedBefore = await m.evaluate(() => localStorage.getItem('splitsky.muted'));
  await m.touchscreen.tap(mid(L.bMute).x, mid(L.bMute).y); await sleep(100);
  check('mobile mute button', await m.evaluate(() => localStorage.getItem('splitsky.muted')) !== mutedBefore);
  await m.touchscreen.tap(mid(L.bMute).x, mid(L.bMute).y);

  // rotate to landscape mid-game: world rescales, everything stays in bounds
  await m.setViewport({ width: 844, height: 390, deviceScaleFactor: 3, isMobile: true, hasTouch: true, isLandscape: true });
  await sleep(400);
  L = await layout();
  checkLayout('landscape 844x390', L);
  check('landscape uses full world and taller canvas', L.W === 800 && L.cv.h > 320, `W=${L.W} canvas=${L.cv.w | 0}x${L.cv.h | 0}`);
  check('rotation keeps objects in bounds', await m.evaluate(() => { const G = Splitsky.game, W = Splitsky.getW(); return G.balls.every(b => b.x >= 0 && b.x <= W) && G.player.x > 0 && G.player.x < W; }));
  await m.evaluate(() => { Splitsky.loadLevel(3, false); Splitsky.setState('playing'); Splitsky.game.player.invuln = 0; });
  await sleep(900);
  await m.screenshot({ path: OUT + '/mobile-landscape.png' });
  // small phone portrait
  await m.setViewport({ width: 360, height: 640, deviceScaleFactor: 2, isMobile: true, hasTouch: true, isLandscape: false });
  await sleep(300);
  checkLayout('small portrait 360x640', await layout());
  await m.setViewport({ width: 667, height: 375, deviceScaleFactor: 2, isMobile: true, hasTouch: true, isLandscape: true });
  await sleep(300);
  checkLayout('small landscape 667x375', await layout());
  // portrait simulation: levels still clearable with the narrow world
  await m.setViewport({ width: 390, height: 844, deviceScaleFactor: 3, isMobile: true, hasTouch: true, isLandscape: false });
  await sleep(300);
  const psim = await m.evaluate(runBotSim, 'normal');
  console.log('INFO portrait bot on normal:', psim.map(r => `L${r.lv}:${r.simSeconds}/${r.limit}s`).join(' '));
  for (const r of psim) check(`portrait bot clears level ${r.lv}`, r.state === 'clear' && r.bad === 0, JSON.stringify(r));
  check('no JS errors (mobile)', merr.length === 0, merr.join(' | '));

  await browser.close();
  const fails = results.filter(r => r[0] === 'FAIL');
  console.log(`\n${results.length - fails.length}/${results.length} passed`);
  process.exit(fails.length ? 1 : 0);
})().catch(e => { console.error('TEST CRASH', e); process.exit(1); });
