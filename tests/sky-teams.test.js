'use strict';

// 空岛床战 2v2：4 人局座位 0、2 一队，1、3 一队；队友之间不互相伤害，按队伍分胜负
const test = require('node:test');
const assert = require('node:assert/strict');
const Engine = require('../js/engine.js');

const seats = (n) => Engine.MODES.siege.seats.slice(0, n).map((s, i) => ({ seat: i }));
const conf = (n, teams, seed) => Engine.buildConfig('siege', seats(n), { seed: seed || 7, teams: teams ? 1 : 0 });
function step(st) {
  const m = Engine.legalMoves(st, st.current)[0];
  assert.equal(Engine.applyAction(st, m ? Object.assign({ type: 'place' }, m) : { type: 'resign' }), null);
}
function freeCell(st, far) {
  // 离所有基地岛都远一点的空格
  const C = st.topo.cols;
  for (let i = 0; i < st.board.length; i++) {
    if (st.board[i] !== -1 || st.sky.home[i] >= 0 || !st.sky.land[i]) continue;
    const x = i % C, y = Math.floor(i / C), ok = [-1, 0, 1].every((dy) => [-1, 0, 1].every((dx) => {
      const xx = x + dx, yy = y + dy;
      return xx >= 0 && yy >= 0 && xx < C && st.board[yy * C + xx] === -1 && st.sky.home[yy * C + xx] < 0;
    }));
    if (ok && (!far || Engine.skyBedVictims(st, 0, i).length === 0)) return i;
  }
  return -1;
}

test('只有 4 人局能开 2v2；2 人局和默认 4 人局不分队', () => {
  assert.equal(Engine.createGame(conf(4, true)).teams.join(), '0,1,0,1');
  assert.equal(Engine.createGame(conf(4, false)).teams, undefined);
  assert.equal(Engine.createGame(conf(2, true)).teams, undefined);
  const st = Engine.createGame(conf(4, true));
  assert.equal(Engine.skyFoe(st, 0, 2), false);
  assert.equal(Engine.skyFoe(st, 0, 1), true);
  assert.equal(Engine.skyFoe(st, 0, 0), false);
  const solo = Engine.createGame(conf(4, false));
  assert.equal(Engine.skyFoe(solo, 0, 2), true);
});

test('爆炸和染色只伤对手，不伤队友', () => {
  const st = Engine.createGame(conf(4, true));
  const c = freeCell(st, true), C = st.topo.cols;
  assert.ok(c >= 0);
  st.board[c - 1] = 2; st.board[c + 1] = 1; st.board[c - C] = 0;
  const ev = [];
  Engine.skyBoom(st, 0, c, 'tnt', ev);
  assert.equal(st.board[c - 1], 2, '队友的方块还在');
  assert.equal(st.board[c - C], 0, '自己的方块还在');
  assert.equal(st.board[c + 1], -1, '对手的方块炸掉了');
  st.board[c + 1] = 3;
  Engine.skyPaint(st, 0, c, ev);
  assert.equal(st.board[c - 1], 2, '队友的方块不染色');
  assert.equal(st.board[c + 1], 0, '对手的方块染成自己的');
});

test('炸床只算对手的床', () => {
  const st = Engine.createGame(conf(4, true));
  const bed2 = st.players[2].bedCells[0];
  assert.deepEqual(Engine.skyBedVictims(st, 0, bed2).filter((q) => q === 2), []);
  const bed1 = st.players[1].bedCells[0];
  assert.deepEqual(Engine.skyBedVictims(st, 0, bed1).filter((q) => q === 1), [1]);
});

test('一队的床都没了就分出胜负，队友名次相同', () => {
  const st = Engine.createGame(conf(4, true));
  assert.equal(Engine.skyDecided(st), false);
  st.players[1].bed = false;
  assert.equal(Engine.skyDecided(st), false, '对面还有一张床');
  st.players[3].bed = false;
  assert.equal(Engine.skyDecided(st), true);
  const rows = Engine.standings(st);
  assert.deepEqual(rows.filter((r) => r.rank === 1).map((r) => r.index).sort(), [0, 2]);
  assert.deepEqual(rows.filter((r) => r.rank === 3).map((r) => r.index).sort(), [1, 3]);
  // 不分队的 4 人局：剩两张床还没分胜负
  const solo = Engine.createGame(conf(4, false));
  solo.players[1].bed = false; solo.players[3].bed = false;
  assert.equal(Engine.skyDecided(solo), false);
});

test('核心按队伍合计格数，钱给队里格数多的那位', () => {
  const st = Engine.createGame(conf(4, true));
  const free = st.sky.core.filter((i) => st.board[i] === -1 && st.sky.home[i] < 0);
  st.board[free[0]] = 0; st.board[free[1]] = 2; st.board[free[2]] = 2;
  st.board[free[3]] = 1; st.board[free[4]] = 3;
  // 队伍 0：3 格，队伍 1：2 格 → 队伍 0 拿，队里 2 号格子多
  assert.equal(Engine.skyCoreOwner(st), 2);
  st.board[free[5]] = 1;
  assert.equal(Engine.skyCoreOwner(st), -1, '两队一样多就没人拿');
});

test('2v2 自己对局能下完，回放一致', () => {
  for (const seed of [3, 11]) {
    const st = Engine.createGame(conf(4, true, seed));
    for (let g = 0; g < 2000 && !st.over; g++) step(st);
    assert.ok(st.over);
    const rows = Engine.standings(st);
    assert.equal(rows[0].rank, 1);
    const top = rows.filter((r) => r.rank === 1).map((r) => r.index % 2);
    assert.ok(new Set(top).size === 1 || top.length === 4, '第一名要么是同一队，要么两队打平');
    const again = Engine.replay ? Engine.replay(Engine.createGame(conf(4, true, seed)), st.actions) : null;
    if (again) assert.deepEqual(Array.from(again.board), Array.from(st.board));
  }
});

test('对局记录会保存 2v2', () => {
  const Record = require('../js/record.js');
  const cfg = conf(4, true, 21);
  const st = Engine.createGame(cfg);
  for (let g = 0; g < 12; g++) step(st);
  const rec = Record.fromGame(cfg, st.actions);
  assert.equal(rec.teams, 1);
  assert.deepEqual(Record.stateAt(rec).teams, [0, 1, 0, 1]);
  assert.equal(Array.from(Record.stateAt(rec).board).join(), Array.from(st.board).join());
});

test('联机房间：房主能开 2v2，开局后所有人看到同样的分队', () => {
  const Online = require('../js/online.js');
  let room = Online.createRoom({ code: 'TEAMS', host: 'h-1', name: '房主', mode: 'siege', now: 1 });
  assert.equal(room.teams, false);
  assert.equal(Online.applyOp(room, { type: 'teams', on: true }, 'g-2').code, 'not_host');
  room = Online.applyOp(room, { type: 'seat', seat: 1, kind: 'ai', level: 'normal' }, 'h-1').room;
  room = Online.applyOp(room, { type: 'teams', on: true }, 'h-1').room;
  assert.equal(room.teams, true);
  room = Online.applyOp(room, { type: 'start' }, 'h-1').room;
  assert.equal(room.game.config.teams, 1);
  assert.deepEqual(Online.gameState(room).teams, [0, 1, 0, 1]);
  assert.equal(Online.applyOp(room, { type: 'teams', on: false }, 'h-1').code, 'not_lobby');
});

test('空岛床战：2 人局后手贴分（KOMI），4 人和组队不贴', () => {
  const two = Engine.createGame(Engine.buildConfig('siege', Engine.MODES.siege.seats.slice(0, 2).map((s, i) => ({ seat: i })), { seed: 7 }));
  assert.equal(Engine.skyKomi(two, 0), 0);
  assert.equal(Engine.skyKomi(two, 1), Engine.SKY.KOMI);
  const rows = Engine.standings(two);
  const b = rows.find((r) => r.index === 1), a = rows.find((r) => r.index === 0);
  assert.equal(b.komi, Engine.SKY.KOMI);
  assert.equal(b.score - a.score, Engine.SKY.KOMI, '开局方块一样多，后手多贴的分');
  assert.equal(rows[0].index, 1, '分数领先排第一');
  const four = Engine.createGame(Engine.buildConfig('siege', Engine.MODES.siege.seats.slice(0, 4).map((s, i) => ({ seat: i })), { seed: 7 }));
  [0, 1, 2, 3].forEach((p) => assert.equal(Engine.skyKomi(four, p), 0));
});
