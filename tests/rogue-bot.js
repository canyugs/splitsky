// Runs inside the page. A bot for the roguelike mode that plays by the rules: it only moves, fires and dodges,
// it can be hit, and it aims imperfectly. opt.casual: slow like a
// beginner (decides every 0.2 s, acts 0.1 s late, looks less far ahead). opt: { seed, diff, ups, from, rooms, lives, pick, noDodge }
module.exports = function installBot() {
  const S = Splitsky, G = S.game, K = S.keys, FLOOR = 470;
  function rng(a) { return () => { a = a + 0x6d2b79f5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
  const N = 21, DT = 1 / 30;
  function think(R) {
    const look = R.o.casual ? 0.45 : 0.55;
    const p = G.player, slow = G.run.slowT > 0 ? 0.45 : 1, sp = 240 * [1, 1.05, 1.12][G.run.ups.swift || 0], W = S.getW(), solid = G.run.ups.pierce ? [] : G.plats;
    const speed = G.freezeT > 0 ? 0 : S.DIFFS[G.diff].speed * slow;
    const path = G.balls.map(b => { // where each ball will be
      const c = { ...b, hitT: 0 }, out = [];
      for (let i = 0; i < N; i++) { out.push([c.x, c.y]); if (speed) { S.stepBall(c, DT * speed / 2, G.plats); S.stepBall(c, DT * speed / 2, G.plats); } }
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
      const hid = solid.some(q => x > q.x - 3 && x < q.x + q.w + 3 && q.y > y) ? 400 : 0, c = Math.abs(x - p.x) + (FLOOR - y) * 0.25 + hid;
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
    if (R.t < (R.o.casual ? 0.4 : 0.24) && p.dodgeCd <= 0 && !(R.o.noDodge)) {
      const land = d => safeFor(s => cl(p.x + d * 174), 11);
      const l = land(-1), r = land(1);
      out.dodge = l > r ? -1 : r > l ? 1 : p.x > W / 2 ? -1 : 1;
    }
    // fire when a beam from here would meet a ball
    if (G.run.ups.trail && !out.dodge && p.dodgeCd <= 0 && p.invuln <= 0) for (const d of [-1, 1]) { // roll under a ball that is about to land
      const under = path.some(q => q.slice(6, 18).some(([x, y]) => y > 415 && (x - p.x) * d > 20 && (x - p.x) * d < 170));
      if (under && safeFor(s => cl(p.x + d * 174), 11) > 0.55) { out.dodge = d; break; }
    }
    if (G.run.ups.swift && !out.dodge && p.dodgeCd <= 0 && Math.abs(want - p.x) > 90 && safeFor(s => cl(p.x + Math.sign(want - p.x) * 174), 11) > 0.55) out.dodge = Math.sign(want - p.x);
    out.fire = path.some((q, j) => q.some(([x, y], i) => i * DT * 780 >= 432 - y - 20 && Math.abs(x - p.x) < S.SIZES[G.balls[j].s].r + 4 && !solid.some(z => p.x > z.x && p.x < z.x + z.w && z.y > y)));
    return out;
  }
  const act = (R, a) => { K.left = a.left; K.right = a.right; K.fire = a.fire; if (a.dodge && S.dodge(a.dodge)) R.dodges++; };
  window.playRun = o => {
    const rnd = rng(o.seed * 7 + 3), real = Math.random; Math.random = rnd; // repeatable
    const R = { noise: 0, dodges: 0, o }, res = { rooms: [], picks: [], bad: 0, maxParts: 0, maxBalls: 0, maxShots: 0, hits: 0 };
    try {
      S.setMode('rogue'); S.setDifficulty(o.diff || 'normal'); S.startGame();
      G.run.seed = o.seed; G.run.room = o.from || 1; G.run.ups = { ...(o.ups || {}) }; G.lives = o.lives || G.lives;
      S.loadLevel(G.run.room - 1, false);
      let plan = null, steps = 0, t = 0, pops = 0, total = 0, vanish = 0;
      const mass = () => G.balls.reduce((a, b) => a + S.popsOf(b.s), 0);
      let m = mass(), lives = G.lives;
      while (steps++ < 60 * 60 * 20) {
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
        if (G.state === 'gameover' || G.state === 'victory') break;
      }
      res.end = G.state; res.room = G.run.room; res.score = G.score; res.dodges = R.dodges; res.lives = G.lives;
    } finally { Math.random = real; K.left = K.right = K.fire = false; }
    return res;
  };
};
