'use strict';

// 空岛床战：🥚 搭桥蛋
const test = require('node:test');
const assert = require('node:assert/strict');
const Engine = require('../js/engine.js');
const AI = require('../js/ai.js');

const I = Engine.ITEM, SKY = Engine.SKY;
const RIGHT = 1;
// 经典 2 人图：蓝方基地岛 x 1..8、y 4..11，床在 (4,7)(4,8)，开局方块是床边两圈（x 2..6、y 5..10）
function game() {
  const cfg = Engine.buildConfig('siege', Engine.MODES.siege.seats.slice(0, 2).map((s, i) => ({ seat: i })), { seed: 5 });
  return Engine.createGame(cfg);
}
const sq = (st, x, y) => y * st.topo.cols + x;
const xy = (st, c) => [c % st.topo.cols, Math.floor(c / st.topo.cols)];
// 测试用：在 (x, y) 摆一格 p 的方块（opt.ground：下面垫一格陆地，免得掉进虚空）
function blk(st, p, x, y, opt) {
  const i = sq(st, x, y);
  st.board[i] = p;
  if (opt && opt.ground) st.sky.land[i] = 1;
  st.sky.item[i] = opt && opt.turret ? I.TURRET : 0;
  st.sky.ammo[i] = opt && opt.turret ? SKY.TURRET_AMMO : 0;
  st.sky.obs[i] = (opt && opt.obs) || 0;
  return i;
}
// 蓝方在基地岛下半边落一块（不挡第 5、7 行），顺手扔出 item
function eggMove(st, item) {
  if (st.players[0].coins < 5) st.players[0].coins = 5;
  const m = Engine.legalMoves(st, 0).find((mv) => Engine.placementIndices(st, mv.piece, mv.orient, mv.x, mv.y).every((c) => { const [x, y] = xy(st, c); return x <= 8 && y >= 9; }));
  assert.ok(m, '有这样的落子');
  const err = Engine.applyAction(st, Object.assign({ type: 'place' }, m, { item }));
  assert.equal(err, null);
  return (st.lastMove.sky || []).filter((e) => e.phase === 'place');
}

test('搭桥蛋：价钱 5🪙；越过自己的方块，在前面的空格上铺最多 4 格', () => {
  assert.deepEqual(Engine.ITEM_COST[I.EGG], { c: 5 });
  assert.ok(Engine.LAUNCH[I.EGG]);
  assert.equal(SKY.EGG_LEN, 4);
  const st = game();
  let f = Engine.skyFlight(st, 0, I.EGG, sq(st, 6, 7), RIGHT);
  assert.deepEqual(f.lay.map((c) => xy(st, c)), [[7, 7], [8, 7], [9, 7], [10, 7]]);
  f = Engine.skyFlight(st, 0, I.EGG, sq(st, 3, 5), RIGHT);
  assert.deepEqual(f.lay.map((c) => xy(st, c)[0]), [7, 8, 9, 10], '先越过 (4..6, 5) 自己的方块');
  assert.deepEqual(f.path.map((c) => xy(st, c)[0]), [4, 5, 6, 7, 8, 9, 10]);
  // 碰到敌方方块 / TNT 就停
  blk(st, 1, 9, 7, { ground: true });
  f = Engine.skyFlight(st, 0, I.EGG, sq(st, 6, 7), RIGHT);
  assert.deepEqual(f.lay.map((c) => xy(st, c)[0]), [7, 8]);
  const tnt = sq(st, 8, 5);
  st.board[tnt] = Engine.BLOCKED; st.sky.fuse[tnt] = SKY.FUSE; st.sky.owner[tnt] = 1;
  f = Engine.skyFlight(st, 0, I.EGG, sq(st, 3, 5), RIGHT);
  assert.deepEqual(f.lay.map((c) => xy(st, c)[0]), [7]);
  // 前面一格空格都没有：不能扔
  assert.equal(Engine.skyFlight(st, 0, I.EGG, sq(st, 3, 7), RIGHT), null, '前面是床');
});

test('搭桥蛋：铺出来的方块是自己的，伸进虚空也不掉；盖住资源格有收入', () => {
  const st = game();
  const dia = sq(st, 10, 7);
  st.sky.land[dia] = Engine.LAND.DIA;
  const before = Engine.skyIncome(st, 0).d;
  st.players[0].coins = 7;
  const ev = eggMove(st, { k: I.EGG, at: sq(st, 6, 7), dir: RIGHT });
  assert.equal(st.players[0].coins, 2, '扣 5🪙');
  [7, 8, 9, 10].forEach((x) => assert.equal(st.board[sq(st, x, 7)], 0, '(' + x + ', 7) 铺上了'));
  assert.equal(st.sky.land[sq(st, 9, 7)], 0, '(9, 7) 是虚空，照样留着');
  const egg = ev.find((e) => e.type === 'egg');
  assert.ok(egg);
  assert.equal(egg.cells.length, 4);
  assert.ok(!(st.lastMove.sky || []).some((e) => e.type === 'fall'), '连着陆地，没掉');
  assert.equal(Engine.skyIncome(st, 0).d, before + 1, '盖住 💎 格');
});

test('搭桥蛋：床没了不能扔；没钱不能扔；电脑带着它照常下棋', () => {
  let st = game();
  st.players[0].coins = 4;
  assert.equal(Engine.skyItemCheck(st, 0, { k: I.EGG, at: sq(st, 6, 7), dir: RIGHT }, []), 'itemPoor');
  st.players[0].coins = 9;
  st.players[0].bed = false;
  assert.equal(Engine.skyItemCheck(st, 0, { k: I.EGG, at: sq(st, 6, 7), dir: RIGHT }, []), 'launchBed');
  st = game();
  let r = 1;
  const rng = () => { r = (r * 16807) % 2147483647; return r / 2147483647; };
  let eggs = 0;
  for (let k = 0; k < 40 && !st.over; k++) {
    st.players[st.current].coins = 12;
    const m = AI.chooseMove(st, 'normal', { rng });
    const err = Engine.applyAction(st, m ? Object.assign({ type: 'place' }, m) : { type: 'pass' });
    assert.equal(err, null);
    if (m && m.item && m.item.k === I.EGG) eggs++;
  }
  assert.ok(eggs > 0, '电脑会用搭桥蛋');
});
