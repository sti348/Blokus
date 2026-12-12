'use strict';

// 空岛床战：⚡ 决战（最后几回合：床只剩 1❤️、金币收入翻倍、TNT 飞得更远、炸床范围大一圈）
const test = require('node:test');
const assert = require('node:assert/strict');
const Engine = require('../js/engine.js');

const SKY = Engine.SKY, I = Engine.ITEM;
function game(n) {
  const cfg = Engine.buildConfig('siege', Engine.MODES.siege.seats.slice(0, n).map((s, i) => ({ seat: i })), { seed: 5 });
  return Engine.createGame(cfg);
}
const sq = (st, x, y) => y * st.topo.cols + x;
function step(st) {
  const m = Engine.legalMoves(st, st.current)[0];
  assert.equal(Engine.applyAction(st, m ? Object.assign({ type: 'place' }, m) : { type: 'pass' }), null);
}
function quiet(st) { for (let i = 0; i < st.board.length; i++) if (st.sky.item[i] === I.TURRET) st.sky.cool[i] = 120; }

test('决战从最后 SHOWDOWN 回合开始：进入时发一次 showdown，床只剩 1❤️', () => {
  const st = game(2);
  assert.equal(Engine.skyShowdown(st), false);
  st.sky.round = st.sky.rounds - SKY.SHOWDOWN;                    // 决战前最后一回合
  st.players[1].bedHp = 1;                                         // 已经掉过一颗心的床不变
  quiet(st);
  step(st);                                                        // 蓝方走完，还是这一回合
  assert.equal(Engine.skyShowdown(st), false);
  assert.equal(st.players[0].bedHp, SKY.BED_HP);
  quiet(st);
  step(st);                                                        // 黄方走完：换回合，进入决战
  assert.equal(st.sky.round, st.sky.rounds - SKY.SHOWDOWN + 1);
  assert.ok(Engine.skyShowdown(st));
  const sd = (st.lastMove.sky || []).filter((e) => e.type === 'showdown');
  assert.equal(sd.length, 1);
  assert.deepEqual([sd[0].rounds, sd[0].pay, sd[0].hp], [SKY.SHOWDOWN, SKY.SHOWDOWN_PAY, SKY.SHOWDOWN_HP]);
  assert.deepEqual(sd[0].beds, [0], '只有蓝方的床是从 2❤️ 掉到 1❤️');
  assert.equal(st.players[0].bedHp, 1);
  assert.equal(st.players[1].bedHp, 1);
  quiet(st); step(st); quiet(st); step(st);
  assert.equal(st.events.filter((e) => e.type === 'showdown').length, 1, '只发一次');
});

test('决战时金币收入翻倍', () => {
  const st = game(2), p = 0;
  const base = Engine.skyIncome(st, p).c;
  st.sky.round = st.sky.rounds - SKY.SHOWDOWN + 1;
  assert.equal(Engine.skyIncome(st, p).c, base * SKY.SHOWDOWN_PAY);
  assert.equal(Engine.skyIncome(st, p).d, (st.sky.round = 1, Engine.skyIncome(st, p).d));
});

test('决战时 TNT 飞得更远，炸到床的范围大一圈', () => {
  const st = game(2), p = 0;
  for (let i = 0; i < st.board.length; i++) if (st.board[i] === p && st.sky.item[i] === I.TURRET) { st.sky.item[i] = 0; st.sky.ammo[i] = 0; }
  const x0 = 20, y0 = 20, at = sq(st, x0, y0);
  for (let y = 10; y <= 30; y++) for (let x = 10; x <= 30; x++) { const i = sq(st, x, y); st.board[i] = Engine.EMPTY; st.sky.fuse[i] = 0; st.sky.obs[i] = 0; st.sky.item[i] = 0; }
  st.board[at] = p; st.sky.item[at] = I.TURRET; st.sky.ammo[at] = SKY.TURRET_AMMO;
  assert.equal(Engine.skyFlight(st, p, I.TNT, at, 1).land, sq(st, x0 + SKY.FLY, y0));
  st.sky.round = st.sky.rounds;
  assert.equal(Engine.skyFlight(st, p, I.TNT, at, 1).land, sq(st, x0 + SKY.FLY + SKY.SHOWDOWN_FLY, y0));
  // 离黄方的床正好 BED_REACH + 1 格：平时炸不到，决战时炸得到
  const bed = st.players[1].bedCells;
  const far = st.board.findIndex((v, i) => {
    if (bed.indexOf(i) >= 0) return false;
    const d = Math.min(...bed.map((b) => Math.max(Math.abs(b % st.topo.cols - i % st.topo.cols), Math.abs(Math.floor(b / st.topo.cols) - Math.floor(i / st.topo.cols)))));
    return d === SKY.BED_REACH + SKY.SHOWDOWN_REACH;
  });
  assert.ok(far >= 0);
  assert.ok(Engine.skyBedVictims(st, p, far).includes(1));
  st.sky.round = 1;
  assert.ok(!Engine.skyBedVictims(st, p, far).includes(1));
});
