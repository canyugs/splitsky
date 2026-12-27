// Runs inside the page. A bot for the roguelike mode that plays by the rules: it only moves, fires and dodges,
// it can be hit, and it aims imperfectly. opt.casual: slow like a
// beginner (decides every 0.2 s, acts 0.1 s late, looks less far ahead). opt: { seed, diff, ups, from, rooms, lives, pick, noDodge }
// opt.shop: play the shop mode, value = how it buys: none, random, sense (lives first, then useful things), or a list of ids to buy in that order
module.exports = function installBot() {
  const S = Splitsky, G = S.game, K = S.keys, FLOOR = 470;
  function rng(a) { return () => { a = a + 0x6d2b79f5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
  const N = 21, DT = 1 / 30;
  function think(R) {
    const look = R.o.casual ? 0.45 : 0.55;
    const p = G.player, slow = G.run.slowT > 0 ? 0.45 : 1, sp = 240 * [1, 1.05, 1.12][G.run.ups.swift || 0], W = S.getW(), solid = G.run.ups.pierce ? [] : G.plats;
    const speed = G.freezeT > 0 ? 0 : S.DIFFS[G.diff].speed * slow * (G.run.shop ? S.shopSpeed(G.run.room) : 1);
    // what a player sees as well: where the platform is going, and whether the wind blows
    const plats = [], wind = [], ps = G.plats.map(q => ({ ...q }));
    for (let i = 0; i < N; i++) { plats.push(ps.map(q => ({ ...q }))); S.stepPlats(ps, speed ? DT * slow : 0); wind.push(G.run.shop ? S.windAt(G.run.clock + i * DT * slow).push : 0); }
    const path = G.balls.map(b => { // where each ball will be
      const c = { ...b, hitT: 0, slowX: 0, aim: b.aim && { ...b.aim }, pull: b.pull && { ...b.pull } }, out = [];
      for (let i = 0; i < N; i++) {
        out.push([c.x, c.y]);
        if (speed) for (let k = 0; k < 2; k++) S.stepRunBall(c, DT * speed / 2, DT * slow / 2, plats[i], wind[i]);
      }
      return out;
    });
    const safeFor = (xAt, from) => { // seconds until something touches the player
      for (let i = from; i < N; i++) for (let j = 0; j < path.length; j++) {
        if (G.balls[j].slowX > i * DT) continue; // still harmless
        const r = S.SIZES[G.balls[j].s].r + 5, [bx, by] = path[j][i], px = xAt(i * DT);
        const dx = Math.max(Math.abs(bx - px) - 9, 0), dy = Math.max(440 - by, 0);
        if (dx * dx + dy * dy < r * r) return i * DT;
      }
      return N * DT;
    };
    const cl = x => Math.max(17, Math.min(W - 17, x));
    // best ball to go for: near, low, not hidden behind a platform; aim where it will be when the beam gets there
    let want = p.x, cost = 1e9;
    G.balls.forEach((b, j) => {
      const i = Math.min(N - 1, Math.round((432 - b.y) / 780 / DT + Math.abs(b.x - p.x) / sp / DT * 0.6)), [x, y] = path[j][Math.max(0, i)];
      const hid = solid.some(q => x > q.x - 3 && x < q.x + q.w + 3 && q.y > y) ? 400 : 0, c = Math.abs(x - p.x) + (FLOOR - y) * 0.25 + hid + (b.kind === 'shell' && !G.run.ups.pierce ? 60 : 0) - (b.aim && b.aim.wait > 0 ? 60 : 0); // a shell takes longer, a ball about to dive stands still
      if (c < cost) { cost = c; want = x; }
    });
    want += R.noise;
    let act = 0, val = -1e9;
    const inv = p.invuln > 0 ? Math.min(N - 1, Math.floor(p.invuln / DT)) : 0;
    for (const a of [0, -1, 1]) {
      const t = safeFor(s => cl(p.x + a * sp * s), inv), v = Math.min(t, look) * 4000 - Math.abs(cl(p.x + a * sp * 0.1) - want);
      if (v > val) { val = v; act = a; R.t = t; }
    }
    const out = { left: act < 0, right: act > 0, dodge: 0 };
    if (!S.canDodge()) R.o.noDodge = true; else if (R.o.shop) R.o.noDodge = false;
    if (R.t < (R.o.casual ? 0.4 : 0.24) && p.dodgeCd <= 0 && !(R.o.noDodge)) {
      const land = d => safeFor(s => cl(p.x + d * 174), 11);
      const l = land(-1), r = land(1);
      out.dodge = l > r ? -1 : r > l ? 1 : p.x > W / 2 ? -1 : 1;
    }
    // fire when a beam from here would meet a ball
    if (G.run.ups.trail && !R.o.noDodge && !out.dodge && p.dodgeCd <= 0 && p.invuln <= 0) for (const d of [-1, 1]) { // roll under a ball that is about to land
      const under = path.some(q => q.slice(6, 18).some(([x, y]) => y > 415 && (x - p.x) * d > 20 && (x - p.x) * d < 170));
      if (under && safeFor(s => cl(p.x + d * 174), 11) > 0.55) { out.dodge = d; break; }
    }
    if (G.run.ups.swift && !R.o.noDodge && !out.dodge && p.dodgeCd <= 0 && Math.abs(want - p.x) > 90 && safeFor(s => cl(p.x + Math.sign(want - p.x) * 174), 11) > 0.55) out.dodge = Math.sign(want - p.x);
    out.fire = path.some((q, j) => q.some(([x, y], i) => i * DT * 780 >= 432 - y - 20 && Math.abs(x - p.x) < S.SIZES[G.balls[j].s].r + 4 && !solid.some(z => p.x > z.x && p.x < z.x + z.w && z.y > y)));
    return out;
  }
  const act = (R, a) => { K.left = a.left; K.right = a.right; K.fire = a.fire; if (a.dodge && S.dodge(a.dodge)) R.dodges++; };
  const WORTH = { roll: 5, slow: 8, gather: 4, arc: 10, twin: 9, blast: 7, guard: 14, heavy: 4, wall: 6, pierce: 2, combo: 4, swift: 2, trail: 6 };
  function shopping(R, res, rnd) { // one visit
    const o = R.o, run = G.run, how = o.shop, can = i => !S.shopBlock(run.stock[i]), idx = () => run.stock.map((s, i) => i).filter(can);
    const take = i => { const s = run.stock[i], c = s.price; if (S.buy(i)) { res.picks.push(s.good || s.id); res.spent += c; return true; } return false; };
    const ready = () => { G.stateT = 5; run.early = -1; };
    ready(); res.purse.push(run.coins);
    { const all = S.shopPool().filter(s => s.id).map(s => s.price).sort((a, b) => a - b), last = res.visits.reduce((a, v) => a + v.gain, 0); // what a level pays and what abilities cost now
      res.visits.push({ n: run.room, gain: run.earned - last, own: Object.values(run.ups).reduce((a, b) => a + b, 0), all, best: run.coins }); }
    const again = () => { const c = S.rerollPrice(); G.stateT += 1; if (!S.reroll()) return false; res.rolls++; res.rollCost += c; return true; };
    if (how === 'random') { // any card it can pay for, or another selection
      while (rnd() < 0.8) { const i = idx(), k = Math.floor(rnd() * (i.length + 1)); if (k < i.length) take(i[k]); else if (!again()) break; }
    }
    else if (Array.isArray(how)) {
      const want = () => { for (const id of how) { const i = run.stock.findIndex(s => (s.good || s.id) === id); if (i >= 0 && can(i)) take(i); } };
      want(); // o.roll: keeps looking for its things while it could still pay for one
      const least = () => Math.min(...S.shopPool().filter(s => how.includes(s.good || s.id)).map(s => s.price));
      while (o.roll && run.coins >= S.rerollPrice() + least() && again()) want();
    } else if (how === 'sense') {
      for (;;) {
        const had = res.picks.length, likely = part => { const p = S.shopPool().filter(s => s.good ? s.good !== 'time' : WORTH[s.id] >= 4); return p.filter(s => s.price <= run.coins - S.rerollPrice()).length >= p.length * part; };
        const at = g => run.stock.findIndex(s => s.good === g), low = G.lives <= 2;
        { const i = at('shield'); if (i >= 0 && can(i) && (G.lives === 1 || run.stock[i].price < run.coins * 0.6)) take(i); }
        { const i = at('life'); if (i >= 0 && can(i) && low) take(i); }
        const save = run.stock.some(s => s.good === 'life' && !s.sold) && low ? S.goodPrice('life') * 0.3 : 0;
        for (;;) { // the ability with the most worth for its price
          const i = idx().filter(i => run.stock[i].id && run.stock[i].price <= run.coins - save).sort((a, b) => WORTH[run.stock[b].id] / run.stock[b].price - WORTH[run.stock[a].id] / run.stock[a].price)[0];
          if (i === undefined || WORTH[run.stock[i].id] < 5 && run.rolls < 1 && run.coins > S.rerollPrice() + run.stock[i].price || !take(i)) break; // a weak one waits for one more selection
        }
        if (res.picks.length === had && run.rolls < 3 && likely(0.2) && again()) continue; // nothing good here: look further before spending on small things
        for (const g of ['life', 'shield', 'freeze', 'time']) { const i = at(g); if (i >= 0 && can(i) && run.stock[i].price < run.coins * (g === 'life' ? 1 : 0.5)) take(i); }
        // another selection when it is likely to bring something useful that can still be paid for
        if (!likely(0.33) || !again()) break;
      }
    }
    ready(); S.leaveShop();
  }
  window.playRun = o => {
    const rnd = rng(o.seed * 7 + 3), real = Math.random; Math.random = rng(o.seed * 11 + 5); // repeatable: the bot's own dice, apart from those of particles and sounds
    G.shake = 0;
    const R = { noise: 0, dodges: 0, o }, res = { rooms: [], picks: [], bad: 0, maxParts: 0, maxBalls: 0, maxShots: 0, hits: 0, purse: [], visits: [], spent: 0, rolls: 0, rollCost: 0 };
    try {
      S.setMode(o.shop ? 'shop' : 'rogue'); S.setDifficulty(o.diff || 'normal'); S.startGame();
      G.run.seed = o.seed; G.run.room = o.from || 1; G.run.ups = { ...(o.ups || {}) }; G.lives = o.lives || G.lives;
      S.loadLevel(G.run.room - 1, false);
      let plan = null, steps = 0, t = 0, pops = 0, total = 0, vanish = 0;
      const mass = () => G.balls.reduce((a, b) => a + S.popsOf(b.s), 0);
      let m = mass(), lives = G.lives;
      while (steps++ < 60 * 60 * (o.shop ? 90 : 20)) {
        const st = G.state;
        if (st === 'playing') {
          const every = o.casual ? 12 : 6;
          if (steps % 30 === 0) R.noise = (rnd() - 0.5) * (o.casual ? 60 : 24);
          if (steps % every === 0) plan = think(R);
          if (plan && steps % every === (o.casual ? 6 : 0)) act(R, plan);
          t += 1 / 60;
        }
        S.update(1 / 60);
        const now = mass(); if (G.state === 'playing' && st === 'playing' && now > m) res.bad++; m = now; // popping can only make the total smaller
        if (G.lives === lives - 1) res.hits++; lives = G.lives;
        res.maxParts = Math.max(res.maxParts, G.parts.length); res.maxBalls = Math.max(res.maxBalls, G.balls.length); res.maxShots = Math.max(res.maxShots, G.shots.length);
        for (const b of G.balls) { const r = S.SIZES[b.s].r; if (!isFinite(b.x + b.y + b.vx + b.vy) || b.x < r - 1 || b.x > S.getW() - r + 1 || b.y < 39 + r || b.y > 471 - r) res.bad++; }
        if (!isFinite(G.player.x + G.score + G.time)) res.bad++;
        if (st === 'playing' && G.state === 'clear') { res.rooms.push(+t.toFixed(1)); t = 0; if (o.rooms && res.rooms.length >= o.rooms) break; }
        if (st === 'playing' && G.state === 'timeup') { res.timeups = (res.timeups || 0) + 1; t = 0; }
        if (G.state === 'choose') { G.stateT = 1; const c = G.run.choices, i = o.pick ? Math.max(0, c.findIndex(id => o.pick.includes(id))) : Math.floor(rnd() * c.length); res.picks.push(c[i]); S.pickUpgrade(i); t = 0; m = 1e9; }
        if (G.state === 'shop') { if (o.stop && G.run.room >= o.stop) break; shopping(R, res, rnd); t = 0; m = 1e9; }
        if (G.state === 'gameover' || G.state === 'victory') break;
      }
      res.end = G.state; res.room = G.run.room; res.earned = G.run.earned; res.ups = { ...G.run.ups }; res.score = G.score; res.dodges = R.dodges; res.lives = G.lives;
    } finally { Math.random = real; K.left = K.right = K.fire = false; }
    return res;
  };
};
