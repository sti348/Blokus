'use strict';

// 空岛床战：🧨 TNT 和 🌀 弹性 TNT 从自己的 🗼 炮塔发射，八个方向
const test = require('node:test');
const assert = require('node:assert/strict');
const Engine = require('../js/engine.js');
const AI = require('../js/ai.js');

const SKY = Engine.SKY, I = Engine.ITEM;
function game(n) {
  const cfg = Engine.buildConfig('siege', Engine.MODES.siege.seats.slice(0, n).map((s, i) => ({ seat: i })), { seed: 5 });
  return Engine.createGame(cfg);
}
const sq = (st, x, y) => y * st.topo.cols + x;
const turretOf = (st, p) => { for (let i = 0; i < st.board.length; i++) if (st.board[i] === p && st.sky.item[i] === I.TURRET) return i; return -1; };
function rng(seed) { let a = seed; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

test('TNT 只从自己的炮塔发射：床、基地岛的方块都不行；别的东西照旧从床 / 基地岛发射', () => {
  const st = game(2), p = 0, pl = st.players[p];
  pl.coins = 20; pl.em = 9; pl.dia = 9;
  const tur = turretOf(st, p);
  assert.ok(tur >= 0, '开局有一座炮塔');
  assert.deepEqual(Engine.skyOrigins(st, p, I.TNT), [tur]);
  assert.deepEqual(Engine.skyOrigins(st, p, I.ELASTIC), [tur]);
  assert.ok(Engine.skyOrigins(st, p, I.PAINT).includes(pl.bedCells[0]), '染色炸弹还是从床发射');
  const okDir = Engine.skyLaunches(st, p, I.TNT)[0];
  assert.equal(Engine.skyItemCheck(st, p, { k: I.TNT, at: tur, dir: okDir.dir }, []), null);
  assert.equal(Engine.skyItemCheck(st, p, { k: I.TNT, at: pl.bedCells[0], dir: 1 }, []), 'item', '床上不行');
  assert.equal(Engine.skyItemCheck(st, p, { k: I.ELASTIC, at: pl.bedCells[0], dir: 1 }, []), 'item');
  // 别人的炮塔不行
  const their = turretOf(st, 1);
  assert.equal(Engine.skyItemCheck(st, p, { k: I.TNT, at: their, dir: 0 }, []), 'item');
  // 炮塔没了：TNT 打不了，提示先造炮塔；染色炸弹照样能打
  st.sky.item[tur] = 0; st.sky.ammo[tur] = 0;
  assert.deepEqual(Engine.skyOrigins(st, p, I.TNT), []);
  assert.deepEqual(Engine.skyLaunches(st, p, I.TNT), []);
  assert.equal(Engine.skyItemCheck(st, p, { k: I.TNT, at: tur, dir: okDir.dir }, []), 'noTurret');
  assert.ok(Engine.skyLaunches(st, p, I.PAINT).length > 0);
});

test('炮塔打 TNT 有八个方向：斜着飞（最远 5 格），斜着沿方块滑；别的东西只有四个方向', () => {
  assert.equal(Engine.skyDirs(I.TNT), 8);
  assert.equal(Engine.skyDirs(I.ELASTIC), 8);
  assert.equal(Engine.skyDirs(I.PAINT), 4);
  assert.equal(Engine.skyDirs(I.FIRE), 4);
  assert.deepEqual(Engine.DIRS.slice(4), [[1, -1], [1, 1], [-1, 1], [-1, -1]]);
  const st = game(2), p = 0;
  // 在空地中间摆一座孤零零的炮塔，周围清空
  for (let i = 0; i < st.board.length; i++) if (st.board[i] === p && st.sky.item[i] === I.TURRET) { st.sky.item[i] = 0; st.sky.ammo[i] = 0; }
  const x0 = 20, y0 = 20, at = sq(st, x0, y0);
  for (let y = 10; y <= 30; y++) for (let x = 10; x <= 30; x++) { const i = sq(st, x, y); st.board[i] = Engine.EMPTY; st.sky.fuse[i] = 0; st.sky.obs[i] = 0; st.sky.item[i] = 0; }
  st.board[at] = p; st.sky.item[at] = I.TURRET; st.sky.ammo[at] = SKY.TURRET_AMMO;
  // 右下：没路，斜着飞 5 格
  let f = Engine.skyFlight(st, p, I.TNT, at, 5);
  assert.deepEqual(f.path, [1, 2, 3, 4, 5].map((k) => sq(st, x0 + k, y0 + k)));
  assert.equal(f.land, sq(st, x0 + 5, y0 + 5));
  // 斜着摆三格方块：先滑过去，再飞 5 格
  [1, 2, 3].forEach((k) => { st.board[sq(st, x0 + k, y0 + k)] = 1; });
  f = Engine.skyFlight(st, p, I.TNT, at, 5);
  assert.equal(f.slide, 3);
  assert.equal(f.land, sq(st, x0 + 8, y0 + 8));
  // 每个方向都发得出去
  assert.equal(Engine.skyLaunches(st, p, I.TNT).length, 8);
  // 染色炸弹不能斜着打
  assert.equal(Engine.skyFlight(st, p, I.PAINT, at, 5), null);
  // 弹性 TNT 斜着出去，碰到东西向右转（右下 → 左下）
  st.board[sq(st, x0 + 1, y0 + 1)] = Engine.EMPTY; st.board[sq(st, x0 + 2, y0 + 2)] = Engine.EMPTY; st.board[sq(st, x0 + 3, y0 + 3)] = Engine.EMPTY;
  st.board[sq(st, x0 + 3, y0 + 3)] = 1;
  f = Engine.skyFlight(st, p, I.ELASTIC, at, 5);
  assert.equal(f.turns[0], sq(st, x0 + 2, y0 + 2), '在敌方方块前一格转弯');
  assert.equal(f.path[f.path.indexOf(f.turns[0]) + 1], sq(st, x0 + 1, y0 + 3), '向右转成左下');
});

test('发射 TNT 不花炮塔的炮弹；发射事件从炮塔那格出发；记录里斜的方向保留', () => {
  const st = game(2), p = 0, pl = st.players[p];
  pl.coins = 20;
  const tur = turretOf(st, p), ammo = st.sky.ammo[tur];
  const ls = Engine.skyLaunches(st, p, I.TNT).filter((l) => l.dir >= 4);
  assert.ok(ls.length > 0, '开局炮塔就有斜的方向能打');
  const m = AI.chooseMove(st, 'easy', { rng: rng(1) });
  const item = { k: I.TNT, at: tur, dir: ls[0].dir };
  assert.equal(Engine.applyAction(st, Object.assign({ type: 'place' }, m, { item })), null);
  const launch = (st.lastMove.sky || []).find((e) => e.type === 'launch');
  assert.ok(launch && launch.from === tur && launch.item === I.TNT);
  assert.equal(st.sky.ammo[tur], ammo, '炮弹没少');
  assert.deepEqual(Engine.cleanItem(item), item);
});

test('电脑会用炮塔打 TNT，炮塔没了会再造；自对弈照样有床被拆', () => {
  let tntBuys = 0, turretBuys = 0, beds = 0;
  for (let g = 0; g < 4; g++) {
    const cfg = Engine.buildConfig('siege', Engine.MODES.siege.seats.slice(0, 2).map((s, i) => ({ seat: i })), { seed: 40 + g });
    const st = Engine.createGame(cfg), r = rng(g + 7);
    for (let guard = 0; !st.over && guard < 3000; guard++) {
      const m = AI.chooseMove(st, 'normal', { rng: r });
      if (m && m.item) {
        if (m.item.k === I.TNT || m.item.k === I.ELASTIC) { tntBuys++; assert.equal(st.sky.item[m.item.at], I.TURRET, '电脑也只从炮塔发射'); }
        if (m.item.k === I.TURRET) turretBuys++;
      }
      assert.equal(Engine.applyAction(st, m ? Object.assign({ type: 'place' }, m) : { type: 'pass' }), null);
    }
    beds += st.events.filter((e) => e.type === 'bed').length;
  }
  assert.ok(tntBuys >= 4, '电脑打了 TNT（' + tntBuys + '）');
  assert.ok(turretBuys >= 1, '电脑造了炮塔（' + turretBuys + '）');
  assert.ok(beds >= 1, '有床被拆（' + beds + '）');
});
