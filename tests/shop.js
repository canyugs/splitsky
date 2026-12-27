// Tests for the shop mode, called by smoke.js. SUITE=shop: real input, screens, sounds, frame rate. SUITE=shopsim: level rules and bot runs.
const installBot = require('./rogue-bot.js');
module.exports = async function shopSuite(browser, { URL, OUT, check, input, sim }) {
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
  const view = p => p.evaluate(() => { const G = Splitsky.game, R = G.run || {}; return { st: G.state, room: R.room, coins: R.coins, lives: G.lives, balls: G.balls.length, ups: { ...R.ups }, next: { ...R.next }, shield: !!(G.player && G.player.shield), freeze: G.freezeT, time: G.timeMax, mode: G.mode, level: G.bestLv, best: G.best }; });
  // the shop after level n with the given money, stock and abilities
  const shopAt = (p, n, coins, stock, ups) => p.evaluate((n, coins, stock, ups) => {
    const S = Splitsky, G = S.game; S.setMode('shop'); S.startGame(); const R = G.run;
    R.seed = 7; R.room = n; R.ups = { ...ups }; S.loadLevel(n - 1, true); R.coins = coins; S.openShop();
    if (stock) { R.stock = stock.map(k => S.GOODS[k] ? { good: k, price: S.goodPrice(k) } : { id: k, price: S.upPrice(k) }); S.renderShop(); }
  }, n, coins, stock, ups || {});
  // other things on sale, everything else as it is
  const restock = (p, stock) => p.evaluate(stock => { const S = Splitsky; S.game.run.stock = stock.map(k => S.GOODS[k] ? { good: k, price: S.goodPrice(k) } : { id: k, price: S.upPrice(k) }); S.renderShop(); }, stock);
  const parts = [], heavy = [];
  require('./shop-kinds.js')({ open, age, check, parts, heavy, OUT });

  // ---- 1. keyboard, from the title to the next level
  parts.push(async () => {
    const p = await open({ width: 1000, height: 640 });
    await p.keyboard.press('ArrowDown'); await p.keyboard.press('ArrowDown');
    const m = await view(p);
    await p.waitForFunction(() => localStorage.getItem('splitsky.mode') === '"shop"'); await new Promise(r => setTimeout(r, 300)); await p.reload(); // the browser writes storage a moment later
    await p.waitForFunction(() => window.Splitsky && Splitsky.game.state === 'title');
    check('shop: ↓ twice chooses the mode and it is remembered', m.mode === 'shop' && (await view(p)).mode === 'shop', JSON.stringify(m));
    await p.keyboard.press('Enter'); await p.waitForFunction(() => Splitsky.game.state === 'ready');
    let v = await view(p);
    check('shop: level 1 opens with 1 ball, no coins, no abilities', v.balls === 1 && v.room === 1 && v.coins === 0 && !Object.keys(v.ups).length, JSON.stringify(v));
    const dodge = await p.evaluate(() => { Splitsky.setState('playing'); return Splitsky.dodge(1); });
    check('shop: no dodge before it is bought', dodge === false && !(await p.evaluate(() => Splitsky.canDodge())));
    // coins: every pop pays at once, whatever the way a ball is broken
    const c = await p.evaluate(() => {
      const S = Splitsky, G = S.game, pops = G.balls.reduce((a, b) => a + S.popsOf(b.s), 0); let mid = -1, items = 0, first = 0;
      G.player.invuln = 99;
      for (let i = 0; i < 900 && G.state === 'playing'; i++) { if (i % 20 === 0 && G.balls.length) { const n = G.run.coins; S.hitBall(G.balls[0], 0); if (!first) first = G.run.coins - n; } if (G.balls.length) mid = G.run.coins; items += G.items.length; S.update(1 / 60); }
      const g = G.run.gain; return { pops, first, mid, st: G.state, coins: G.run.coins, g, items, want: pops * S.COINS.pop + g.clear + g.time, frac: G.time / G.timeMax };
    });
    check('shop: coins arrive with every pop, plus clear and time bonus', c.first === 1 && c.mid > 0 && c.st === 'clear' && c.coins === c.want && c.g.time === Math.round(20 * c.frac), JSON.stringify(c));
    check('shop: nothing drops on the field', c.items === 0);
    await age(p, 0.9); await p.keyboard.press('Enter'); await p.waitForFunction(() => Splitsky.game.state === 'shop');
    await p.evaluate(() => { Splitsky.openShop(); for (const code of ['Digit1', 'Enter', 'KeyR', 'Digit2', 'KeyN']) { Splitsky.game.stateT += 0.15; document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { code, key: code, bubbles: true, cancelable: true })); } }); // too early
    v = await view(p);
    check('shop: keys pressed right after it opens do nothing', v.st === 'shop' && v.coins === c.coins, JSON.stringify(v));

    await shopAt(p, 4, 500, ['shield', 'twin', 'arc']); await age(p, 1.2);
    const pr = await p.evaluate(() => Splitsky.game.run.stock.map(s => s.price));
    await p.keyboard.press('Digit2'); await p.keyboard.press('Digit2'); await p.keyboard.press('Digit2');
    v = await view(p);
    check('shop: buying takes the price once, however often the key is pressed', v.coins === 500 - pr[1] && v.ups.twin === 1, JSON.stringify([v.coins, pr]));
    const dearer = await p.evaluate(() => Splitsky.game.run.stock[2].price);
    check('shop: every ability makes the next one dearer', dearer > pr[2], `${pr[2]} -> ${dearer}`);
    await p.keyboard.press('Digit1'); await restock(p, ['life', 'freeze', 'time']); const pr2 = await p.evaluate(() => Splitsky.game.run.stock.map(s => s.price));
    await p.keyboard.press('Digit2'); await p.keyboard.press('Digit3'); await p.keyboard.press('Digit4'); await p.keyboard.press('Digit5');
    const left = await view(p), base = await p.evaluate(() => Splitsky.makeShopLevel(7, 5).time);
    await p.keyboard.press('KeyN'); await p.waitForFunction(() => Splitsky.game.state === 'ready');
    v = await view(p);
    check('shop: next level has one more ball, money, lives and abilities carry over', v.room === 5 && v.balls === 5 && v.coins === left.coins && v.coins === 500 - pr[1] - pr[0] - pr2[1] - pr2[2] && v.lives === left.lives && v.ups.twin === 1, JSON.stringify(v));
    check('shop: shield, pause and time work in the next level', v.shield && v.freeze === 5 && v.time === Math.ceil(base) + 15 && !Object.keys(v.next).length, JSON.stringify([v, base]));
    await p.evaluate(() => { const S = Splitsky; S.game.player.shield = false; S.loadLevel(5, true); });
    v = await view(p);
    check('shop: they work only once', !v.shield && !(v.freeze > 0), JSON.stringify(v));

    // arrows and Enter, a held key, too little money
    await shopAt(p, 4, 60, ['time', 'freeze', 'guard']); await age(p, 1.2);
    await p.keyboard.press('ArrowRight'); await p.keyboard.press('ArrowRight');
    const at = await p.evaluate(() => document.activeElement.dataset.i), cost = await p.evaluate(() => Splitsky.goodPrice('freeze'));
    await p.keyboard.down('Enter'); await p.keyboard.down('Enter'); await p.keyboard.down('Enter'); await p.keyboard.up('Enter');
    v = await view(p);
    check('shop: arrows choose, Enter buys once, also when held', at === '1' && v.coins === 60 - cost && v.next.freeze === true && v.st === 'shop', JSON.stringify([at, cost, v]));
    const no = await p.evaluate(() => { const S = Splitsky, n = []; const f = S.Snd.play; S.Snd.play = function (k, ...a) { n.push(k); return f.call(this, k, ...a); }; S.buy(2); S.Snd.play = f; const e = document.querySelector('#shopGrid .card[data-i="2"]'); return { n, dim: e.classList.contains('no') && +getComputedStyle(e.firstChild).opacity < 0.6, plain: e.textContent === '護盾回充' + S.SHOP_TEXT.guard[0] + S.upPrice('guard') }; });
    v = await view(p);
    check('shop: too expensive is dimmed without any words, sounds different and takes nothing', no.n.includes('deny') && !no.n.includes('buy') && no.dim && no.plain && v.coins === 60 - cost && !v.ups.guard, JSON.stringify(no));
    const sold = await p.evaluate(() => { const e = document.querySelectorAll('#shopGrid .card')[1]; return [e.classList.contains('sold'), e.textContent.includes('已買'), Splitsky.game.run.stock.length]; });
    check('shop: a bought card says so and is not filled again', sold[0] && sold[1] && sold[2] === 3, JSON.stringify(sold));
    await p.keyboard.press('KeyR'); await p.keyboard.press('KeyR'); await p.keyboard.down('KeyR'); await p.keyboard.down('KeyR'); await p.keyboard.up('KeyR');
    const rr = await p.evaluate(() => ({ c: Splitsky.game.run.coins, price: Splitsky.rerollPrice(), sold: Splitsky.game.run.stock.some(s => s.sold), n: document.querySelectorAll('#shopGrid .card').length }));
    check('shop: another selection is paid once on a double or held press, costs more next time, and fills all 3 places', rr.c === 60 - cost - 5 && rr.price === 8 && !rr.sold && rr.n === 3, JSON.stringify(rr));

    // rules of the prices
    const rules = await p.evaluate(() => {
      const S = Splitsky, G = S.game, R = G.run, bad = [];
      R.ups = {}; const one = S.upPrice('twin'); R.ups = { twin: 1 }; if (S.upPrice('twin') < one * 1.5) bad.push('second level not dearer');
      R.bought = {}; let l = S.goodPrice('life'); for (let k = 1; k < 9; k++) { R.bought.life = k; if (S.goodPrice('life') < Math.min(999, l * 1.7) || S.goodPrice('life') > 999) bad.push('life price'); l = S.goodPrice('life'); }
      for (const id in S.SHOP_UPS) R.ups[id] = S.SHOP_UPS[id].lv.length;
      S.openShop(); if (R.stock.some(s => s.id)) bad.push('finished ability offered');
      G.lives = 5; R.stock = [{ good: 'life', price: 1 }]; R.coins = 99; if (S.shopBlock(R.stock[0]) !== 'full') bad.push('life above the limit');
      // what is drawn: 2400 selections per difficulty, with rerolls
      const key = s => s.good || s.id;
      for (const d of ['normal', 'hell']) {
        S.setDifficulty(d); const seen = {}; let same = 0, items = 0, dear = 0, n = 0;
        for (let seed = 1; seed <= 600; seed++) {
          R.seed = seed; R.room = 1 + seed % 15; R.bought = {}; R.next = {}; G.lives = d === 'hell' ? 1 : 3; G.player.shield = false; R.ups = seed % 2 ? {} : { roll: 1, slow: 2, twin: 1 }; R.coins = 100000; S.openShop();
          let last = '';
          for (let k = 0; k < 4; k++) {
            if (k) { G.stateT += 1; R.early = -1; const c = R.coins, pay = S.rerollPrice(); if (!S.reroll() || R.coins !== c - pay) bad.push('reroll price'); }
            const ids = R.stock.map(key), now = ids.slice().sort().join(); n++;
            if (ids.length !== 3 || new Set(ids).size !== 3) bad.push('not 3 different things');
            if (d === 'hell' && ids.includes('life')) bad.push('life on challenge');
            if (R.ups.slow && ids.includes('slow')) bad.push('finished ability offered');
            if (!R.ups.roll && (ids.includes('trail') || ids.includes('swift'))) bad.push('needs the dodge first');
            if (now === last) same++; if (R.stock.every(s => s.good)) items++; last = now;
            for (const i of ids) seen[i] = (seen[i] || 0) + 1;
          }
          R.coins = 40; S.openShop(); if (S.shopPool().some(s => s.price <= 40) && !R.stock.some(s => s.price <= 40)) dear++;
        }
        if (same) bad.push(d + ' same selection again ' + same); if (items) bad.push(d + ' only items ' + items); if (dear > 12) bad.push(d + ' nothing affordable ' + dear);
        for (const k of [...Object.keys(S.GOODS), ...Object.keys(S.SHOP_UPS)]) if (!(d === 'hell' && k === 'life') && (seen[k] || 0) < n * 0.03) bad.push(`${d} ${k} is rare: ${seen[k] || 0} of ${n}`);
      }
      { // bought stays bought until the next selection
        S.setDifficulty('normal'); R.ups = {}; R.next = {}; R.coins = 100000; R.seed = 3; S.openShop(); G.stateT = 5; const a = R.stock.map(key).join();
        for (let i = 0; i < 3; i++) { S.buy(i); S.buy(i); } if (R.stock.map(key).join() !== a || !R.stock.every(s => s.sold)) bad.push('filled again after buying');
        G.stateT = 9; S.reroll(); if (R.stock.length !== 3 || R.stock.some(s => s.sold)) bad.push('not filled by a new selection');
      }
      S.setDifficulty('normal');
      return bad;
    });
    check('shop: prices, 3 different things each time, no life on Challenge, nothing finished, everything turns up', rules.length === 0, [...new Set(rules)].slice(0, 6).join(', '));

    // abilities stay within reach: 0 to 22 levels owned, both difficulties. Income: a pop per coin, the clear bonus, a third of the time bonus
    const eco = await p.evaluate(() => {
      const S = Splitsky, G = S.game, R = G.run, bad = [], out = {}, all = Object.keys(S.SHOP_UPS).flatMap(id => S.SHOP_UPS[id].lv.map(() => id));
      for (const d of ['normal', 'hell']) { S.setDifficulty(d); for (const n of [1, 5, 10, 15, 20, 30, 60, 200]) {
        R.room = n; let last = null, top = 0; const pay = S.makeShopLevel(7, n).balls.reduce((a, b) => a + S.popsOf(b[0]), 0) + S.COINS.clear + n + 7;
        for (let own = 0; own < all.length; own++) {
          R.ups = {}; for (const id of all.slice(0, own)) R.ups[id] = (R.ups[id] || 0) + 1;
          const now = Object.fromEntries(Object.keys(S.SHOP_UPS).map(id => [id, S.upPrice(id)]));
          for (const id in now) { if (!(now[id] > 0 && now[id] <= 999)) bad.push(`${d} ${n} ${id} ${now[id]}`); if (last && now[id] < last[id]) bad.push('cheaper with more'); top = Math.max(top, now[id]); }
          last = now;
        }
        if (n >= 5 && n <= 60 && top > pay * 3.5) bad.push(`${d} level ${n}: ${top} for ${pay} a level`);
        if (n <= 20) out[d + n] = [pay, top];
      } }
      S.setDifficulty('normal'); return { bad: bad.slice(0, 5), out };
    });
    check('shop: no ability costs more than 999 or about 3 levels of coins, however many are owned', eco.bad.length === 0, JSON.stringify(eco));

    // every ability finished: always 3 cards, never a gap, also with the items in hand, and no paying for a selection that cannot change
    const full = await p.evaluate(() => {
      const S = Splitsky, G = S.game, bad = [], seen = new Set();
      for (const d of ['normal', 'hell']) for (let room = 20; room < 26; room++) for (const lives of d === 'hell' ? [1] : [3, S.DIFFS.normal.maxLives]) for (const shield of [false, true]) {
        S.setDifficulty(d); S.setMode('shop'); S.startGame(); const R = G.run; R.room = room; for (const id in S.SHOP_UPS) R.ups[id] = S.SHOP_UPS[id].lv.length;
        S.loadLevel(room - 1, true); G.lives = lives; G.player.shield = shield; R.coins = 5000; S.openShop();
        for (let k = 0; k < 8; k++) {
          const w = `${d} ${room} ${lives} ${shield} ${k}: `, cards = [...document.querySelectorAll('#shopGrid .card')], keys = R.stock.map(s => s.good);
          if (cards.length !== 3 || new Set(keys).size !== 3 || keys.includes(undefined)) bad.push(w + 'cards ' + keys);
          if (d === 'hell' && keys.includes('life')) bad.push(w + 'life on challenge');
          if (/undefined|NaN/.test(document.getElementById('shop').innerHTML)) bad.push(w + 'broken text');
          cards.forEach((e, i) => { const why = S.shopBlock(R.stock[i]), t = e.querySelector('.price').textContent; seen.add(why); if (t !== ({ sold: '已買', have: '已有' }[why] || String(R.stock[i].price))) bad.push(w + why + ' ' + t); });
          G.stateT = 5 + k * 2; R.early = -1; const c = R.coins, can = S.canReroll(), price = S.rerollPrice();
          if (k % 2) { const i = R.stock.findIndex(s => !S.shopBlock(s)); if (i >= 0 && !S.buy(i)) bad.push(w + 'cannot buy'); }
          else if (S.reroll() !== can || R.coins !== c - (can ? price : 0) || document.getElementById('shopRoll').classList.contains('no') !== !S.canReroll()) bad.push(w + 'reroll');
        }
        G.stateT = 60; R.early = -1; if (!S.leaveShop() || G.balls.length !== room + 1) bad.push('cannot go on');
      }
      S.setDifficulty('normal'); return { bad: bad.slice(0, 5), seen: [...seen].sort() };
    });
    check('shop: with every ability finished there are still 3 cards, and nothing is paid for the same ones', full.bad.length === 0 && full.seen.join() === ',have,sold', JSON.stringify(full));

    // the free shield comes every 3rd level here; abilities do the same at every level and in both modes
    const fx = await p.evaluate(() => {
      const S = Splitsky, G = S.game, at = [], keys = Object.keys(S.SHOP_UPS), v = (m, n) => {
        S.setMode(m); S.startGame(); G.run.ups = Object.fromEntries(keys.map(k => [k, S.SHOP_UPS[k].lv.length])); G.run.room = n; S.loadLevel(n - 1, true);
        return JSON.stringify([['wall', 't'], ['twin', 'n'], ['swift', 'cd'], ['slow', 't'], ['arc', 'r'], ['blast', 'r'], ['trail', 't'], ['heavy', 'n']].map(q => S.upVal(...q)));
      };
      for (let n = 1; n <= 12; n++) { v('shop', n); if (G.player.shield) at.push(n); }
      const r = [5, 20, 21, 40, 80, 150].map(n => v('shop', n)), g = v('rogue', 5), sh = !!G.player.shield; S.setMode('shop'); S.startGame();
      return { at: at.join(), g, same: r.every(x => x === g), sh };
    });
    check('shop: abilities do the same at level 5 and level 150 as in the roguelike mode; the free shield comes every 3rd level', fx.at === '3,6,9,12' && fx.sh && fx.same && !fx.g.includes('null'), JSON.stringify(fx));

    // time up: the coins of the attempt are taken back
    const tu = await p.evaluate(() => { const S = Splitsky, G = S.game; S.startGame(); G.run.coins = 50; G.run.room = 3; S.loadLevel(2, true); S.setState('playing'); S.hitBall(G.balls[0], 0); const mid = G.run.coins; G.player.invuln = 0; G.time = 0.001; for (let i = 0; i < 60 * 6 && !(G.state === 'ready' && i > 20); i++) S.update(1 / 60); return { mid, after: G.run.coins, lives: G.lives, room: G.run.room, st: G.state, n: G.balls.length }; });
    check('shop: time up costs a life and gives the coins of that try back', tu.mid > 50 && tu.after === 50 && tu.lives === 2 && tu.room === 3 && tu.n === 3, JSON.stringify(tu));

    // death, record, new run
    const die = async (room, score) => { await p.evaluate((room, score) => { const S = Splitsky, G = S.game; S.startGame(); G.run.room = room; G.run.coins = 77; G.run.ups = { twin: 2, roll: 1 }; S.loadLevel(room - 1, true); S.setState('playing'); G.score = score; G.lives = 1; G.player.invuln = 0; G.player.shield = false; for (let i = 0; i < 400 && G.state !== 'gameover'; i++) { if (G.balls.length && G.state === 'playing') { G.balls[0].x = G.player.x; G.balls[0].y = 445; } S.update(1 / 60); } }, room, score); return p.evaluate(() => { const o = {}; for (const k of Object.keys(localStorage)) if (k.includes('best')) o[k] = localStorage[k]; return o; }); };
    await die(6, 900); const r1 = await die(5, 5000), r2 = await die(6, 950);
    const K = 'splitsky.shop.best.normal';
    check('shop: record compares levels first, then score, under its own key', JSON.parse(r1[K]).level === 6 && JSON.parse(r1[K]).score === 900 && JSON.parse(r2[K]).score === 950 && Object.keys(r2).length === 1, JSON.stringify([r1, r2]));
    await age(p, 1.2); await p.screenshot({ path: OUT + '/shop-end.png' }); await p.keyboard.press('Enter'); await p.waitForFunction(() => Splitsky.game.state === 'ready');
    v = await view(p);
    check('shop: a new run starts from nothing', v.room === 1 && v.coins === 0 && v.balls === 1 && v.lives === 3 && !Object.keys(v.ups).length, JSON.stringify(v));
    const other = await p.evaluate(() => { const S = Splitsky, o = {}; S.goHome && S.goHome(); for (const m of ['classic', 'rogue']) { S.setMode(m); S.startGame(); o[m] = [S.game.balls.length, !!(S.game.run && S.game.run.shop), S.game.best, S.canDodge()]; } return o; });
    check('shop: the other two modes are not touched', !other.classic[1] && !other.rogue[1] && other.classic[2] === 0 && other.rogue[2] === 0 && !other.classic[3] && other.rogue[3], JSON.stringify(other));
    await p.close();
  });

  // ---- 2. the shop on every screen: fits, readable, real taps
  for (const [name, width, height, touch] of [['portrait', 390, 844, 1], ['small', 360, 640, 1], ['landscape', 844, 390, 1], ['landscape-small', 667, 375, 1], ['desktop', 1280, 800, 0]]) parts.push(async () => {
    const p = await open({ width, height }, touch);
    const press = (x, y) => touch ? p.touchscreen.tap(x, y) : p.mouse.click(x, y);
    await shopAt(p, 12, 9999, null, { roll: 1, twin: 1, arc: 2, slow: 1, combo: 2, gather: 1 }); await age(p, 1.2);
    const m = await p.evaluate(() => {
      const box = document.getElementById('shop'), bad = [], small = [];
      for (const e of box.querySelectorAll('button, #shopNext, #shopOwn span, .card *')) {
        const r = e.getBoundingClientRect(); if (!r.width) continue;
        if (r.left < 0 || r.right > innerWidth + 0.5 || r.top < 0 || r.bottom > innerHeight + 0.5) bad.push('outside ' + e.textContent.slice(0, 8));
        if (e.scrollWidth > e.clientWidth + 1 && e.clientWidth) bad.push('cut ' + e.textContent.slice(0, 8));
        if (e.tagName === 'BUTTON' && (r.height < 44 || r.width < 44)) small.push('target ' + e.id);
        if (e.textContent && parseFloat(getComputedStyle(e).fontSize) < (e.className === 'tx' ? 14 : 13)) small.push('text ' + e.className);
      }
      const c = [...box.querySelectorAll('.card')].map(e => { const r = e.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; }), g = document.getElementById('shopGo').getBoundingClientRect();
      return { bad, small, c, go: [g.left + g.width / 2, g.top + g.height / 2], scroll: box.scrollHeight > box.clientHeight + 1, text: document.getElementById('shopNext').textContent, n: c.length };
    });
    check(`shop: everything on one screen, readable, big enough to press (${name})`, !m.bad.length && !m.small.length && !m.scroll && m.n === 3 && m.text === '下一關 13 顆球', JSON.stringify([m.bad, m.small, m.scroll, m.text]));
    await p.screenshot({ path: `${OUT}/shop-${name}.png` });
    // every product at every level, affordable or not: one line, inside its card, nothing on top of each other, no sums or labels
    const all = await p.evaluate(() => {
      const S = Splitsky, G = S.game, R = G.run, keep = [R.stock, R.coins, R.ups], bad = [], things = Object.keys(S.GOODS).map(k => [k, 0]).concat(...Object.keys(S.SHOP_UPS).map(k => S.SHOP_UPS[k].lv.map((_, i) => [k, i])));
      for (const coins of [0, 99999]) for (const [k, lv] of things) {
        R.ups = lv ? { [k]: lv } : {}; R.coins = coins; R.stock = [S.GOODS[k] ? { good: k, price: 8888 } : { id: k, price: 8888 }, { good: 'time', price: 9 }, { good: 'shield', price: 9 }]; S.renderShop();
        const e = document.querySelector('#shopGrid .card'), c = e.getBoundingClientRect(), box = q => { const g = document.createRange(); g.selectNodeContents(e.querySelector(q)); return g.getBoundingClientRect(); }, r = ['.ic', 'b', '.tx', '.price'].map(box);
        r.forEach((a, i) => { if (a.left < c.left + 4 || a.right > c.right - 4 || a.top < c.top + 4 || a.bottom > c.bottom - 4) bad.push(k + lv + ' leaves the card'); r.slice(i + 1).forEach(b => { if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 4) bad.push(k + lv + ' overlaps'); }); });
        const t = e.querySelector('.tx'); if (r[2].height > parseFloat(getComputedStyle(t).fontSize) * 1.7) bad.push(k + lv + ' two lines');
        if (t.textContent.replace(/[ \d]/g, '').length > 10 || /還差|道具|能力|Lv/.test(document.getElementById('shop').textContent)) bad.push(k + lv + ' words');
      }
      [R.stock, R.coins, R.ups] = keep; S.renderShop();
      return { n: things.length, bad: [...new Set(bad)].slice(0, 6) };
    });
    check(`shop: every card is one short line that fits, without labels or missing coins (${name})`, all.n > 20 && !all.bad.length, JSON.stringify(all));
    const price = await p.evaluate(() => Splitsky.game.run.stock[1].price);
    await press(...m.c[1]); await press(...m.c[1]);
    let v = await view(p);
    check(`shop: a double press buys once (${name})`, v.coins === 9999 - price && v.st === 'shop', `${v.coins} price ${price}`);
    await press(...m.go); await press(...m.go);
    v = await view(p);
    check(`shop: the button leads to the next level (${name})`, (v.st === 'ready' || v.st === 'playing') && v.room === 13 && v.balls === 13 && !(await p.evaluate(() => document.getElementById('shop').classList.contains('open') || document.getElementById('app').inert)), JSON.stringify(v));
    await age(p, 0.3); await p.screenshot({ path: `${OUT}/shop-level-${name}.png` });
    // settings from inside the shop, and back
    if (name === 'portrait') {
      await shopAt(p, 3, 10); await age(p, 1.2);
      const s = await p.evaluate(() => { const r = document.getElementById('shopSet').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; });
      await press(...s); const o1 = await p.evaluate(() => document.getElementById('settings').classList.contains('open'));
      await p.keyboard.press('Escape'); const o2 = await p.evaluate(() => [document.getElementById('settings').classList.contains('open'), Splitsky.game.state, document.getElementById('app').inert]);
      check('shop: settings open over the shop and close back to it', o1 && !o2[0] && o2[1] === 'shop' && o2[2], JSON.stringify([o1, o2]));
      const cdp = await p.createCDPSession(); await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
      const f = await p.evaluate(async () => { // level 35, everything bought, always firing
        const S = Splitsky, G = S.game, t = []; for (const k in S.SHOP_UPS) G.run.ups[k] = S.SHOP_UPS[k].lv.length;
        const start = () => { G.run.room = 35; S.loadLevel(34, true); S.setState('playing'); }; start(); S.keys.fire = true; let l = performance.now(), peak = 0;
        await new Promise(ok => { const go = () => { const n = performance.now(); t.push(n - l); l = n; peak = Math.max(peak, G.balls.length); G.player.invuln = 9; S.keys.left = t.length % 80 < 40; S.keys.right = !S.keys.left; if (G.balls.length < 15) start(); t.length < 180 ? requestAnimationFrame(go) : ok(); }; requestAnimationFrame(go); });
        S.keys.fire = S.keys.left = S.keys.right = false; t.sort((a, b) => a - b); return { median: +t[90].toFixed(1), p90: +t[162].toFixed(1), peak };
      });
      check('shop: level 35 on a phone screen with a 4x slower CPU keeps its frames', f.median < 40 && f.peak >= 35, JSON.stringify(f));
    }
    await p.close();
  });

  // ---- 3. sounds
  parts.push(async () => {
    const p = await open({ width: 1000, height: 640 });
    const r = await p.evaluate(async () => {
      const { Snd } = Splitsky, out = {};
      for (const n of ['buy', 'deny']) { const ac = new OfflineAudioContext(1, 44000, 44000), g = Snd.graph(ac, false); Snd.emit(g, n); const d = (await ac.startRendering()).getChannelData(0); let k = 0; for (const x of d) k = Math.max(k, Math.abs(x)); out[n] = k; }
      return out;
    });
    check('shop: buying and not enough money have their own audible sound', r.buy > 0.02 && r.deny > 0.02 && r.buy < 1 && r.deny < 1 && r.buy !== r.deny, JSON.stringify(r));
    await p.close();
  });

  // ---- 4. levels 1 to 40
  heavy.push(async () => {
    const p = await open({ width: 1000, height: 640 });
    const r = await p.evaluate(() => {
      const S = Splitsky, bad = []; let n = 0;
      for (let seed = 1; seed <= 60; seed++) { let prev = []; for (let lv = 1; lv <= 40; lv++) {
        const L = S.makeShopLevel(seed, lv), b = L.balls; n++;
        if (b.length !== lv || JSON.stringify(b.slice(0, -1).map(q => q.slice(0, 4))) !== JSON.stringify(prev)) bad.push(`${seed}/${lv} not one more`);
        const f = S.roomFault(L, true); if (f) bad.push(`${seed}/${lv} ${f}`);
        prev = b.map(q => q.slice(0, 4)); // size and place; which ones are special changes
      } }
      return { n, count: bad.length, bad: bad.slice(0, 5) };
    });
    check('shop: levels 1 to 40 have N balls, the last level plus one, and are safe at the start (60 seeds)', r.count === 0 && r.n === 2400, JSON.stringify(r));
    const idle = await p.evaluate(() => { // nobody plays: the number stays, nothing gets stuck, also for the smaller sizes
      const S = Splitsky, G = S.game, bad = []; let minOpen = 100;
      S.setMode('shop'); S.setDifficulty('hell');
      for (let lv = 1; lv <= 40; lv++) {
        S.startGame(); G.run.seed = lv; G.run.room = lv; S.loadLevel(lv - 1, true); S.setState('playing'); G.time = G.timeMax = 1e6;
        const x0 = G.balls.map(b => b.x), span = x0.map(() => 0);
        for (let i = 0; i < 1200; i++) { G.player.invuln = 9; S.update(1 / 60); G.balls.forEach((b, j) => span[j] = Math.max(span[j], Math.abs(b.x - x0[j]))); if (G.balls.length !== lv) { bad.push(lv + ' count'); break; } }
        if (span.some(s => s < 100)) bad.push(lv + ' stuck');
      }
      for (const plats of S.SHOP_PLATS) for (let s = 0; s < 3; s++) for (let x = 60; x < 780; x += 24) for (const y of [90, 200]) for (const d of [-1, 1]) { // balls from everywhere
        if (plats.some(q => x > q.x - 32 && x < q.x + q.w + 32 && Math.abs(y - q.y) < 50)) continue;
        const b = S.makeBall(s, x, d, y); let open = 0;
        for (let i = 0; i < 1800; i++) { S.stepBall(b, 1 / 60, plats); if (!plats.some(q => b.x > q.x - 2 && b.x < q.x + q.w + 2 && q.y > b.y)) open++; }
        minOpen = Math.min(minOpen, open / 18); if (open < 360) bad.push(`hides ${s}/${x}`);
      }
      S.setDifficulty('normal'); return { bad: bad.slice(0, 6), n: bad.length, minOpen: Math.round(minOpen) };
    });
    check('shop: levels 1 to 40 keep their balls when nobody plays, none gets stuck or hides', idle.n === 0, JSON.stringify(idle));
    await p.close();
  });
  const bots = async (list, f, arg) => { // shared out over a few pages
    const out = [], left = list.slice();
    await Promise.all([1, 2, 3, 4].map(async () => { const p = await open({ width: 1000, height: 640 }); await p.evaluate(installBot); while (left.length) out.push(await p.evaluate(f, left.shift(), arg)); await p.close(); }));
    return out;
  };
  heavy.push(async () => {
    const jobs = []; for (const diff of ['normal', 'hell']) for (let lv = 1; lv <= 40; lv++) jobs.push({ diff, lv });
    const r = await bots(jobs, ({ diff, lv }) => { const S = Splitsky, a = playRun({ seed: lv, diff, casual: true, shop: 'none', from: lv, rooms: 1, lives: 99 }); return [diff, lv, a.rooms.length ? a.rooms[0] / S.makeShopLevel(lv, lv).time / S.DIFFS[diff].time : 9, a.timeups || 0]; });
    const slow = r.filter(q => q[2] > 0.95 || q[3]);
    check('shop: levels 1 to 40 can be finished in time without any purchase', r.length === 80 && !slow.length, 'most time used ' + Math.max(...r.map(q => q[2])).toFixed(2) + ' ' + JSON.stringify(slow));

    // 100 runs per difficulty and way of buying, by a bot that plays like a beginner
    const runs = []; for (const diff of ['normal', 'hell']) for (const shop of ['none', 'random', 'sense']) for (let s = 1; s <= 100; s += 10) runs.push({ diff, shop, s });
    const all = (await bots(runs, o => { const out = []; for (let s = o.s; s < o.s + 10; s++) { const r = playRun({ seed: s, diff: o.diff, casual: true, shop: o.shop, stop: 100 }); out.push({ k: o.diff + ' ' + o.shop, room: r.room, bad: r.bad, parts: r.maxParts, end: r.end }); } return out; })).flat();
    const med = {}; for (const k of new Set(all.map(r => r.k))) { const a = all.filter(r => r.k === k).map(r => r.room).sort((x, y) => x - y); med[k] = { n: a.length, p10: a[10], median: a[50], p90: a[90], max: a[99], mean: +(a.reduce((x, y) => x + y) / a.length).toFixed(1) }; }
    console.log('shop levels reached ' + JSON.stringify(med));
    const N = k => med['normal ' + k].median, C = k => med['hell ' + k].median;
    check('shop: 600 runs without NaN, escaped or extra balls', all.length === 600 && all.every(r => r.bad === 0 && r.parts <= 200));
    check('shop: buying sensibly on Normal reaches level 10 to 15, Challenge ends clearly earlier', N('sense') >= 10 && N('sense') <= 16 && C('sense') <= N('sense') * 0.7, JSON.stringify(med));
    const A = k => med[k].mean; // averages: a median of whole levels jumps by one with other seeds
    check('shop: buying helps, and choosing well helps more', A('normal random') >= A('normal none') + 2 && A('normal sense') >= A('normal random') + 1 && A('hell sense') >= A('hell none') + 2, Object.keys(med).map(k => k + ' ' + A(k)).join(', '));

    // nothing lasts for ever: single things, combinations, and a much better player
    const lists = [['life'], ['shield'], ['freeze'], ['life', 'shield', 'freeze'], ['guard', 'life'], ['arc', 'twin', 'shield'], ['slow', 'twin', 'life', 'shield'], ['wall', 'blast', 'shield', 'life'], ['roll', 'trail', 'swift', 'shield']];
    const ex = []; for (const shop of lists) for (let seed = 1; seed <= 4; seed++) ex.push({ shop, seed, casual: true }); for (let seed = 1; seed <= 8; seed++) ex.push({ shop: 'sense', seed, casual: false });
    for (let seed = 1; seed <= 4; seed++) ex.push({ shop: 'sense', seed, casual: false, from: 50, full: true }); // starts at level 50 with every ability finished
    const e = await bots(ex, o => [o.shop + (o.casual ? '' : ' expert') + (o.full ? ' with everything' : ''), playRun({ ...o, ups: o.full ? Object.fromEntries(Object.keys(Splitsky.SHOP_UPS).map(k => [k, Splitsky.SHOP_UPS[k].lv.length])) : {}, diff: 'normal', roll: true, stop: 200 }).room]);
    check('shop: no product, combination or expert bot goes on for ever', e.length === ex.length && e.every(q => q[1] < 200), 'furthest ' + e.sort((a, b) => b[1] - a[1]).slice(0, 4).join(' | '));
  });

  if (input) await Promise.all(parts.map(f => f()));
  if (sim) await Promise.all(heavy.map(f => f()));
  check('shop: no page errors', errors.length === 0, errors.slice(0, 5).join(' | '));
};
