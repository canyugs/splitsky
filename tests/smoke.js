// Headless smoke test for Splitsky. Run: npm test   (env CHROME_PATH overrides the browser binary)
// SUITE=desktop, SUITE=mobile, SUITE=home, SUITE=audio, SUITE=music, SUITE=version, SUITE=rogue, SUITE=roguesim, SUITE=shop or SUITE=shopsim runs one independent part, so they can run at the same time.
const puppeteer = require('puppeteer-core');
const path = require('path');
const fs = require('fs');
const URL = process.env.GAME_URL || 'file://' + path.resolve(__dirname, '..', 'index.html'); // GAME_URL tests the online copy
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
    // The bot never leads its shots, so it can chase one last small ball until time runs out.
    // A timed-out level gets up to 3 tries; out-of-bounds or inside-platform balls fail at once.
    for (let lv = 0, tries = 1; lv < Splitsky.LEVELS.length; lv++) {
      Splitsky.loadLevel(lv, false);
      Splitsky.setState('playing');
      const limit = G.timeMax;
      let t = 0, bad = 0, pops = 0;
      const total = G.balls.reduce((a, b) => a + 2 ** (b.s + 1) - 1, 0); // a ball of size s fully split
      Splitsky.Snd.onPlay = n => { if (n === 'pop') pops++; };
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
        if (!G.balls.length && G.state !== 'clear') bad++; // must clear at once
        for (const b of G.balls) {
          const r = SZ[b.s].r;
          if (!isFinite(b.x) || !isFinite(b.y) || b.x < r - 1 || b.x > Splitsky.getW() - r + 1 || b.y > 470 - r + 1 || b.y < 40 + r - 1) bad++;
          for (const p of G.plats) {
            if (b.x > p.x + 2 && b.x < p.x + p.w - 2 && b.y > p.y + 2 && b.y < p.y + p.h - 2) bad++;
          }
        }
      }
      if (G.state === 'timeup' && !bad && tries < 3) { tries++; lv--; continue; }
      res.push({ lv: lv + 1, tries, state: G.state, simSeconds: Math.round(t), limit, left: Math.round(G.time), bad, pops, total });
      tries = 1;
    }
    Splitsky.Snd.onPlay = null;
    Splitsky.setDifficulty('normal');
    return res;
  }
const sleep = ms => new Promise(r => setTimeout(r, ms));
const results = [];
function check(name, ok, info = '') { results.push([ok ? 'PASS' : 'FAIL', name, info]); console.log(ok ? 'PASS' : 'FAIL', name, info); }
// every cleared level must have popped exactly the opening balls and their splits, nothing more
function checkPops(name, res) {
  const done = res.filter(r => r.state === 'clear');
  check(`balls popped match the opening layout (${name}, ${done.length} cleared levels)`, done.length > 0 && done.every(r => r.pops === r.total), done.map(r => `L${r.lv}:${r.pops}/${r.total}`).join(' '));
}

// Sound: renders every effect offline, then drives the real game loop and counts which sounds each event plays.
// Background music: offline rendering, scheduling, switches, pause / background / time stop, old settings.
async function musicSuite(browser) {
  const page = await browser.newPage(), errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.setViewport({ width: 1000, height: 640 });
  await page.goto(URL);
  const A = (fn, ...a) => page.evaluate(fn, ...a);

  // ---- 1. offline: every section of every track, plus the hurry version, through the real graph
  const off = await A(async () => {
    const { Snd, Music, TRACKS, SECTION, LOOP, FORM } = Splitsky, SR = 44000, out = {}, W = SR / 20;
    const render = async (track, n0, n1, hurry, freeze) => {
      const st = Music.stepLen(track, hurry), ac = new OfflineAudioContext(1, Math.ceil(SR * (n1 - n0) * st), SR), g = Snd.graph(ac, false);
      if (freeze) g.tone.frequency.value = 480;
      for (let n = n0; n < n1; n++) Music.note({ ac, out: g.music, t: (n - n0) * st, v: 1 }, track, n % LOOP, hurry);
      return (await ac.startRendering()).getChannelData(0);
    };
    const stat = d => {
      let peak = 0, sum = 0, loud = 0, gap = 0, run = 0, jump = 0;
      for (let i = 0; i < d.length; i++) { peak = Math.max(peak, Math.abs(d[i])); sum += d[i] ** 2; if (i) jump = Math.max(jump, Math.abs(d[i] - d[i - 1])); }
      for (let i = 0; i + W <= d.length; i += W) { let e = 0; for (let j = 0; j < W; j++) e += d[i + j] ** 2; e = Math.sqrt(e / W); loud = Math.max(loud, e); run = e < 0.0008 ? run + 0.05 : 0; gap = Math.max(gap, run); }
      return { peak: +peak.toFixed(3), rms: +Math.sqrt(sum / d.length).toFixed(4), loud: +loud.toFixed(4), gap: +gap.toFixed(2), jump: +jump.toFixed(3) };
    };
    const treble = async d => { // level above 2 kHz; three filters in a row, or the bass leaks through
      const ac = new OfflineAudioContext(1, d.length, SR), b = ac.createBuffer(1, d.length, SR), s = ac.createBufferSource(); let end = s;
      b.copyToChannel(d, 0); s.buffer = b; s.start();
      for (let i = 0; i < 3; i++) { const f = ac.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = 2000; end.connect(f); end = f; }
      end.connect(ac.destination);
      const o = (await ac.startRendering()).getChannelData(0); let e = 0; for (const x of o) e += x * x;
      return +(Math.sqrt(e / o.length) * 1000).toFixed(3);
    };
    for (const t in TRACKS) {
      const sec = [];
      for (let s = 0; s < FORM.length; s++) sec.push(stat(await render(t, s * SECTION, (s + 1) * SECTION, false)));
      // two bars on each side of the point where the loop starts over, against the same length inside a section
      const joint = stat(await render(t, LOOP - 16, LOOP + 16, false)), inner = stat(await render(t, 16, 48, false));
      out[t] = { secs: LOOP * Music.stepLen(t, false), sec, joint, inner, hurry: stat(await render(t, 0, SECTION, true)), hurryRate: Music.stepLen(t, false) / Music.stepLen(t, true) };
    }
    const a = await render('game', 0, 32, false), b = await render('game', 0, 32, false, true);
    // sounds to compare with
    const sfx = {};
    for (const [n, x] of [['pop', 0], ['hit'], ['timeup'], ['life'], ['clear']]) {
      const ac = new OfflineAudioContext(1, SR * 2, SR), g = Snd.graph(ac, false);
      ac.suspend(0.5).then(() => { Snd.emit(g, n, x); ac.resume(); });
      sfx[n] = stat((await ac.startRendering()).getChannelData(0).slice(SR / 2)).loud;
    }
    return { out, bright: await treble(a), dull: await treble(b), dullRms: stat(b).rms, sfx };
  });
  const tr = Object.entries(off.out), all = tr.flatMap(([, t]) => [...t.sec, t.joint, t.hurry]);
  console.log('music ' + JSON.stringify(Object.fromEntries(tr.map(([k, t]) => [k, { secs: +t.secs.toFixed(1), rms: t.sec.map(s => s.rms), loud: Math.max(...t.sec.map(s => s.loud)), hurry: t.hurry.rms, joint: t.joint }]))) + ' sfx ' + JSON.stringify(off.sfx));
  check('music: every section of every track is audible', all.every(s => s.rms > 0.005), 'quietest ' + Math.min(...all.map(s => s.rms)));
  check('music: never near clipping', all.every(s => s.peak < 0.5), 'loudest peak ' + Math.max(...all.map(s => s.peak)));
  check('music: more than a minute before it repeats', tr.every(([, t]) => t.secs > 60), tr.map(([k, t]) => k + ' ' + t.secs.toFixed(0) + 's').join(', '));
  // the second bar of game section 3 rests for 0.35 s on purpose; the noise of a hi-hat at the threshold sometimes hides part of it
  check('music: no gaps, also where the loop starts over', all.every(s => s.gap < 0.42), 'longest ' + Math.max(...all.map(s => s.gap)) + 's');
  check('music: no click where the loop starts over', tr.every(([, t]) => t.joint.jump <= t.inner.jump * 1.5 && t.joint.peak <= t.inner.peak * 1.5), JSON.stringify(tr.map(([k, t]) => [k, t.joint.jump, t.inner.jump])));
  const top = Math.max(...tr.filter(([k]) => k !== 'title').flatMap(([, t]) => t.sec.map(s => s.rms)));
  check('music: average level well below the sound effects', Object.values(off.sfx).every(v => v > top * 2.5), `music ${top}, ${JSON.stringify(off.sfx)}`);
  check('music: hurry is faster and fuller', tr.every(([, t]) => t.hurryRate > 1.15));
  check('music: time stop muffles it', off.dull < off.bright * 0.5 && off.dullRms > 0.002, `treble ${off.bright} -> ${off.dull}`);

  // ---- 2. live
  await A(() => {
    localStorage.clear();
    const { Snd, Music, game } = Splitsky, M = window.M = { log: [] }, note = Music.note;
    Music.note = function (k, track, n, hurry) { M.log.push({ t: k.t, now: k.ac.currentTime, track, n, hurry }); return note.call(this, k, track, n, hurry); };
    M.peak = ms => new Promise(done => {
      const an = Snd.ac.createAnalyser(), buf = new Float32Array(an.fftSize = 8192), end = performance.now() + ms; let p = 0;
      Snd.g.out.connect(an);
      (function step() { an.getFloatTimeDomainData(buf); for (const x of buf) p = Math.max(p, Math.abs(x)); performance.now() < end ? setTimeout(step, 40) : (Snd.g.out.disconnect(an), done(+p.toFixed(4))); })();
    });
    M.hear = async (ms = 700) => { await new Promise(r => setTimeout(r, 250)); M.log.length = 0; const p = await M.peak(ms); return { p, n: M.log.length, track: Music.track }; };
    // a quiet field: one frozen ball far outside, so only the music can be heard
    M.quiet = (lv = 0) => { Splitsky.loadLevel(lv, false); Splitsky.setState('playing'); game.balls = [Splitsky.makeBall(0, -1000, 1, 200)]; game.balls[0].vx = 0; game.balls[0].vy = 0; game.items = []; game.plats = []; game.shots = []; game.freezeT = 0; game.time = 60; game.player.invuln = 999; Snd.lastAt = {}; };
    M.sfx = () => { Snd.lastAt = {}; return Snd.play('life'); };
  });
  check('music: on by default', await A(() => Splitsky.Music.on && Splitsky.Snd.on && !Splitsky.Snd.muted));
  await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowLeft');
  await page.waitForFunction(() => Splitsky.Snd.ac.currentTime > 0.3, { timeout: 15000 });
  const title = await A(() => M.hear(900));
  check('music: title theme after the first key', title.track === 'title' && title.p > 0.003 && title.n > 0, JSON.stringify(title));
  await page.keyboard.press('Enter');
  await A(() => M.quiet(0));
  const play = await A(() => M.hear());
  check('music: game version while playing', play.track === 'game' && play.p > 0.003, JSON.stringify(play));
  await A(() => M.quiet(7)); await sleep(100);
  check('music: tenser version in late levels', await A(() => Splitsky.Music.track) === 'late');

  // schedule: even grid across the loop start, always ahead of the clock
  const grid = await A(async () => {
    M.quiet(0); await new Promise(r => setTimeout(r, 200));
    Splitsky.Music.n = Splitsky.LOOP - 4; M.log.length = 0;
    await new Promise(r => setTimeout(r, 1800));
    const L = M.log.slice(), st = Splitsky.Music.stepLen('game', false);
    return { n: L.map(e => e.n), off: Math.max(...L.slice(1).map((e, i) => Math.abs(e.t - L[i].t - st))), late: L.filter(e => e.t < e.now).length };
  });
  const wrapAt = grid.n.indexOf(0);
  check('music: loop start is on the beat, notes are scheduled ahead', wrapAt === 4 && grid.off < 1e-6 && grid.late === 0, JSON.stringify(grid));
  const stall = await A(async () => {
    M.log.length = 0; const end = performance.now() + 900; while (performance.now() < end); // main thread blocked
    await new Promise(r => setTimeout(r, 300));
    const burst = {}; M.log.forEach(e => { const k = e.now.toFixed(3); burst[k] = (burst[k] || 0) + 1; });
    return { late: M.log.filter(e => e.t < e.now).length, max: Math.max(...Object.values(burst)) };
  });
  check('music: no burst of late notes after a stall', stall.late === 0 && stall.max <= 3, JSON.stringify(stall));
  const hurry = await A(async () => { Splitsky.game.time = 9.5; await new Promise(r => setTimeout(r, 200)); const a = M.log[M.log.length - 1].hurry; M.quiet(0); await new Promise(r => setTimeout(r, 400)); return [a, M.log[M.log.length - 1].hurry]; });
  check('music: speeds up in the last 10 seconds only', hurry[0] === true && hurry[1] === false, hurry.join());
  const frz = await A(async () => { const f = () => Math.round(Splitsky.Snd.g.tone.frequency.value); Splitsky.game.freezeT = 5; await new Promise(r => setTimeout(r, 500)); const a = f(); Splitsky.game.freezeT = 0; await new Promise(r => setTimeout(r, 1000)); return [a, f()]; });
  check('music: muffled during time stop, clear again after', frz[0] < 1200 && frz[1] > 10000, frz.join(' -> ') + ' Hz');
  const duck = await A(async () => { M.quiet(0); await new Promise(r => setTimeout(r, 500)); const v = () => Splitsky.Snd.g.music.gain.value; const a = v(); M.sfx(); await new Promise(r => setTimeout(r, 200)); const b = v(); await new Promise(r => setTimeout(r, 2000)); return [a, b, v()].map(x => +x.toFixed(2)); });
  check('music: steps back for important sounds', duck[0] > 0.9 && duck[1] < 0.6 && duck[2] > 0.9, duck.join(' -> '));

  // ends of a level: music gives way
  for (const s of ['clear', 'timeup', 'gameover', 'victory']) {
    const r = await A(async s => { M.quiet(0); await new Promise(r => setTimeout(r, 150)); const was = Splitsky.Music.track; Splitsky.setState(s); await new Promise(r => setTimeout(r, 60)); M.log.length = 0; await new Promise(r => setTimeout(r, 250)); return [was, Splitsky.Music.track, M.log.length]; }, s);
    check('music: stops for ' + s, r[0] === 'game' && r[1] === null && r[2] === 0, r.join());
  }

  // pause and background
  await A(() => { M.quiet(0); Splitsky.Music.n = 100; }); await sleep(400);
  await page.keyboard.press('p'); await sleep(900);
  const pz = await A(async () => ({ ...(await M.hear()), at: Splitsky.Music.n }));
  check('music: silent while paused', pz.p === 0 && pz.n === 0, JSON.stringify(pz));
  await page.keyboard.press('p'); await sleep(200);
  const rs = await A(async () => { const first = M.log[0]; return { first: first && first.n, ...(await M.hear()) }; });
  check('music: resumes at the bar where it was paused', rs.p > 0.003 && rs.first === 96, JSON.stringify(rs));
  const hide = h => A(h => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => h }); document.dispatchEvent(new Event('visibilitychange')); }, h);
  await A(() => Splitsky.setState('title')); await sleep(400);
  await hide(true); await sleep(200);
  const bg = await A(async () => { M.log.length = 0; await new Promise(r => setTimeout(r, 400)); return [Splitsky.Snd.ac.state, Splitsky.Music.track, M.log.length].join(); });
  await hide(false); await sleep(300);
  const fg = await A(() => M.hear(900));
  check('music: stops in the background and returns', bg === 'suspended,,0' && fg.p > 0.003 && fg.track === 'title', bg + ' ' + JSON.stringify(fg));

  // ---- 3. switches
  const click = id => A(id => document.getElementById(id).dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true })), id);
  const st = () => A(async () => { const S = Splitsky, ls = k => String(localStorage.getItem('splitsky.' + k)); for (let i = 0; i < 4; i++) await new Promise(r => requestAnimationFrame(r)); await new Promise(r => setTimeout(r, 120)); return [S.Music.track ? 'M' : '-', M.sfx() ? 'S' : '-', ls('music'), ls('sfx'), ls('muted'), document.getElementById('sMusic').textContent.slice(-1), document.getElementById('sSfx').textContent.slice(-1)].join(' '); });
  const is = async (name, want) => { const r = await st(); check(name, r === want, r); };
  await A(() => { localStorage.clear(); }); await click('bSet');
  await click('sMusic'); await is('music off alone: effects still play', '- S false null null 關 開');
  await click('sMusic'); await click('sSfx'); await is('effects off alone: music still plays', 'M - true false null 開 關');
  await sleep(1500);
  const only = await A(async () => { Splitsky.Snd.lastAt = {}; for (const n in Splitsky.SFX) Splitsky.Snd.play(n, n === 'block' ? 'plat' : 1); return M.hear(900); });
  check('effects off: music is what you hear', only.p > 0.003 && only.p < 0.3, JSON.stringify(only));
  await page.keyboard.press('m');
  const q = await A(async () => { await new Promise(r => setTimeout(r, 200)); return M.peak(500); });
  check('M key: output is zero', q === 0, 'peak ' + q);
  await is('M key mutes everything and keeps both switches', '- - true false true 關 關');
  await page.keyboard.press('m'); await click('bSet'); await is('M key again: back to music only', 'M - true false false 開 關');
  await click('sMusic'); await is('both off', '- - false false false 關 關');
  await page.keyboard.press('m'); await click('bSet'); await is('M key with both off turns both on', 'M S true true false 開 開');

  // ---- 4. saved settings, including those from before the music existed
  const boot = async saved => { await A(s => { localStorage.clear(); for (const k in s) localStorage.setItem('splitsky.' + k, s[k]); }, saved); await sleep(400); await page.reload(); await page.keyboard.press('ArrowRight'); await sleep(500); return A(() => { const S = Splitsky; return [S.Music.track ? 'M' : '-', S.Snd.play('life') ? 'S' : '-', S.Snd.g.out.gain.value].join(' '); }); };
  const old1 = await boot({ muted: 'true' });
  check('old muted setting: music and effects stay silent', old1 === '- - 0', old1);
  await page.keyboard.press('m'); await sleep(300);
  check('old muted setting: M turns both on', await A(() => Splitsky.Music.track === 'title' && Splitsky.Snd.play('life')));
  const old2 = await boot({ muted: 'true' });
  await click('bSet'); await click('sMusic'); await sleep(200);
  const one = await A(() => [Splitsky.Music.track, Splitsky.Snd.muted, Splitsky.Snd.on].join());
  check('old muted setting: music can be turned on by itself', old2 === '- - 0' && one === 'title,false,false', one);
  const o3 = await boot({ muted: 'false' }), o4 = await boot({ music: 'false' }), o5 = await boot({ sfx: 'false' });
  check('saved switches survive a reload', o3 === 'M S 1' && o4 === '- S 1' && o5 === 'M - 1', [o3, o4, o5].join(' | '));

  // ---- 5. cost: scheduling must be a tiny part of a 16.7 ms frame
  const cost = await A(async () => {
    const { Music, Snd } = Splitsky, tick = Music.tick; let sum = 0, n = 0, max = 0;
    Splitsky.loadLevel(9, false); Splitsky.setState('playing'); Splitsky.game.player.invuln = 999; Splitsky.game.time = 9; Music.on = true;
    Music.tick = function () { const a = performance.now(); tick.call(this); const d = performance.now() - a; sum += d; n++; max = Math.max(max, d); };
    await new Promise(r => setTimeout(r, 3000)); Music.tick = tick;
    return { avg: +(sum / n).toFixed(3), max: +max.toFixed(2), n };
  });
  check('music: scheduling costs under 1 ms per frame', cost.n > 20 && cost.avg < 1, JSON.stringify(cost));
  check('no JS errors (music)', errors.length === 0, errors.join(' | '));
  await page.close();
}

async function audioSuite(browser) {
  const page = await browser.newPage(), errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.setViewport({ width: 1000, height: 640 });
  await page.goto(URL);
  const A = (fn, ...a) => page.evaluate(fn, ...a);

  // ---- 1. offline rendering through the real compressor and limiter
  const lv = await A(async () => {
    const { Snd, SFX } = Splitsky, SR = 44000, AT = 0.5; // sounds start at AT, once the compressor has settled
    const render = async (list, secs = 2) => {
      const ac = new OfflineAudioContext(1, SR * (secs + AT), SR), g = Snd.graph(ac, false);
      ac.suspend(AT).then(() => { for (const [n, a] of list) Snd.emit(g, n, a); ac.resume(); });
      return (await ac.startRendering()).getChannelData(0).slice(SR * AT);
    };
    const stat = d => {
      let peak = 0, loud = 0, end = 0; const w = SR / 20;
      for (let i = 0; i < d.length; i++) { const a = Math.abs(d[i]); if (a > peak) peak = a; if (a > 0.002) end = i; }
      for (let i = 0; i + w <= d.length; i += w / 2) { let e = 0; for (let j = 0; j < w; j++) e += d[i + j] ** 2; loud = Math.max(loud, Math.sqrt(e / w)); }
      return { peak: +peak.toFixed(3), loud: +loud.toFixed(4), end: +(end / SR).toFixed(2) };
    };
    const args = { bounce: [0, 1, 2, 3], pop: [0, 1, 2, 3], block: ['plat', 'ceil'], count: [10, 5, 1], tally: [0, 1], freezeTick: [true, false] };
    const each = {};
    for (const n in SFX) for (const a of args[n] || [undefined]) each[a === undefined ? n : n + ':' + a] = stat(await render([[n, a]]));
    const worst = stat(await render(Object.keys(SFX).map(n => [n, (args[n] || [])[0]])));
    // pitch of a bounce: zero crossings
    const pitch = [];
    for (const s of [0, 1, 2, 3]) { const d = await render([['bounce', s]]); let z = 0; const n = Math.round(SR * 0.05); for (let i = 1; i < n; i++) if (d[i - 1] < 0 !== d[i] < 0) z++; pitch.push(Math.round(z / 2 / 0.05)); }
    // pickup fingerprints: 24 frequency bands x 10 slices of 60 ms, compared pairwise by cosine similarity
    const kinds = ['rapid', 'double', 'shield', 'freeze', 'life'], fp = {};
    for (const k of kinds) {
      const d = await render([[k]]), v = [], n = SR * 0.06;
      for (let t = 0; t < 10; t++) for (let b = 0; b < 24; b++) {
        const w = 2 * Math.PI * 200 * Math.pow(2, b / 6) / SR; let re = 0, im = 0;
        for (let i = 0; i < n; i++) { const x = d[t * n + i]; re += x * Math.cos(w * i); im += x * Math.sin(w * i); }
        v.push(Math.hypot(re, im));
      }
      fp[k] = v;
    }
    let same = 0, pair = '';
    const dot = (a, b) => a.reduce((s, x, i) => s + x * b[i], 0);
    for (let i = 0; i < 5; i++) for (let j = i + 1; j < 5; j++) { const a = fp[kinds[i]], b = fp[kinds[j]], c = dot(a, b) / Math.sqrt(dot(a, a) * dot(b, b)); if (c > same) { same = c; pair = kinds[i] + '/' + kinds[j]; } }
    return { each, worst, pitch, same: +same.toFixed(2), pair, count: Object.keys(SFX).length };
  });
  const E = lv.each, names = Object.keys(E);
  console.log('levels ' + JSON.stringify(E));
  const quiet = names.filter(n => E[n].peak < 0.01 || E[n].loud < 0.003), clipped = names.filter(n => E[n].peak >= 0.96);
  check(`all ${lv.count} sounds render audibly`, quiet.length === 0, quiet.join(' '));
  check('no sound clips', clipped.length === 0, 'loudest peak ' + Math.max(...names.map(n => E[n].peak)));
  check('every sound ends by itself within 1.6 s', names.every(n => E[n].end < 1.6));
  check('all sounds at once stay below clipping', lv.worst.peak < 0.96 && lv.worst.peak > 0.2, JSON.stringify(lv.worst));
  const minor = Math.max(...names.filter(n => /^(bounce|shoot|bolt|block|freezeTick)/.test(n)).map(n => E[n].loud));
  const major = ['hit', 'shieldHit', 'count:10', 'count:1', 'timeup', 'life'].map(n => [n, E[n].loud]);
  check('important sounds are at least 1.5x louder than bounces and shots', major.every(q => q[1] >= minor * 1.5), `minor max ${minor}, ${JSON.stringify(major)}`);
  check('bigger balls bounce lower', lv.pitch[0] > lv.pitch[1] && lv.pitch[1] > lv.pitch[2] && lv.pitch[2] > lv.pitch[3], lv.pitch.join(' > ') + ' Hz');
  check('five pickups are distinguishable', lv.same < 0.8, `closest ${lv.pair} ${lv.same}`);
  check('extra life is the most prominent pickup', ['rapid', 'double', 'shield', 'freeze'].every(k => E.life.loud > E[k].loud && E.life.end >= E[k].end), ['life', 'rapid', 'double', 'shield', 'freeze'].map(k => k + ' ' + E[k].loud).join(' '));

  // ---- 2. events -> sounds, on simulated time so that throttling is deterministic
  await A(() => {
    localStorage.clear(); Splitsky.Music.on = false; // effects only; musicSuite covers the music
    const { Snd, game: g, update } = Splitsky, T = window.T = { log: [], t: 1000, real: Snd.clock };
    Snd.onPlay = (n, a, ok) => T.log.push({ n, a, ok, t: Snd.clock() });
    T.sim = on => { Snd.clock = on ? () => T.t : T.real; Snd.lastAt = {}; Snd.live = []; };
    T.run = (secs, each) => { for (let i = 0; i < secs * 60; i++) { T.t += 1 / 60; if (each) each(g); update(1 / 60); } };
    T.lv = (i = 0) => { Splitsky.loadLevel(i, false); Splitsky.setState('playing'); g.player.invuln = 999; g.plats = []; g.items = []; g.shots = []; g.player.weapon = 'normal'; g.player.weaponT = 0; g.freezeT = 0; g.balls = [Splitsky.makeBall(0, 60, 1, 200)]; T.log.length = 0; Snd.lastAt = {}; Snd.live = []; };
    T.n = (n, all) => T.log.filter(e => e.n === n && (all || e.ok)).length;
    T.ev = fn => { T.sim(true); try { return fn(g, Snd); } finally { T.sim(false); } };
  });
  await page.keyboard.press('Enter');
  await sleep(300);
  check('audio context runs after the first key', await A(() => Splitsky.Snd.ac && Splitsky.Snd.ac.state === 'running'));
  check('starting a game plays start and get-ready', await A(() => T.n('start') === 1 && T.n('ready') === 1));
  // the audio device can stall for a moment when several browsers open it at once; the game stays silent then, on purpose
  const ticking = () => A(async () => { for (let i = 0; i < 100; i++) { const ac = Splitsky.Snd.ac, t = ac.currentTime; await new Promise(q => setTimeout(q, 60)); if (ac.currentTime > t) return; } });
  await ticking();
  check('ready -> playing plays go once', await A(() => T.ev(g => { Splitsky.loadLevel(0, false); T.log.length = 0; Splitsky.Snd.lastAt = {}; T.run(2); return T.n('go'); })) === 1);

  const once = async (name, fn, want) => { await ticking(); const r = await A(new Function('return T.ev((g) => {' + fn + '})')); check(name, want ? want(r) : r === 1, JSON.stringify(r)); };
  await once('ball hitting the floor bounces with its size', `T.lv(); g.balls = [Splitsky.makeBall(3, 400, 1, 380)]; T.run(0.9); return T.log.filter(e => e.n === 'bounce').map(e => e.a)`, r => r.length >= 1 && r.every(a => a === 3));
  await once('ball hitting a side wall bounces', `T.lv(); const b = Splitsky.makeBall(1, Splitsky.getW() - 60, 1, 150); b.vy = -100; g.balls = [b]; T.run(0.45); return T.n('bounce')`, r => r >= 1);
  await once('ball hitting a platform bounces', `T.lv(); g.plats = [{ x: 300, y: 250, w: 200, h: 16 }]; const b = Splitsky.makeBall(1, 340, 1, 200); b.vy = 0; g.balls = [b]; T.run(0.6); return T.n('bounce')`, r => r >= 1);
  await once('beam hits the ceiling', `T.lv(); g.shots = [{ kind: 'wire', x: 700, top: 100, base: 470, t: 0 }]; T.run(0.3); return T.log.filter(e => e.n === 'block').map(e => e.a)`, r => r.join() === 'ceil');
  await once('beam hits a platform', `T.lv(); g.plats = [{ x: 600, y: 250, w: 150, h: 16 }]; g.shots = [{ kind: 'wire', x: 700, top: 400, base: 470, t: 0 }]; T.run(0.4); return T.log.filter(e => e.n === 'block').map(e => e.a)`, r => r.join() === 'plat');
  await once('popping a ball plays pop, not a beam or bounce sound', `T.lv(); g.balls = [Splitsky.makeBall(2, 500, 1, 200)]; g.shots = [{ kind: 'wire', x: 500, top: 180, base: 470, t: 0 }]; T.run(0.02); return [T.n('pop'), T.n('block'), T.n('bounce', true)]`, r => r.join() === '1,0,0');
  await once('item appears', `T.lv(); Splitsky.spawnItem(700, 200, 'shield'); return T.n('itemDrop')`);
  await once('item vanishes', `T.lv(); g.player.x = 60; Splitsky.spawnItem(700, 200, 'shield'); g.items[0].life = 0.1; T.run(0.3); return T.n('itemGone')`);
  for (const k of ['rapid', 'double', 'shield', 'freeze', 'life'])
    await once(`pickup ${k} plays only its own sound`, `T.lv(); Splitsky.spawnItem(g.player.x, 440, '${k}'); T.run(0.05); return T.log.filter(e => ['rapid','double','shield','freeze','life'].includes(e.n) && e.ok).map(e => e.n)`, r => r.join() === k);
  for (const k of ['rapid', 'double'])
    await once(`${k} warns 2 s before it ends, then ends`, `T.lv(); g.player.weapon = '${k}'; g.player.weaponT = 3; T.run(3.2); return T.log.filter(e => /^weapon/.test(e.n)).map(e => [e.n, e.t])`, r => r.length === 2 && r[0][0] === 'weaponSoon' && r[1][0] === 'weaponEnd' && Math.abs(r[1][1] - r[0][1] - 2) < 0.1);
  await once('time stop ticks, warns and ends', `T.lv(); g.freezeT = 4; T.run(4.2); return ['freezeTick', 'freezeSoon', 'freezeEnd'].map(n => T.n(n))`, r => r[0] >= 5 && r[0] <= 7 && r[1] === 1 && r[2] === 1);
  await once('getting hurt', `T.lv(); g.player.invuln = 0; g.player.shield = false; g.lives = 3; g.balls = [Splitsky.makeBall(1, g.player.x, 1, 440)]; T.run(0.02); return T.n('hit')`);
  await once('shield absorbs a hit', `T.lv(); g.player.invuln = 0; g.player.shield = true; g.balls = [Splitsky.makeBall(1, g.player.x, 1, 440)]; T.run(0.02); return [T.n('shieldHit'), T.n('hit')]`, r => r.join() === '1,0');
  await once('last 10 seconds get faster and time-up has its own sound', `T.lv(); g.lives = 3; g.time = 10.5; T.run(10.7); const c = T.log.filter(e => e.n === 'count' && e.ok), per = {}; c.forEach(e => per[e.a] = (per[e.a] || 0) + 1); return { per, timeup: T.n('timeup'), hit: T.n('hit') }`, r => r.per[10] === 1 && r.per[6] === 1 && r.per[5] === 2 && r.per[4] === 2 && r.per[3] >= 3 && r.per[1] >= 3 && r.timeup === 1 && r.hit === 0);
  await once('clear, bonus tally and a beaten record', `T.lv(); g.best = 50; g.newBest = false; g.score = 10; g.time = 40; g.balls = []; T.run(3); return ['clear', 'tally', 'tallyEnd', 'best'].map(n => T.n(n))`, r => r[0] === 1 && r[1] >= 5 && r[2] === 1 && r[3] === 1);
  await once('no record sound without a new record', `T.lv(); g.best = 999999; g.newBest = false; g.score = 10; g.time = 20; g.balls = []; T.run(3); return T.n('best')`, r => r === 0);
  await once('title demo is silent', `Splitsky.setState('title'); T.log.length = 0; T.run(5); return T.log.length`, r => r === 0);
  // 30 balls for 10 s
  const th = await A(() => T.ev(g => {
    T.lv(); g.time = 60; g.balls = []; for (let i = 0; i < 30; i++) g.balls.push(Splitsky.makeBall(i % 4, 60 + i * 22, i % 2 ? 1 : -1, 120 + i * 7));
    let most = 0; T.run(10, g => { g.player.invuln = 9; most = Math.max(most, Splitsky.Snd.live.length); });
    const b = T.log.filter(e => e.n === 'bounce'), ok = b.filter(e => e.ok); let gap = 9;
    for (let i = 1; i < ok.length; i++) gap = Math.min(gap, ok[i].t - ok[i - 1].t);
    return { asked: b.length, played: ok.length, gap: +gap.toFixed(3), most };
  }));
  check('30 balls: bounce sounds are throttled', th.asked > th.played * 1.5 && th.played <= 112 && th.played > 20 && th.gap >= 0.089 && th.most <= 8, JSON.stringify(th));

  // ---- 3. the live output: pause, mute, suspend, background
  await A(() => { // peak of what reaches the speakers over the next ms
    T.peak = ms => new Promise(res => {
      const S = Splitsky.Snd, an = S.ac.createAnalyser(); an.fftSize = 4096; S.g.out.connect(an);
      const d = new Float32Array(4096), t0 = performance.now(); let p = 0;
      const id = setInterval(() => { an.getFloatTimeDomainData(d); for (const x of d) p = Math.max(p, Math.abs(x)); if (performance.now() - t0 > ms) { clearInterval(id); try { S.g.out.disconnect(an); } catch (_) {} res(+p.toFixed(4)); } }, 20);
    });
    T.lv(); Splitsky.game.time = 60;
  });
  await page.waitForFunction(() => Splitsky.Snd.ac.currentTime > 0.3, { timeout: 15000 });
  const audible = () => A(() => { const p = T.peak(250); Splitsky.Snd.lastAt = {}; Splitsky.Snd.play('life'); return p; });
  const loud0 = await audible();
  check('live output is audible', loud0 > 0.02, 'peak ' + loud0);
  await A(() => { T.lv(); Splitsky.game.freezeT = 4; Splitsky.Snd.play('life'); Splitsky.Snd.play('timeup'); });
  await page.keyboard.press('p');
  const paused = await A(async () => { const st = Splitsky.game.state; await new Promise(r => setTimeout(r, 350)); T.log.length = 0; const p = await T.peak(500); return { st, p, n: T.log.length }; });
  check('pause silences everything', paused.st === 'paused' && paused.p === 0 && paused.n === 0, JSON.stringify(paused));
  await page.keyboard.press('p');
  await sleep(700);
  check('resume plays and the game sounds continue', await A(() => T.n('resume') === 1 && T.n('freezeTick') >= 1));

  await page.keyboard.press('m');
  const muted = await A(async () => {
    T.log.length = 0; const S = Splitsky.Snd, p = T.peak(600);
    for (const n in Splitsky.SFX) S.play(n, n === 'block' ? 'plat' : 1);
    return { p: await p, asked: T.log.length, played: T.log.filter(e => e.ok).length, saved: localStorage.getItem('splitsky.muted') };
  });
  check('muted: nothing plays, output is zero', muted.p === 0 && muted.played === 0 && muted.asked >= lv.count && muted.saved === 'true', JSON.stringify(muted));
  await page.keyboard.press('m');
  await sleep(100);
  const un = await audible();
  check('unmute restores sound', un > 0.02, 'peak ' + un);

  await A(() => Splitsky.Snd.ac.suspend());
  const heldBack = await A(async () => { await new Promise(r => setTimeout(r, 600)); return Splitsky.Snd.play('life') === false; });
  await page.keyboard.press('ArrowLeft'); await sleep(300);
  const back1 = await audible();
  check('suspended context wakes on the next key', heldBack && back1 > 0.02, `held back ${heldBack}, peak ${back1}`);
  const hide = h => A(h => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => h }); document.dispatchEvent(new Event('visibilitychange')); }, h);
  await A(() => { T.lv(); });
  await hide(true); await sleep(200);
  const bg = await A(() => [Splitsky.game.state, Splitsky.Snd.ac.state, Splitsky.Snd.play('life')].join());
  await hide(false); await sleep(300);
  const back2 = await audible();
  check('background: paused and silent, sound returns afterwards', bg === 'paused,suspended,false' && back2 > 0.02, `${bg}, peak ${back2}`);
  // iOS: state 'interrupted', resume() refused -> the next gesture must build a working context
  await A(() => { const ac = Splitsky.Snd.ac; T.old = ac; Object.defineProperty(ac, 'state', { get: () => 'interrupted' }); ac.resume = () => Promise.reject(new Error('InvalidStateError')); });
  await page.keyboard.press('ArrowLeft'); await sleep(1000);
  await page.keyboard.press('ArrowLeft'); await sleep(300);
  const back3 = await audible();
  check('interrupted context that cannot resume is replaced', back3 > 0.02 && await A(() => Splitsky.Snd.ac !== T.old), 'peak ' + back3);

  // ---- 4. interface sounds
  const heard = async (name, act, want) => { await A(() => { T.log.length = 0; Splitsky.Snd.lastAt = {}; }); await act(); const r = await A(() => T.log.filter(e => e.ok).map(e => e.n)); check(name, r.includes(want), r.join()); };
  const click = id => () => A(id => document.getElementById(id).dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true })), id);
  await A(() => Splitsky.setState('title'));
  await heard('opening settings has a sound', click('bSet'), 'open');
  await heard('changing a setting has a sound', click('sDragP'), 'step');
  await heard('closing settings has a sound', click('sClose'), 'close');
  await heard('changing difficulty has a sound', () => page.keyboard.press('ArrowRight'), 'ui');
  check('no JS errors (audio)', errors.length === 0, errors.join(' | '));
}

// ---- saves from versions with three difficulties: 困難 (hard) is gone, 地獄 (hell) is now 挑戰 with the same key
async function diffSuite(browser) {
  const runs = '{"score":900,"room":5}';
  const cases = [
    ['nothing saved', {}, 'normal', 0],
    ['last used normal', { diff: '"normal"', 'best.normal': '111', 'best.hard': '222', 'best.hell': '333' }, 'normal', 111],
    ['last used hard', { diff: '"hard"', 'best.normal': '111', 'best.hard': '222', 'best.hell': '333' }, 'normal', 111],
    ['last used hard, no other record', { diff: '"hard"', 'best.hard': '222' }, 'normal', 0],
    ['last used hell', { diff: '"hell"', 'best.normal': '111', 'best.hard': '222', 'best.hell': '333' }, 'hell', 333],
    ['hard in the roguelike mode', { diff: '"hard"', mode: '"rogue"', 'rogue.best.hard': runs, 'rogue.best.hell': runs, 'best.hell': '333' }, 'normal', 0],
    ['hell in the roguelike mode', { diff: '"hell"', mode: '"rogue"', 'rogue.best.hard': runs, 'rogue.best.hell': runs, 'best.hell': '333' }, 'hell', 900],
    ['unreadable difficulty', { diff: '"constructor"', 'best.hell': '333' }, 'normal', 0],
    ['broken save', { diff: '{oops', 'best.hell': '333' }, 'normal', 0],
  ];
  await Promise.all(cases.map(async ([name, saved, diff, best]) => {
    const ctx = await (browser.createBrowserContext || browser.createIncognitoBrowserContext).call(browser), p = await ctx.newPage();
    await p.evaluateOnNewDocument(s => { for (const k in s) localStorage.setItem('splitsky.' + k, s[k]); }, saved);
    await p.goto(URL); await p.waitForFunction(() => window.Splitsky);
    const r = await p.evaluate(() => { const S = Splitsky, out = { diff: S.game.diff, best: S.game.best, saved: { ...localStorage }, pills: S.diffPills().map(q => S.DIFFS[q.k].name).join(), text: /困難|地獄/.test(document.body.innerText + Object.values(S.DIFFS).map(d => d.name + d.desc)) }; S.setDifficulty('hell'); out.hell = S.game.best; S.startGame(); out.start = S.game.lives + ' ' + S.game.diff; return out; });
    const rogue = saved.mode === '"rogue"', hell = saved[(rogue ? 'rogue.' : '') + 'best.hell'], kept = Object.keys(saved).filter(k => k !== 'diff').every(k => r.saved['splitsky.' + k] === saved[k]);
    check(`old save: ${name}`, r.diff === diff && r.best === best && r.pills === '普通,挑戰' && !r.text && kept && r.hell === (hell ? rogue ? 900 : 333 : 0) && r.start === '1 hell'
      && (r.saved['splitsky.diff'] === undefined || ['"normal"', '"hell"', '{oops'].includes(r.saved['splitsky.diff'])), JSON.stringify(r));
    await ctx.close();
  }));
}

// ---- toolbar, help panel and title screen, on any layout
const BAR = ['bPause', 'bSet', 'bMute', 'bHelp'];
const barState = p => p.evaluate(async BAR => {
  for (let i = 0; i < 4; i++) await new Promise(r => requestAnimationFrame(r));
  const cv = document.getElementById('cv').getBoundingClientRect(), B = BAR.map(id => { const e = document.getElementById(id), r = e.getBoundingClientRect(); return { id, x: r.left, y: r.top, w: r.width, h: r.height, on: getComputedStyle(e).visibility === 'visible', label: e.getAttribute('aria-label'), text: e.textContent.trim() }; });
  return { state: Splitsky.game.state, vis: B.filter(b => b.on).map(b => b.id).join(), pos: B.map(b => Math.round(b.x) + ':' + Math.round(b.y)).join(' '), silent: Splitsky.Snd.silent(),
    ok: B.every((b, i) => b.w >= 44 && b.h >= 44 && b.label && !b.text && b.x >= 0 && b.y >= 0 && b.x + b.w <= innerWidth + 0.5 && b.y + b.h <= innerHeight + 0.5 && (b.x >= cv.right || b.y >= cv.bottom)
      && (!i || Math.abs(b.x - B[i - 1].x) + Math.abs(b.y - B[i - 1].y) < 60)),
    // a row ends at the right edge of the game, a column starts at its top; the pause slot is at the free end
    lined: B[0].y === B[3].y ? Math.abs(B[3].x + B[3].w - cv.right) < 1 && B.every((b, i) => !i || b.x > B[i - 1].x) : Math.abs(B[3].y - cv.top) < 1 && B.every((b, i) => !i || b.y < B[i - 1].y),
    open: ['help', 'settings'].filter(id => document.getElementById(id).classList.contains('open')).join() };
}, BAR);
async function toolbarChecks(p, name, tap, shot) {
  const set = st => p.evaluate(st => { if (st === 'title') return Splitsky.setState('title'); Splitsky.loadLevel(0, false); Splitsky.setState('playing'); Splitsky.game.freezeT = 1e9; Splitsky.game.player.invuln = 999; }, st);
  await set('title'); const home = await barState(p);
  await set('playing'); const play = await barState(p);
  check(name + ': toolbar is pause / settings / sound / ?, 44 px, outside the game', home.ok && play.ok && play.vis === BAR.join(), JSON.stringify(play));
  check(name + ': pause is hidden on the title screen and nothing moves', home.vis === 'bSet,bMute,bHelp' && home.lined && home.pos === play.pos, home.vis + ' | ' + home.pos + ' | ' + play.pos);
  const res = [];
  for (const st of ['title', 'playing']) for (const [btn, id, close] of [['#bHelp', 'help', '#hClose'], ['#bSet', 'settings', '#sClose']]) for (const how of ['button', 'outside', 'Escape']) {
    await set(st); await barState(p); await tap(btn); const a = await barState(p);
    if (how === 'button') await tap(close); else if (how === 'Escape') await p.keyboard.press('Escape');
    else await p.evaluate(id => document.getElementById(id).dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true })), id);
    const b = await barState(p), want = st === 'title' ? 'title' : 'paused';
    if (a.open !== id || a.state !== want || b.open || b.state !== want) res.push([st, id, how, a.open, a.state, b.open, b.state].join('/'));
  }
  check(name + ': help and settings open, pause the game, and close three ways to the pause screen', res.length === 0, res.join(' '));
  const mute = [];
  for (const st of ['title', 'playing', 'paused']) {
    await set(st === 'title' ? 'title' : 'playing'); if (st === 'paused') { await barState(p); await tap('#bPause'); }
    const off = async () => { await tap('#bMute'); const b = await barState(p); return p.evaluate(b => [b.state, b.silent, document.getElementById('bMute').classList.contains('off'), document.getElementById('sMusic').textContent, document.getElementById('sSfx').textContent].join(), b); };
    mute.push(await off(), await off());
    if (mute.slice(-2).join('|') !== `${st},true,true,音樂：關,音效：關|${st},false,false,音樂：開,音效：開`) mute.push('BAD');
  }
  check(name + ': the sound button works everywhere and agrees with the two switches', !mute.includes('BAD'), mute.join('|'));
  await set('playing'); await barState(p); await tap('#bPause'); const p1 = await barState(p); await tap('#bPause'); const p2 = await barState(p);
  check(name + ': pause button pauses and continues', p1.state === 'paused' && p2.state === 'playing', p1.state + ' ' + p2.state);
  await tap('#bHelp');
  const help = await p.evaluate(() => { const e = document.querySelector('#help .panel'), r = e.getBoundingClientRect(), t = e.innerText; e.scrollTop = 1e6; const last = [...e.querySelectorAll('.tch,.dsk')].filter(x => x.offsetParent).pop().getBoundingClientRect(), c = document.getElementById('hClose').getBoundingClientRect();
    return { fits: r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth, end: last.bottom <= r.bottom + 1 && c.top >= r.top && c.bottom <= r.bottom, items: ['連射', '雙發', '護盾', '暫停時間', '加命'].every(n => t.includes(n)), touch: t.includes('拖曳＋'), keys: t.includes('Enter'), split: t.includes('一分為二') }; });
  const isT = await p.evaluate(() => document.body.classList.contains('touch'));
  check(name + ': help is complete and can be read to the end', help.fits && help.end && help.items && help.split && help.touch === isT && help.keys === !isT, JSON.stringify(help));
  if (shot) await p.screenshot({ path: shot });
  await tap('#hClose');
  // title: collect what is drawn, then let the demo balls bounce for a minute
  await set('title');
  const t = await p.evaluate(async () => {
    const box = [], C = CanvasRenderingContext2D.prototype, ft = C.fillText, res = { bad: [], texts: [] }, W = Splitsky.getW();
    for (const d of ['normal', 'hell']) {
      Splitsky.setDifficulty(d); await new Promise(r => requestAnimationFrame(r)); const seen = {};
      C.fillText = function (s, x, y) { const m = this.measureText(s); seen[s] = { s, x0: x - m.width / 2, x1: x + m.width / 2, y0: y - m.actualBoundingBoxAscent, y1: y + m.actualBoundingBoxDescent }; return ft.apply(this, arguments); };
      await new Promise(r => requestAnimationFrame(r)); await new Promise(r => requestAnimationFrame(r)); C.fillText = ft;
      const T = Object.values(seen), P = Splitsky.diffPills().map(q => ({ s: 'pill', x0: q.x, x1: q.x + q.w, y0: q.y, y1: q.y + q.h })), names = Object.values(Splitsky.DIFFS).map(q => q.name);
      if (d === 'normal') res.texts = T.map(b => b.s);
      const free = [...T.filter(b => !names.includes(b.s)), ...P];
      free.forEach((a, i) => { if (a.y1 > 466 || a.x0 < 0 || a.x1 > W) res.bad.push('out ' + a.s); free.slice(i + 1).forEach(b => { if (a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1) res.bad.push(a.s + ' x ' + b.s); }); });
      box.push(...free);
    }
    Splitsky.setDifficulty('normal');
    for (let i = 0; i < 3600; i++) { Splitsky.update(1 / 60); for (const b of Splitsky.game.demo) { const r = Splitsky.SIZES[b.s].r; for (const q of box) if (b.x + r > q.x0 && b.x - r < q.x1 && b.y + r > q.y0 - 4 && b.y - r < q.y1 + 4) res.bad.push('ball x ' + q.s); } }
    res.bad = [...new Set(res.bad)]; return res;
  });
  check(name + ': title screen has no overlaps, balls stay clear of text and buttons', t.bad.length === 0, t.bad.join(' | '));
  const ver = await p.evaluate(async () => { // the version sits in the floor strip on the title screen and is gone in the game
    const cv = document.getElementById('cv').getBoundingClientRect(), e = document.getElementById('ver'), r = document.getElementById('verTxt').getBoundingClientRect(), shown = [];
    for (const st of ['title', 'ready', 'playing', 'paused', 'gameover', 'title']) { if (st === 'ready') Splitsky.loadLevel(0, false); Splitsky.setState(st); for (let i = 0; i < 3; i++) await new Promise(q => requestAnimationFrame(q)); shown.push(e.offsetParent ? 1 : 0); }
    return { shown: shown.join(''), top: (r.top - cv.top) / cv.height * 500, in: r.left > cv.left && r.bottom <= cv.bottom, px: parseFloat(getComputedStyle(e).fontSize), text: e.innerText.trim() };
  });
  check(name + ': version is readable in the corner of the title screen only', ver.shown === '100001' && ver.top >= 469 && ver.in && ver.px >= 12 && /^(v\d+\.\d+\.\d+|開發版)$/.test(ver.text), JSON.stringify(ver));
  check(name + ': title screen shows only name, mode, difficulty, start and best', t.texts.length === 10 && t.texts.some(s => s.includes('開始')) && t.texts.some(s => s.includes('最高分')), t.texts.join(' / '));
}

// ---- version number and update notice. The local part serves real builds with GitHub's 10 minute browser cache.
async function versionSuite(browser) {
  const http = require('http'), os = require('os'), { execFileSync, spawnSync } = require('child_process'), { build } = require('../scripts/build.js');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'splitsky-')), site = n => path.join(tmp, n);
  const root = path.resolve(__dirname, '..'), ctx = () => (browser.createBrowserContext || browser.createIncognitoBrowserContext).call(browser);
  const phone = { width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
  const see = p => p.evaluate(() => { const b = document.getElementById('verNew'), r = b.getBoundingClientRect(), cv = document.getElementById('cv').getBoundingClientRect(); return { ver: document.getElementById('verTxt').textContent, note: b.offsetParent ? b.textContent : '', about: document.getElementById('about').textContent, inside: r.right <= cv.right && r.bottom <= cv.bottom + 1, state: Splitsky.game.state, url: location.pathname + location.search }; });

  if (process.env.GAME_URL) { // online copy: its label must match its own version.json
    const c = await ctx(), p = await c.newPage(); await p.setViewport(phone);
    await p.goto(URL); await sleep(800);
    const info = await p.evaluate(() => fetch('version.json?t=' + Date.now(), { cache: 'no-store' }).then(r => r.json())), s = await see(p);
    check('online: version, commit and time agree with version.json', s.ver === 'v' + info.version && s.about.includes(info.version) && s.about.includes(info.commit) && s.about.includes('台灣時間'), JSON.stringify([s, info]));
    check('online: no update notice on the newest version', s.note === '', s.note);
    await p.setRequestInterception(true);
    p.on('request', q => q.url().includes('version.json') ? q.respond({ contentType: 'application/json', body: '{"version":"99.0.0"}' }) : q.continue());
    await p.reload(); await sleep(800);
    check('online: a newer version is announced', (await see(p)).note === '有新版本，點一下更新');
    await p.tap('#verNew'); await sleep(1500); const f = await see(p);
    check('online: a tap keeps the page when the new version is not there', f.state === 'title' && f.note.includes('稍後') && f.ver === s.ver, JSON.stringify(f));
    await c.close(); return;
  }

  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
  const info = build(site('now'), { commit: 'abcdef0123456789', time: '2026-12-26T17:05:09Z' });
  build(site('next'), { version: '99.10.0', commit: '1234567aaaa', time: '2026-12-27T00:00:00Z' });
  const plain = f => fs.readFileSync(f, 'utf8').replace(/const BUILD = .*;/, '');
  check('build only adds version, commit and time to index.html', info.version === pkg && info.commit === 'abcdef0' && plain(site('now/index.html')) === plain(path.join(root, 'index.html')) && JSON.stringify(info) === fs.readFileSync(site('now/version.json'), 'utf8').trim(), JSON.stringify(info));

  let cur = 'now', json = 'ok', log = [];
  const srv = http.createServer((q, a) => {
    const f = q.url.split('?')[0] === '/game/version.json' ? 'version.json' : 'index.html'; log.push(f);
    if (f === 'version.json' && json !== 'ok') { if (json === 'drop') return q.socket.destroy(); a.writeHead(json === '404' ? 404 : 200); return a.end('<html>'); }
    a.writeHead(200, { 'Content-Type': f === 'index.html' ? 'text/html; charset=utf-8' : 'application/json', 'Cache-Control': 'max-age=600' });
    a.end(fs.readFileSync(path.join(site(cur), f)));
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${srv.address().port}/game/`, c = await ctx(), p = await c.newPage(), err = [];
  p.on('pageerror', e => err.push(e.message)); await p.setViewport(phone);
  const back = async () => { await p.evaluate(() => { for (const h of [true, false]) { Object.defineProperty(document, 'hidden', { configurable: true, get: () => h }); document.dispatchEvent(new Event('visibilitychange')); } }); await sleep(250); };
  await p.goto(url); await sleep(400);
  const s0 = await see(p);
  check('version on the title screen; version, commit and Taiwan time in the settings', s0.ver === 'v' + pkg && s0.about === `v${pkg}・abcdef0・2026-12-27 01:05（台灣時間）`, JSON.stringify(s0));
  check('same version online: no notice', s0.note === '' && log.includes('version.json'));
  await p.evaluate(() => { localStorage.setItem('splitsky.best.normal', '777'); localStorage.setItem('splitsky.ctl', '"dragtap"'); });
  await p.tap('#bSet'); await sleep(200); await p.screenshot({ path: OUT + '/mobile-settings-version.png' }); await p.tap('#sClose');
  const quietRes = [];
  for (json of ['drop', '404', 'html']) { await back(); const s = await see(p); quietRes.push(s.note + s.state); }
  await p.setOfflineMode(true); await back(); quietRes.push((s => s.note + s.state)(await see(p))); await p.setOfflineMode(false);
  check('failed or offline version checks are silent', quietRes.join() === 'title,title,title,title' && !err.length, quietRes.join() + err.join());
  json = 'ok'; cur = 'next';
  // in a game: nothing is asked and nothing is shown
  await p.evaluate(() => { Splitsky.startGame(); Splitsky.setState('playing'); Splitsky.game.player.invuln = 999; }); await sleep(100); log = [];
  await back(); const g = await see(p);
  check('no check and no notice during a game', log.length === 0 && g.note === '' && g.state === 'paused', JSON.stringify([log, g]));
  await p.evaluate(() => Splitsky.setState('title')); await back(); await sleep(200);
  const n = await see(p);
  check('back on the title screen a newer version is announced', n.note === '有新版本，點一下更新' && n.inside && n.ver === 'v' + pkg, JSON.stringify(n));
  await p.screenshot({ path: OUT + '/mobile-update.png' });
  log = []; await sleep(1200);
  check('nothing reloads by itself', log.length === 0 && (await see(p)).ver === 'v' + pkg, log.join());
  await p.setOfflineMode(true); await p.tap('#verNew'); await sleep(300); const off = await see(p); await p.setOfflineMode(false);
  check('update while offline keeps the page and can be tried again', off.note.includes('稍後') && off.ver === 'v' + pkg && off.state === 'title', JSON.stringify(off));
  log = []; await p.tap('#verNew'); await sleep(1500);
  const u = await see(p), pages = log.filter(f => f === 'index.html').length;
  check('one tap loads the new version once, past the browser cache, and the notice is gone', u.ver === 'v99.10.0' && u.note === '' && u.url === '/game/' && pages === 2, JSON.stringify([u, log]));
  check('saved data survives the update', await p.evaluate(() => Splitsky.game.best === 777 && Splitsky.ctl.mode === 'dragtap'));
  await p.goto('about:blank'); await p.goto(url); await sleep(400);
  check('opening the game again still gives the new version', (await see(p)).ver === 'v99.10.0');
  cur = 'now'; await back();
  check('an older version online is not offered', (await see(p)).note === '' && !err.length, err.join());
  await c.close();
  for (const [name, w, h] of [['320x568', 320, 568], ['568x320', 568, 320], ['1280x800', 1280, 800]]) { // the notice fits everywhere
    cur = 'now'; const c2 = await ctx(), q = await c2.newPage(); await q.setViewport({ width: w, height: h, isMobile: w < 900, hasTouch: w < 900 });
    await q.goto(url); await sleep(200); cur = 'next'; await q.evaluate(() => Splitsky.checkUpdate()); const s = await see(q);
    check('update notice fits ' + name, s.note !== '' && s.inside, JSON.stringify(s)); await c2.close();
  }
  srv.close();

  // the CI rule, on a throwaway repository
  const repo = site('repo'), git = (...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', ...a], { cwd: repo, stdio: 'pipe' });
  fs.mkdirSync(repo); git('init', '-q');
  const commit = (v, html, lock = v) => { for (const [f, t] of [['package.json', `{"version":"${v}"}`], ['package-lock.json', `{"version":"${lock}"}`], ['index.html', html]]) fs.writeFileSync(path.join(repo, f), t); git('add', '-A'); git('commit', '-q', '--allow-empty', '-m', 'x'); return spawnSync('node', [path.join(root, 'scripts/check-version.js'), repo]).status; };
  const rule = [commit('1.9.0', 'a'), commit('1.9.0', 'b'), commit('1.9.0', 'b'), commit('1.10.0', 'c'), commit('1.10.0', 'c'), commit('1.9.9', 'd'), commit('1.11.0', 'd', '1.10.0'), commit('1.11.0', 'd')];
  check('version rule: a changed game needs a higher version, and a later commit cannot hide it', rule.join() === '0,1,1,0,0,1,1,0', rule.join());
  fs.rmSync(tmp, { recursive: true, force: true });
}

(async () => {
  const browser = await puppeteer.launch({ executablePath: findChrome(), headless: 'new', args: ['--autoplay-policy=no-user-gesture-required', '--no-sandbox'] });
  const suite = process.env.SUITE || 'all';
  if (suite === 'all' || suite === 'version') await versionSuite(browser);
  if (suite === 'all' || suite === 'desktop') {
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
  check('ready -> playing', await page.waitForFunction(() => Splitsky.game.state === 'playing', { timeout: 8000 }).then(() => true, () => false));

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
  await g(() => { const G = Splitsky.game; G.balls = []; G.balls.push(Splitsky.makeBall(3, 100, 1, 150)); G.player.x = 700; G.player.cd = 0; G.items = []; G.shots = []; G.player.weapon = 'normal'; G.player.weaponT = 0; /* a random drop may have been picked up */ });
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
  checkPops('normal', sim);
  for (const dk of ['hell']) {
    const sr = await g(runBotSim, dk);
    console.log(`INFO bot on ${dk}:`, sr.map(r => `L${r.lv}:${r.state === 'clear' ? 'clear ' + r.simSeconds + '/' + r.limit + 's' : r.state}`).join(' '));
    check(`bot physics sane on ${dk}`, sr.every(r => r.bad === 0));
    checkPops(dk, sr);
  }

  // difficulty presets
  const dres = await g(() => {
    const G = Splitsky.game, out = {};
    for (const k of ['normal', 'hell']) {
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
  check('challenge: 1 life, no life item, 25% less time', dres.hell.lives === 1 && !dres.hell.life && dres.hell.time === Math.ceil(dres.normal.time * 0.75), JSON.stringify(dres.hell));
  check('challenge balls ~1.3x faster', Math.abs(dres.speedRatio - 1.3) < 0.05, 'ratio=' + dres.speedRatio.toFixed(3));
  // title: arrow keys change difficulty, best score is per difficulty
  await page.keyboard.press('ArrowRight'); await sleep(50);
  await page.screenshot({ path: OUT + '/title-challenge.png' });
  check('title -> right selects challenge', await g(() => Splitsky.game.diff) === 'hell');
  const picks = []; for (const k of ['ArrowRight', 'ArrowLeft', 'Digit1', 'Digit3', 'Digit2']) { await page.keyboard.press(k); picks.push(await g(() => Splitsky.game.diff)); }
  check('title: arrows go around both difficulties, keys 1 and 2 pick, 3 does nothing', picks.join() === 'normal,hell,normal,normal,hell', picks.join());
  const perDiff = await g(() => { const G = Splitsky.game; G.score = 777; G.best = 0; localStorage.removeItem('splitsky.best.hell'); localStorage.setItem('splitsky.best.normal', '5'); G.newBest = false;
    // saveBest via victory path
    Splitsky.loadLevel(0, false); G.score = 777; Splitsky.setState('playing'); G.balls = []; for (let i = 0; i < 240; i++) Splitsky.update(1 / 60);
    return { hell: +localStorage.getItem('splitsky.best.hell'), normal: +localStorage.getItem('splitsky.best.normal') }; });
  check('best score saved per difficulty', perDiff.hell >= 777 && perDiff.normal === 5, JSON.stringify(perDiff));
  await g(() => { localStorage.removeItem('splitsky.best.normal'); Splitsky.setDifficulty('normal'); Splitsky.setState('title'); });
  await page.keyboard.press('ArrowLeft'); await page.keyboard.press('ArrowLeft'); await sleep(50);
  await g(() => Splitsky.setDifficulty('normal'));
  // the opening balls are all there is: left alone until just before time-up, no ball appears or disappears
  const idle = await g(() => { const G = Splitsky.game, bad = []; let runs = 0;
    for (const d in Splitsky.DIFFS) { Splitsky.setDifficulty(d);
      Splitsky.LEVELS.forEach((L, i) => {
        Splitsky.loadLevel(i, false); Splitsky.setState('playing'); runs++;
        let n = 0;
        while (G.time > 0.1 && G.state === 'playing') { G.player.invuln = 999; Splitsky.update(1 / 60); n = Math.max(n, Math.abs(G.balls.length - L.balls.length)); }
        if (n || G.state !== 'playing' || G.time > 0.2) bad.push([d, i + 1, G.state, G.balls.length, L.balls.length].join('/'));
      });
    }
    Splitsky.setDifficulty('normal');
    return { runs, bad }; });
  check('no ball is ever added: 10 levels x 2 difficulties left alone until time-up', idle.runs === 20 && !idle.bad.length, JSON.stringify(idle));

  // victory & best score
  await g(() => { const G = Splitsky.game; G.score = 12345; G.best = 0; localStorage.removeItem('splitsky.best.normal'); Splitsky.loadLevel(9, false); Splitsky.setState('playing'); G.player.invuln = 999; G.player.x = 150; G.balls = [Splitsky.makeBall(0, G.player.x, 1, 300)]; G.balls[0].vx = 0; G.shots = []; G.player.cd = 0; });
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

  // desktop: keyboard only, the mouse does not move or fire, no touch settings button
  await page.evaluate(() => { const g = Splitsky.game; Splitsky.setState('playing'); g.balls = [Splitsky.makeBall(0, -1000, 1, 100)]; g.shots.length = 0; g.freezeT = 1e9; g.player.cd = 0; g.player.invuln = 999; });
  const dx0 = await page.evaluate(() => Splitsky.game.player.x);
  const cvr = await page.evaluate(() => { const r = document.getElementById('cv').getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width }; });
  await page.mouse.move(cvr.x + 100, cvr.y + 300); await page.mouse.down(); await page.mouse.move(cvr.x + 400, cvr.y + 300, { steps: 6 }); await page.mouse.up();
  await sleep(300);
  check('desktop: mouse drag/click does not move or fire', await page.evaluate(x => Math.abs(Splitsky.game.player.x - x) < 1 && Splitsky.game.shots.length === 0, dx0));
  await toolbarChecks(page, 'desktop', id => page.click(id), OUT + '/desktop-help.png');
  await page.evaluate(() => Splitsky.setState('title')); await sleep(100);
  await page.click('#bSet'); await sleep(100);
  await page.screenshot({ path: OUT + '/desktop-settings.png' });
  const dset = await page.evaluate(() => { const vis = s => [...document.querySelectorAll('#settings ' + s)].filter(e => e.offsetParent).length; return { sound: vis('#sMusic') + vis('#sSfx'), touch: vis('.tch') + vis('.modes') }; });
  check('desktop: settings show the sound switches only', dset.sound === 2 && dset.touch === 0, JSON.stringify(dset));
  await page.keyboard.press('Escape');
  const bar = await page.evaluate(() => { const box = id => document.getElementById(id).getBoundingClientRect(); return { titles: ['bHelp', 'bMute', 'bSet', 'bPause'].every(id => document.getElementById(id).title), below: box('bSet').top >= box('cv').bottom, hint: !!document.getElementById('hint') }; });
  check('desktop: toolbar sits below the game with tooltips, no key list', bar.titles && bar.below && !bar.hint, JSON.stringify(bar));
  // keyboard use of the panels: game keys do nothing behind them, a focused button takes Enter, and a clicked one does not keep Space
  await page.evaluate(() => { Splitsky.loadLevel(0, false); Splitsky.setState('playing'); Splitsky.game.freezeT = 1e9; Splitsky.game.player.invuln = 999; Splitsky.game.player.cd = 0; }); await sleep(80);
  await page.click('#bHelp'); await page.keyboard.press('Enter'); await page.keyboard.press('Space'); await page.keyboard.press('p'); await sleep(80);
  const behind = await page.evaluate(() => Splitsky.game.state + document.getElementById('help').classList.contains('open'));
  await page.keyboard.press('Escape'); await page.click('#bPause'); await sleep(80);
  await page.keyboard.press('Space'); await sleep(80);
  const fired = await page.evaluate(() => Splitsky.game.state + Splitsky.game.shots.length);
  await page.focus('#bSet'); await page.keyboard.press('Enter'); await sleep(80);
  const byKey = await page.evaluate(() => Splitsky.game.state + document.getElementById('settings').classList.contains('open'));
  check('desktop: keyboard and panels', behind === 'pausedtrue' && fired === 'playing1' && byKey === 'pausedtrue', [behind, fired, byKey].join());
  await page.keyboard.press('Escape'); await page.evaluate(() => Splitsky.setState('title')); await sleep(80);
  check('desktop: Esc closes settings', await page.evaluate(() => !document.getElementById('settings').classList.contains('open') && Splitsky.game.state === 'title'));
  check('no JS errors (desktop)', errors.length === 0, errors.join(' | '));

  }
  // ---------- toolbar, help and title on four phone layouts, one page each ----------
  if (suite === 'all' || suite === 'home') await diffSuite(browser);
  if (suite === 'all' || suite === 'home') {
    for (const [name, w, h, shot] of [['portrait 390x844', 390, 844, 'mobile-portrait'], ['landscape 844x390', 844, 390, 'mobile-landscape'], ['portrait 320x568', 320, 568], ['landscape 568x320', 568, 320]]) {
      const p = await browser.newPage(), err = []; p.on('pageerror', e => err.push(e.message));
      await p.setViewport({ width: w, height: h, deviceScaleFactor: 2, isMobile: true, hasTouch: true, isLandscape: w > h });
      await p.goto(URL); await sleep(300);
      await toolbarChecks(p, name, sel => p.tap(sel), shot && OUT + `/${shot}-help.png`);
      if (shot) { await sleep(1000); await p.screenshot({ path: OUT + `/${shot}-title.png` }); }
      check(name + ': no JS errors', err.length === 0, err.join(' | ')); await p.close();
    }
  }
  // ---------- mobile ----------
  if (suite === 'all' || suite === 'mobile') {
  const m = await browser.newPage();
  const merr = [];
  m.on('pageerror', e => merr.push(e.message));
  m.on('console', msg => { if (msg.type() === 'error') merr.push(msg.text()); });
  const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1';
  await m.emulate({ viewport: { width: 390, height: 844, deviceScaleFactor: 3, isMobile: true, hasTouch: true, isLandscape: false }, userAgent: UA });
  await m.goto(URL); await sleep(500);
  const layout = () => m.evaluate(() => {
    const R = id => { const e = document.getElementById(id); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height, vis: r.width > 0 && r.height > 0 }; };
    const visBtns = [...document.querySelectorAll('#app button')].filter(b => b.getBoundingClientRect().width > 0).map(b => b.id);
    return { touch: document.body.classList.contains('touch'), W: Splitsky.getW(), vw: innerWidth, vh: innerHeight,
      cv: R('cv'), bPause: R('bPause'), bHelp: R('bHelp'), bSet: R('bSet'), zone: R('zone'), visBtns, oldPads: !!document.getElementById('bL') || !!document.getElementById('bF') };
  });
  const inside = (r, L) => r.x >= 0 && r.y >= 0 && r.x + r.w <= L.vw + 0.5 && r.y + r.h <= L.vh + 0.5;
  const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  const checkLayout = (name, L) => {
    check(name + ': no fixed move/fire buttons, only the four toolbar buttons outside the game', L.touch && !L.oldPads && inside(L.bPause, L) && !overlap(L.bPause, L.cv) && inside(L.bHelp, L) && !overlap(L.bHelp, L.cv) && L.visBtns.join() === 'bPause,bSet,bMute,bHelp', 'visible=' + L.visBtns.join(',') + ' pause=' + JSON.stringify(L.bPause));
    check(name + ': canvas fits the viewport', inside(L.cv, L), JSON.stringify(L.cv));
  };
  const cdp = await m.target().createCDPSession();
  const touchAt = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts });
  const mid = r => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });
  const tapEl = async sel => { const r = await m.evaluate(s => { const b = document.querySelector(s).getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; }, sel); await m.touchscreen.tap(r.x, r.y); await sleep(120); };
  const swipe = async (mx0, mx1, y, steps, keep, id = 1, extra = []) => {
    await touchAt('touchStart', [...extra, { x: mx0, y, id }]);
    for (let i = 1; i <= steps; i++) { await touchAt('touchMove', [...extra, { x: mx0 + (mx1 - mx0) * i / steps, y, id }]); await sleep(16); }
    if (!keep) await touchAt('touchEnd', extra);
  };
  const G = (fn, ...a) => m.evaluate(fn, ...a);
  const quiet = () => G(() => { const g = Splitsky.game; g.balls = [Splitsky.makeBall(0, -1000, 1, 100)]; g.items = []; g.shots = []; g.player.cd = 0; g.player.invuln = 999; g.time = 60; g.freezeT = 1e9; g.player.x = Splitsky.getW() / 2; }); // one frozen ball far off screen: the level can't clear
  // shots fired are counted with a hook on the shots array
  const countShots = () => G(() => { const g = Splitsky.game; window.__shots = 0; const push = Array.prototype.push; g.shots.push = function (...a) { window.__shots += a.length; return push.apply(this, a); }; });
  const shots = () => G(() => window.__shots);

  let L = await layout();
  checkLayout('portrait 390x844', L);
  check('portrait uses narrower world (600) for a bigger picture', L.W === 600 && L.cv.h > 300, `W=${L.W} canvas=${L.cv.w | 0}x${L.cv.h | 0}`);
  check('portrait has a free swipe area under the game', L.zone && L.zone.h >= 200 && L.zone.y >= L.cv.y + L.cv.h, JSON.stringify(L.zone));
  check('viewport meta blocks zoom', await G(() => /user-scalable=no/.test(document.querySelector('meta[name=viewport]').content) && getComputedStyle(document.body).touchAction === 'none'));
  check('default touch mode is drag + auto fire', await G(() => Splitsky.ctl.mode) === 'drag');
  check('settings button shown on the title screen', L.bSet && L.bSet.vis && L.bSet.h >= 44, JSON.stringify(L.bSet));
  // settings panel from the title screen
  await tapEl('#bSet');
  check('settings panel opens', await G(() => document.getElementById('settings').classList.contains('open')));
  await m.screenshot({ path: OUT + '/mobile-settings.png' });
  const sens0 = await G(() => Splitsky.ctl.dragSens);
  await tapEl('#sDragP');
  check('drag sensitivity + saves', await G(() => Splitsky.ctl.dragSens) === sens0 + 0.25 && await G(() => localStorage.getItem('splitsky.dragSens')) === String(sens0 + 0.25));
  await tapEl('#sDragM');
  await tapEl('#sMusic');
  const sw1 = await G(() => [Splitsky.Music.on, Splitsky.Snd.on, localStorage.getItem('splitsky.music')].join());
  await tapEl('#sMusic'); await tapEl('#sSfx');
  const sw2 = await G(() => [Splitsky.Music.on, Splitsky.Snd.on, localStorage.getItem('splitsky.sfx')].join());
  await tapEl('#sSfx');
  check('music and effects have separate switches in settings', sw1 === 'false,true,false' && sw2 === 'true,false,false', sw1 + ' | ' + sw2);
  await tapEl('#sClose');
  check('settings panel closes', await G(() => !document.getElementById('settings').classList.contains('open') && Splitsky.game.state === 'title'));

  // start with a tap below the game (whole screen is the touch surface)
  await m.touchscreen.tap(195, L.zone.y + L.zone.h / 2);
  await sleep(250);
  check('mobile tap starts', await G(() => Splitsky.game.state) === 'ready');
  const zoneOn = () => G(() => document.getElementById('zone').classList.contains('show'));
  check('first-time control hint shown under the game, once', await zoneOn() && await G(() => /滑動/.test(document.getElementById('zone').textContent) && !document.getElementById('toast').classList.contains('on')));
  await m.screenshot({ path: OUT + '/mobile-hint.png' });
  await sleep(1700);
  check('state is playing', await G(() => Splitsky.game.state) === 'playing');

  // ----- mode 1: drag + auto fire -----
  await quiet(); await countShots();
  const zy = L.zone.y + L.zone.h / 2;
  let mx0 = await G(() => Splitsky.game.player.x);
  await swipe(100, 190, zy, 8, true);
  await sleep(500);
  let mx1 = await G(() => Splitsky.game.player.x);
  const heldShots = await shots(); // counted while the finger is still down
  check('control hint fades after the player has moved, and stays away', !(await zoneOn()) && await G(() => localStorage.getItem('splitsky.used.drag')) === 'true');
  await touchAt('touchEnd', []); await sleep(120);
  const s1 = await shots();
  const expect = 90 * 600 / L.cv.w * 1.5;
  check('drag: swipe right moves the robot by the relative distance', mx1 - mx0 > expect * 0.8 && mx1 - mx0 < expect * 1.2, `moved ${(mx1 - mx0).toFixed(0)} expected ~${expect.toFixed(0)}`);
  check('drag: holding the finger auto-fires', heldShots >= 1, `shots while held=${heldShots}, total=${s1}`);
  await sleep(400);
  check('drag: release stops firing', await shots() === s1);
  mx0 = await G(() => Splitsky.game.player.x);
  await swipe(300, 200, zy, 6, false); await sleep(550);
  mx1 = await G(() => Splitsky.game.player.x);
  check('drag: swipe left moves left', mx1 < mx0 - 60, `${mx0 | 0}->${mx1 | 0}`);
  await sleep(200);
  check('drag: robot stops when the finger stops', Math.abs(await G(() => Splitsky.game.player.x) - mx1) < 1);
  // touching on top of the game also works
  mx0 = await G(() => Splitsky.game.player.x);
  await swipe(L.cv.x + 60, L.cv.x + 140, L.cv.y + 100, 6, false); await sleep(300);
  check('drag: swiping on the game picture works too', await G(() => Splitsky.game.player.x) > mx0 + 40);
  // fire splits a ball
  await quiet();
  await G(() => { const g = Splitsky.game; g.balls = [Splitsky.makeBall(2, g.player.x, 1, 150)]; g.balls[0].vx = 0; });
  await m.touchscreen.tap(195, zy); await sleep(700);
  check('drag: a tap fires and splits a ball', await G(() => Splitsky.game.balls.length) === 2);
  check('no page scroll on swipe', await G(() => window.scrollY === 0 && document.scrollingElement.scrollTop === 0));
  await m.screenshot({ path: OUT + '/mobile-portrait.png' });

  // pause -> settings -> switch to mode 2 through the UI
  await tapEl('#bPause');
  check('mobile pause button', await G(() => Splitsky.game.state) === 'paused');
  check('settings button shown while paused', await G(() => getComputedStyle(document.getElementById('bSet')).visibility === 'visible'));
  await tapEl('#bSet');
  await tapEl('#settings [data-mode=dragtap]');
  check('mode choice saved', await G(() => Splitsky.ctl.mode === 'dragtap' && localStorage.getItem('splitsky.ctl') === '"dragtap"'));
  await tapEl('#sClose');
  check('still paused after closing settings', await G(() => Splitsky.game.state) === 'paused');
  await m.touchscreen.tap(195, zy); await sleep(150);
  check('mobile tap resumes', await G(() => Splitsky.game.state) === 'playing');

  // ----- mode 2: drag to move + tap to fire (multi-touch) -----
  await quiet(); await countShots();
  mx0 = await G(() => Splitsky.game.player.x);
  await swipe(100, 220, zy, 8, true, 1);
  await sleep(250);
  mx1 = await G(() => Splitsky.game.player.x);
  check('drag+tap: one finger drag moves without firing', mx1 > mx0 + 60 && await shots() === 0, `x ${mx0 | 0}->${mx1 | 0} shots=${await shots()}`);
  // second finger taps while the first keeps dragging
  await touchAt('touchStart', [{ x: 220, y: zy, id: 1 }, { x: 330, y: zy - 150, id: 2 }]); await sleep(60);
  await touchAt('touchMove', [{ x: 160, y: zy, id: 1 }, { x: 330, y: zy - 150, id: 2 }]); await sleep(40);
  await touchAt('touchEnd', [{ x: 160, y: zy, id: 1 }]); await sleep(40);
  for (let i = 1; i <= 4; i++) { await touchAt('touchMove', [{ x: 160 - i * 15, y: zy, id: 1 }]); await sleep(16); }
  await sleep(250);
  const mx2 = await G(() => Splitsky.game.player.x);
  check('drag+tap: second finger fires while the first keeps moving', await shots() >= 1 && mx2 < mx1 - 60, `shots=${await shots()} x ${mx1 | 0}->${mx2 | 0}`);
  await touchAt('touchEnd', []); await sleep(100);
  await G(() => { Splitsky.game.player.cd = 0; Splitsky.game.shots.length = 0; window.__shots = 0; });
  await m.touchscreen.tap(195, zy); await sleep(120);
  check('drag+tap: a quick single tap also fires', await shots() === 1);

  // settings persist across reloads
  await sleep(500); await m.reload(); await sleep(500); // Chrome writes storage a moment later
  check('touch mode persists after reload', await G(() => Splitsky.ctl.mode === 'dragtap'));
  // ----- a player who had the removed tilt mode gets drag + auto fire, everything else is kept -----
  const old = { 'splitsky.ctl': '"tilt"', 'splitsky.tiltSens': '1.75', 'splitsky.hint.tilt': 'true', 'splitsky.used.tilt': 'true', 'splitsky.dragSens': '2', 'splitsky.best.hard': '99', 'splitsky.best.hell': '4321', 'splitsky.diff': '"hell"', 'splitsky.music': 'false', 'splitsky.used.drag': 'true' };
  await G(o => { localStorage.clear(); for (const k in o) localStorage.setItem(k, o[k]); }, old);
  await sleep(500); await m.reload(); await sleep(500); // Chrome writes storage a moment later
  const now = await G(() => ({ ...localStorage })), want = { ...old, 'splitsky.ctl': '"drag"' };
  for (const k of ['splitsky.tiltSens', 'splitsky.hint.tilt', 'splitsky.used.tilt']) delete want[k];
  check('saved tilt mode becomes drag + auto fire, other saved data is untouched', JSON.stringify(Object.entries(now).sort()) === JSON.stringify(Object.entries(want).sort()) && await G(() => Splitsky.ctl.mode === 'drag' && Splitsky.ctl.dragSens === 2 && Splitsky.game.best === 4321), JSON.stringify(now));
  await m.touchscreen.tap(195, zy); await sleep(1900);
  await quiet(); await countShots();
  mx0 = await G(() => Splitsky.game.player.x);
  await swipe(100, 190, zy, 8, true); await sleep(400);
  check('former tilt player can move and fire', await G(() => Splitsky.game.player.x) > mx0 + 60 && await shots() >= 1, `x ${mx0 | 0}->${await G(() => Splitsky.game.player.x) | 0} shots=${await shots()}`);
  await touchAt('touchEnd', []);
  const src = await G(async () => { const t = [...document.scripts].map(e => e.textContent).join() + document.body.innerHTML; return { left: t.split('\n').filter(l => /tilt|傾斜|deviceorientation|DeviceOrientationEvent|requestPermission/i.test(l)).map(l => l.trim()), modes: [...document.querySelectorAll('#settings .mode')].map(b => b.dataset.mode).join() }; });
  check('two touch modes, no trace of tilt but the clean-up of old saves', src.modes === 'drag,dragtap' && src.left.every(l => l.startsWith("for (const k of ['tiltSens'")), JSON.stringify(src));
  await G(() => { Splitsky.setDifficulty('normal'); });
  await G(() => { Splitsky.applyMode('drag'); Splitsky.startGame(); });
  await sleep(1800);
  await G(() => { Splitsky.game.player.invuln = 999; });

  // rotate to landscape mid-game: world rescales, everything stays in bounds
  await m.setViewport({ width: 844, height: 390, deviceScaleFactor: 3, isMobile: true, hasTouch: true, isLandscape: true });
  await sleep(400);
  L = await layout();
  checkLayout('landscape 844x390', L);
  check('landscape uses full world and taller canvas', L.W === 800 && L.cv.h > 340, `W=${L.W} canvas=${L.cv.w | 0}x${L.cv.h | 0}`);
  check('rotation keeps objects in bounds', await G(() => { const g = Splitsky.game, W = Splitsky.getW(); return g.balls.every(b => b.x >= 0 && b.x <= W) && g.player.x > 0 && g.player.x < W; }));
  mx0 = await G(() => Splitsky.game.player.x);
  await swipe(L.cv.x + 300, L.cv.x + 450, 200, 8, false); await sleep(300);
  check('landscape: drag moves', await G(() => Splitsky.game.player.x) > mx0 + 60);
  await G(() => { Splitsky.loadLevel(3, false); Splitsky.setState('playing'); Splitsky.game.player.invuln = 0; });
  await sleep(900);
  await m.screenshot({ path: OUT + '/mobile-landscape.png' });
  await G(() => Splitsky.setState('paused'));
  await sleep(100);
  await tapEl('#bSet');
  await m.screenshot({ path: OUT + '/mobile-landscape-settings.png' });
  check('landscape: settings panel fits the screen', await G(() => { const r = document.querySelector('#settings .panel').getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight && document.querySelector('#settings .panel').scrollHeight <= r.height + 1; }));
  await tapEl('#sClose');
  // small phones
  await m.setViewport({ width: 360, height: 640, deviceScaleFactor: 2, isMobile: true, hasTouch: true, isLandscape: false });
  await sleep(300);
  checkLayout('small portrait 360x640', await layout());
  await m.setViewport({ width: 667, height: 375, deviceScaleFactor: 2, isMobile: true, hasTouch: true, isLandscape: true });
  await sleep(300);
  checkLayout('small landscape 667x375', await layout());
  // the smallest landscape phone: settings do not fit, so a finger must be able to scroll them
  await m.setViewport({ width: 568, height: 320, deviceScaleFactor: 2, isMobile: true, hasTouch: true, isLandscape: true }); await sleep(300);
  await tapEl('#bSet'); const pb = await G(() => { const r = document.querySelector('#settings .panel').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.bottom - 30 }; });
  await touchAt('touchStart', [{ ...pb, id: 1 }]); for (let i = 1; i <= 8; i++) { await touchAt('touchMove', [{ x: pb.x, y: pb.y - i * 20, id: 1 }]); await sleep(16); } await touchAt('touchEnd', []); await sleep(200);
  const sc = await G(() => { const e = document.querySelector('#settings .panel'); return [e.scrollTop, e.scrollHeight - e.clientHeight, document.getElementById('settings').classList.contains('open')].join(); });
  check('small landscape: settings scroll with a finger', /^([\d.]+),\1,true$/.test(sc), sc); await tapEl('#sClose');
  // portrait simulation: levels still clearable with the narrow world
  await m.setViewport({ width: 390, height: 844, deviceScaleFactor: 3, isMobile: true, hasTouch: true, isLandscape: false });
  await sleep(300);
  const psim = await m.evaluate(runBotSim, 'normal');
  console.log('INFO portrait bot on normal:', psim.map(r => `L${r.lv}:${r.simSeconds}/${r.limit}s`).join(' '));
  for (const r of psim) check(`portrait bot clears level ${r.lv}`, r.state === 'clear' && r.bad === 0, JSON.stringify(r));
  checkPops('portrait', psim);
  // balls: no leftover balloon wording, drawn radius equals the collision radius, squash is drawing only
  check('no balloon wording in the page', await G(async () => !/氣\s*球|balloon/i.test(document.title + document.documentElement.outerHTML)));
  const radii = await G(() => {
    const c = document.querySelector('canvas'), x = c.getContext('2d'), k = 4, n = 400;
    return Splitsky.SIZES.map((S, s) => {
      x.save(); x.setTransform(k, 0, 0, k, 0, 0); x.clearRect(0, 0, n, n);
      Splitsky.drawBall(Object.assign(Splitsky.makeBall(s, 50, 1, 50), { hitT: 1 }), false);
      x.restore();
      const d = x.getImageData(0, 0, n, n).data;
      let x0 = n, x1 = 0, y0 = n, y1 = 0;
      for (let y = 0; y < n; y++) for (let i = 0; i < n; i++) if (d[(y * n + i) * 4 + 3] > 127) { x0 = Math.min(x0, i); x1 = Math.max(x1, i + 1); y0 = Math.min(y0, y); y1 = Math.max(y1, y + 1); }
      return { r: S.r, w: (x1 - x0) / k / 2, h: (y1 - y0) / k / 2 };
    });
  });
  check('drawn ball is a circle with the collision radius', radii.every(q => Math.abs(q.w - q.r) <= 0.3 && Math.abs(q.h - q.r) <= 0.3), JSON.stringify(radii));
  check('squash and roll do not affect physics', await G(() => {
    Splitsky.loadLevel(3, false); Splitsky.setState('playing');
    const g = Splitsky.game, p = Splitsky.makeBall(2, 200, 1, 150), q = Splitsky.makeBall(2, 200, 1, 150);
    g.balls = [p, q];
    for (let i = 0; i < 600; i++) { g.player.invuln = 9; g.shots = []; q.hitT = 0; q.hitA = i; q.rot = -i; Splitsky.update(1 / 60); if (p.x !== q.x || p.y !== q.y || p.vy !== q.vy) return false; }
    return true;
  }));
  check('no JS errors (mobile)', merr.length === 0, merr.join(' | '));

  }
  if (suite === 'all' || suite === 'audio') await audioSuite(browser);
  if (suite === 'all' || suite === 'music') await musicSuite(browser);
  if (['all', 'rogue', 'roguesim'].includes(suite)) await require('./rogue.js')(browser, { URL, OUT, check, input: suite !== 'roguesim', sim: suite !== 'rogue' });
  if (['all', 'shop', 'shopsim'].includes(suite)) await require('./shop.js')(browser, { URL, OUT, check, input: suite !== 'shopsim', sim: suite !== 'shop' });
  await browser.close();
  const fails = results.filter(r => r[0] === 'FAIL');
  console.log(`\n${results.length - fails.length}/${results.length} passed`);
  process.exit(fails.length ? 1 : 0);
})().catch(e => { console.error('TEST CRASH', e); process.exit(1); });
