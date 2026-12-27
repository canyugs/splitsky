// Tests for the roguelike mode, called by smoke.js. SUITE=rogue: real input, screens and sounds. SUITE=roguesim: room rules and bot runs.
const installBot = require('./rogue-bot.js');
const sleep = ms => new Promise(r => setTimeout(r, ms));
module.exports = async function rogueSuite(browser, { URL, OUT, check, input, sim }) {
  const errors = [];
  const open = async (vp, touch) => {
    const ctx = await browser.createBrowserContext(), p = await ctx.newPage(); // own storage
    p.on('pageerror', e => errors.push(e.message));
    p.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    await p.setViewport({ deviceScaleFactor: touch ? 2 : 1, isMobile: !!touch, hasTouch: !!touch, ...vp });
    await p.goto(URL);
    await p.waitForFunction(() => window.Splitsky && Splitsky.game.state === 'title');
    return p;
  };
  const age = (p, t) => p.waitForFunction(t => Splitsky.game.stateT > t, { timeout: 15000 }, t); // game time, so a slow machine does not matter
  // parts: real input, screens, sounds (SUITE=rogue). heavy: only computing (SUITE=roguesim), never at the same time as the gestures
  const parts = [], heavy = [];

  // ---- 1. rooms, upgrade table and choices: pure rules
  heavy.push(async () => {
    const p = await open({ width: 1000, height: 640 });
    const r = await p.evaluate(() => {
      const S = Splitsky, bad = [], seen = new Set(); let rooms = 0, noPlats = 0;
      for (let seed = 1; seed <= 400; seed++) for (let room = 1; room <= S.ROOMS; room++) {
        const L = S.makeRoom(seed, room), T = S.ROOM_TABLE[room - 1]; rooms++;
        const f = S.roomFault(L); if (f) bad.push(`${seed}/${room}: ${f}`);
        if (JSON.stringify(L) !== JSON.stringify(S.makeRoom(seed, room))) bad.push(`${seed}/${room}: not repeatable`);
        if (!T.balls.some(b => b.join() === L.balls.map(q => q[0]).join())) bad.push(`${seed}/${room}: ball mix not in the table`);
        if (L.plats.length > T.plats[1]) bad.push(`${seed}/${room}: too many platforms`);
        if (L.plats.length < T.plats[0]) noPlats++;
        seen.add(JSON.stringify([L.balls, L.plats]));
      }
      return { rooms, bad: bad.slice(0, 5), n: bad.length, noPlats, unique: seen.size };
    });
    check('rogue: 400 seeds x 6 rooms follow every room rule', r.n === 0 && r.rooms === 2400, JSON.stringify(r));
    check('rogue: rooms differ between seeds, fallback layouts are rare', r.unique > 2200 && r.noPlats < 24, `${r.unique} different, ${r.noPlats} with fewer platforms`);
    const st = await p.evaluate(() => { // no ball gets stuck: 60 s without a player at the highest speed, every ball is open to a shot from the floor at least 20% of the time
      const S = Splitsky, bad = []; let n = 0, minSpan = 1e9, minOpen = 100;
      for (let seed = 1; seed <= 300; seed++) for (let room = 2; room <= S.ROOMS; room++) {
        S.setMode('rogue'); S.setDifficulty('hell'); S.startGame(); S.game.run.seed = seed; S.game.run.room = room; S.loadLevel(room - 1, false);
        const G = S.game, all = G.balls.slice();
        for (const b of all) for (let s = 0; s < b.s; s++) all.push(S.makeBall(s, b.x, 1, b.y)); // smaller sizes from the same place too
        for (const b of all.filter((b, i) => all.findIndex(q => q.s === b.s && Math.abs(q.x - b.x) < 1) === i)) {
          n++; let x0 = 1e9, x1 = 0, low = 0;
          for (let i = 0; i < 1800; i++) { S.stepBall(b, 1.3 / 60, G.plats); { x0 = Math.min(x0, b.x); x1 = Math.max(x1, b.x); if (!G.plats.some(p => b.x > p.x - 2 && b.x < p.x + p.w + 2 && p.y > b.y)) low++; } }
          if (low < 360) bad.push(`${seed}/${room} size ${b.s} span ${(x1 - x0) | 0} open ${low}`); minSpan = Math.min(minSpan, x1 - x0); minOpen = Math.min(minOpen, low / 18);
        }
      }
      return { n, minSpan: Math.round(minSpan), minOpen: Math.round(minOpen), count: bad.length, bad: bad.slice(0, 6) };
    });
    check('rogue: platforms never trap a ball (300 seeds)', st.count === 0, JSON.stringify(st));
    const c = await p.evaluate(() => {
      const S = Splitsky; let bad = 0; const seen = {};
      for (let seed = 1; seed <= 400; seed++) {
        const ups = {};
        for (let room = 1; room < S.ROOMS + 14; room++) { // far more picks than a run has, until nothing is left
          const o = S.makeChoices(seed, room, ups), left = S.UP_IDS.filter(id => (ups[id] || 0) < S.UPS[id].lv.length).length;
          if (o.length !== Math.min(3, left) || new Set(o).size !== o.length || o.some(id => (ups[id] || 0) >= S.UPS[id].lv.length)) bad++;
          o.forEach(id => seen[id] = (seen[id] || 0) + 1);
          if (o.length) ups[o[seed % o.length]] = (ups[o[seed % o.length]] || 0) + 1;
        }
      }
      return { bad, seen, table: S.UP_IDS.every(id => { const u = S.UPS[id]; return u.name && u.icon && u.col && u.lv.length >= 1 && u.lv.every(t => t.length > 4 && t.length <= 24); }), n: S.UP_IDS.length };
    });
    check('rogue: 3 different upgrades to choose from, never one at its highest level', c.bad === 0 && Object.keys(c.seen).length === c.n && c.table && c.n === 12, JSON.stringify(c.seen));
    await p.close();
  });

  // ---- 2. bot: whole runs, every upgrade alone and every pair, at the highest level
  heavy.push(async () => {
    const pages = await Promise.all([1, 2, 3].map(() => open({ width: 1000, height: 640 })));
    await Promise.all(pages.map(p => p.evaluate(installBot)));
    const ups = await pages[0].evaluate(() => Splitsky.UP_IDS.map(id => [id, Splitsky.UPS[id].lv.length]));
    const jobs = [];
    for (let s = 1; s <= 12; s++) jobs.push(['full', { seed: s * 101, diff: 'normal' }]);
    for (let s = 1; s <= 4; s++) jobs.push(['full-casual', { seed: s * 77, diff: 'hell', casual: true }]);
    ups.forEach(([a, n], i) => {
      for (let l = 1; l <= n; l++) jobs.push([a + l, { seed: 500 + i, from: 4, rooms: 2, lives: 99, ups: { [a]: l } }]);
      ups.slice(i + 1).forEach(([b, m], j) => jobs.push([a + '+' + b, { seed: 900 + i * 20 + j, from: 5, rooms: 1, lives: 99, ups: { [a]: n, [b]: m } }]));
    });
    jobs.push(['all', { seed: 5, from: 5, rooms: 2, lives: 99, ups: Object.fromEntries(ups) }]);
    const res = [], q = jobs.slice();
    await Promise.all(pages.map(async p => { while (q.length) { const js = q.splice(0, 6); const r = await p.evaluate(js => js.map(o => playRun(o)), js.map(j => j[1])); js.forEach((j, i) => res.push([j[0], r[i]])); } }));
    const full = res.filter(r => r[0] === 'full').map(r => r[1]);
    check('rogue: bot finishes whole runs on Normal', full.filter(r => r.end === 'victory' && r.room === 6 && r.rooms.length === 6).length >= 11, full.map(r => r.end + r.room).join(' '));
    const broken = res.filter(r => r[1].bad), stuck = res.filter(r => !r[0].startsWith('full') && !r[1].rooms.length);
    check(`rogue: every upgrade alone and all pairs run without NaN, escaped balls or extra balls (${res.length} runs)`, broken.length === 0 && res.length === jobs.length, broken.map(r => r[0] + ':' + r[1].bad).join(' '));
    check('rogue: every upgrade and pair can clear a room', stuck.length === 0, stuck.map(r => r[0]).join(' '));
    const mp = Math.max(...res.map(r => r[1].maxParts)), mb = Math.max(...res.map(r => r[1].maxBalls));
    check('rogue: particles and balls stay within the limits', mp <= 200 && mb <= 24, `particles ${mp} balls ${mb}`);
    await Promise.all(pages.map(p => p.close()));
  });

  // ---- 3. desktop: menu, keys, dodge, freeze while choosing, whole flow, saved data
  parts.push(async () => {
    const p = await open({ width: 1100, height: 720 }), g = (fn, ...a) => p.evaluate(fn, ...a);
    await g(() => { localStorage.setItem('splitsky.best.normal', '4321'); }); await sleep(500); await p.reload(); // Chrome writes storage a moment later
   
    await p.waitForFunction(() => window.Splitsky);
    check('rogue: test setup, saved classic best is loaded', await g(() => Splitsky.game.best) === 4321);
    check('rogue: classic is the default mode', await g(() => Splitsky.game.mode) === 'classic');
    await p.keyboard.press('ArrowDown');
    check('rogue: ↓ switches the mode and it is remembered', await g(() => Splitsky.game.mode) === 'rogue' && (await sleep(500), await p.reload(), await p.waitForFunction(() => window.Splitsky), await g(() => Splitsky.game.mode)) === 'rogue');
    await sleep(200); await p.screenshot({ path: OUT + '/rogue-title.png' });
    await p.keyboard.press('Enter'); await sleep(120);
    await p.screenshot({ path: OUT + '/rogue-ready.png' });
    await p.waitForFunction(() => Splitsky.game.state === 'playing');
    const lone = () => g(() => { const G = Splitsky.game; Splitsky.setState('playing'); G.balls = [Splitsky.makeBall(0, -1000, 1, 100)]; G.freezeT = 1e9; G.player.x = 400; G.player.invuln = 0; G.player.dodgeCd = 0; G.time = 60; G.items = []; });
    await lone();
    await p.keyboard.down('ArrowRight'); await p.keyboard.press('ShiftLeft'); await p.keyboard.up('ArrowRight'); await sleep(350);
    const d1 = await g(() => ({ x: Splitsky.game.player.x, cd: Splitsky.game.player.dodgeCd }));
    check('rogue: Shift rolls in the direction of the arrow key', d1.x > 520 && d1.x < 660 && d1.cd > 0, JSON.stringify(d1));
    const dg = await g(() => { // stepped by hand: safe time, cooldown, and both ends of the safe time
      const S = Splitsky, G = S.game, P = G.player, dt = 1 / 120, o = {};
      const ball = () => { G.balls = [S.makeBall(2, P.x, 1, 440)]; G.balls[0].x = P.x; G.balls[0].y = 440; };
      G.freezeT = 1e9; G.items = []; G.time = 60; P.shield = false; P.x = 200; P.invuln = 0; P.dodgeCd = 0; P.dodgeT = 0; P.rollT = 0; G.lives = 3;
      o.ok = S.dodge(1); o.again = S.dodge(1);
      let t = 0; while (t < 5 && G.lives === 3) { ball(); S.update(dt); t += dt; }
      o.safe = +t.toFixed(3); G.lives = 3; P.invuln = 99; G.balls = [S.makeBall(0, -1000, 1, 100)];
      while (P.dodgeCd > 0 && t < 5) { S.update(dt); t += dt; } o.cd = +t.toFixed(3);
      o.after = S.dodge(-1); while (P.rollT > 0) S.update(dt); P.x = 20; P.dodgeCd = 0; S.dodge(-1); for (let i = 0; i < 60; i++) S.update(dt); o.wall = P.x;
      return o;
    });
    check('rogue: dodge is safe for 0.36 s, then 1.6 s cooldown, one at a time', dg.ok && !dg.again && dg.after && Math.abs(dg.safe - 0.36) < 0.03 && Math.abs(dg.cd - 1.6) < 0.03 && dg.wall >= 17, JSON.stringify(dg));

    // choosing: nothing moves, keys pick, lives stay
    const enter = () => g(() => { const S = Splitsky, G = S.game; G.run.seed = 7; G.run.room = 1; G.run.ups = {}; G.lives = 2; S.loadLevel(0, false); S.setState('playing'); G.balls = [S.makeBall(0, 300, 1, 200), S.makeBall(1, 500, 1, 200)]; G.time = 40; S.openChoices(); });
    await enter();
    const snap = () => g(() => { const G = Splitsky.game; return JSON.stringify([G.balls.map(b => [b.x, b.y]), G.time, G.player.x, G.score, G.lives, G.shots.length]); });
    const a = await snap(); await p.keyboard.press('Digit1');
    const early = await g(() => Splitsky.game.state);
    await p.keyboard.down('ArrowLeft'); await sleep(500); await p.keyboard.up('ArrowLeft'); const b = await snap();
    check('rogue: the game stands still while choosing, a key pressed too early does not pick', a === b && early === 'choose', a + ' ' + b);
    await p.screenshot({ path: OUT + '/rogue-choose.png' });
    for (const [i, k] of ['Digit1', 'Digit2', 'Digit3'].entries()) {
      await enter(); await age(p, 0.4);
      const want = await g(i => Splitsky.game.run.choices[i], i); await p.keyboard.press(k); await sleep(60);
      const r = await g(() => ({ ups: Splitsky.game.run.ups, room: Splitsky.game.run.room, lives: Splitsky.game.lives, st: Splitsky.game.state }));
      check(`rogue: key ${i + 1} takes card ${i + 1}, next room, lives carry over`, r.ups[want] === 1 && Object.keys(r.ups).length === 1 && r.room === 2 && r.lives === 2 && r.st === 'ready', JSON.stringify(r));
    }
    // real play screenshot with some upgrades
    await g(() => { const S = Splitsky, G = S.game; G.run.room = 5; G.run.ups = { blast: 2, arc: 1, wall: 1, twin: 1 }; S.loadLevel(4, false); S.setState('playing'); G.player.invuln = 0; G.player.x = 250; for (let i = 0; i < 90; i++) S.update(1 / 60); G.lives = 3; G.player.invuln = 0; G.balls.forEach(b => b.y < 60 && (b.y = 120)); const q = G.balls[0]; G.player.x = q.x; S.hitBall(q, 0, 'beam'); S.keys.fire = true; });
    await sleep(170); await p.screenshot({ path: OUT + '/rogue-play.png' }); await g(() => { Splitsky.keys.fire = false; });

    // last room, death, saved best, again and home
    const end = await g(() => { const S = Splitsky, G = S.game; G.score = 900; G.lives = 1; G.player.invuln = 0; G.player.dodgeT = 0; G.player.shield = false; G.balls = [S.makeBall(3, G.player.x, 1, 430)]; G.balls[0].x = G.player.x; G.freezeT = 9; for (let i = 0; i < 5; i++) S.update(1 / 60); return G.state; });
    await age(p, 1.1); await p.screenshot({ path: OUT + '/rogue-end.png' });
    const store = await g(() => ({ rogue: JSON.parse(localStorage.getItem('splitsky.rogue.best.normal')), classic: localStorage.getItem('splitsky.best.normal') }));
    check('rogue: death ends the run and saves its own best, the classic best is untouched', end === 'gameover' && store.rogue.score >= 900 && store.rogue.room === 5 && store.classic === '4321', JSON.stringify(store));
    const old = await g(() => Splitsky.game.run.seed); await p.keyboard.press('Enter'); await sleep(80);
    const ag = await g(() => ({ st: Splitsky.game.state, room: Splitsky.game.run.room, ups: Object.keys(Splitsky.game.run.ups).length, lives: Splitsky.game.lives, score: Splitsky.game.score, seed: Splitsky.game.run.seed }));
    check('rogue: Enter starts a new run from room 1 without upgrades', ag.st === 'ready' && ag.room === 1 && ag.ups === 0 && ag.lives === 3 && ag.score === 0 && ag.seed !== old, JSON.stringify(ag));
    const win = await g(() => { const S = Splitsky, G = S.game; G.run.room = 6; S.loadLevel(5, false); S.setState('playing'); G.balls = [S.makeBall(0, 200, 1, 200)]; S.hitBall(G.balls[0], 0, 'beam'); for (let i = 0; i < 400 && G.state !== 'victory'; i++) S.update(1 / 60); return G.state; });
    await age(p, 1.1); await p.keyboard.press('Escape'); await sleep(60);
    check('rogue: clearing room 6 wins, Esc goes home', win === 'victory' && await g(() => Splitsky.game.state === 'title' && !Splitsky.game.run), win);

    // classic stays classic
    await p.keyboard.press('ArrowDown'); await p.keyboard.press('ArrowDown'); await p.keyboard.press('Enter'); await p.waitForFunction(() => Splitsky.game.state === 'playing'); // past the shop mode
    const c0 = await g(() => { Splitsky.game.player.invuln = 9; return Splitsky.game.player.x; }); await p.keyboard.press('ShiftLeft'); await sleep(200);
    const c1 = await g(() => { const G = Splitsky.game; return { x: G.player.x, cd: G.player.dodgeCd, run: G.run, best: G.best, n: G.balls.length }; });
    check('rogue: classic has no dodge and no upgrades', c1.x === c0 && c1.cd === 0 && c1.run === null && c1.best === 4321, JSON.stringify(c1));

    // seed in the address gives the same first room
    await p.goto(URL + (URL.includes('?') ? '&' : '?') + 'seed=424242'); await p.waitForFunction(() => window.Splitsky); await p.keyboard.press('Enter'); await sleep(60);
    check('rogue: ?seed= starts that seed', await g(() => Splitsky.game.run && Splitsky.game.run.seed) === 424242);

    // cost per step with everything at the highest level and many balls
    const cost = await g(() => {
      const S = Splitsky, G = S.game; G.run.ups = Object.fromEntries(S.UP_IDS.map(id => [id, S.UPS[id].lv.length])); let ms = 0, n = 0, worst = 0, parts = 0, fx = 0, queue = 0;
      for (let k = 0; k < 12; k++) {
        G.run.room = 6; S.loadLevel(5, false); S.setState('playing'); G.balls = [0, 1, 2, 3, 4, 5].map(i => S.makeBall(3, 100 + i * 110, 1, 200)); // twice as many as a real room
        for (let i = 0; i < 240 && G.state === 'playing'; i++) { G.player.invuln = 9; if (i % 6 === 0 && G.balls[0]) S.hitBall(G.balls[0], 0, 'beam'); const t = performance.now(); S.update(1 / 60); const u = performance.now() - t; ms += u; n++; worst = Math.max(worst, u); parts = Math.max(parts, G.parts.length); fx = Math.max(fx, G.run.fx.length); queue = Math.max(queue, G.run.queue.length); }
      }
      return { avg: +(ms / n).toFixed(3), worst: +worst.toFixed(1), parts, fx, queue };
    });
    check('rogue: chain effects stay cheap and capped', cost.avg < 2 && cost.parts <= 200 && cost.fx <= 40 && cost.queue <= 24, JSON.stringify(cost));
    const fr = await g(async () => { // real frames, drawing included, under constant chain reactions
      const S = Splitsky, G = S.game, t = []; let last = performance.now();
      G.run.room = 6; S.loadLevel(5, false); S.setState('playing');
      for (let i = 0; i < 100; i++) { if (G.balls.length < 6 || G.state !== 'playing') { S.loadLevel(5, false); S.setState('playing'); G.balls = [0, 1, 2, 3, 4, 5].map(j => S.makeBall(3, 100 + j * 110, 1, 200)); } G.player.invuln = 9; if (i % 6 === 0) S.hitBall(G.balls[0], 0, 'beam'); await new Promise(q => requestAnimationFrame(q)); const n = performance.now(); t.push(n - last); last = n; }
      t.sort((a, b) => a - b); return { median: +t[50].toFixed(1), p95: +t[95].toFixed(1) };
    });
    check('rogue: frames keep coming during chain reactions', fr.median < 40, JSON.stringify(fr));
    await p.close();
  });

  // ---- 4. phone: cards by tap, flick against drag and tap in both touch modes, layouts
  parts.push(async () => {
    const m = await open({ width: 390, height: 844 }, true), G = (fn, ...a) => m.evaluate(fn, ...a), cdp = await m.target().createCDPSession();
    const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts });
    const tapWorld = async (x, y) => { const r = await G((x, y) => { const c = document.getElementById('cv').getBoundingClientRect(); return [c.left + x / Splitsky.getW() * c.width, c.top + y / 500 * c.height]; }, x, y); await m.touchscreen.tap(...r); };
    await sleep(200); await m.screenshot({ path: OUT + '/rogue-m-title0.png' });
    const pill = await G(() => { const p = Splitsky.modePills()[1]; return [p.x + p.w / 2, p.y + p.h / 2]; });
    await tapWorld(...pill); await sleep(80);
    check('rogue: tapping the mode pill switches without starting', await G(() => Splitsky.game.mode + Splitsky.game.state) === 'roguetitle');
    await m.screenshot({ path: OUT + '/rogue-m-title.png' });
    await m.touchscreen.tap(195, 700); await m.waitForFunction(() => Splitsky.game.state === 'playing');
    const reset = mode => G(mode => { const S = Splitsky, g = S.game; if (S.ctl.mode !== mode) S.applyMode(mode); S.setState('playing'); g.balls = [S.makeBall(0, -1000, 1, 100)]; g.freezeT = 1e9; g.items = []; g.shots = []; g.time = 60; g.lives = 3; const p = g.player; p.x = 300; p.invuln = 999; p.dodgeCd = p.dodgeT = p.rollT = 0; p.cd = 0; window.__f = 0; const push = Array.prototype.push; g.shots.push = function (...a) { window.__f += a.length; return push.apply(this, a); }; }, mode);
    const state = () => G(() => ({ cd: Splitsky.game.player.dodgeCd, x: Math.round(Splitsky.game.player.x), f: window.__f }));
    // moves: [dx, dy, wait ms] steps from a start point; the first finger can stay down
    const go = async (steps, { x = 200, y = 700, hold = null, id = 1 } = {}) => {
      const rest = hold ? [hold] : [];
      await touch('touchStart', [...rest, { x, y, id }]);
      for (const [dx, dy, w] of steps) { x += dx; y += dy; if (w) await sleep(w); await touch('touchMove', [...rest, { x, y, id }]); }
      const s = await state(); await touch('touchEnd', rest); return s;
    };
    const flick = (steps, x = 200, y = 600) => G(async (steps, x, y) => { // one finger, real pointer events with exact timing
      const el = document.getElementById('cv'), ev = t => el.dispatchEvent(new PointerEvent('pointer' + t, { pointerId: 70, pointerType: 'touch', clientX: x, clientY: y, bubbles: true, cancelable: true }));
      ev('down');
      for (const [dx, dy, w] of steps) { const t = performance.now(); while (performance.now() - t < w) await new Promise(q => setTimeout(q, 1)); x += dx; y += dy; ev('move'); }
      ev('up');
    }, steps, x, y);
    const rep = (n, s) => Array(n).fill(s), up = rep(7, [0, -14, 12]);
    for (const mode of ['drag', 'dragtap']) {
      await reset(mode); await flick(up); await sleep(60);
      check(`rogue: upward flick dodges (${mode})`, (await state()).cd > 0, JSON.stringify(await state()));
      const calm = { 'fast sideways drag': rep(5, [28, -3, 8]), 'slow upward drift': rep(12, [0, -5, 40]), 'diagonal drag': rep(5, [22, -16, 8]), 'downward flick': rep(4, [0, 25, 4]), tap: [], 'small jitter': rep(6, [2, -4, 6]) };
      const wrong = [];
      for (const k in calm) { await reset(mode); await flick(calm[k]); await sleep(60); if ((await state()).cd > 0) wrong.push(k); }
      check(`rogue: drags, taps and slow moves never dodge (${mode})`, wrong.length === 0, wrong.join(', '));
      await reset(mode); await flick([...rep(5, [16, 0, 16]), ...up]); await sleep(330); const s = await state();
      check(`rogue: flick after dragging right rolls right (${mode})`, s.cd > 0 && s.x > 440, JSON.stringify(s));
    }
    // second finger: tap fires, flick dodges without firing. Real pointer events made in the page, so the timing is exact.
    const second = async steps => {
      await reset('dragtap');
      return G(async steps => {
        const el = document.getElementById('cv'), ev = (t, id, x, y) => el.dispatchEvent(new PointerEvent('pointer' + t, { pointerId: id, pointerType: 'touch', clientX: x, clientY: y, bubbles: true, cancelable: true }));
        let y = 300; ev('down', 71, 80, 300); ev('down', 72, 300, y);
        for (const [dy, w] of steps) { const t = performance.now(); while (performance.now() - t < w) await new Promise(q => setTimeout(q, 1)); y += dy; ev('move', 72, 300, y); }
        ev('up', 72, 300, y); await new Promise(q => setTimeout(q, 250));
        const r = { cd: Splitsky.game.player.dodgeCd, f: window.__f }; ev('up', 71, 80, 300); return r;
      }, steps);
    };
    const t1 = await second([]), t2 = await second(rep(6, [-12, 12])), t3 = await second(rep(6, [-12, 22]));
    check('rogue: second finger tap fires, second finger flick only dodges (dragtap)', t1.f >= 1 && t1.cd === 0 && t2.cd > 0 && t2.f === 0 && t3.cd > 0 && t3.f === 0, JSON.stringify([t1, t2, t3]));
    await reset('dragtap'); await go([], { x: 200 }); await sleep(120);
    check('rogue: quick tap with one finger still fires (dragtap)', (await state()).f >= 1);
    await G(() => Splitsky.applyMode('drag'));

    // cards by tap on three layouts, and nothing leaves its card
    const cards = async (name, file) => {
      await G(() => { const S = Splitsky, g = S.game; if (!g.run) { S.setMode('rogue'); S.startGame(); } g.run.room = 3; g.run.seed = 11; g.run.ups = { blast: 1, twin: 1 }; S.loadLevel(2, false); S.openChoices(); });
      await age(m, 0.4);
      const fit = await G(() => { // every text of every card, in every position, stays inside the card
        const S = Splitsky, g = S.game, P = CanvasRenderingContext2D.prototype, real = P.fillText, W = S.getW(), bad = [], old = [g.run.choices, g.run.ups]; let log = null;
        P.fillText = function (s, x, y, ...r) { if (log && this.canvas.id === 'cv') { const w = this.measureText(s).width, l = this.textAlign === 'left' ? x : this.textAlign === 'right' ? x - w : x - w / 2; log.push([s, l, y, w]); } return real.call(this, s, x, y, ...r); };
        const ids = [...S.UP_IDS], done = []; let k = 0;
        return new Promise(res => { const step = () => {
          if (log) { const cs = S.cardRects(); for (const [s, l, y, w] of log) { const c = cs.find(c => y > c.y && y < c.y + c.h && l + w / 2 > c.x && l + w / 2 < c.x + c.w); if (c ? l < c.x + 6 || l + w > c.x + c.w - 6 || y > c.y + c.h - 9 : l < 0 || l + w > W) bad.push(s); } done.push(log.length); }
          if (k >= ids.length * 2) { P.fillText = real; g.run.choices = old[0]; g.run.ups = old[1]; res({ bad: [...new Set(bad)], n: done.length }); return; }
          const lv = k >= ids.length ? 1 : 0, three = [0, 1, 2].map(i => ids[(k + i) % ids.length]); g.run.choices = three; g.run.ups = lv ? Object.fromEntries(three.filter(id => S.UPS[id].lv.length > 1).map(id => [id, 1])) : {}; if (lv) g.run.choices = three.filter(id => S.UPS[id].lv.length > 1); k += 3; log = [];
          requestAnimationFrame(() => requestAnimationFrame(step)); }; step(); });
      });
      check(`rogue: card texts fit (${name})`, fit.bad.length === 0 && fit.n >= 8, JSON.stringify(fit));
      await sleep(60); await m.screenshot({ path: OUT + `/${file}.png` });
      const c = await G(() => { const r = Splitsky.cardRects()[1]; return { p: [r.x + r.w / 2, r.y + r.h / 2], id: Splitsky.game.run.choices[1], h: r.h * document.getElementById('cv').getBoundingClientRect().height / 500 }; });
      await tapWorld(...c.p); await sleep(80);
      const r = await G(() => ({ room: Splitsky.game.run.room, ups: Splitsky.game.run.ups }));
      check(`rogue: a tap takes the card (${name})`, r.room === 4 && r.ups[c.id] >= 1 && c.h >= 44, JSON.stringify([c, r]));
    };
    await cards('portrait 390x844', 'rogue-m-choose');
    await G(() => { const S = Splitsky, g = S.game; g.run.room = 5; g.run.ups = { blast: 2, trail: 1, twin: 1, slow: 1 }; S.loadLevel(4, false); S.setState('playing'); g.freezeT = 0; for (let i = 0; i < 80; i++) { g.player.invuln = 9; S.update(1 / 60); } g.player.invuln = 0; g.lives = 3; g.player.dodgeCd = 0; g.player.x = 200; g.freezeT = 0; S.dodge(1); });
    await sleep(110); await G(() => { const g = Splitsky.game; if (g.balls[0]) Splitsky.hitBall(g.balls[0], 0, 'beam'); }); await sleep(110);
    await m.screenshot({ path: OUT + '/rogue-m-play.png' });
    await G(() => { const S = Splitsky, g = S.game; g.score = 6420; g.lives = 0; S.setState('gameover'); }); await age(m, 1.1);
    await m.screenshot({ path: OUT + '/rogue-m-end.png' });
    await tapWorld(300, 60); await sleep(80); const still = await G(() => Splitsky.game.state);
    const again = await G(() => { const b = Splitsky.endButtons()[0]; return [b.x + b.w / 2, b.y + b.h / 2]; }); await tapWorld(...again); await sleep(80);
    check('rogue: result screen reacts to its buttons only, one tap plays again', still === 'gameover' && await G(() => Splitsky.game.state === 'ready' && Splitsky.game.run.room === 1));
    for (const [w, h, n] of [[844, 390, 'landscape'], [360, 640, 'small']]) {
      await m.setViewport({ width: w, height: h, deviceScaleFactor: 2, isMobile: true, hasTouch: true }); await sleep(350);
      await cards(`${n} ${w}x${h}`, `rogue-m-choose-${n}`);
      await G(() => { const S = Splitsky; S.setState('playing'); S.game.freezeT = 1e9; S.game.player.invuln = 0; }); await sleep(80);
      await m.screenshot({ path: OUT + `/rogue-m-play-${n}.png` });
      await G(() => { Splitsky.setState('gameover'); }); await age(m, 1.1); await m.screenshot({ path: OUT + `/rogue-m-end-${n}.png` });
    }
    // classic: a flick is an ordinary drag
    await G(() => { const S = Splitsky; S.game.run = null; S.setMode('classic'); S.startGame(); S.setState('playing'); S.game.player.invuln = 99; });
    await flick(up, 100, 300);
    check('rogue: a flick does nothing special in classic', await G(() => Splitsky.game.player.dodgeCd === 0 && Splitsky.game.player.rollT === 0));
    await m.close();
  });

  // ---- 5. new sounds: audible and never clipping
  parts.push(async () => {
    const p = await open({ width: 1000, height: 640 });
    const r = await p.evaluate(async () => {
      const { SFX, Snd } = Splitsky, out = {};
      for (const n of ['dodge', 'dodgeReady', 'zap', 'blast', 'wall', 'heavy', 'slow', 'offer', 'pick']) {
        const ac = new OfflineAudioContext(1, 44000, 44000), g = Snd.graph(ac, false);
        SFX[n].fn({ ac, out: g.sfx || g.fx || g.master || g.music, t: 0.01, v: 1 }); const d = (await ac.startRendering()).getChannelData(0); let k = 0; for (const x of d) k = Math.max(k, Math.abs(x)); out[n] = +k.toFixed(3);
      }
      return out;
    });
    check('rogue: every new sound is audible and does not clip', Object.values(r).every(v => v > 0.02 && v < 1), JSON.stringify(r));
    await p.close();
  });
  if (input) await Promise.all(parts.map(f => f()));
  if (sim) await Promise.all(heavy.map(f => f()));
  check('rogue: no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
};
