'use strict';

// 空岛床战：结算画面的对局数据（拆床、打床、炸格、拦 TNT、道具、MVP、奖项）
const test = require('node:test');
const assert = require('node:assert/strict');
const Engine = require('../js/engine.js');
const AI = require('../js/ai.js');
const Stats = require('../js/skystats.js');

const I = Engine.ITEM;
function game(n) {
  const cfg = Engine.buildConfig('siege', Engine.MODES.siege.seats.slice(0, n || 2).map((s, i) => ({ seat: i })), { seed: 5 });
  return Engine.createGame(cfg);
}

test('对局数据：按事件数出拆床、打床、炸格、拦 TNT、道具；MVP 是拆床的人', () => {
  const st = game(2);
  st.events.push(
    { type: 'launch', player: 0, item: I.TNT },
    { type: 'launch', player: 0, item: I.TNT },
    { type: 'item', player: 1, item: I.TURRET },
    { type: 'boom', player: 0, hits: [{ owner: 1 }, { owner: 1 }, { owner: 0 }, { owner: 1, obs: 1 }, { owner: 1, tnt: true }] },
    { type: 'shot', player: 1, owner: 0, tnt: true },
    { type: 'shot', player: 1, owner: 0 },
    { type: 'fire', player: 1, cell: -1 },
    { type: 'paint', player: 1, cells: [1, 2, 3] },
    { type: 'bedhit', player: 0, victim: 1, hp: 1 },
    { type: 'bed', player: 0, victim: 1 }
  );
  st.players[1].bed = false;
  const s = Stats.skyStats(st);
  const a = s.players[0], b = s.players[1];
  assert.equal(a.items, 2);
  assert.equal(a.used[I.TNT], 2);
  assert.equal(b.items, 1);
  assert.equal(a.blocks, 2, '自己的方块、还剩几层的黑曜石不算');
  assert.equal(a.stops, 1);
  assert.equal(b.stops, 1);
  assert.equal(b.blocks, 1);
  assert.equal(b.painted, 3);
  assert.equal(a.hits, 2);
  assert.equal(a.beds, 1);
  assert.equal(b.taken, 2);
  assert.equal(b.lost, 2);
  assert.equal(s.sum.booms, 1);
  assert.equal(s.sum.beds, 1);
  assert.equal(s.mvp, 0);
  const ids = s.awards.map((w) => w.id + ':' + w.player);
  assert.ok(ids.includes('beds:0'));
  assert.ok(ids.includes('blocks:0'));
  assert.ok(ids.includes('iron:0'), '床还在的人拿铁床');
  assert.ok(!ids.some((x) => x.startsWith('iron:1')), '床没了的不拿铁床');
});

test('对局数据：自己炸自己的床不算拆床；没数的奖项不发', () => {
  const st = game(2);
  st.events.push({ type: 'bed', player: 1, victim: 1 });
  const s = Stats.skyStats(st);
  assert.equal(s.players[1].beds, 0);
  assert.ok(!s.awards.some((w) => w.id === 'beds' || w.id === 'blocks' || w.id === 'stops'));
  assert.equal(Stats.skyStats(Engine.createGame(Engine.buildConfig('classic', Engine.MODES.classic.seats.slice(0, 4).map((x, i) => ({ seat: i })), {}))), null);
});

test('对局数据：电脑打完一整局，数字都合理', () => {
  const st = game(2);
  let guard = 0;
  while (!st.over && guard++ < 3000) {
    const m = AI.chooseMove(st, 'easy', { rng: () => 0.42 });
    assert.equal(Engine.applyAction(st, m ? Object.assign({ type: 'place' }, m) : { type: 'pass' }), null);
  }
  assert.ok(st.over);
  const s = Stats.skyStats(st);
  assert.equal(s.players.length, 2);
  s.players.forEach((p) => ['beds', 'hits', 'blocks', 'stops', 'items', 'taken', 'lost'].forEach((k) => assert.ok(p[k] >= 0 && Number.isFinite(p[k]), k)));
  assert.ok(s.mvp >= 0 && s.mvp < 2);
  assert.ok(s.sum.rounds >= 1 && s.sum.rounds <= st.sky.rounds);
  const seen = new Set();
  s.awards.forEach((w) => { assert.ok(!seen.has(w.id)); seen.add(w.id); assert.ok(w.value > 0); });
});
