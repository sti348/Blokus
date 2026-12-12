'use strict';

// 空岛床战：🔥 火球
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
// 蓝方在基地岛下半边落一块（不挡第 7 行的火球），顺手发射 item
function fireMove(st, item) {
  if (st.players[0].dia < 3) st.players[0].dia = 3;
  const m = Engine.legalMoves(st, 0).find((mv) => Engine.placementIndices(st, mv.piece, mv.orient, mv.x, mv.y).every((c) => { const [x, y] = xy(st, c); return x <= 8 && y >= 9; }));
  assert.ok(m, '有这样的落子');
  const err = Engine.applyAction(st, Object.assign({ type: 'place' }, m, { item }));
  assert.equal(err, null);
  return (st.lastMove.sky || []).filter((e) => e.phase === 'place');
}
const FROM = (st) => sq(st, 6, 7);   // 床右边第二圈的开局方块

test('火球：价钱 3💎，能从床或基地岛上自己的方块发射；直线飞，打掉第一格敌方方块', () => {
  assert.deepEqual(Engine.ITEM_COST[I.FIRE], { d: 3 });
  assert.ok(Engine.LAUNCH[I.FIRE]);
  const st = game();
  const target = blk(st, 1, 12, 7, { ground: true });
  blk(st, 1, 14, 7, { ground: true });
  const f = Engine.skyFlight(st, 0, I.FIRE, FROM(st), RIGHT);
  assert.equal(f.hit, target);
  assert.equal(f.land, target);
  assert.deepEqual(f.path.map((c) => xy(st, c)[0]), [7, 8, 9, 10, 11, 12]);
  st.players[0].dia = 5;
  const ev = fireMove(st, { k: I.FIRE, at: FROM(st), dir: RIGHT });
  assert.equal(st.players[0].dia, 2, '扣 3💎');
  assert.equal(st.board[target], Engine.EMPTY, '打掉了');
  assert.equal(st.board[sq(st, 14, 7)], 1, '只打第一格');
  const fire = ev.filter((e) => e.type === 'fire');
  assert.equal(fire.length, 1);
  assert.equal(fire[0].cell, target);
  assert.equal(fire[0].owner, 1);
});

test('火球：穿过自己的方块；打掉炮塔所在的方块、黑曜石掉一层、敌方 TNT 晚一回合爆炸', () => {
  let st = game();
  blk(st, 0, 9, 7, { ground: true });
  const tur = blk(st, 1, 11, 7, { turret: true, ground: true });
  assert.equal(Engine.skyFlight(st, 0, I.FIRE, FROM(st), RIGHT).hit, tur, '自己的方块不挡');
  fireMove(st, { k: I.FIRE, at: FROM(st), dir: RIGHT });
  assert.equal(st.board[tur], Engine.EMPTY);
  assert.equal(st.sky.item[tur], 0, '炮塔一起没了');

  st = game();
  const obs = blk(st, 1, 10, 7, { obs: SKY.OBSIDIAN_LIFE, ground: true });
  const ev = fireMove(st, { k: I.FIRE, at: FROM(st), dir: RIGHT });
  assert.equal(st.board[obs], 1, '黑曜石还在');
  assert.equal(st.sky.obs[obs], SKY.OBSIDIAN_LIFE - 1);
  assert.equal(ev.find((e) => e.type === 'fire').obs, SKY.OBSIDIAN_LIFE - 1);

  st = game();
  const tnt = sq(st, 10, 7);
  st.board[tnt] = Engine.BLOCKED; st.sky.fuse[tnt] = SKY.FUSE; st.sky.owner[tnt] = 1;
  const ev2 = fireMove(st, { k: I.FIRE, at: FROM(st), dir: RIGHT });
  assert.equal(ev2.find((e) => e.type === 'fire').fuse, SKY.FUSE + 1, '引信拨回一回合');
  // 接着轮到黄方，他的 TNT 倒数一次：不打是 FUSE - 1，现在还是 FUSE
  assert.equal(st.sky.fuse[tnt], SKY.FUSE, '晚一回合');
  assert.equal(st.board[tnt], Engine.BLOCKED, 'TNT 还在');
  assert.equal(st.sky.owner[tnt], 1);
  // 已经拨到头（比刚落地多一回合）：再打中也不会更晚
  st = game();
  st.board[tnt] = Engine.BLOCKED; st.sky.fuse[tnt] = SKY.FUSE + 1; st.sky.owner[tnt] = 1;
  const ev3 = fireMove(st, { k: I.FIRE, at: FROM(st), dir: RIGHT });
  assert.equal(ev3.find((e) => e.type === 'fire').fuse, SKY.FUSE + 1);
  assert.equal(st.sky.fuse[tnt], SKY.FUSE);
});

test('火球：最远 8 格；碰到床只停下不伤床；自己的 TNT 挡在前面就停；床没了不能发射', () => {
  let st = game();
  blk(st, 1, 15, 7, { ground: true });                                  // 第 9 格，够不着
  let f = Engine.skyFlight(st, 0, I.FIRE, FROM(st), RIGHT);
  assert.equal(f.hit, -1);
  assert.equal(f.path.length, SKY.FIRE_RANGE);
  const ev = fireMove(st, { k: I.FIRE, at: FROM(st), dir: RIGHT });
  assert.equal(ev.find((e) => e.type === 'fire').cell, -1);
  assert.equal(st.board[sq(st, 15, 7)], 1);

  st = game();
  // 把黄方的床挪到射程里（测试用）：床是 BLOCKED，火球停在前面
  const bed = st.players[1].bedCells[0];
  const near = sq(st, 11, 7);
  st.board[bed] = Engine.EMPTY; st.board[near] = Engine.BLOCKED; st.players[1].bedCells[0] = near;
  f = Engine.skyFlight(st, 0, I.FIRE, FROM(st), RIGHT);
  assert.equal(f.hit, -1);
  assert.equal(xy(st, f.land)[0], 10);
  fireMove(st, { k: I.FIRE, at: FROM(st), dir: RIGHT });
  assert.equal(st.players[1].bedHp, SKY.BED_HP, '床不掉血');

  st = game();
  const mine = sq(st, 9, 7);
  st.board[mine] = Engine.BLOCKED; st.sky.fuse[mine] = SKY.FUSE; st.sky.owner[mine] = 0;
  blk(st, 1, 11, 7, { ground: true });
  f = Engine.skyFlight(st, 0, I.FIRE, FROM(st), RIGHT);
  assert.equal(f.hit, -1, '停在自己的 TNT 前面');
  assert.equal(xy(st, f.land)[0], 8);

  st = game();
  st.players[0].bed = false; st.players[0].dia = 5;
  assert.equal(Engine.skyItemCheck(st, 0, { k: I.FIRE, at: FROM(st), dir: RIGHT }, []), 'launchBed');
  st.players[0].bed = true; st.players[0].dia = 2;
  assert.equal(Engine.skyItemCheck(st, 0, { k: I.FIRE, at: FROM(st), dir: RIGHT }, []), 'itemPoor');
});

test('火球：打断别人的桥，连不到陆地的方块掉下去', () => {
  const st = game();
  // 黄方从蓝方基地岛边上修出一条桥：(9,7) 挨着基地岛的陆地，(10,7)(11,7) 在虚空里，只靠 (9,7) 连到陆地
  [10, 11].forEach((x) => assert.equal(st.sky.land[sq(st, x, 7)], 0));
  const a = blk(st, 1, 9, 7), b = blk(st, 1, 10, 7), c = blk(st, 1, 11, 7);
  const ev = fireMove(st, { k: I.FIRE, at: FROM(st), dir: RIGHT });
  assert.equal(st.board[a], Engine.EMPTY);
  assert.equal(st.board[b], Engine.EMPTY, '断开的桥掉下去');
  assert.equal(st.board[c], Engine.EMPTY);
  assert.ok(ev.some((e) => e.type === 'fall'));
});

test('火球：床边的 TNT 有自己的炮塔够得着时，电脑会用火球给它拖一回合', () => {
  const st = game();
  // 测试用：把蓝方的床挪到基地岛右边 (8,8)(8,9)，黄方的 TNT 落在床右边 (9,8)，下一回合就炸
  const pl = st.players[0];
  pl.bedCells.forEach((x) => { st.board[x] = Engine.EMPTY; });
  pl.bedCells = [sq(st, 8, 8), sq(st, 8, 9)];
  pl.bedCells.forEach((x) => { st.board[x] = Engine.BLOCKED; });
  const tnt = sq(st, 9, 8);
  st.board[tnt] = Engine.BLOCKED; st.sky.fuse[tnt] = 1; st.sky.owner[tnt] = 1;
  // 自己的炮塔够得着这颗 TNT
  for (let i = 0; i < st.board.length; i++) if (st.sky.item[i] === I.TURRET) st.sky.item[i] = 0;
  const tur = sq(st, 7, 10);
  st.board[tur] = 0; st.sky.land[tur] = 1; st.sky.item[tur] = I.TURRET; st.sky.ammo[tur] = SKY.TURRET_AMMO; st.sky.cool[tur] = 1;
  pl.dia = 6;
  const m = AI.chooseMove(st, 'normal', { rng: () => 0.5 });
  assert.ok(m && m.item, '带了东西');
  assert.equal(m.item.k, I.FIRE);
  assert.equal(Engine.skyFlight(st, 0, I.FIRE, m.item.at, m.item.dir).hit, tnt);
});
