/*
 * 空岛床战的对局数据：从一局的事件里数出每个人拆了几张床、打了几次床、炸掉几格、
 * 拦下几颗 TNT、用了几件道具，评出 MVP 和几个小奖项，给结算画面用。
 * 只读局面，不改任何东西。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./engine.js'));
  else root.BlokusSkyStats = factory(root.BlokusEngine);
})(typeof self !== 'undefined' ? self : this, function (Engine) {
  'use strict';

  // MVP 的分：拆床最重，其次是打床、拦 TNT、炸格子；活到最后加一点
  var MVP_W = { beds: 12, hits: 4, stops: 2, blocks: 1, painted: 0.5, alive: 5 };

  function skyStats(state) {
    if (!state || !state.sky) return null;
    var n = state.players.length, out = [];
    for (var i = 0; i < n; i++) {
      var pl = state.players[i];
      out.push({ player: i, crates: 0, beds: 0, hits: 0, blocks: 0, stops: 0, painted: 0, items: 0, used: {}, taken: 0, lost: 0,
        bed: !!pl.bed, hp: pl.bed ? pl.bedHp || 0 : 0, alive: !pl.out });
    }
    var sum = { booms: 0, beds: 0, crates: 0, rounds: Math.min(state.sky.round, state.sky.rounds) };
    var enemy = function (by, q) { return by >= 0 && by < n && q >= 0 && q < n && q !== by; };
    // 炸掉/打掉一格别人的方块（还剩几层的黑曜石不算）
    function knock(by, h) {
      if (h.tnt) { if (enemy(by, h.owner)) out[by].stops++; return; }
      if (h.obs != null) return;
      if (enemy(by, h.owner)) { out[by].blocks++; out[h.owner].lost++; }
    }
    state.events.forEach(function (ev) {
      var p = ev.player;
      if (ev.type === 'launch' || ev.type === 'item') {
        if (p >= 0 && p < n) { out[p].items++; out[p].used[ev.item] = (out[p].used[ev.item] || 0) + 1; }
      } else if (ev.type === 'boom') {
        sum.booms++;
        (ev.hits || []).forEach(function (h) { knock(p, h); });
      } else if (ev.type === 'shot') {
        knock(p, { owner: ev.owner, tnt: ev.tnt, obs: ev.obs });
      } else if (ev.type === 'fire') {
        if (ev.cell >= 0) knock(p, { owner: ev.owner, tnt: ev.tnt, obs: ev.obs });
      } else if (ev.type === 'loot') {
        sum.crates++;
        if (p >= 0 && p < n) out[p].crates++;
      } else if (ev.type === 'paint') {
        if (p >= 0 && p < n) out[p].painted += (ev.cells || []).length;
      } else if (ev.type === 'shield') {
        // 护床罩挡下一次炸床，算罩子主人的一次拦截
        if (enemy(p, ev.victim)) out[ev.victim].stops++;
      } else if (ev.type === 'bedhit') {
        if (enemy(p, ev.victim)) out[p].hits++;
        if (ev.victim >= 0 && ev.victim < n) out[ev.victim].taken++;
      } else if (ev.type === 'bed') {
        sum.beds++;
        if (enemy(p, ev.victim)) { out[p].beds++; out[p].hits++; }
        if (ev.victim >= 0 && ev.victim < n) out[ev.victim].taken++;
      }
    });
    // 名次：同分时名次靠前的人拿奖
    var rank = {};
    Engine.standings(state).forEach(function (r) { rank[r.index] = r.rank; });
    out.forEach(function (s) {
      s.rank = rank[s.player] || n;
      s.mvp = s.beds * MVP_W.beds + s.hits * MVP_W.hits + s.stops * MVP_W.stops + s.blocks * MVP_W.blocks +
        s.painted * MVP_W.painted + (s.alive ? MVP_W.alive : 0);
    });
    function best(key, ok) {
      var top = null;
      out.forEach(function (s) {
        if (ok && !ok(s)) return;
        if (!(s[key] > 0)) return;
        if (!top || s[key] > top[key] || (s[key] === top[key] && s.rank < top.rank)) top = s;
      });
      return top;
    }
    var mvp = best('mvp');
    var awards = [];
    function award(id, key, ok) {
      var s = best(key, ok);
      if (s) awards.push({ id: id, player: s.player, value: s[key] });
    }
    award('beds', 'beds');
    award('blocks', 'blocks');
    award('stops', 'stops');
    award('items', 'items');
    // 铁床：床撑到最后、血最多的
    award('iron', 'hp', function (s) { return s.bed; });
    return { players: out, mvp: mvp ? mvp.player : -1, awards: awards, sum: sum };
  }

  // 精彩回顾：按时间排的几个关键时刻（第一次打中床、拆床、护床罩挡炸、陨石、决战、出局）
  // 太多时先丢护床罩，再丢第一次打床；拆床、出局、决战都留着
  var MOMENT_MAX = 8;
  var MOMENT_KEEP = { bed: 3, out: 3, showdown: 3, firstHit: 2, meteor: 2, shield: 1 };
  function skyMoments(state) {
    if (!state || !state.sky) return [];
    var n = state.players.length, list = [], hit = false;
    var ok = function (q) { return q >= 0 && q < n; };
    state.events.forEach(function (ev, i) {
      var m = null;
      if (ev.type === 'bed' && ok(ev.victim)) {
        m = { kind: 'bed', player: ok(ev.player) && ev.player !== ev.victim ? ev.player : -1, victim: ev.victim };
        hit = true;
      } else if (ev.type === 'bedhit' && ok(ev.victim) && !hit) {
        hit = true;
        if (ok(ev.player) && ev.player !== ev.victim) m = { kind: 'firstHit', player: ev.player, victim: ev.victim };
      } else if (ev.type === 'shield' && ok(ev.victim)) {
        m = { kind: 'shield', player: ok(ev.player) ? ev.player : -1, victim: ev.victim };
      } else if (ev.type === 'showdown') {
        m = { kind: 'showdown', player: -1, victim: -1, beds: (ev.beds || []).length };
      } else if (ev.type === 'meteor') {
        var lost = (ev.hits || []).filter(function (h) { return !h.tnt && h.obs == null; }).length;
        if (lost) m = { kind: 'meteor', player: -1, victim: -1, beds: lost };
      } else if (ev.type === 'out' && ok(ev.player)) {
        m = { kind: 'out', player: ev.player, victim: -1 };
      }
      if (m) { m.rd = ev.rd > 0 ? ev.rd : 0; m.i = i; list.push(m); }
    });
    // 超过上限时，按重要程度从低到高丢
    while (list.length > MOMENT_MAX) {
      var worst = -1;
      for (var k = list.length - 1; k >= 0; k--) {
        if (worst < 0 || MOMENT_KEEP[list[k].kind] < MOMENT_KEEP[list[worst].kind]) worst = k;
      }
      list.splice(worst, 1);
    }
    return list;
  }

  // 🛏️ 床的样式：挑战星攒够了就解锁，只改自己这台设备上看到的自己的床
  var BED_SKINS = [
    { id: 'classic', icon: '🛏️', stars: 0 },
    { id: 'gold', icon: '🥇', stars: 10 },
    { id: 'ice', icon: '❄️', stars: 25 },
    { id: 'lava', icon: '🌋', stars: 50 },
    { id: 'galaxy', icon: '🌌', stars: 100 }
  ];
  function skinsUnlocked(stars) {
    return BED_SKINS.filter(function (k) { return (stars || 0) >= k.stars; }).map(function (k) { return k.id; });
  }
  // 选了还没解锁的（或者不认识的）就用经典
  function skinPick(id, stars) {
    return skinsUnlocked(stars).indexOf(id) >= 0 ? id : 'classic';
  }

  // 🏆 战绩：这台设备上自己打过的空岛局累计起来（局数、胜场、拆床、炸掉的方块、MVP、连胜），破了纪录就列出来。
  // prev 是上次存下的（可以是 null），me 是自己坐的座位；同一局（种子、步数、比分都一样）只算一次
  function careerKey(state) {
    var sc = [];
    Engine.standings(state).forEach(function (r) { sc[r.index] = r.score; });
    return [state.seed || 0, state.actions.length, sc.join(',')].join('|');
  }
  function careerUpdate(prev, state, me) {
    var s = skyStats(state);
    if (!s || !state.over || !(me >= 0 && me < state.players.length)) return null;
    var c = {}, k;
    var base = { v: 1, games: 0, wins: 0, beds: 0, blocks: 0, mvps: 0, streak: 0, bestStreak: 0, bestBeds: 0, bestBlocks: 0, fastWin: 0, stars: 0, last: '' };
    for (k in base) c[k] = prev && typeof prev[k] === typeof base[k] ? prev[k] : base[k];
    var key = careerKey(state);
    var mis = missionProgress(state, me), got = 0;
    mis.forEach(function (x) { if (x.done) got += x.stars; });
    if (c.last === key) return { career: c, records: [], dup: true, missions: mis, stars: got };
    var m = s.players[me], win = m.rank === 1, rounds = s.sum.rounds, rec = [];
    var was = { wins: c.wins, bestBeds: c.bestBeds, bestBlocks: c.bestBlocks, bestStreak: c.bestStreak, fastWin: c.fastWin, games: c.games };
    c.games++;
    c.beds += m.beds;
    c.blocks += m.blocks;
    if (s.mvp === me) c.mvps++;
    if (win) { c.wins++; c.streak++; } else c.streak = 0;
    c.bestStreak = Math.max(c.bestStreak, c.streak);
    c.bestBeds = Math.max(c.bestBeds, m.beds);
    c.bestBlocks = Math.max(c.bestBlocks, m.blocks);
    if (win && (!c.fastWin || rounds < c.fastWin)) c.fastWin = rounds;
    c.stars += got;
    c.last = key;
    if (win && was.wins === 0) rec.push({ id: 'firstWin' });
    if (m.beds > was.bestBeds && was.games > 0) rec.push({ id: 'beds', n: m.beds });
    if (m.blocks > was.bestBlocks && was.games > 0) rec.push({ id: 'blocks', n: m.blocks });
    if (c.streak >= 2 && c.streak > was.bestStreak) rec.push({ id: 'streak', n: c.streak });
    if (win && was.fastWin && rounds < was.fastWin) rec.push({ id: 'fast', n: rounds });
    if (mis.length && mis.every(function (x) { return x.done; })) rec.push({ id: 'allMissions', n: got });
    BED_SKINS.forEach(function (k) { if (k.stars > 0 && c.stars >= k.stars && c.stars - got < k.stars) rec.push({ id: 'skin', skin: k.id, n: k.stars }); });
    return { career: c, records: rec, mvp: s.mvp === me, win: win, missions: mis, stars: got };
  }


  // 📅 每日挑战：每天一张固定的群岛图（种子由当地日期定），对困难电脑。只记今天最好的一局和连胜天数。
  function dailyKey(date) {
    var d = date || new Date(), p = function (n) { return (n < 10 ? '0' : '') + n; };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  }
  function dailySeed(key) {
    var n = +String(key).replace(/-/g, '') || 1;
    return 1 + mixHash(n, 0x5eed) % 2147483646;
  }
  function dailyPrevKey(key) {
    var m = /^(\d+)-(\d+)-(\d+)$/.exec(key);
    if (!m) return '';
    return dailyKey(new Date(+m[1], +m[2] - 1, +m[3] - 1));
  }
  // 好坏：赢 > 输；都赢比谁回合少，再比分数；都输比分数
  function dailyBetter(a, b) {
    if (!b) return true;
    if (a.win !== b.win) return a.win;
    if (a.win && a.rounds !== b.rounds) return a.rounds < b.rounds;
    return a.score > b.score;
  }
  // prev：存着的 { v, days: { 日期: { best, tries, last } }, streak, lastWin }；同一局再算一次（重开结算）不重复记
  function dailyUpdate(prev, key, state, me) {
    if (!state || !state.over || !state.sky || !(me >= 0 && me < state.players.length)) return null;
    var st = { v: 1, days: {}, streak: 0, bestStreak: 0, lastWin: '' };
    if (prev && typeof prev === 'object') {
      if (prev.days && typeof prev.days === 'object') st.days = prev.days;
      ['streak', 'bestStreak'].forEach(function (k) { if (typeof prev[k] === 'number') st[k] = prev[k]; });
      if (typeof prev.lastWin === 'string') st.lastWin = prev.lastWin;
    }
    var row = Engine.standings(state).filter(function (r) { return r.index === me; })[0];
    var res = { win: !!row && row.rank === 1, rounds: Math.min(state.sky.round, state.sky.rounds), score: row ? row.score : 0 };
    var day = st.days[key] || { best: null, tries: 0, last: '' }, gk = careerKey(state);
    if (day.last === gk) return { store: st, day: day, res: res, isBest: false, dup: true };
    var isBest = dailyBetter(res, day.best);
    day = { best: isBest ? res : day.best, tries: day.tries + 1, last: gk };
    st.days[key] = day;
    if (res.win && st.lastWin !== key) {
      st.streak = st.lastWin && st.lastWin === dailyPrevKey(key) ? st.streak + 1 : 1;
      st.lastWin = key;
      st.bestStreak = Math.max(st.bestStreak, st.streak);
    }
    // 只留最近 60 天
    var keys = Object.keys(st.days).sort();
    while (keys.length > 60) delete st.days[keys.shift()];
    return { store: st, day: day, res: res, isBest: isBest, dup: false };
  }
  // 现在的连胜：昨天或今天赢过才算还连着
  function dailyStreak(store, key) {
    if (!store || !store.lastWin) return 0;
    return store.lastWin === key || store.lastWin === dailyPrevKey(key) ? store.streak || 0 : 0;
  }

  // 🎯 本局挑战：每局给自己的座位挑 3 个小目标（简单 1★、中等 2★、困难 3★ 各一个），按种子和座位选，
  // 同一局重开、读档、重放都是同样 3 个。进度全部从事件和局面数出来，不改任何东西。
  // 门槛按普通电脑自对弈的每人数据定的（2 人群岛：道具中位 24、炸掉方块中位 12、拦 TNT 中位 1）。
  var MISSIONS = {
    1: [{ id: 'items', icon: '🎒', n: 10 }, { id: 'paint', icon: '🎨', n: 8 }, { id: 'crate', icon: '📦', n: 1 },
        { id: 'blocks', icon: '💥', n: 8 }, { id: 'stops', icon: '🗼', n: 1 }, { id: 'sale', icon: '🏷️', n: 1 }],
    2: [{ id: 'blocks', icon: '💥', n: 16 }, { id: 'hits', icon: '🎯', n: 1 }, { id: 'upgrade', icon: '⬆️', n: 1 },
        { id: 'stops', icon: '🗼', n: 3 }, { id: 'crate', icon: '📦', n: 2 }, { id: 'paint', icon: '🎨', n: 25 }, { id: 'alive', icon: '🏰', n: 1 }, { id: 'core', icon: '💠', n: 1 }],
    3: [{ id: 'beds', icon: '🛏️', n: 1 }, { id: 'blocks', icon: '💥', n: 25 }, { id: 'fastBed', icon: '⏱️', n: 1, by: 20 }, { id: 'stops', icon: '🗼', n: 6 }]
  };
  function mixHash(a, b) {
    var h = (a ^ 0x9e3779b9) >>> 0;
    h = Math.imul(h ^ (h >>> 16), 0x85ebca6b) >>> 0;
    h = Math.imul(h ^ (b + 0x632be5ab) ^ (h >>> 13), 0xc2b2ae35) >>> 0;
    return (h ^ (h >>> 16)) >>> 0;
  }
  function missionsFor(state, me) {
    if (!state || !state.sky || !(me >= 0 && me < state.players.length)) return [];
    var seed = (state.seed || 0) >>> 0, out = [], used = {};
    [1, 2, 3].forEach(function (tier) {
      var pool = MISSIONS[tier].filter(function (m) { return !used[m.id]; });
      var m = pool[mixHash(seed + tier * 7919, me * 131 + state.players.length) % pool.length];
      used[m.id] = true;
      out.push({ id: m.id, icon: m.icon, n: m.n, by: m.by || 0, stars: tier });
    });
    return out;
  }
  // 每个挑战的进度：have / n，done（完成了）、failed（这局已经不可能了，比如床没了、过了期限）
  function missionProgress(state, me) {
    var list = missionsFor(state, me);
    if (!list.length) return [];
    var s = skyStats(state), m = s.players[me], pl = state.players[me], round = Math.min(state.sky.round, state.sky.rounds);
    var fastBed = state.events.some(function (e) { return e.type === 'bed' && e.player === me && e.victim !== me && (e.rd || 0) < 20; });
    return list.map(function (x) {
      var have = 0, done = false, failed = false;
      switch (x.id) {
        case 'items': have = m.items; break;
        case 'paint': have = m.painted; break;
        case 'crate': have = m.crates; break;
        case 'blocks': have = m.blocks; break;
        case 'stops': have = m.stops; break;
        case 'hits': have = m.hits; break;
        case 'beds': have = m.beds; break;
        case 'sale': have = state.events.filter(function (e) { return (e.type === 'launch' || e.type === 'item') && e.player === me && e.sale; }).length; break;
        case 'core': have = state.events.some(function (e) { return e.type === 'core' && e.player === me; }) ? 1 : 0; break;
        case 'upgrade': have = m.used[Engine.ITEM.UPGRADE || 9] || 0; break;
        case 'alive':
          have = pl.bed ? 1 : 0;
          done = !!pl.bed && !!state.over;
          failed = !pl.bed;
          break;
        case 'fastBed':
          have = fastBed ? 1 : 0;
          failed = !fastBed && (round >= x.by || !!state.over);
          break;
      }
      if (x.id !== 'alive') done = have >= x.n;
      if (done) failed = false;
      if (!done && state.over) failed = true;
      return { id: x.id, icon: x.icon, n: x.n, by: x.by, stars: x.stars, have: Math.min(have, x.n), done: done, failed: failed };
    });
  }

  // 战报：一条事件变成棋盘右上角滚动战报里的一行（谁 → 图标 → 谁，加一个数）。
  // 只挑值得一眼看到的：打床、拆床、护床罩挡下、炸掉敌方方块、拦下 TNT、抢到补给、陨石、出局、决战。
  // 返回 { icon, a, b, n, kind }，a / b 是玩家序号（没有就是 -1），n 是带符号的数（没有就是 null）；不值得上战报就返回 null。
  function feedItem(ev, nPlayers) {
    if (!ev) return null;
    var n = nPlayers || 99, p = ev.player;
    var ok = function (q) { return q != null && q >= 0 && q < n; };
    var enemy = function (q) { return ok(p) && ok(q) && q !== p; };
    var it = function (icon, a, b, num, kind) { return { icon: icon, a: ok(a) ? a : -1, b: ok(b) ? b : -1, n: num == null ? null : num, kind: kind }; };
    switch (ev.type) {
      case 'bed': return it('🛏️💥', p, ev.victim, null, 'bed');
      case 'bedhit': return it('🎯', p, ev.victim, ev.hp, 'hit');
      case 'shield': return it('🛡️', p, ev.victim, null, 'shield');
      case 'boom': {
        var by = {}, total = 0, top = -1;
        (ev.hits || []).forEach(function (h) {
          if (h.tnt || h.obs != null || !enemy(h.owner)) return;
          by[h.owner] = (by[h.owner] || 0) + 1;
          total++;
          if (top < 0 || by[h.owner] > by[top]) top = h.owner;
        });
        return total ? it(ev.how === 'elastic' ? '🌀' : '💥', p, top, -total, 'boom') : null;
      }
      case 'shot': return ev.tnt && enemy(ev.owner) ? it('🗼', p, ev.owner, null, 'stop') : null;
      case 'fire': return ev.tnt && enemy(ev.owner) ? it('🔥', p, ev.owner, null, 'stop') : null;
      case 'loot': return it('📦', p, -1, ev.coins, 'loot');
      case 'core': return ok(p) ? it('💠', p, -1, null, 'core') : null;
      case 'meteor': {
        var k = (ev.hits || []).filter(function (h) { return !h.tnt && h.obs == null; }).length;
        return it('☄️', -1, -1, k ? -k : null, 'meteor');
      }
      case 'out': return it('☠️', p, -1, null, 'out');
      case 'showdown': return it('⚡', -1, -1, null, 'showdown');
    }
    return null;
  }

  return { dailyKey: dailyKey, dailySeed: dailySeed, dailyPrevKey: dailyPrevKey, dailyUpdate: dailyUpdate, dailyStreak: dailyStreak, BED_SKINS: BED_SKINS, skinsUnlocked: skinsUnlocked, skinPick: skinPick, missionsFor: missionsFor, missionProgress: missionProgress, MISSIONS: MISSIONS, feedItem: feedItem, skyStats: skyStats, skyMoments: skyMoments, careerUpdate: careerUpdate, MVP_W: MVP_W, MOMENT_MAX: MOMENT_MAX };
});
