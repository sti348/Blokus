'use strict';

// 空岛床战：随机群岛（config.skyMap === 1，按种子生成）
const test = require('node:test');
const assert = require('node:assert/strict');
const Engine = require('../js/engine.js');
const AI = require('../js/ai.js');
const Record = require('../js/record.js');
const Online = require('../js/online.js');

const LAND = Engine.LAND;
const seats = (n) => Engine.MODES.siege.seats.slice(0, n).map((s, i) => ({ seat: i, name: s.label, type: i ? 'ai' : 'human', level: 'easy' }));
const game = (n, seed, skyMap) => Engine.createGame(Engine.buildConfig('siege', seats(n), { seed, skyMap }));
const landKey = (st) => Array.from(st.sky.land).join('');

test('随机群岛：同一个种子同一张图，不同种子不同的图；没有 skyMap 还是经典地图', () => {
  for (const n of [2, 4]) {
    const classic = landKey(game(n, 5));
    assert.equal(game(n, 5).sky.isles, false);
    assert.equal(landKey(game(n, 9)), classic, '经典地图不随种子变');
    const a = game(n, 5, 1), b = game(n, 5, 1), c = game(n, 6, 1);
    assert.equal(a.sky.isles, true);
    assert.equal(landKey(a), landKey(b));
    assert.notEqual(landKey(a), landKey(c));
    assert.notEqual(landKey(a), classic);
  }
  // 没有种子就不能随机，退回经典地图
  const cfg = Engine.buildConfig('siege', seats(2), { skyMap: 1 });
  assert.equal(cfg.skyMap, undefined);
  // 其他模式不带这一项
  assert.equal(Engine.buildConfig('classic', Engine.MODES.classic.seats.map((s, i) => ({ seat: i })), { seed: 3, skyMap: 1 }).skyMap, undefined);
});

test('随机群岛：对称、基地和床和经典图一样、岛之间隔开、资源够、离床不远有 💎', () => {
  for (const n of [2, 4]) {
    const size = n === 2 ? 40 : 48;
    const classic = game(n, 1);
    for (let seed = 1; seed <= 60; seed++) {
      const st = game(n, seed * 7919, 1), land = st.sky.land;
      assert.equal(st.sky.isles, true, '种子 ' + seed + ' 生成成功');
      for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
        if (n === 2) assert.equal(land[y * size + x], land[y * size + (size - 1 - x)], '左右对称');
        else assert.equal(land[y * size + x], land[x * size + (size - 1 - y)], '转 90° 对称');
      }
      st.players.forEach((pl, p) => {
        assert.deepEqual(pl.bedCells, classic.players[p].bedCells);
        assert.deepEqual(pl.homeCells, classic.players[p].homeCells);
      });
      assert.deepEqual(Array.from(st.board), Array.from(classic.board), '开局的方块和炮塔一样');
      const cnt = (v) => land.filter((x) => x === v).length;
      assert.ok(cnt(LAND.DIA) >= 8 && cnt(LAND.EM) >= 4, '资源格够');
      assert.ok(cnt(LAND.VOID) > size * size / 2, '大半是虚空');
      // 基地岛周围两格之内没有别的岛
      const home = new Set(st.players.flatMap((pl) => pl.homeCells));
      st.players.forEach((pl) => pl.homeCells.forEach((h) => {
        const hx = h % size, hy = (h - hx) / size;
        for (let y = hy - 2; y <= hy + 2; y++) for (let x = hx - 2; x <= hx + 2; x++) {
          if (x < 0 || y < 0 || x >= size || y >= size) continue;
          const i = y * size + x;
          if (land[i]) assert.ok(home.has(i), '基地岛边上没有贴着的岛');
        }
      }));
      // 每家离床 12 格以内有 💎；4 人局还有 💚
      st.players.forEach((pl) => {
        const b = pl.bedCells[0], bx = b % size, by = (b - bx) / size;
        const near = (kind) => {
          for (let i = 0; i < land.length; i++) {
            if (land[i] !== kind) continue;
            const x = i % size, y = (i - x) / size;
            if (Math.max(Math.abs(x - bx), Math.abs(y - by)) <= 12) return true;
          }
          return false;
        };
        assert.ok(near(LAND.DIA), '床附近有 💎 岛');
        if (n === 4) assert.ok(near(LAND.EM), '4 人局床附近有 💚 岛');
      });
    }
  }
});

test('随机群岛：电脑照常下棋；对局记录保存后照样重放出同一张图', () => {
  const cfg = Engine.buildConfig('siege', seats(2), { seed: 4242, skyMap: 1 });
  assert.equal(cfg.skyMap, 1);
  const st = Engine.createGame(cfg);
  for (let guard = 0; !st.over && guard < 60; guard++) {
    const m = AI.chooseMove(st, 'easy', { rng: () => 0.5 });
    assert.ok(m);
    assert.equal(Engine.applyAction(st, Object.assign({ type: 'place' }, m)), null);
  }
  const rec = Record.fromGame(cfg, st.actions);
  assert.equal(rec.skyMap, 1);
  const back = Record.parse(JSON.parse(JSON.stringify(rec)));
  assert.equal(back.skyMap, 1);
  const again = Record.stateAt(back);
  assert.equal(landKey(again), landKey(st));
  assert.deepEqual(Array.from(again.board), Array.from(st.board));
  // 老的记录（没有 skyMap）还是经典地图
  const old = Record.parse(Object.assign({}, JSON.parse(JSON.stringify(rec)), { skyMap: undefined, actions: [] }));
  assert.equal(Record.stateAt(old).sky.isles, false);
});

test('随机群岛：联机开局用随机群岛，所有人重放出同一张图', () => {
  let room = Online.createRoom({ code: 'ABCDE', host: 'host-aaaaaaaa', name: '房主', mode: 'siege', now: 1 });
  room.seats.forEach((s, i) => { if (i) { s.kind = 'ai'; s.level = 'easy'; } });
  room = Online.applyOp(room, { type: 'start' }, 'host-aaaaaaaa').room;
  assert.ok(room, '开局成功');
  assert.equal(room.game.config.skyMap, 1);
  const a = Online.gameState(room), b = Online.gameState(Online.normalizeRoom(JSON.parse(JSON.stringify(room))));
  assert.equal(a.sky.isles, true);
  assert.equal(landKey(a), landKey(b));
});
