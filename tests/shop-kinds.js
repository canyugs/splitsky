// The special balls, the moving platform and the side wind of the shop mode. Called by shop.js: rules go to SUITE=shopsim, screens to SUITE=shop.
const installBot = require('./rogue-bot.js');
const install = () => { // runs in the page
  const S = Splitsky, G = S.game;
  // an empty level 22 with the given balls [size, x, y, kind, over] and abilities, already playing
  window.field = (balls, ups = {}, room = 22) => {
    S.setMode('shop'); S.setDifficulty('normal'); S.startGame(); const R = G.run; R.seed = 3; R.room = room; R.ups = { ...ups }; S.loadLevel(room - 1, true);
    G.plats = []; R.wind = false; R.diveT = 1e9; R.hits = 0; G.time = G.timeMax = 1e6;
    G.balls = balls.map(([s, x, y, kind, over]) => Object.assign(S.makeBall(s, x, 1, y), { kind: kind || '', over: !!over }));
    const l = G.balls.filter(b => b.kind === 'link'); for (let i = 0; i + 1 < l.length; i += 2) { l[i].link = l[i + 1]; l[i + 1].link = l[i]; }
    G.player.x = 400; S.setState('playing'); return G.balls;
  };
  window.run = (t, each) => { for (let i = 0; i < t * 60; i++) { G.player.invuln = 9; S.update(1 / 60); if (each && each(i / 60) === false) return; } };
  window.kinds = () => G.balls.map(b => `${b.s}${b.kind ? b.kind[0] : ''}${b.over ? '+' : ''}`).sort().join();
  window.shot = (b, id = 1) => S.hitBall(b, 0, 'beam', id);
};
module.exports = function kindTests({ open, age, check, parts, heavy, OUT }) {
  const page = async () => { const p = await open({ width: 1000, height: 640 }); await p.evaluate(install); return p; };

  heavy.push(async () => {
    const p = await page();
    const shell = await p.evaluate(() => {
      const S = Splitsky, G = S.game, o = {}; let b;
      [b] = field([[2, 400, 200, 'shell']]); shot(b); o.one = kinds(); shot(b); o.two = kinds();
      [b] = field([[2, 400, 200, 'shell']]); S.hitBall(b, 1, 'chain'); o.chain = kinds(); // arc and blast
      [b] = field([[2, 400, 200, 'shell']], { pierce: 1 }); shot(b); o.pierce = kinds();
      [b] = field([[2, 400, 200, 'shell']], { heavy: 1 }); G.run.hits = S.upVal('heavy', 'n') - 1; shot(b); o.heavy = kinds();
      [b] = field([[2, 400, 200, 'shell']], { trail: 1 }); S.hitBall(b, 0, 'trail'); o.trail = kinds();
      [b] = field([[2, 400, 200, 'beat', true]]); shot(b); o.over = kinds(); shot(b); o.over2 = kinds();
      return o;
    });
    check('shop: a shell takes one hit more, stops sparks and blasts, and gives way to piercing and heavy hits; the halves are plain', JSON.stringify(shell) === JSON.stringify({ one: '2', two: '1,1', chain: '2s', pierce: '1,1', heavy: '1,1', trail: '2', over: '2b', over2: '1b,1b' }), JSON.stringify(shell));

    const beat = await p.evaluate(() => {
      const G = Splitsky.game, tops = slow => { const [b] = field([[1, 100, 300, 'beat']]); const out = []; let top = 999, vy = b.vy, t0 = 0; run(12, t => { if (slow) G.run.slowT = 9; if (vy > 0 && b.vy < 0) { out.push([Math.round(445 - top), +(t - t0).toFixed(1)]); t0 = t; top = 999; } vy = b.vy; top = Math.min(top, b.y); }); return out.slice(1, 7); };
      const a = tops(false), s = tops(true); return { a, s };
    });
    const h = beat.a.map(q => q[0]), hi = Math.max(...h), at = h.map((x, i) => x > hi * 0.8 ? i : -1).filter(i => i >= 0);
    check('shop: a rhythm ball bounces low, low, high, again and again, and slow motion does not hold it', h.length === 6 && at.length === 2 && at[1] - at[0] === 3 && h.filter(x => x < hi * 0.6).length === 4 && Math.abs(beat.s.reduce((x, q) => x + q[1], 0) - beat.a.reduce((x, q) => x + q[1], 0)) < 0.5, JSON.stringify(beat));

    const link = await p.evaluate(() => {
      const S = Splitsky, G = S.game, o = {}; let a, b;
      [a, b] = field([[1, 150, 200, 'link'], [1, 600, 200, 'link']]); shot(a); o.one = kinds(); let near = 999; run(3, () => { near = Math.min(near, Math.abs(b.x - 150)); }); o.dist = Math.round(near); o.free = !b.link && !b.pull;
      [a, b] = field([[1, 150, 200, 'link'], [1, 600, 200, 'link']]); S.hitBall(a, 1, 'chain'); o.chain = kinds();
      [a, b] = field([[2, 150, 200, 'link'], [2, 600, 200, 'link']], { heavy: 1 }); G.run.hits = S.upVal('heavy', 'n') - 1; shot(a); o.heavy = kinds();
      [a, b] = field([[2, 150, 200, 'link', true], [2, 600, 200, 'link']]); S.hitBall(a, 1, 'chain'); o.shut = kinds();
      return o;
    });
    check('shop: hitting one linked ball pulls the other one over; sparks and blasts hit both, the line takes a heavy hit', link.one === '0,0,1' && link.dist < 260 && link.free && link.chain === '0,0,0,0' && link.heavy === '1,1,2' && link.shut === '2l,2l+', JSON.stringify(link));

    const dive = await p.evaluate(() => {
      const S = Splitsky, G = S.game, o = { warn: 9, hits: 0, dives: 0, together: 0 };
      // levels 17, 40, 80 on both difficulties, from every place: a player who walks away when the ring appears is never hit by the dive
      for (const diff of ['normal', 'hell']) for (const room of [17, 40, 80]) for (const s of [0, 1, 2]) for (const x of [30, 200, 400, 770]) for (const bx of [80, 400, 720]) {
        const [b] = field([[s, bx, 150, 'dive']], {}, room); G.diff = diff; G.player.x = x; G.run.diveT = 0; let t0 = -1, dir = 0, lead = 0;
        run(4, t => {
          if (b.aim && t0 < 0) { t0 = t; dir = x > 400 ? -1 : 1; S.keys.left = dir < 0; S.keys.right = dir > 0; }
          if (t0 >= 0 && b.aim && b.aim.wait > 0) lead = t - t0;
          if (t0 >= 0 && !b.aim) { o.dives++; if (Math.abs(b.x - G.player.x) < S.SIZES[s].r + 14) o.hits++; return false; }
        });
        S.keys.left = S.keys.right = false; o.warn = Math.min(o.warn, lead); G.diff = 'normal';
      }
      field([[1, 100, 150, 'dive'], [1, 300, 150, 'dive'], [1, 600, 150, 'dive']], {}, 60); G.run.diveT = 0; run(20, () => { o.together = Math.max(o.together, G.balls.filter(q => q.aim).length); });
      o.warn = +o.warn.toFixed(2); return o;
    });
    check('shop: a diving ball warns at least 0.85 s, one at a time, and walking away is always enough', dive.dives === 216 && dive.hits === 0 && dive.warn >= 0.85 && dive.together === 1, JSON.stringify(dive));

    // every ability, alone and all together, with every kind of ball: no error, no ball too many
    const mix = await p.evaluate(() => {
      const S = Splitsky, G = S.game, bad = [], max = k => S.SHOP_UPS[k].lv.length, ids = Object.keys(S.SHOP_UPS); let n = 0;
      const sets = [{}, ...ids.map(k => ({ [k]: max(k) })), Object.fromEntries(ids.map(k => [k, max(k)]))];
      for (const ups of sets) for (const kind of [...S.KIND_IDS, 'all']) for (const over of [false, true]) {
        const ks = kind === 'all' ? ['shell', 'beat', 'link', 'link', 'dive'] : [kind, kind], b = ks.map((k, i) => [2, 100 + i * 140, 180, k, over && k !== 'shell']);
        field(b, ups); G.run.diveT = 1; G.run.wind = true; let parts = ks.length * 7, was = G.balls.length; n++;
        const cap = () => G.balls.reduce((a, q) => a + S.popsOf(q.s), 0);
        run(12, t => {
          S.keys.fire = true; S.keys.left = t % 4 < 2; S.keys.right = !S.keys.left; if (S.canDodge() && Math.floor(t * 60) % 90 === 0) S.dodge(1);
          const c = cap(); if (c > parts) { bad.push(`${Object.keys(ups)} ${kind} grew`); return false; } parts = c;
          for (const q of G.balls) if (!Number.isFinite(q.x + q.y + q.vx + q.vy) || q.x < -1 || q.x > S.getW() + 1 || q.y > 460 || q.link && !G.balls.includes(q.link)) { bad.push(`${Object.keys(ups)} ${kind} lost`); return false; }
          return G.state === 'playing' ? undefined : false;
        });
        if (parts >= ks.length * 7) bad.push(`${Object.keys(ups)} ${kind} untouched`);
      }
      S.keys.fire = S.keys.left = S.keys.right = false; return { n, bad: bad.slice(0, 6), count: bad.length };
    });
    check('shop: every ability with every special ball: no errors, no ball added or lost', mix.n === 150 && mix.count === 0, JSON.stringify(mix));

    const wall = await p.evaluate(() => { // a wall of light stands right where the ball comes down
      const S = Splitsky, G = S.game, out = {};
      for (const kind of ['dive', '']) {
        const [b] = field([[1, 380, 150, kind]], { wall: 2 }); G.player.x = 400; if (kind) { b.aim = { x: 400, wait: 0 }; } else { b.x = 400; b.vx = 0; }
        G.shots = [{ x: 400, top: 40, base: 445, wide: 0, t: 0, fast: 1, pierce: 0, hold: 3 }]; run(1.5, () => G.balls.length === 1 && G.shots.length === 1);
        out[kind || 'plain'] = [G.balls.length, G.shots.length];
      }
      return out;
    });
    check('shop: a diving ball breaks a wall of light, a plain one is split by it', wall.dive.join() === '1,0' && wall.plain[0] === 2, JSON.stringify(wall));
    await p.close();
  });

  heavy.push(async () => {
    const p = await page();
    const plan = await p.evaluate(() => {
      const S = Splitsky, bad = [], first = {}, share = {}, looks = []; let combos = 0, wants = { 5: 'shell', 8: 'beat', 14: 'link', 17: 'dive' };
      for (let seed = 1; seed <= 60; seed++) { const seen = new Set(), late = new Set(); for (let n = 1; n <= 60; n++) {
        const L = S.makeShopLevel(seed, n), sp = L.balls.filter(b => b[4]), ks = new Set(sp.map(b => b[4]));
        if (L.balls.length !== n) bad.push(`${seed}/${n} count`);
        for (const k of ks) if (!seen.has(k)) { seen.add(k); if (wants[n] !== k) bad.push(`${seed}/${n} early ${k}`); const c = sp.filter(b => b[4] === k).length; if (c > (k === 'link' ? 2 : 1)) bad.push(`${seed}/${n} ${c} new`); }
        if (wants[n] && !ks.has(wants[n])) bad.push(`${seed}/${n} no ${wants[n]}`);
        if (n < 11 && L.move || n < 20 && L.wind || n === 20 && !L.wind || n === 11 && !L.move) bad.push(`${seed}/${n} field`);
        if (n <= 20 && sp.some(b => b[6])) bad.push(`${seed}/${n} double`);
        sp.forEach(b => { if (b[4] === 'link' && (!L.balls[b[5]] || L.balls[L.balls[b[5]][5]] !== b)) bad.push(`${seed}/${n} pair`); });
        (share[n] = share[n] || []).push(sp.length / n);
        const look = [...ks].sort().join('+') + '|' + !!L.move + L.wind + !!L.plats.length; if (n > 20) { if (look === looks[seed]) bad.push(`${seed}/${n} same as before`); looks[seed] = look; if (n <= 31) late.add(look); }
      } combos += late.size; }
      const m = n => +(share[n].reduce((a, b) => a + b) / share[n].length).toFixed(2);
      return { count: bad.length, bad: bad.slice(0, 6), share: [5, 10, 15, 20, 30, 40, 60].map(m), combos: +(combos / 60).toFixed(1) };
    });
    check('shop: something new at 5, 8, 11, 14, 17 and 20, one or a pair at first; after that other mixes and more of them (60 seeds, 60 levels)', plan.count === 0 && plan.share.every((x, i) => !i || x > plan.share[i - 1] || x === 0.9) && plan.combos >= 9, JSON.stringify(plan));

    const fld = await p.evaluate(() => {
      const S = Splitsky, G = S.game, o = { gap: 999, moved: 0, warn: 9, early: 0, fits: true, dirs: new Set() };
      for (const seed of [1, 2, 3, 4]) { field([]); G.run.seed = seed; S.loadLevel(10, true); const q = S.makeShopLevel(seed, 11), W = S.getW(), k = W / 800; G.run.room = 11; S.loadLevel(10, true); const pl = G.plats[0], x0 = pl.x, sp = Math.abs(pl.sp); let lo = 999, hi = 0;
        for (let i = 0; i < 60 * 40; i++) { S.stepPlats(G.plats, 1 / 60); lo = Math.min(lo, pl.x); hi = Math.max(hi, pl.x + pl.w); if (Math.abs(pl.sp) !== sp) o.fits = false; } o.gap = Math.min(o.gap, Math.round(lo), Math.round(W - hi)); o.moved = Math.round(hi - lo); }
      G.run.wind = true; let on = -1, calm = 0;
      for (let t = 0; t < 40; t += 1 / 60) { const w = S.windAt(t); if (w.warn && on < 0) on = t; if (w.push) { if (on < 0) { if (!calm) o.early++; } else { o.warn = Math.min(o.warn, t - on); on = -1; } calm = 1; o.dirs.add(w.push); } else if (!w.warn) calm = 0; }
      o.dirs = o.dirs.size; o.warn = +o.warn.toFixed(2); return o;
    });
    check('shop: the platform keeps to its rail with room on both sides, the wind blows only after 1.4 s of arrows, from both sides', fld.gap >= 84 && fld.moved > 300 && fld.fits && fld.warn >= 1.35 && fld.early === 0 && fld.dirs === 2, JSON.stringify(fld));

    // with wind and platforms: balls from everywhere stay in reach and keep moving
    const free = await p.evaluate(() => {
      const S = Splitsky, G = S.game, bad = []; let n = 0, minOpen = 100;
      for (const kind of ['', 'beat', 'dive', 'shell']) for (let s = 0; s < 3; s++) for (let x = 40; x < 780; x += 60) for (const set of ['move', 'plats']) {
        const [b] = field([[s, x, 150, kind]]); if (set === 'move') { G.run.room = 11; S.loadLevel(10, true); } else G.plats = S.SHOP_PLATS[n % S.SHOP_PLATS.length].map(q => ({ x: q[0], y: q[1], w: q[2], h: q[3] }));
        if (G.plats.some(q => x > q.x - 35 && x < q.x + q.w + 35 && Math.abs(150 - q.y) < 50)) continue;
        G.balls = [b]; S.setState('playing'); G.time = G.timeMax = 1e6; G.run.wind = true; G.run.diveT = 1; n++; let open = 0, lo = 999, hi = 0, all = 0;
        run(25, () => { all++; G.player.x = 400; lo = Math.min(lo, b.x); hi = Math.max(hi, b.x); if (!G.plats.some(q => b.x > q.x - 2 && b.x < q.x + q.w + 2 && q.y > b.y)) open++; });
        minOpen = Math.min(minOpen, Math.round(open / all * 100)); if (open / all < 0.2 || hi - lo < 150 || G.balls.length !== 1) bad.push(`${kind} ${s} ${x} ${set} ${Math.round(open / all * 100)}% ${Math.round(hi - lo)}`);
      }
      return { n, count: bad.length, bad: bad.slice(0, 6), minOpen };
    });
    check('shop: no ball gets stuck or stays hidden with a moving platform, platforms and wind', free.n > 200 && free.count === 0, JSON.stringify(free));

    await p.close();
    const q = await open({ width: 844, height: 390 }, true); await q.evaluate(install);
    const turn = { W: await q.evaluate(() => { // the phone is turned during a dive and a pull
      const S = Splitsky, G = S.game; S.touch.active = true; field([]); G.run.room = 11; S.loadLevel(10, true); S.setState('playing');
      const a = S.makeBall(1, 700, 1, 150), l = S.makeBall(1, 120, 1, 200), m = S.makeBall(1, 760, 1, 200); a.kind = 'dive'; l.kind = m.kind = 'link'; l.link = m; m.link = l;
      G.balls = [a, l, m]; G.player.x = 760; G.run.diveT = 0; G.player.invuln = 9; S.update(1 / 60); S.setState('paused'); shot(m); window.dv = a; window.pl = l; return S.getW();
    }) };
    const before = await q.evaluate(() => [Math.round(window.dv.aim.x), Math.round(window.pl.pull.x)]);
    await q.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true }); await q.waitForFunction(w => Splitsky.getW() !== w, { timeout: 8000 }, turn.W);
    const t2 = await q.evaluate(() => { const S = Splitsky, G = S.game, W = S.getW(), pf = G.plats[0]; return { W, aim: window.dv.aim ? Math.round(window.dv.aim.x) : null, pull: window.pl.pull ? Math.round(window.pl.pull.x) : null, x0: Math.round(pf.x0), right: Math.round(W - pf.x1 - pf.w), px: Math.round(pf.x) }; });
    check('shop: turning the phone keeps the dive, the pull and the rail inside the field', t2.W < turn.W && before[0] > 600 && before[1] > 600 && t2.aim > 400 && t2.aim < t2.W && t2.pull > 400 && t2.pull < t2.W && t2.x0 >= 80 && t2.right >= 80 && t2.px >= t2.x0 - 1, JSON.stringify([turn, before, t2]));
    await q.close();
  });

  // the line that introduces something new: once, at its own level, not again after a lost try
  parts.push(async () => {
    const p = await open({ width: 390, height: 844 }, true); await p.evaluate(install);
    const r = await p.evaluate(() => {
      const S = Splitsky, G = S.game, out = []; let seen = []; const P = CanvasRenderingContext2D.prototype, f = P.fillText; P.fillText = function (t, ...a) { seen.push(String(t)); return f.call(this, t, ...a); };
      window.seenText = () => { const s = seen; seen = []; return s; };
      S.setMode('shop'); S.startGame(); G.run.seed = 5; return out;
    });
    const say = async n => { await p.evaluate(n => { const S = Splitsky, G = S.game; if (n) { G.run.room = n; G.run.told = false; S.loadLevel(n - 1, true); } window.seenText(); }, n); await age(p, 0.6); return p.evaluate(() => { const t = window.seenText().join(' '); return Object.keys(Splitsky.SHOP_NEW).filter(l => t.includes(Splitsky.SHOP_NEW[l][1].slice(0, 8))).join(); }); };
    const got = []; for (const n of [4, 5, 6, 8, 9, 11, 14, 17, 20, 21]) got.push(n + ':' + await say(n));
    check('shop: a new ball or field is explained at its own level only', got.join(' ') === '4: 5:5 6: 8:8 9: 11:11 14:14 17:17 20:20 21:', got.join(' '));
    await p.evaluate(() => { const S = Splitsky, G = S.game; G.run.room = 5; G.run.told = false; G.lives = 3; S.loadLevel(4, true); S.setState('playing'); G.player.invuln = 0; G.time = 0.01; });
    await p.waitForFunction(() => Splitsky.game.state === 'ready', { timeout: 15000 });
    check('shop: the line is not repeated when the level starts again', await say(0) === '');
    const long = await p.evaluate(() => Object.values(Splitsky.SHOP_NEW).map(n => n[1].length));
    check('shop: the lines are short', long.length === 6 && Math.max(...long) <= 18, long.join());
    await p.close();
  });
};
