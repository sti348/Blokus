'use strict';

// 空岛床战：结算的精彩回顾（事件带回合数、挑出关键时刻）
const test = require('node:test');
const assert = require('node:assert/strict');
const Engine = require('../js/engine.js');
const Stats = require('../js/skystats.js');

const SKY = Engine.SKY;
const conf = (n) => Engine.buildConfig('siege', Engine.MODES.siege.seats.slice(0, n).map((s, i) => ({ seat: i })), { seed: 7 });
function game(n) { return Engine.createGame(conf(n)); }

test('每个空岛事件都记着第几回合，按时间不倒退；决战记在决战第一回合', () => {
  const st = game(2);
  for (let g = 0; g < 4000 && !st.over; g++) {
    const m = Engine.legalMoves(st, st.current)[0];
    assert.equal(Engine.applyAction(st, m ? Object.assign({ type: 'place' }, m) : { type: 'resign' }), null);
  }
  assert.ok(st.over);
  assert.ok(st.sky.round >= 3, '至少打了几回合');
  let last = 1;
  st.events.forEach((e) => {
    if (e.rd == null) return;                       // 结束、停手这类不是空岛事件
    assert.ok(e.rd >= 1 && e.rd <= st.sky.rounds, e.type + ' rd ' + e.rd);
    assert.ok(e.rd >= last, e.type + ' 回合倒退了');
    last = e.rd;
  });
  assert.ok(st.events.filter((e) => e.rd != null).length > 10);
  st.events.filter((e) => e.type === 'showdown').forEach((e) => assert.equal(e.rd, st.sky.rounds - SKY.SHOWDOWN + 1));
  // 重放得到一样的回合数
  const again = Engine.replay(conf(2), st.actions);
  assert.deepEqual(again.events.map((e) => e.rd), st.events.map((e) => e.rd));
});

test('精彩回顾挑出第一次打床、拆床、护床罩、决战、出局，按时间排', () => {
  const st = game(3);
  st.events = [
    { type: 'boom', player: 0, hits: [], rd: 2 },
    { type: 'bedhit', player: 0, victim: 1, rd: 3 },
    { type: 'bedhit', player: 2, victim: 1, rd: 4 },          // 不是第一次，不算
    { type: 'shield', player: 2, victim: 0, rd: 5 },
    { type: 'bed', player: 0, victim: 1, rd: 6 },
    { type: 'showdown', beds: [0, 2], rd: 15 },
    { type: 'out', player: 1, rd: 16 },
  ];
  const mo = Stats.skyMoments(st);
  assert.deepEqual(mo.map((m) => m.kind), ['firstHit', 'shield', 'bed', 'showdown', 'out']);
  assert.deepEqual(mo.map((m) => m.rd), [3, 5, 6, 15, 16]);
  assert.deepEqual([mo[0].player, mo[0].victim], [0, 1]);
  assert.equal(mo[3].beds, 2);
  assert.equal(mo[4].player, 1);
});

test('第一下就拆床时不再单列第一次打床；太多时先丢护床罩', () => {
  const st = game(2);
  st.events = [{ type: 'bed', player: 1, victim: 0, rd: 4 }, { type: 'bedhit', player: 0, victim: 1, rd: 5 }];
  assert.deepEqual(Stats.skyMoments(st).map((m) => m.kind), ['bed']);
  st.events = [];
  for (let i = 0; i < 12; i++) st.events.push({ type: 'shield', player: 0, victim: 1, rd: i + 1 });
  st.events.push({ type: 'bed', player: 0, victim: 1, rd: 14 }, { type: 'out', player: 1, rd: 14 });
  const mo = Stats.skyMoments(st);
  assert.equal(mo.length, Stats.MOMENT_MAX);
  assert.deepEqual(mo.slice(-2).map((m) => m.kind), ['bed', 'out']);
  assert.equal(mo.filter((m) => m.kind === 'shield').length, Stats.MOMENT_MAX - 2);
});

test('不是空岛的局没有回顾', () => {
  assert.deepEqual(Stats.skyMoments(null), []);
  assert.deepEqual(Stats.skyMoments({ events: [] }), []);
});
