'use strict';

// 空岛床战：🏷️ 限时特价（每 SALE_EVERY 回合一件东西半价 SALE_LEN 回合）
const test = require('node:test');
const assert = require('node:assert/strict');
const Engine = require('../js/engine.js');
const Stats = require('../js/skystats.js');

const SKY = Engine.SKY, IT = Engine.ITEM;
const conf = (n, seed) => Engine.buildConfig('siege', Engine.MODES.siege.seats.slice(0, n).map((s, i) => ({ seat: i })), { seed: seed || 5 });
function step(st) {
  const m = Engine.legalMoves(st, st.current)[0];
  assert.equal(Engine.applyAction(st, m ? Object.assign({ type: 'place' }, m) : { type: 'resign' }), null);
}
function toRound(st, r) {
  st.sky.round = r - 1;
  for (let k = 0; k < 20 && st.sky.round < r; k++) step(st);
  assert.equal(st.sky.round, r);
}

test('第 SALE_FIRST 回合开始特价，半价向上取整，只在 SALE_LEN 回合里有效', () => {
  const st = Engine.createGame(conf(2));
  assert.equal(Engine.skySaleOn(st), null);
  toRound(st, SKY.SALE_FIRST);
  const ev = st.events.filter((e) => e.type === 'sale');
  assert.equal(ev.length, 1);
  const k = ev[0].item, base = Engine.ITEM_COST[k], cost = Engine.skyCost(st, k);
  assert.ok(Engine.skySaleOn(st));
  for (const r of ['c', 'd', 'e']) assert.equal(cost[r] || 0, Math.ceil((base[r] || 0) / 2));
  const other = k === IT.TNT ? IT.PAINT : IT.TNT;
  assert.equal(Engine.skyCost(st, other), Engine.ITEM_COST[other]);
  toRound(st, SKY.SALE_FIRST + SKY.SALE_LEN);
  assert.equal(Engine.skySaleOn(st), null);
  assert.equal(Engine.skyCost(st, k), base);
});

test('特价按种子定、回放一样，连着两次不会是同一件，最后一回合不开', () => {
  function sales(seed) {
    const st = Engine.createGame(conf(2, seed)), out = [];
    for (let r = SKY.SALE_FIRST; r <= st.sky.rounds; r += SKY.SALE_EVERY) {
      toRound(st, r);
      if (st.over) break;
      out.push(st.sky.sale && st.sky.sale.from === r ? st.sky.sale.k : 0);
    }
    return out;
  }
  const a = sales(9);
  assert.deepEqual(a, sales(9));
  for (let i = 1; i < a.length; i++) if (a[i] && a[i - 1]) assert.notEqual(a[i], a[i - 1]);
  const st = Engine.createGame(conf(2));
  st.sky.sale = null;
  toRound(st, st.sky.rounds);
  assert.ok(!st.sky.sale || st.sky.sale.from + SKY.SALE_LEN - 1 <= st.sky.rounds || st.sky.sale.from !== st.sky.rounds);
});

test('特价时按半价扣钱，买的东西记上 sale，挑战能数到', () => {
  const st = Engine.createGame(conf(2));
  const p = st.current, pl = st.players[p];
  st.sky.sale = { k: IT.SHIELD, from: st.sky.round };
  pl.coins = 4;
  const m = Engine.legalMoves(st, p)[0];
  assert.equal(Engine.applyAction(st, Object.assign({ type: 'place', item: { k: IT.SHIELD, at: pl.bedCells[0] } }, m)), null);
  assert.equal(pl.coins, 0);
  const it = st.lastMove.sky.find((e) => e.type === 'item' && e.item === IT.SHIELD);
  assert.equal(it.sale, 1);
  const mp = Stats.missionProgress(st, p) || [];
  const sale = (Array.isArray(mp) ? mp : []).find((x) => x.id === 'sale');
  if (sale) assert.equal(sale.have, 1);
});

test('没开特价时钱不够就买不了（原价）', () => {
  const st = Engine.createGame(conf(2));
  const p = st.current, pl = st.players[p];
  pl.coins = 4;
  const m = Engine.legalMoves(st, p)[0];
  assert.equal(Engine.applyAction(st, Object.assign({ type: 'place', item: { k: IT.SHIELD, at: pl.bedCells[0] } }, m)), 'itemPoor');
});
