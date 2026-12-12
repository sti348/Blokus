'use strict';

// 空岛床战：📅 每日挑战（按日期定种子，只记今天最好的一局和连胜天数）
const test = require('node:test');
const assert = require('node:assert/strict');
const Engine = require('../js/engine.js');
const Stats = require('../js/skystats.js');

const conf = (seed) => Engine.buildConfig('siege', [{ seat: 0, type: 'human' }, { seat: 1, type: 'ai', level: 'hard' }], { seed, skyMap: 1 });
// 一局打完：me 认输就输，对手认输就赢
function finished(seed, iWin, extra) {
  const st = Engine.createGame(conf(seed));
  for (let k = 0; k < (extra || 0) && !st.over; k++) {
    const m = Engine.legalMoves(st, st.current)[0];
    Engine.applyAction(st, m ? Object.assign({ type: 'place' }, m) : { type: 'pass' });
  }
  // 认输的总是当前这家：想让对手认输就先替自己走一步
  for (let k = 0; k < 10 && !st.over; k++) {
    if (st.current === (iWin ? 1 : 0)) Engine.applyAction(st, { type: 'resign' });
    else {
      const m = Engine.legalMoves(st, st.current)[0];
      Engine.applyAction(st, m ? Object.assign({ type: 'place' }, m) : { type: 'resign' });
    }
  }
  assert.ok(st.over);
  return st;
}

test('日期决定种子：同一天一样，换一天就变；前一天跨月跨年都对', () => {
  assert.equal(Stats.dailyKey(new Date(2026, 11, 2)), '2026-12-02');
  assert.equal(Stats.dailySeed('2026-12-12'), Stats.dailySeed('2026-12-12'));
  assert.notEqual(Stats.dailySeed('2026-12-12'), Stats.dailySeed('2026-12-13'));
  const s = Stats.dailySeed('2026-12-12');
  assert.ok(Number.isInteger(s) && s >= 1 && s < 2147483647);
  assert.equal(Stats.dailyPrevKey('2026-03-01'), '2026-02-28');
  assert.equal(Stats.dailyPrevKey('2027-01-01'), '2026-12-31');
});

test('记今天最好的一局：赢比输好，同一局重算不重复记', () => {
  const key = '2026-12-12', seed = Stats.dailySeed(key);
  const lose = finished(seed, false);
  let r = Stats.dailyUpdate(null, key, lose, 0);
  assert.equal(r.res.win, false);
  assert.equal(r.day.tries, 1);
  assert.ok(r.isBest);
  const again = Stats.dailyUpdate(r.store, key, lose, 0);
  assert.ok(again.dup);
  assert.equal(again.day.tries, 1);
  const win = finished(seed, true, 3);
  r = Stats.dailyUpdate(r.store, key, win, 0);
  assert.equal(r.res.win, true);
  assert.ok(r.isBest);
  assert.equal(r.day.tries, 2);
  assert.equal(r.day.best.win, true);
  const lose2 = finished(seed, false, 5);
  r = Stats.dailyUpdate(r.store, key, lose2, 0);
  assert.equal(r.isBest, false);
  assert.equal(r.day.best.win, true);
  assert.equal(r.day.tries, 3);
});

test('连胜天数：昨天赢过就接上，隔一天就断', () => {
  let store = null;
  for (const key of ['2026-12-10', '2026-12-11']) store = Stats.dailyUpdate(store, key, finished(Stats.dailySeed(key), true), 0).store;
  assert.equal(store.streak, 2);
  assert.equal(Stats.dailyStreak(store, '2026-12-12'), 2);
  assert.equal(Stats.dailyStreak(store, '2026-12-13'), 0);
  store = Stats.dailyUpdate(store, '2026-12-13', finished(Stats.dailySeed('2026-12-13'), true), 0).store;
  assert.equal(store.streak, 1);
  assert.equal(store.bestStreak, 2);
});

test('只留最近 60 天', () => {
  let store = null;
  for (let d = 0; d < 70; d++) {
    const key = Stats.dailyKey(new Date(2026, 0, 1 + d));
    store = Stats.dailyUpdate(store, key, finished(5 + d, false), 0).store;
  }
  assert.equal(Object.keys(store.days).length, 60);
});
