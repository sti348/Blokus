'use strict';

// 空岛床战：🎯 本局挑战（按种子和座位挑 3 个，进度从事件数出来，进战绩）
const test = require('node:test');
const assert = require('node:assert/strict');
const Engine = require('../js/engine.js');
const AI = require('../js/ai.js');
const SS = require('../js/skystats.js');

const conf = (n, seed) => Engine.buildConfig('siege', Engine.MODES.siege.seats.slice(0, n).map((s, i) => ({ seat: i })), { seed: seed });

test('每局给每个座位挑 3 个不同的挑战，难度 1/2/3 星，同种子同座位总是一样', () => {
  const seen = new Set();
  for (let seed = 1; seed <= 40; seed++) {
    const st = Engine.createGame(conf(2, seed));
    for (const me of [0, 1]) {
      const a = SS.missionsFor(st, me), b = SS.missionsFor(Engine.createGame(conf(2, seed)), me);
      assert.deepEqual(a, b);
      assert.deepEqual(a.map((m) => m.stars), [1, 2, 3]);
      assert.equal(new Set(a.map((m) => m.id)).size, 3);
      a.forEach((m) => assert.ok(SS.MISSIONS[m.stars].some((x) => x.id === m.id && x.n === m.n)));
      seen.add(a.map((m) => m.id + m.n).join());
    }
  }
  assert.ok(seen.size > 10, '挑战组合要有变化：' + seen.size);
  assert.deepEqual(SS.missionsFor(Engine.createGame(conf(2, 3)), 5), []);
});

test('进度从事件数出来；床没了「床撑到最后」就失败，过了期限「早拆床」也失败', () => {
  const st = Engine.createGame(conf(2, 11));
  st.sky.round = 5;
  st.events.push({ type: 'boom', player: 0, hits: [{ owner: 1 }, { owner: 1 }, { owner: 0 }], rd: 5 });
  st.events.push({ type: 'bed', player: 0, victim: 1, rd: 5 });
  const p = SS.missionProgress(st, 0);
  assert.equal(p.length, 3);
  p.forEach((m) => {
    if (m.id === 'blocks') assert.equal(m.have, 2);
    if (m.id === 'beds' || m.id === 'fastBed' || m.id === 'hits') assert.ok(m.done, m.id);
  });
  const st2 = Engine.createGame(conf(2, 12));
  st2.players[1].bed = false;
  st2.sky.round = 21;
  const q = SS.missionProgress(st2, 1);
  q.forEach((m) => {
    if (m.id === 'alive') assert.ok(m.failed);
    if (m.id === 'fastBed') assert.ok(m.failed);
  });
});

test('打完一局每个挑战不是完成就是失败；战绩累计星星，三个全完成有纪录', () => {
  const st = Engine.createGame(conf(2, 1007));
  let a = 1007;
  const rng = () => { a = (a * 1103515245 + 12345) >>> 0; return a / 4294967296; };
  for (let g = 0; g < 3000 && !st.over; g++) {
    const m = AI.chooseMove(st, 'normal', { rng });
    Engine.applyAction(st, m ? Object.assign({ type: 'place' }, m) : { type: 'pass' });
  }
  assert.ok(st.over);
  for (const me of [0, 1]) {
    const p = SS.missionProgress(st, me);
    p.forEach((m) => assert.ok(m.done !== m.failed, m.id));
    const r = SS.careerUpdate(null, st, me);
    const got = p.filter((m) => m.done).reduce((s, m) => s + m.stars, 0);
    assert.equal(r.stars, got);
    assert.equal(r.career.stars, got);
    assert.equal(r.records.some((x) => x.id === 'allMissions'), p.every((m) => m.done));
    const again = SS.careerUpdate(r.career, st, me);
    assert.ok(again.dup);
    assert.equal(again.career.stars, got);
  }
  // 老存档没有 stars 字段也能接着累计
  const old = { v: 1, games: 3, wins: 1, last: 'x' };
  assert.equal(typeof SS.careerUpdate(old, st, 0).career.stars, 'number');
});

test('床的样式按挑战星解锁；没解锁或不认识的样式退回经典；跨过门槛那局有解锁纪录', () => {
  assert.deepEqual(SS.skinsUnlocked(0), ['classic']);
  assert.deepEqual(SS.skinsUnlocked(25), ['classic', 'gold', 'ice']);
  assert.equal(SS.skinPick('lava', 49), 'classic');
  assert.equal(SS.skinPick('lava', 50), 'lava');
  assert.equal(SS.skinPick('???', 500), 'classic');
  assert.equal(SS.skinPick(null, 500), 'classic');
  const st = Engine.createGame(conf(2, 1007));
  let a = 1007;
  const rng = () => { a = (a * 1103515245 + 12345) >>> 0; return a / 4294967296; };
  for (let g = 0; g < 3000 && !st.over; g++) {
    const m = AI.chooseMove(st, 'normal', { rng });
    Engine.applyAction(st, m ? Object.assign({ type: 'place' }, m) : { type: 'pass' });
  }
  for (const me of [0, 1]) {
    const got = SS.careerUpdate(null, st, me).stars;
    if (!got) continue;
    const r = SS.careerUpdate({ stars: 10 - got, last: 'x' }, st, me);
    assert.ok(r.records.some((x) => x.id === 'skin' && x.skin === 'gold' && x.n === 10));
    const r2 = SS.careerUpdate({ stars: 10, last: 'x' }, st, me);
    assert.ok(!r2.records.some((x) => x.id === 'skin' && x.skin === 'gold'));
  }
});
