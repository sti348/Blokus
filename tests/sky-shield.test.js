'use strict';

// 空岛床战：🛡️ 护床罩挡下一次炸床，6 个自己的回合后散掉
const test = require('node:test');
const assert = require('node:assert/strict');
const Engine = require('../js/engine.js');
const AI = require('../js/ai.js');
const Stats = require('../js/skystats.js');

const SKY = Engine.SKY, I = Engine.ITEM;
function game(n) {
  const cfg = Engine.buildConfig('siege', Engine.MODES.siege.seats.slice(0, n).map((s, i) => ({ seat: i })), { seed: 5 });
  return Engine.createGame(cfg);
}
function rng(seed) { let a = seed; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const startEvents = (st, type) => (st.lastMove.sky || []).filter((e) => e.phase === 'start' && e.type === type);
// 走一步随便的合法棋（extra：带上的东西）；不让炮塔乱开火，免得打乱布局
function step(st, extra) {
  const m = Engine.legalMoves(st, st.current)[0];
  assert.ok(m, '应当有合法棋步');
  assert.equal(Engine.applyAction(st, Object.assign({ type: 'place' }, m, extra || {})), null);
}
function quiet(st) { for (let i = 0; i < st.board.length; i++) if (st.sky.item[i] === I.TURRET) st.sky.cool[i] = 120; }
// 找 k 个会炸到 victim 床的格子（不在床上），放 owner 的 TNT，引信 fuse
function tntsNearBed(st, owner, victim, k, fuse) {
  const out = [], bed = st.players[victim].bedCells;
  for (let i = 0; i < st.board.length && out.length < k; i++) {
    if (bed.indexOf(i) >= 0 || st.sky.fuse[i] > 0) continue;
    if (Engine.skyBedVictims(st, owner, i).indexOf(victim) < 0) continue;
    if (st.board[i] === Engine.EMPTY) st.board[i] = Engine.BLOCKED;
    st.sky.fuse[i] = fuse; st.sky.owner[i] = owner;
    out.push(i);
  }
  assert.equal(out.length, k);
  return out;
}

test('护床罩：7🪙，只能罩在自己的床上，同时只能一层', () => {
  assert.deepEqual(Engine.ITEM_COST[I.SHIELD], { c: 7 });
  const st = game(2), blue = st.players[0], yellow = st.players[1];
  assert.equal(blue.shield, 0);
  blue.coins = 6;
  assert.equal(Engine.skyItemCheck(st, 0, { k: I.SHIELD, at: blue.bedCells[0] }, []), 'itemPoor');
  blue.coins = 20;
  assert.equal(Engine.skyItemCheck(st, 0, { k: I.SHIELD, at: blue.bedCells[0] }, []), null);
  assert.equal(Engine.skyItemCheck(st, 0, { k: I.SHIELD, at: yellow.bedCells[0] }, []), 'itemCell', '别人的床不行');
  const notBed = st.board.findIndex((v) => v === 0);
  assert.equal(Engine.skyItemCheck(st, 0, { k: I.SHIELD, at: notBed }, []), 'itemCell', '床外的方块不行');
  quiet(st);
  step(st, { item: { k: I.SHIELD, at: blue.bedCells[1] } });
  assert.equal(blue.shield, SKY.SHIELD_TURNS);
  assert.ok(blue.coins <= 20 - 7 + SKY.INCOME_BED + 5, '花了 7🪙');
  assert.ok((st.lastMove.sky || []).some((e) => e.type === 'item' && e.item === I.SHIELD));
  assert.equal(Engine.skyItemCheck(st, 0, { k: I.SHIELD, at: blue.bedCells[0] }, []), 'shieldMax');
  assert.deepEqual(Engine.cleanItem({ k: I.SHIELD, at: 3, dir: 2 }), { k: I.SHIELD, at: 3 });
});

test('护床罩挡下一次炸床：床不掉❤️，罩子碎掉；第二次照样炸', () => {
  const st = game(2), blue = st.players[0];
  blue.coins = 20; quiet(st);
  step(st, { item: { k: I.SHIELD, at: blue.bedCells[0] } });   // 蓝方罩上
  tntsNearBed(st, 1, 0, 1, 1);                                     // 黄方的 TNT 已经落在蓝方床边，下个黄方回合炸
  step(st); step(st);
  const sh = startEvents(st, 'shield');
  assert.deepEqual(sh.map((e) => [e.player, e.victim]), [[1, 0]]);
  assert.equal(startEvents(st, 'bedhit').length, 0);
  assert.equal(blue.bedHp, SKY.BED_HP, '床没掉❤️');
  assert.equal(blue.shield, 0, '罩子碎了');
  // 拦截算进蓝方的数据
  const s = Stats.skyStats(st);
  assert.ok(s.players ? s.players[0].stops >= 1 : s[0].stops >= 1);
  // 第二颗照样炸
  tntsNearBed(st, 1, 0, 1, 1);
  step(st); step(st);
  assert.equal(startEvents(st, 'shield').length, 0);
  assert.ok(blue.bedHp < SKY.BED_HP, '没罩子了：掉❤️');
});

test('同一回合两颗 TNT 都炸到床：罩子只挡一颗', () => {
  const st = game(2), blue = st.players[0];
  blue.coins = 20; quiet(st);
  step(st, { item: { k: I.SHIELD, at: blue.bedCells[0] } });
  tntsNearBed(st, 1, 0, 2, 1);
  step(st); step(st);
  assert.equal(startEvents(st, 'shield').length, 1);
  assert.equal(blue.shield, 0);
  assert.ok(blue.bedHp < SKY.BED_HP);
});

test('没挨炸的话，6 个自己的回合后罩子散掉', () => {
  const st = game(2), blue = st.players[0];
  blue.coins = 20; quiet(st);
  step(st, { item: { k: I.SHIELD, at: blue.bedCells[0] } });
  let gone = -1;
  for (let k = 1; k <= SKY.SHIELD_TURNS; k++) {
    quiet(st);
    step(st);                                                      // 黄方走，然后是蓝方的回合开始
    if (startEvents(st, 'shieldGone').length) { gone = k; break; }
    assert.equal(blue.shield, SKY.SHIELD_TURNS - k);
    step(st);
  }
  assert.equal(gone, SKY.SHIELD_TURNS);
  assert.equal(blue.shield, 0);
});

test('电脑看到敌人的 TNT 落在床边、钱够，会买护床罩', () => {
  let buys = 0;
  for (let g = 0; g < 6; g++) {
    const st = game(2), blue = st.players[0];
    blue.coins = 12;
    tntsNearBed(st, 1, 0, 1, 1);
    const m = AI.chooseMove(st, 'normal', { rng: rng(g + 1) });
    if (m && m.item && m.item.k === I.SHIELD) {
      buys++;
      assert.ok(blue.bedCells.indexOf(m.item.at) >= 0);
      assert.equal(Engine.applyAction(st, Object.assign({ type: 'place' }, m)), null);
      assert.equal(startEvents(st, 'shield').length, 1, '紧接着黄方回合开始，罩子挡下了那颗 TNT');
      assert.equal(blue.bedHp, SKY.BED_HP);
    }
  }
  assert.ok(buys >= 4, '电脑买了罩子（' + buys + '/6）');
});
