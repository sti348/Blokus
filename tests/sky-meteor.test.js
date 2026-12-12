'use strict';

// 空岛床战：☄️ 陨石雨（每 METEOR_EVERY 回合标落点，下一回合开始时砸下来）
const test = require('node:test');
const assert = require('node:assert/strict');
const Engine = require('../js/engine.js');
const Stats = require('../js/skystats.js');

const SKY = Engine.SKY;
const conf = (n) => Engine.buildConfig('siege', Engine.MODES.siege.seats.slice(0, n).map((s, i) => ({ seat: i })), { seed: 5 });
const sq = (st, x, y) => y * st.topo.cols + x;
function step(st) {
  const m = Engine.legalMoves(st, st.current)[0];
  assert.equal(Engine.applyAction(st, m ? Object.assign({ type: 'place' }, m) : { type: 'resign' }), null);
}
function quiet(st) { for (let i = 0; i < st.board.length; i++) if (st.sky.item[i] === Engine.ITEM.TURRET) st.sky.cool[i] = 120; }
// 在地图中间铺一片方块（不在基地岛上）
function patch(st, x0, y0, w, h, p) {
  for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) { const i = sq(st, x, y); if (st.sky.home[i] < 0) st.board[i] = p; }
}

test('到第 METEOR_EVERY 回合开始时标出落点，落在方块最密的地方，不在基地岛上', () => {
  const st = Engine.createGame(conf(2));
  patch(st, 18, 18, 4, 4, 0);
  st.sky.round = SKY.METEOR_EVERY - 1;
  quiet(st); step(st); quiet(st); step(st);                         // 换回合 → 第 METEOR_EVERY 回合
  assert.equal(st.sky.round, SKY.METEOR_EVERY);
  const warn = st.lastMove.sky.filter((e) => e.type === 'meteorWarn');
  assert.equal(warn.length, 1);
  assert.ok(warn[0].cells.length >= 1 && warn[0].cells.length <= st.players.length + 1);
  assert.deepEqual(st.sky.meteors, warn[0].cells);
  assert.equal(st.sky.meteorAt, SKY.METEOR_EVERY + 1);
  const c0 = warn[0].cells[0], x = c0 % st.topo.cols, y = (c0 - x) / st.topo.cols;
  assert.ok(x >= 18 && x <= 21 && y >= 18 && y <= 21, '第一个落点在那片方块里');
  warn[0].cells.forEach((c) => assert.equal(st.sky.home[c], -1));
  // 落点之间至少隔 METEOR_GAP 格
  const cols = st.topo.cols;
  warn[0].cells.forEach((a, i) => warn[0].cells.forEach((b, j) => {
    if (i < j) assert.ok(Math.max(Math.abs(a % cols - b % cols), Math.abs(Math.floor(a / cols) - Math.floor(b / cols))) >= SKY.METEOR_GAP);
  }));
});

test('下一回合开始时砸下来：3×3 的方块和 TNT 都没了，黑曜石掉一层，基地岛不砸', () => {
  const st = Engine.createGame(conf(2));
  patch(st, 18, 18, 3, 3, 1);
  const c = sq(st, 19, 19), obs = sq(st, 18, 18), tnt = sq(st, 20, 20);
  st.sky.obs[obs] = 2;
  st.board[tnt] = Engine.BLOCKED; st.sky.fuse[tnt] = 9; st.sky.owner[tnt] = 0;
  const home = st.players[0].homeCells[0];
  st.sky.meteors = [c, home]; st.sky.meteorAt = 3; st.sky.round = 2;
  const homeOwner = st.board[home];
  quiet(st); step(st); quiet(st); step(st);
  assert.equal(st.sky.round, 3);
  const ev = st.lastMove.sky.find((e) => e.type === 'meteor');
  assert.ok(ev);
  assert.deepEqual(ev.cells, [c, home]);
  assert.equal(st.board[c], Engine.EMPTY);
  assert.equal(st.sky.fuse[tnt], 0);
  assert.equal(st.board[tnt], Engine.EMPTY);
  assert.ok(ev.hits.some((h) => h.cell === obs && h.obs === 1), '黑曜石掉一层');
  // 剩下的黑曜石四周都被砸空了：连不到陆地就跟着掉下去，否则还在
  const fell = st.lastMove.sky.some((e) => e.type === 'fall' && e.drops.some((d) => d.cell === obs));
  assert.equal(st.board[obs], fell ? Engine.EMPTY : 1);
  assert.equal(st.board[home], homeOwner, '基地岛不砸');
  assert.ok(ev.hits.some((h) => h.tnt && h.cell === tnt));
  assert.deepEqual(st.sky.meteors, []);
  // 回顾里有一条陨石
  assert.ok(Stats.skyMoments(st).some((m) => m.kind === 'meteor' && m.beds >= 7));
});

test('砸断的桥掉下去；一局里按时出现、重放一样', () => {
  const st = Engine.createGame(conf(2));
  for (let g = 0; g < 4000 && !st.over; g++) step(st);
  const warns = st.events.filter((e) => e.type === 'meteorWarn'), hits = st.events.filter((e) => e.type === 'meteor');
  warns.forEach((e) => assert.equal(e.rd % SKY.METEOR_EVERY, 0));
  hits.forEach((e) => assert.equal(e.rd % SKY.METEOR_EVERY, 1));
  const again = Engine.replay(conf(2), st.actions);
  assert.deepEqual(again.events.filter((e) => /meteor/.test(e.type)), st.events.filter((e) => /meteor/.test(e.type)));
  assert.deepEqual(Array.from(again.board), Array.from(st.board));
});
