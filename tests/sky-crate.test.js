'use strict';

// 空岛床战：📦 空投补给
const test = require('node:test');
const assert = require('node:assert/strict');
const Engine = require('../js/engine.js');
const AI = require('../js/ai.js');
const Stats = require('../js/skystats.js');

const SKY = Engine.SKY;
function cfgOf(n, isles) {
  return Engine.buildConfig('siege', Engine.MODES.siege.seats.slice(0, n).map((s, i) => ({ seat: i })), { seed: 11, skyMap: isles ? 1 : undefined });
}
function rng(seed) { let a = seed; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
// 电脑一步一步下，直到 until(st, 新事件) 为真或者下完
function playUntil(st, until, level) {
  const r = rng(3);
  for (let guard = 0; !st.over && guard < 3000; guard++) {
    const m = AI.chooseMove(st, level || 'easy', { rng: r });
    const before = st.events.length;
    assert.equal(Engine.applyAction(st, m ? Object.assign({ type: 'place' }, m) : { type: 'pass' }), null);
    if (until(st, st.events.slice(before))) return true;
  }
  return false;
}
const cheb = (st, a, b) => { const c = st.topo.cols; return Math.max(Math.abs(a % c - b % c), Math.abs(Math.floor(a / c) - Math.floor(b / c))); };

test('空投：第 5 回合开始时掉在空陆地上，离每家方块都 ≥ 7 格，最近两家差不超过 1 格', () => {
  [[2, false], [2, true], [4, true]].forEach(([n, isles]) => {
    const st = Engine.createGame(cfgOf(n, isles));
    let drop = null;
    playUntil(st, (s, ev) => (drop = ev.find((e) => e.type === 'crate')) != null);
    assert.ok(drop, n + ' 人' + (isles ? '群岛' : '') + '：掉了箱子');
    assert.equal(st.sky.round, SKY.DROP_EVERY);
    assert.equal(drop.phase, 'start');
    assert.equal(drop.coins, SKY.DROP_COINS);
    const c = drop.cell;
    assert.equal(st.sky.crate, c);
    assert.equal(st.sky.land[c], Engine.LAND.LAND);
    assert.equal(st.board[c], Engine.EMPTY);
    assert.equal(st.sky.home[c], -1);
    const ds = st.players.map((pl, q) => {
      let d = Infinity;
      st.board.forEach((v, i) => { if (v === q) d = Math.min(d, cheb(st, i, c)); });
      return d;
    }).sort((a, b) => a - b);
    assert.ok(ds[0] >= SKY.DROP_MIN, '谁都离得够远：' + ds);
    assert.ok(ds[1] - ds[0] <= SKY.DROP_GAP, '最近两家差不多远：' + ds);
  });
});

test('空投：盖住或贴着箱子就拿钱（不超过上限），箱子没了；结算数据记一次', () => {
  const st = Engine.createGame(cfgOf(2));
  const p = st.current;
  const m = Engine.legalMoves(st, p)[0];
  const cells = Engine.placementIndices(st, m.piece, m.orient, m.x, m.y);
  // 箱子放在这步棋子旁边的一格空地上（贴着边）
  const side = cells.map((c) => st.topo.edges[c].find((x) => st.board[x] === Engine.EMPTY && cells.indexOf(x) < 0)).find((x) => x != null);
  assert.ok(side != null);
  st.sky.crate = side;
  st.sky.crateAt = 1;
  st.players[p].coins = SKY.COIN_CAP - 2;
  assert.equal(Engine.applyAction(st, Object.assign({ type: 'place' }, m)), null);
  const loot = st.lastMove.sky.find((e) => e.type === 'loot');
  assert.ok(loot);
  assert.equal(loot.player, p);
  assert.equal(loot.coins, 2, '只补到上限');
  assert.equal(st.sky.crate, -1);
  const s = Stats.skyStats(st);
  assert.equal(s.players[p].crates, 1);
  assert.equal(s.sum.crates, 1);
});

test('空投：没碰到不给；放了 5 回合没人拿就收走换地方', () => {
  const st = Engine.createGame(cfgOf(2));
  // 箱子放在离所有方块都很远的地方
  let far = -1;
  for (let i = 0; i < st.topo.n && far < 0; i++) {
    if (st.board[i] !== Engine.EMPTY) continue;
    if (st.board.every((v, j) => v < 0 || cheb(st, i, j) > 12)) far = i;
  }
  assert.ok(far >= 0);
  st.sky.crate = far;
  st.sky.crateAt = 0;   // 就当是第 0 回合掉的：第 5 回合开始时到期
  let gone = null;
  playUntil(st, (s, ev) => {
    if (ev.some((e) => e.type === 'loot')) return true;
    gone = ev.find((e) => e.type === 'crateGone');
    return gone != null;
  });
  if (gone) {
    assert.equal(st.sky.round, SKY.DROP_EVERY);
    assert.equal(gone.cell, far);
    assert.notEqual(st.sky.crate, far);
  }
});

test('空投：同一局重放掉在同一格（联机、回放一致）', () => {
  const cfg = cfgOf(4, true);
  const st = Engine.createGame(cfg);
  playUntil(st, (s) => s.sky.round > 2 * SKY.DROP_EVERY);
  const a = st.events.filter((e) => e.type === 'crate' || e.type === 'loot' || e.type === 'crateGone').map((e) => e.type + e.cell);
  const b = Engine.replay(cfg, st.actions).events.filter((e) => e.type === 'crate' || e.type === 'loot' || e.type === 'crateGone').map((e) => e.type + e.cell);
  assert.ok(a.length >= 1);
  assert.deepEqual(b, a);
});

test('电脑会去抢空投：普通电脑打完 6 局 2 人局，至少拿到几次', () => {
  let loots = 0;
  for (let g = 0; g < 6; g++) {
    const st = Engine.createGame(Engine.buildConfig('siege', Engine.MODES.siege.seats.slice(0, 2).map((s, i) => ({ seat: i })), { seed: 100 + g, skyMap: 1 }));
    const r = rng(g + 1);
    for (let guard = 0; !st.over && guard < 3000; guard++) {
      const m = AI.chooseMove(st, 'normal', { rng: r });
      Engine.applyAction(st, m ? Object.assign({ type: 'place' }, m) : { type: 'pass' });
    }
    loots += st.events.filter((e) => e.type === 'loot').length;
  }
  assert.ok(loots >= 3, '拿到 ' + loots + ' 次');
});
