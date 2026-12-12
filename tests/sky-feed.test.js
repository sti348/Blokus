'use strict';
const test = require('node:test');
const assert = require('node:assert');
const Engine = require('../js/engine.js');
const AI = require('../js/ai.js');
const SS = require('../js/skystats.js');

test('feedItem turns big sky events into feed rows', () => {
  assert.deepStrictEqual(SS.feedItem({ type: 'bed', player: 0, victim: 1 }, 2), { icon: '🛏️💥', a: 0, b: 1, n: null, kind: 'bed' });
  assert.deepStrictEqual(SS.feedItem({ type: 'bedhit', player: 1, victim: 0, hp: 1 }, 2), { icon: '🎯', a: 1, b: 0, n: 1, kind: 'hit' });
  const boom = SS.feedItem({ type: 'boom', player: 0, how: 'elastic', hits: [
    { owner: 1 }, { owner: 2 }, { owner: 2 }, { owner: 0 }, { owner: 1, obs: 1 }, { owner: 3, tnt: true }] }, 4);
  assert.deepStrictEqual(boom, { icon: '🌀', a: 0, b: 2, n: -3, kind: 'boom' });
  assert.strictEqual(SS.feedItem({ type: 'boom', player: 0, hits: [{ owner: 0 }, { owner: 1, tnt: true }] }, 2), null);
  assert.strictEqual(SS.feedItem({ type: 'shot', player: 0, owner: 1 }, 2), null);
  assert.strictEqual(SS.feedItem({ type: 'shot', player: 0, owner: 1, tnt: true }, 2).kind, 'stop');
  assert.strictEqual(SS.feedItem({ type: 'loot', player: 1, coins: 5 }, 2).n, 5);
  assert.strictEqual(SS.feedItem({ type: 'launch', player: 0, item: 1 }, 2), null);
  assert.deepStrictEqual(SS.feedItem({ type: 'meteor', hits: [{ owner: 0 }, { owner: 1, obs: 1 }, { tnt: true }] }, 2), { icon: '☄️', a: -1, b: -1, n: -1, kind: 'meteor' });
  assert.strictEqual(SS.feedItem({ type: 'showdown' }, 2).kind, 'showdown');
  assert.strictEqual(SS.feedItem(null, 2), null);
});

test('every event of a real sky game maps to a valid feed row or null', () => {
  const st = Engine.createGame(Engine.buildConfig('siege', Engine.MODES.siege.seats.slice(0, 2).map((s, i) => ({ seat: i })), { seed: 1007 }));
  let a = 1007;
  const rng = () => { a = (a * 1103515245 + 12345) >>> 0; return a / 4294967296; };
  let guard = 0;
  while (!st.over && guard++ < 3000) {
    const m = AI.chooseMove(st, 'normal', { rng });
    Engine.applyAction(st, m ? Object.assign({ type: 'place' }, m) : { type: 'pass' });
  }
  assert.ok(st.over);
  let rows = 0;
  st.events.forEach((ev) => {
    const f = SS.feedItem(ev, st.players.length);
    if (!f) return;
    rows++;
    assert.ok(typeof f.icon === 'string' && f.icon);
    assert.ok(f.a >= -1 && f.a < 2 && f.b >= -1 && f.b < 2);
    if (f.a >= 0 && f.b >= 0) assert.notStrictEqual(f.a, f.b);
  });
  assert.ok(rows > 3, 'rows ' + rows);
});
