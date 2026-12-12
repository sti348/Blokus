'use strict';

// 空岛床战：⬆️ 炮塔升级（4💎）：炮弹补满到 7 发，从它打出去的 TNT 多飞 2 格
const test = require('node:test');
const assert = require('node:assert/strict');
const Engine = require('../js/engine.js');
const AI = require('../js/ai.js');

const SKY = Engine.SKY, I = Engine.ITEM;
function game(n, seed) {
  const cfg = Engine.buildConfig('siege', Engine.MODES.siege.seats.slice(0, n).map((s, i) => ({ seat: i })), { seed: seed || 5 });
  const st = Engine.createGame(cfg);
  Object.defineProperty(st, 'testCfg', { value: cfg });
  return st;
}
const sq = (st, x, y) => y * st.topo.cols + x;
const turretOf = (st, p) => { for (let i = 0; i < st.board.length; i++) if (st.board[i] === p && st.sky.item[i] === I.TURRET) return i; return -1; };
function rng(seed) { let a = seed; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
function step(st, extra) {
  const m = Engine.legalMoves(st, st.current)[0];
  assert.equal(Engine.applyAction(st, Object.assign({ type: 'place' }, m, extra || {})), null);
}

test('炮塔升级：4💎，只能升自己的 1 级炮塔，升过的不能再升', () => {
  assert.deepEqual(Engine.ITEM_COST[I.UPGRADE], { d: 4 });
  const st = game(2), blue = st.players[0];
  const tur = turretOf(st, 0), their = turretOf(st, 1);
  blue.dia = 3;
  assert.equal(Engine.skyItemCheck(st, 0, { k: I.UPGRADE, at: tur }, []), 'itemPoor');
  blue.dia = 9;
  assert.equal(Engine.skyItemCheck(st, 0, { k: I.UPGRADE, at: tur }, []), null);
  assert.equal(Engine.skyItemCheck(st, 0, { k: I.UPGRADE, at: their }, []), 'itemCell', '别人的炮塔不行');
  const plain = st.board.findIndex((v, i) => v === 0 && !st.sky.item[i]);
  assert.equal(Engine.skyItemCheck(st, 0, { k: I.UPGRADE, at: plain }, []), 'itemCell', '没有炮塔的方块不行');
  st.sky.ammo[tur] = 2; st.sky.cool[tur] = 1;
  step(st, { item: { k: I.UPGRADE, at: tur } });
  assert.equal(st.sky.lv[tur], 2);
  assert.equal(st.sky.item[tur], I.TURRET);
  assert.ok(st.sky.ammo[tur] >= SKY.TURRET_AMMO + SKY.UPGRADE_AMMO - 1, '炮弹补满（这回合可能已经开了一炮）');
  assert.equal(blue.dia <= 9 - 4 + 3, true);
  assert.ok((st.lastMove.sky || []).some((e) => e.type === 'item' && e.item === I.UPGRADE && e.cell === tur));
  assert.equal(Engine.skyItemCheck(st, 0, { k: I.UPGRADE, at: tur }, []), 'upgradeMax');
  assert.equal(Engine.turretRange(st, tur), SKY.TURRET_RANGE + SKY.UPGRADE_RANGE);
  // 复制局面时等级跟着走
  assert.equal(Engine.cloneState(st).sky.lv[tur], 2);
});

test('2 级炮塔打出去的 TNT 多飞 UPGRADE_FLY 格；弹性 TNT 不变', () => {
  const st = game(2), p = 0;
  for (let i = 0; i < st.board.length; i++) if (st.board[i] === p && st.sky.item[i] === I.TURRET) { st.sky.item[i] = 0; st.sky.ammo[i] = 0; }
  const x0 = 15, y0 = 20, at = sq(st, x0, y0);
  for (let y = 10; y <= 30; y++) for (let x = 10; x <= 30; x++) { const i = sq(st, x, y); st.board[i] = Engine.EMPTY; st.sky.fuse[i] = 0; st.sky.obs[i] = 0; st.sky.item[i] = 0; }
  st.board[at] = p; st.sky.item[at] = I.TURRET; st.sky.ammo[at] = SKY.TURRET_AMMO;
  assert.equal(Engine.skyFlight(st, p, I.TNT, at, 1).land, sq(st, x0 + SKY.FLY, y0));
  const el0 = Engine.skyFlight(st, p, I.ELASTIC, at, 1);
  st.sky.lv[at] = 2;
  assert.equal(Engine.skyFlight(st, p, I.TNT, at, 1).land, sq(st, x0 + SKY.FLY + SKY.UPGRADE_FLY, y0));
  assert.deepEqual(Engine.skyFlight(st, p, I.ELASTIC, at, 1), el0);
});

test('炮塔没了再造一座：又是 1 级', () => {
  const st = game(2), blue = st.players[0], tur = turretOf(st, 0);
  blue.dia = 12;
  step(st, { item: { k: I.UPGRADE, at: tur } });
  assert.equal(st.sky.lv[tur], 2);
  step(st);
  st.sky.item[tur] = 0; st.sky.ammo[tur] = 0;                     // 炮塔没了（方块还在）
  blue.dia = 12;
  assert.equal(Engine.skyItemCheck(st, 0, { k: I.UPGRADE, at: tur }, []), 'itemCell');
  step(st, { item: { k: I.TURRET, at: tur } });
  assert.equal(st.sky.item[tur], I.TURRET);
  assert.ok(!(st.sky.lv[tur] >= 2), '新造的是 1 级');
  assert.equal(Engine.skyItemCheck(st, 0, { k: I.UPGRADE, at: tur }, []), null);
});

test('电脑会升级炮塔（自对弈）', () => {
  let ups = 0;
  for (let g = 0; g < 4; g++) {
    const st = game(2, 60 + g), r = rng(g + 3);
    for (let guard = 0; !st.over && guard < 3000; guard++) {
      const m = AI.chooseMove(st, 'normal', { rng: r });
      if (m && m.item && m.item.k === I.UPGRADE) { ups++; assert.equal(st.sky.item[m.item.at], I.TURRET); }
      assert.equal(Engine.applyAction(st, m ? Object.assign({ type: 'place' }, m) : { type: 'pass' }), null);
    }
  }
  assert.ok(ups >= 1, '电脑升级了炮塔（' + ups + '）');
});
