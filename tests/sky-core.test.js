'use strict';

// 空岛床战：💠 能量核心（地图中间一块区域，方块最多的一家每回合多收金币）
const test = require('node:test');
const assert = require('node:assert/strict');
const Engine = require('../js/engine.js');
const Stats = require('../js/skystats.js');

const SKY = Engine.SKY;
const conf = (n, seed) => Engine.buildConfig('siege', Engine.MODES.siege.seats.slice(0, n).map((s, i) => ({ seat: i })), { seed: seed || 5 });
function step(st) {
  const m = Engine.legalMoves(st, st.current)[0];
  assert.equal(Engine.applyAction(st, m ? Object.assign({ type: 'place' }, m) : { type: 'resign' }), null);
}
function fill(st, p, k) {
  let n = 0;
  for (const i of st.sky.core) { if (n >= k) break; if (st.sky.home[i] < 0 && st.board[i] < 0) { st.board[i] = p; n++; } }
  return n;
}

test('核心区域是 6×6，2 人局左右对称，不碰基地岛', () => {
  for (const n of [2, 4]) {
    const st = Engine.createGame(conf(n));
    const C = st.topo.cols, core = st.sky.core;
    assert.equal(core.length, 36);
    const set = new Set(core);
    for (const i of core) {
      const x = i % C, y = Math.floor(i / C);
      assert.ok(set.has(y * C + (C - 1 - x)), '左右对称');
      assert.ok(st.sky.home[i] < 0, '不在基地岛上');
    }
    assert.equal(Engine.skyCoreOwner(st), -1);
  }
});

test('方块最多的一家占核心，并列就没人；出局的人不算', () => {
  const st = Engine.createGame(conf(2));
  assert.equal(fill(st, 0, 3), 3);
  assert.equal(Engine.skyCoreOwner(st), 0);
  fill(st, 1, 3);
  assert.equal(Engine.skyCoreOwner(st), -1);
  fill(st, 1, 1);
  assert.equal(Engine.skyCoreOwner(st), 1);
  st.players[1].out = true;
  assert.equal(Engine.skyCoreOwner(st), 0);
  assert.deepEqual(Engine.skyCoreCount(st), [3, 0]);
});

test('占着核心每回合多收 CORE_PAY 金币', () => {
  const st = Engine.createGame(conf(2));
  const before = Engine.skyIncome(st, 0).c;
  fill(st, 0, 2);
  assert.equal(Engine.skyIncome(st, 0).c, before + SKY.CORE_PAY.c);
  assert.equal(Engine.skyIncome(st, 1).c, Engine.skyIncome(Engine.createGame(conf(2)), 1).c);
});

test('核心换主人会发事件，战报和挑战都认得', () => {
  const st = Engine.createGame(conf(2));
  fill(st, 0, 2);
  step(st);
  const ev = st.lastMove.sky.filter((e) => e.type === 'core');
  assert.ok(ev.length >= 1);
  assert.equal(ev[0].player, 0);
  assert.equal(ev[0].prev, -1);
  assert.equal(st.sky.coreOwner, 0);
  const f = Stats.feedItem(ev[0], 2);
  assert.equal(f.icon, '💠');
  assert.equal(Stats.feedItem({ type: 'core', player: -1, prev: 0 }, 2), null);
});

test('同一个种子自对弈，核心事件完全一样（回放一致）', () => {
  function run() {
    const st = Engine.createGame(conf(2, 11)), out = [];
    for (let k = 0; k < 400 && !st.over; k++) {
      step(st);
      (st.lastMove && st.lastMove.sky || []).forEach((e) => { if (e.type === 'core') out.push([e.rd, e.player, e.prev]); });
    }
    return out;
  }
  assert.deepEqual(run(), run());
});
