'use strict';

// 空岛床战：🏆 我的战绩（累计、新纪录、同一局只算一次）
const test = require('node:test');
const assert = require('node:assert/strict');
const Engine = require('../js/engine.js');
const Stats = require('../js/skystats.js');

function finished(seed) {
  const st = Engine.createGame(Engine.buildConfig('siege', Engine.MODES.siege.seats.slice(0, 2).map((s, i) => ({ seat: i })), { seed }));
  for (let g = 0; g < 4000 && !st.over; g++) {
    const m = Engine.legalMoves(st, st.current)[0];
    Engine.applyAction(st, m ? Object.assign({ type: 'place' }, m) : { type: 'resign' });
  }
  return st;
}

test('第一局：累计从 0 开始，赢了算首胜；同一局再算一次不变', () => {
  const st = finished(3);
  const win = Engine.standings(st)[0].index;
  const r = Stats.careerUpdate(null, st, win);
  assert.equal(r.career.games, 1);
  assert.equal(r.career.wins, 1);
  assert.equal(r.career.streak, 1);
  assert.ok(r.records.some((x) => x.id === 'firstWin'));
  assert.ok(!r.records.some((x) => x.id === 'beds' || x.id === 'blocks'), '第一局不算破纪录');
  const again = Stats.careerUpdate(r.career, st, win);
  assert.ok(again.dup);
  assert.deepEqual(again.career, r.career);
});

test('输了连胜清零；连赢两局破连胜纪录；拆床多了破纪录', () => {
  const st = finished(3), win = Engine.standings(st)[0].index, lose = 1 - win;
  const prev = { v: 1, games: 5, wins: 3, beds: 1, blocks: 20, mvps: 1, streak: 1, bestStreak: 1, bestBeds: 0, bestBlocks: 0, fastWin: 99, last: 'x' };
  const w = Stats.careerUpdate(prev, st, win);
  assert.equal(w.career.games, 6);
  assert.equal(w.career.streak, 2);
  assert.ok(w.records.some((x) => x.id === 'streak' && x.n === 2));
  assert.ok(w.records.some((x) => x.id === 'fast'));
  assert.ok(!w.records.some((x) => x.id === 'firstWin'));
  const l = Stats.careerUpdate(prev, st, lose);
  assert.equal(l.career.streak, 0);
  assert.equal(l.career.wins, 3);
  assert.equal(l.records.filter((x) => x.id === 'streak' || x.id === 'fast' || x.id === 'firstWin').length, 0);
  // 拆床：自己拆了床就比 0 多，破纪录
  const s = Stats.skyStats(st);
  if (s.players[win].beds > 0) assert.ok(w.records.some((x) => x.id === 'beds'));
});

test('坏的存档也不出错；没下完的局不算', () => {
  const st = finished(4);
  const r = Stats.careerUpdate({ games: 'oops', wins: null }, st, 0);
  assert.equal(r.career.games, 1);
  const fresh = Engine.createGame(Engine.buildConfig('siege', Engine.MODES.siege.seats.slice(0, 2).map((s, i) => ({ seat: i })), { seed: 4 }));
  assert.equal(Stats.careerUpdate(null, fresh, 0), null);
  assert.equal(Stats.careerUpdate(null, st, 7), null);
});
