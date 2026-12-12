'use strict';

// 空岛床战：大师电脑往后推演几手再挑（分步执行，不卡界面）
const test = require('node:test');
const assert = require('node:assert/strict');
const Engine = require('../js/engine.js');
const AI = require('../js/ai.js');

function rng(seed) { let a = seed; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
function game(n) {
  return Engine.createGame(Engine.buildConfig('siege', Engine.MODES.siege.seats.slice(0, n).map((s, i) => ({ seat: i })), { seed: 11 }));
}
function play(st, k, r) {
  for (let i = 0; i < k && !st.over; i++) {
    const m = AI.chooseMove(st, 'normal', { rng: r });
    Engine.applyAction(st, m ? Object.assign({ type: 'place' }, m) : { type: 'resign' });
  }
}

test('大师的推演分步做，不改原局面，结果从好到坏排、每步都合法', () => {
  const st = game(2), r = rng(3);
  play(st, 12, r);
  const before = JSON.stringify({ b: Array.from(st.board), a: st.actions.length, f: Array.from(st.sky.fuse), c: st.players.map((p) => [p.coins, p.dia, p.em]) });
  const search = new AI.ExpertSearch(st, { rng: r });
  let steps = 0;
  while (!search.done()) { search.step(); steps++; }
  assert.ok(steps > 3, '真的推演了好几次');
  const res = search.results();
  assert.ok(res.length >= 2);
  for (let i = 1; i < res.length; i++) assert.ok(res[i - 1].value >= res[i].value);
  assert.equal(JSON.stringify({ b: Array.from(st.board), a: st.actions.length, f: Array.from(st.sky.fuse), c: st.players.map((p) => [p.coins, p.dia, p.em]) }), before);
  res.forEach((x) => {
    const s = Engine.cloneState(st);
    assert.equal(Engine.applyAction(s, Object.assign({ type: 'place' }, x.move)), null);
  });
});

test('chooseMove 的大师在空岛也走推演，给出合法的一步', () => {
  const st = game(3), r = rng(9);
  play(st, 9, r);
  const m = AI.chooseMove(st, 'expert', { rng: r });
  assert.ok(m);
  assert.equal(Engine.applyAction(st, Object.assign({ type: 'place' }, m)), null);
});

test('困难电脑在空岛也推演几步，给出合法的一步', () => {
  const st = game(2), r = rng(21);
  play(st, 10, r);
  const m = AI.chooseMove(st, 'hard', { rng: r });
  assert.ok(m);
  assert.equal(Engine.applyAction(st, Object.assign({ type: 'place' }, m)), null);
});
