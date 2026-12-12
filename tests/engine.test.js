'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const Pieces = require('../js/pieces.js');
const Engine = require('../js/engine.js');
const AI = require('../js/ai.js');

function seeded(seed) {
  let s = seed >>> 0;
  return function () {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function config(mode, count) {
  const seats = Engine.MODES[mode].seats;
  const n = count || seats.length;
  return Engine.buildConfig(mode, seats.slice(0, n).map((s, i) => ({ seat: i })));
}

function moveKey(m) {
  return m.z === undefined ? `${m.piece}/${m.orient}/${m.x}/${m.y}` : `${m.piece}/${m.orient}/${m.x}/${m.y}/${m.z}`;
}

function bruteForceMoves(state, p) {
  const out = [];
  const { cols, rows, dims, depth } = state.topo;
  state.set.pieces.forEach((piece, pi) => {
    piece.orients.forEach((o, oi) => {
      for (let y = -6; y < rows; y++) {
        for (let x = -12; x < cols; x++) {
          if (dims === 3) {
            for (let z = -2; z < depth; z++) {
              if (Engine.checkPlacement(state, p, pi, oi, x, y, z) === null) out.push(moveKey({ piece: pi, orient: oi, x, y, z }));
            }
          } else if (Engine.checkPlacement(state, p, pi, oi, x, y) === null) out.push(moveKey({ piece: pi, orient: oi, x, y }));
        }
      }
    });
  });
  return out.sort();
}

function playRandomly(state, rng, steps) {
  for (let i = 0; i < steps && !state.over; i++) {
    const moves = Engine.legalMoves(state, state.current);
    const m = moves[Math.floor(rng() * moves.length)];
    assert.equal(Engine.applyAction(state, { type: 'place', ...m }), null);
  }
}

test('方块：21 块棋子共 89 格，91 种朝向', () => {
  const set = Pieces.SETS.square;
  assert.equal(set.count, 21);
  assert.equal(set.total, 89);
  const sizes = [0, 0, 0, 0, 0, 0];
  set.pieces.forEach((p) => sizes[p.size]++);
  assert.deepEqual(sizes.slice(1), [1, 1, 2, 5, 12]);
  assert.equal(set.pieces.reduce((s, p) => s + p.orients.length, 0), 91);
});

test('三角块：22 块棋子共 110 格，155 种朝向', () => {
  const set = Pieces.SETS.tri;
  assert.equal(set.count, 22);
  assert.equal(set.total, 110);
  const sizes = [0, 0, 0, 0, 0, 0, 0];
  set.pieces.forEach((p) => sizes[p.size]++);
  assert.deepEqual(sizes.slice(1), [1, 1, 1, 3, 4, 12]);
  // 固定朝向的多三角形数量：2, 3, 6, 14, 36, 94
  assert.equal(set.pieces.reduce((s, p) => s + p.orients.length, 0), 155);
  assert.equal(set.pieces[Pieces.MONOMINO].size, 1);
  // 平移后尖的朝向不变：每个朝向的格子都必须是连通的三角格
  set.pieces.forEach((p) => p.orients.forEach((o) => {
    const has = new Set(o.cells.map((c) => c.join()));
    const seen = new Set([o.cells[0].join()]);
    const stack = [o.cells[0]];
    while (stack.length) {
      const [x, y] = stack.pop();
      const up = ((x + y) & 1) === 0;
      for (const nb of [[x - 1, y], [x + 1, y], [x, up ? y + 1 : y - 1]]) {
        const k = nb.join();
        if (has.has(k) && !seen.has(k)) { seen.add(k); stack.push(nb); }
      }
    }
    assert.equal(seen.size, o.cells.length, `${p.id} disconnected`);
  }));
});

test('旋转 / 翻转映射覆盖每个朝向', () => {
  for (const set of [Pieces.SETS.square, Pieces.SETS.tri]) {
    set.pieces.forEach((p, pi) => {
      const seen = new Set();
      for (let flip = 0; flip < 2; flip++) {
        for (let rot = 0; rot < set.rotations; rot++) seen.add(set.orientFor(pi, rot, flip));
      }
      assert.equal(seen.size, p.orients.length, p.id);
    });
  }
});

test('六边形棋盘：格数与邻接关系', () => {
  for (const side of [7, 8, 9]) {
    const topo = Engine.topologyFor('trigon', side);
    assert.equal(topo.cells.length, 6 * side * side);
    const interior = topo.cells.filter((c) => topo.edges[c].length === 3);
    assert.ok(interior.length > 0);
    interior.forEach((c) => assert.ok(topo.corners[c].length <= 9));
    assert.ok(topo.cells.some((c) => topo.corners[c].length === 9));
    assert.equal(new Set(topo.starts.map((s) => s.join())).size, 6);
    topo.starts.forEach(([x, y]) => assert.equal(topo.valid[y * topo.cols + x], 1));
  }
  const sq = Engine.topologyFor('classic', 20);
  assert.equal(sq.cells.length, 400);
  assert.equal(sq.edges[21].length, 4);
  assert.equal(sq.corners[21].length, 4);
});

test('首块棋子必须覆盖起始角', () => {
  const state = Engine.createGame(config('classic'));
  const I5 = state.set.pieces.findIndex((p) => p.id === 'I5');
  assert.equal(Engine.checkPlacement(state, 0, I5, 0, 1, 0), 'start');
  assert.equal(Engine.checkPlacement(state, 0, I5, 0, 0, 0), null);
  assert.equal(Engine.checkPlacement(state, 0, I5, 0, -1, 0), 'bounds');
});

test('三角块：首块须盖住任一起点，平移须保持尖的朝向', () => {
  const state = Engine.createGame(config('trigon'));
  const [sx, sy] = state.topo.starts[0];
  const mono = Pieces.MONOMINO;
  const set = state.set;
  const oi = set.pieces[mono].orients.findIndex((o) => ((o.cells[0][0] + o.cells[0][1]) & 1) === ((sx + sy) & 1));
  const o = set.pieces[mono].orients[oi].cells[0];
  assert.equal(Engine.checkPlacement(state, 0, mono, oi, sx - o[0], sy - o[1]), null);
  assert.equal(Engine.checkPlacement(state, 0, mono, oi, sx - o[0] + 1, sy - o[1]), 'bounds');
  assert.equal(Engine.checkPlacement(state, 0, mono, oi, sx - o[0] + 2, sy - o[1]), 'start');
});

test('同色只能角接、不能边接；异色可以边接', () => {
  const state = Engine.createGame(config('classic'));
  const I1 = 0, I2 = 1;
  assert.equal(Engine.applyAction(state, { type: 'place', piece: I2, orient: 0, x: 0, y: 0 }), null);
  assert.equal(Engine.applyAction(state, { type: 'place', piece: I1, orient: 0, x: 19, y: 0 }), null);
  assert.equal(Engine.applyAction(state, { type: 'place', piece: I1, orient: 0, x: 19, y: 19 }), null);
  assert.equal(Engine.applyAction(state, { type: 'place', piece: I1, orient: 0, x: 0, y: 19 }), null);
  assert.equal(state.current, 0);
  assert.equal(Engine.checkPlacement(state, 0, I1, 0, 2, 0), 'edge');
  assert.equal(Engine.checkPlacement(state, 0, I1, 0, 3, 3), 'corner');
  assert.equal(Engine.checkPlacement(state, 0, I1, 0, 1, 0), 'occupied');
  assert.equal(Engine.checkPlacement(state, 0, I1, 0, 2, 1), null);
  assert.equal(Engine.checkPlacement(state, 0, I2, 0, 0, 0), 'used');
});

test('走法生成与暴力枚举完全一致（无重复、无遗漏）', () => {
  for (const [mode, count, seed, rounds] of [['classic', 4, 1, 6], ['classic', 3, 2, 5], ['duo', 2, 3, 5], ['trigon', 4, 4, 6], ['trigon', 2, 5, 4], ['cube', 4, 6, 9], ['cube', 2, 7, 6], ['prism', 4, 8, 9], ['prism', 3, 9, 6], ['gemblo', 3, 10, 5], ['gemblo', 6, 20, 4]]) {
    const rng = seeded(seed);
    const state = Engine.createGame(config(mode, count));
    for (let round = 0; round < rounds && !state.over; round++) {
      const p = state.current;
      const fast = Engine.legalMoves(state, p).map(moveKey).sort();
      assert.equal(new Set(fast).size, fast.length, 'duplicate moves');
      assert.deepEqual(fast, bruteForceMoves(state, p), `${mode} round ${round}`);
      playRandomly(state, rng, 1 + Math.floor(rng() * 5));
    }
  }
});

test('随机对局能正常结束，重放结果一致', () => {
  for (const [mode, count, seed] of [['classic', 4, 11], ['classic', 2, 12], ['duo', 2, 13], ['trigon', 4, 14], ['trigon', 3, 15], ['cube', 4, 16], ['cube', 2, 17], ['prism', 4, 18], ['prism', 2, 19], ['gemblo', 6, 21], ['gemblo', 4, 22], ['gemblo', 3, 23]]) {
    const cfg = config(mode, count);
    const state = Engine.createGame(cfg);
    playRandomly(state, seeded(seed), 2000);
    assert.ok(state.over);
    assert.ok(state.players.every((pl) => pl.done));
    state.players.forEach((pl, p) => assert.equal(Engine.hasAnyMove(state, p), false));
    const again = Engine.replay(cfg, state.actions);
    assert.deepEqual(Array.from(again.board), Array.from(state.board));
    assert.equal(again.over, true);
    const filled = Array.from(state.board).filter((v) => v >= 0).length;
    const placed = state.players.reduce((s, pl) => s + (state.set.total - pl.remainingSquares), 0);
    assert.equal(filled, placed);
  }
});

test('立体：12 块立方体棋子共 41 格，105 种朝向，转动可达全部朝向', () => {
  const set = Pieces.SETS.cube;
  assert.equal(set.count, 12);
  assert.equal(set.total, 41);
  assert.equal(set.pieces.reduce((s, p) => s + p.orients.length, 0), 105);
  // 一对互为镜像的扭转块是两块不同的棋子
  assert.ok(set.pieces.some((p) => p.name === '左旋') && set.pieces.some((p) => p.name === '右旋'));
  set.pieces.forEach((p, pi) => {
    const seen = new Set([p.display]);
    const queue = [p.display];
    while (queue.length) {
      const o = queue.pop();
      for (let a = 0; a < 3; a++) for (const d of [1, -1]) {
        const n = set.turn(pi, o, a, d);
        if (!seen.has(n)) { seen.add(n); queue.push(n); }
      }
    }
    assert.equal(seen.size, p.orients.length, p.name);
  });
});

test('立体：棋子竖直落下，不能悬空、不能超过限高、不能和自己面贴面', () => {
  const state = Engine.createGame(config('cube'));
  const topo = state.topo;
  assert.equal(topo.n, 7 * 7 * 5);
  const ii = state.set.pieces.findIndex((p) => p.name === '二连');
  const flat = state.set.pieces[ii].orients.findIndex((o) => o.w === 2);
  const tall = state.set.pieces[ii].orients.findIndex((o) => o.h === 2);
  assert.equal(Engine.checkPlacement(state, 0, ii, flat, 0, 1, 0), 'float');
  assert.equal(Engine.checkPlacement(state, 0, ii, flat, 1, 0, 0), 'start');
  assert.equal(Engine.applyAction(state, { type: 'place', piece: ii, orient: flat, x: 0, y: 0, z: 0 }), null);
  assert.equal(state.actions[0].z, 0);
  // 其余三方各在自己的角落一块单块
  const mono = 0;
  for (const [x, z] of [[6, 0], [6, 6], [0, 6]]) {
    assert.equal(Engine.applyAction(state, { type: 'place', piece: mono, orient: 0, x, y: 0, z }), null);
  }
  // 叠在自己的棋子正上方 = 面贴面
  assert.equal(Engine.dropY(state, mono, 0, 0, 0), 1);
  assert.equal(Engine.checkPlacement(state, 0, mono, 0, 0, 1, 0), 'edge');
  // 棱相接（斜上方）合法
  assert.equal(Engine.checkPlacement(state, 0, mono, 0, 2, 0, 1), null);
  assert.equal(Engine.checkPlacement(state, 0, mono, 0, 2, 0, 0), 'edge');
  assert.equal(Engine.checkPlacement(state, 0, mono, 0, 4, 0, 4), 'corner');
  // 竖着的二连叠到 4 层后再放就超高
  const tower = Engine.createGame(config('cube'));
  for (let y = 0; y < 4; y++) tower.board[Engine.cellIndex(tower.topo, [3, y, 3])] = 2;
  assert.equal(Engine.dropY(tower, ii, tall, 3, 3), -1);
  assert.equal(Engine.dropY(tower, ii, tall, 3, 3, true), 4);
  assert.equal(Engine.checkPlacement(tower, 0, ii, tall, 3, 4, 3), 'ceiling');
});

test('三棱柱：19 块棋子共 66 格，118 种朝向；面相邻 5 个，转动可达全部朝向', () => {
  const set = Pieces.SETS.prism;
  assert.equal(set.count, 19);
  assert.equal(set.total, 66);
  assert.deepEqual([1, 2, 3, 4].map((n) => set.pieces.filter((p) => p.size === n).length), [1, 2, 3, 13]);
  assert.equal(set.pieces.reduce((s, p) => s + p.orients.length, 0), 118);
  set.pieces.forEach((p, pi) => {
    const seen = new Set([p.display]);
    const queue = [p.display];
    while (queue.length) {
      const o = queue.pop();
      for (const [a, d] of [[1, 1], [1, -1], [0, 1]]) {
        const n = set.turn(pi, o, a, d);
        if (!seen.has(n)) { seen.add(n); queue.push(n); }
      }
    }
    assert.equal(seen.size, p.orients.length, p.name);
  });
  const topo = Engine.topologyFor('prism', 4, 4);
  assert.equal(topo.cells.length, 96 * 4);
  assert.equal(config('prism', 3).height, 6);
  assert.equal(config('prism', 3).size, 3);
  topo.cells.forEach((c) => assert.ok(topo.edges[c].length <= 5 && topo.corners[c].length <= 33));
  assert.ok(topo.cells.some((c) => topo.edges[c].length === 5 && topo.corners[c].length === 33));
  // 四个起点在六边形的四个角，各不相同
  assert.equal(new Set(topo.seatStarts.map((s) => s.join())).size, 4);
});

test('三棱柱：落子须保持三角形朝向，不能叠在自己正上方', () => {
  const state = Engine.createGame(config('prism'));
  const [sx, , sz] = state.players[0].starts[0];
  const mono = 0;
  const oi = state.set.pieces[mono].orients.findIndex((o) => ((o.cells[0][0] + o.cells[0][2]) & 1) === ((sx + sz) & 1));
  const o = state.set.pieces[mono].orients[oi].cells[0];
  const x = sx - o[0], z = sz - o[2];
  assert.equal(Engine.checkPlacement(state, 0, mono, oi, x + 1, 0, z), 'bounds');
  assert.equal(Engine.applyAction(state, { type: 'place', piece: mono, orient: oi, x, y: 0, z }), null);
  for (let k = 0; k < 3; k++) Engine.applyAction(state, { type: 'resign' });
  assert.equal(state.current, 0);
  // 双层柱叠在自己的单柱正上方：三角面相贴
  const col = state.set.pieces.findIndex((p) => p.name === '双层柱');
  const coi = state.set.pieces[col].orients.findIndex((o) => ((o.cells[0][0] + o.cells[0][2]) & 1) === ((sx + sz) & 1));
  const c0 = state.set.pieces[col].orients[coi].cells[0];
  assert.equal(Engine.dropY(state, col, coi, sx - c0[0], sz - c0[2]), 1);
  assert.equal(Engine.checkPlacement(state, 0, col, coi, sx - c0[0], 1, sz - c0[2]), 'edge');
});

test('旧存档（start 字段、无 mode）仍可读取', () => {
  const legacy = { size: 20, players: Engine.MODES.classic.seats.map((s) => ({ color: s.color, start: s.start })) };
  const state = Engine.createGame(legacy);
  assert.equal(state.mode, 'classic');
  assert.equal(Engine.checkPlacement(state, 0, 0, 0, 0, 0), null);
});

test('认输后跳过该玩家，其余玩家继续', () => {
  const state = Engine.createGame(config('classic'));
  assert.equal(Engine.applyAction(state, { type: 'resign' }), null);
  assert.equal(state.current, 1);
  assert.ok(state.players[0].done);
  playRandomly(state, seeded(5), 3);
  assert.notEqual(state.current, 0);
});

test('计分：剩余格子扣分，全部放完 +15，最后放单格再 +5', () => {
  assert.equal(Engine.scoreOf({ remainingSquares: 12, lastPiece: 4 }), -12);
  assert.equal(Engine.scoreOf({ remainingSquares: 0, lastPiece: 4 }), 15);
  assert.equal(Engine.scoreOf({ remainingSquares: 0, lastPiece: Pieces.MONOMINO }), 20);
});

test('排名并列时名次相同', () => {
  const state = Engine.createGame(config('classic'));
  assert.deepEqual(Engine.standings(state).map((r) => r.rank), [1, 1, 1, 1]);
});

test('三档电脑在两种棋盘上都只走合法棋步', () => {
  for (const mode of ['classic', 'trigon', 'cube', 'prism', 'gemblo']) {
    for (const level of ['easy', 'normal', 'hard']) {
      const state = Engine.createGame(config(mode));
      const rng = seeded(level.length + mode.length);
      let guard = 0;
      while (!state.over && guard++ < 24) {
        const move = AI.chooseMove(state, level, { rng });
        assert.ok(move, 'AI should find a move');
        assert.equal(Engine.applyAction(state, { type: 'place', ...move }), null);
      }
    }
  }
});

/* ---------------- 宝石阵 ---------------- */

function hexCanon(cells) {
  const tf = (c, rot, flip) => Pieces.GEOMETRY.hex.transformCell(c, rot, flip);
  let best = null;
  for (let f = 0; f < 2; f++) for (let r = 0; r < 6; r++) {
    const k = Pieces.GEOMETRY.hex.normalize(cells.map((c) => tf(c, r, f))).map((c) => c.join(',')).join(';');
    if (best === null || k < best) best = k;
  }
  return best;
}

test('宝石阵：每人 18 块共 72 格（单格 1、双格 1、三格 3、四格 5、五格 8），形状互不相同', () => {
  const set = Pieces.SETS.hex;
  assert.equal(set.count, 18);
  assert.equal(set.total, 72);
  const bySize = {};
  set.pieces.forEach((p) => { bySize[p.size] = (bySize[p.size] || 0) + 1; });
  assert.deepEqual(bySize, { 1: 1, 2: 1, 3: 3, 4: 5, 5: 8 });
  const keys = set.pieces.map((p) => hexCanon(p.orients[0].cells));
  assert.equal(new Set(keys).size, 18);
  // 按原版实物照片核对的四格和五格（与摆放方向无关）
  const has = (cells) => keys.includes(hexCanon(cells));
  const expected = {
    直四: [[0, 0], [0, 1], [0, 2], [0, 3]],
    拱形: [[0, 0], [1, 0], [1, 1], [0, 2]],
    波浪: [[0, 0], [1, 0], [1, 1], [2, 1]],
    菱形: [[0, 0], [1, 0], [0, 1], [1, 1]],
    三叉: [[1, 0], [1, 1], [2, 1], [0, 2]],
    直五: [[0, 0], [0, 1], [0, 2], [0, 3], [0, 4]],
    台阶: [[0, 0], [1, 0], [2, 0], [2, 1], [3, 1]],
    大拐: [[0, 0], [1, 0], [2, 0], [2, 1], [2, 2]],
    尖角: [[0, 0], [0, 1], [0, 2], [1, 0], [2, 0]],
    长浪: [[0, 0], [1, 0], [1, 1], [2, 1], [2, 2]],
    S形: [[0, 0], [1, 0], [1, 1], [1, 2], [2, 2]],
    风车: [[0, 0], [0, 1], [1, 1], [1, 2], [-1, 2]],
    长叉: [[0, 0], [0, 1], [0, 2], [1, 2], [-1, 3]]
  };
  for (const [name, cells] of Object.entries(expected)) assert.ok(has(cells), name);
  // 照片里没有的：手枪四格
  assert.ok(!has([[0, 0], [0, 1], [1, 1], [0, 2]]), '手枪');
  // 旋转 6 次、翻转 2 次都回到原样
  set.pieces.forEach((p, i) => {
    for (let f = 0; f < 2; f++) {
      assert.equal(set.orientFor(i, 6, f), set.orientFor(i, 0, f));
    }
  });
});

test('宝石阵：原版棋盘（6 方 505 格、4 方方形 295 格、3 方 241 格），起点在角上', () => {
  const t6 = Engine.topologyFor('gemblo', 6), t4 = Engine.topologyFor('gemblo', 4), t3 = Engine.topologyFor('gemblo', 3);
  assert.equal(t6.cells.length, 505);
  assert.equal(t4.cells.length, 295);
  assert.equal(t3.cells.length, 241);
  // 整块棋盘绕中心旋转 60° 不变
  const Q0 = 14, R0 = 18;
  const valid = (t, q, r) => Engine.inBounds(t, [q + Q0, r + R0]);
  t6.cells.forEach((i) => {
    const q = (i % t6.cols) - Q0, r = Math.floor(i / t6.cols) - R0;
    assert.ok(valid(t6, -r, q + r), 'rotational symmetry');
  });
  // 小区域都在整块棋盘里
  t4.cells.concat(t3.cells).forEach((i) => assert.ok(t6.valid[i]));
  // 每格 6 个贴边邻格、6 个尖对尖邻格（内部）
  const mid = 18 * t6.cols + 14;
  assert.equal(t6.edges[mid].length, 6);
  assert.equal(t6.corners[mid].length, 6);
  // 起点按顺序分配到角上
  const starts = (n) => config('gemblo', n).players.map((p) => p.starts[0].map((v, k) => v - (k ? R0 : Q0)));
  assert.deepEqual(starts(6), [[-7, -7], [7, -14], [14, -7], [7, 7], [-7, 14], [-14, 7]]);
  assert.deepEqual(starts(4), [[-9, -3], [9, -12], [9, 3], [-9, 12]]);
  assert.deepEqual(starts(3), [[-5, -5], [10, -5], [-5, 10]]);
  assert.equal(Engine.validCount('gemblo', 2), false);
  assert.equal(Engine.validCount('gemblo', 5), false);
  assert.ok([3, 4, 6].every((n) => Engine.validCount('gemblo', n)));
});

test('宝石阵：尖对尖相接，中间那条边被别人的同一块棋子挡住时不能接（规则书图 6、9、10）', () => {
  const state = Engine.createGame(config('gemblo', 3));
  const t = state.topo, Q0 = 14, R0 = 18;
  const at = (q, r) => (r + R0) * t.cols + q + Q0;
  const RED = 0, YELLOW = 1, GREEN = 2;
  // 红色直四竖放（A），顶格 (0,0)
  for (let r = 0; r < 4; r++) state.board[at(0, r)] = RED;
  state.players[RED].placed = 1;
  const mono = state.set.pieces.findIndex((p) => p.size === 1);
  const anchorsOf = () => {
    const forb = Engine.forbiddenMask(state.board, t, RED);
    return Engine.anchorMask(state.board, t, RED, state.players[RED], forb).mark;
  };
  // 图 6：位置 1–7 都可以
  const spots = { 1: [-2, 1], 2: [-1, -1], 3: [1, -2], 4: [2, -1], 5: [2, 0], 6: [2, 1], 7: [2, 2] };
  let mark = anchorsOf();
  Object.entries(spots).forEach(([n, [q, r]]) => assert.equal(mark[at(q, r)], 1, '位置 ' + n));
  assert.equal(Array.from(mark).filter(Boolean).length, 12);
  assert.equal(Engine.checkPlacement(state, RED, mono, 0, 2 + Q0, -1 + R0), null);
  // 和自己贴边不行
  assert.equal(Engine.checkPlacement(state, RED, mono, 0, 1 + Q0, 0 + R0), 'edge');
  // 图 9：黄色同一块棋子占住夹着那条边的两格 -> 位置 4 被挡住
  state.board[at(1, -1)] = YELLOW;
  state.board[at(1, 0)] = YELLOW;
  state.board[at(2, -2)] = YELLOW;
  mark = anchorsOf();
  assert.equal(mark[at(2, -1)], 0);
  assert.equal(Engine.checkPlacement(state, RED, mono, 0, 2 + Q0, -1 + R0), 'apex');
  // 图 10：那条边落在黄、绿两块棋子的交界上 -> 可以
  state.board[at(1, 0)] = GREEN;
  mark = anchorsOf();
  assert.equal(mark[at(2, -1)], 1);
  assert.equal(Engine.checkPlacement(state, RED, mono, 0, 2 + Q0, -1 + R0), null);
});

test('宝石阵：只数剩下的格子，没有奖励分', () => {
  const state = Engine.createGame(config('gemblo', 3));
  const pl = state.players[0];
  pl.remainingSquares = 0;
  pl.lastPiece = 0;
  assert.equal(Engine.scoreOf(pl), 0);
  pl.remainingSquares = 7;
  assert.equal(Engine.scoreOf(pl), -7);
  const classic = Engine.createGame(config('classic', 4)).players[0];
  classic.remainingSquares = 0;
  classic.lastPiece = 0;
  assert.equal(Engine.scoreOf(classic), 20);
});

/* ================= 机关阵：定时炸弹（方格、三角块、宝石阵） ================= */

const BOMB = Engine.WORD.BOMB, PAINT = Engine.WORD.PAINT, STAR = Engine.WORD.STAR, SHIELD = Engine.WORD.SHIELD;
const at = (x, y) => y * 20 + x;
// layout：方格蓝方那一片的炸弹 [[x, y], ...]（其余三片自动转 90°）；不给就用每局随机的摆法
function bombGame(layout, seed) {
  const cfg = Engine.buildConfig('infect', [0, 1, 2, 3].map((i) => ({ seat: i })), seed ? { seed } : undefined);
  if (layout) cfg.layout = layout;
  return { cfg, st: Engine.createGame(cfg) };
}
// 测试用：直接把玩家 p 的第 piece 号棋子摆到 cells（跳过合法性检查，算作已经下出去），返回它在 state.pieces 里的下标
function putPiece(st, p, piece, cells) {
  const k = st.pieces.length, idx = cells.map(([x, y]) => at(x, y));
  st.pieces.push({ owner: p, player: p, piece, size: idx.length, cells: idx });
  idx.forEach((i) => { st.board[i] = p; st.pieceAt[i] = k; });
  if (piece >= 0) { st.players[p].remaining[piece] = false; st.players[p].remainingSquares -= idx.length; }
  return k;
}
// 测试用：在 (x, y) 摆一个机关（默认炸弹；owner = -1、fuse = 0 是没点着的）
function putBomb(st, x, y, owner = -1, fuse = 0, kind = BOMB) {
  const i = at(x, y);
  st.board[i] = Engine.BLOCKED; st.wordKind[i] = kind; st.wordOwner[i] = owner; st.fuse[i] = fuse;
  return i;
}
function clearBombs(st) {
  for (let i = 0; i < st.wordKind.length; i++) if (st.wordKind[i]) { st.board[i] = Engine.EMPTY; st.wordKind[i] = 0; st.wordOwner[i] = -1; st.fuse[i] = 0; }
}
const bombCells = (st) => [...st.wordKind.keys()].filter((i) => st.wordKind[i] === BOMB);
const gadgetCellsOf = (st) => [...st.wordKind.keys()].filter((i) => st.wordKind[i] > 0);
const snap = (st) => JSON.stringify([[...st.board], [...st.wordKind], [...st.wordOwner], [...st.fuse], [...st.pieceAt], st.pieces.map((q) => [q.owner, !!q.shield]), st.players.map((pl) => pl.starPts || 0)]);
// 找一步合法棋：cells 满足 pred
function findMove(st, p, pred) {
  return Engine.legalMoves(st, p).find((m) => pred(Engine.placementIndices(st, m.piece, m.orient, m.x, m.y), m));
}
function play(st, m) {
  assert.ok(m, '应当有这样的合法棋步');
  assert.equal(Engine.applyAction(st, Object.assign({ type: 'place' }, m)), null);
}

test('机关阵：三种棋盘都用定时机关（💣🎨⭐🛡️ 四种都有）；方格开局 20 个绕中心转 90° 对称、离起始角远一点，补充库存和开局一样多', () => {
  assert.equal(Engine.MODES.infect.name, '机关阵');
  ['infect', 'infect3', 'infect6'].forEach((m) => {
    assert.equal(Engine.MODES[m].blocks, 'bombs');
    assert.equal(Engine.MODES[m].family, 'infect');
  });
  assert.equal(Engine.MODES.hexwords, undefined, '推字已经去掉');
  for (const seed of [undefined, 3, 99]) {
    const { st } = bombGame(null, seed);
    const cells = gadgetCellsOf(st);
    assert.equal(cells.length, 20);
    assert.equal(st.bombsLeft, 20);
    const count = {};
    cells.forEach((i) => { count[st.wordKind[i]] = (count[st.wordKind[i]] || 0) + 1; });
    assert.deepEqual(count, { [BOMB]: 8, [PAINT]: 4, [STAR]: 4, [SHIELD]: 4 });
    cells.forEach((i) => {
      const x = i % 20, y = (i - x) / 20;
      assert.equal(st.wordKind[at(19 - y, x)], st.wordKind[i], '转 90° 对称');
      assert.equal(st.board[i], Engine.BLOCKED);
      assert.equal(st.fuse[i], 0, '开局都没点着');
      const d = Math.min(x + y, 19 - x + y, 19 - x + 19 - y, x + 19 - y);
      assert.ok(d >= 6, '离起始角远一点');
    });
  }
  assert.notDeepEqual(gadgetCellsOf(bombGame(null, 3).st), gadgetCellsOf(bombGame(null, 99).st), '有种子时每局随机');
  // 三角块、宝石阵：四种机关也都有
  for (const [mode, n] of [['infect3', 3], ['infect6', 4], ['infect6', 6]]) {
    const st = Engine.createGame(Engine.buildConfig(mode, Engine.MODES[mode].seats.slice(0, n).map((s, i) => ({ seat: i })), { seed: 9 }));
    const kinds = new Set(gadgetCellsOf(st).map((i) => st.wordKind[i]));
    assert.deepEqual([...kinds].sort(), [BOMB, PAINT, STAR, SHIELD].sort(), mode + ' ' + n + ' 人');
  }
  assert.equal(Engine.fuseOf(bombGame([]).st), 4, '引信 = 人数');
});

test('机关阵：边贴炸弹就点着（归你），之后每过一手引信减 1，一轮后在你下一手结束时爆炸；圈里别人的棋子整块回到原主人手上，自己的不炸，并补一颗新炸弹', () => {
  const { st } = bombGame([[1, 1]]);
  const B = at(1, 1);
  assert.deepEqual(bombCells(st).length, 4);
  const yellow = putPiece(st, 1, 1, [[2, 2], [3, 2]]);           // 黄方的二连在爆炸范围里（角贴炸弹）
  const ySquares = st.players[1].remainingSquares;
  // 蓝方用小角盖住起点，两格同时边贴炸弹：不推，只点着
  play(st, findMove(st, 0, (c, m) => m.piece === 3 && [0, 1, 20].every((x) => c.includes(x))));
  assert.equal(st.wordOwner[B], 0);
  assert.equal(st.fuse[B], 4);
  assert.deepEqual(st.lastMove.lit, [B]);
  assert.ok(st.events.some((e) => e.type === 'light' && e.player === 0 && e.cells.includes(B)));
  // 黄、红、绿各下一手（单格下在自己的起始角，不碰炸弹）：引信 3、2、1
  for (const p of [1, 2, 3]) {
    play(st, findMove(st, p, (c, m) => m.piece === 0));
    assert.equal(st.fuse[B], 4 - p);
  }
  // 蓝方下一手结束时爆炸（蓝方能下的角都贴着这颗炸弹：再碰自己的炸弹不会重新点，前面是自己的棋子也推不动）
  play(st, findMove(st, 0, () => true));
  assert.equal(st.lastMove.pushes, undefined);
  assert.equal(st.wordKind[B], 0);
  assert.equal(st.board[B], Engine.EMPTY);
  const ev = st.events.filter((e) => e.type === 'bomb').pop();
  assert.equal(ev.player, 0);
  assert.equal(ev.booms.length, 1);
  assert.equal(ev.booms[0].owner, 0);
  assert.deepEqual(ev.changes.map((c) => [c.piece, c.from, c.cause]), [[yellow, 1, 'bomb']]);
  assert.equal(st.board[at(2, 2)], Engine.EMPTY);
  assert.equal(st.pieceAt[at(3, 2)], -1);
  assert.equal(st.pieces[yellow].owner, -1);
  assert.equal(st.players[1].remaining[1], true, '炸掉的二连回到黄方手上');
  assert.equal(st.players[1].remainingSquares, ySquares - 1 + 2, '下过单格，又拿回二连');
  [0, 1, 20].forEach((i) => assert.equal(st.board[i], 0, '炸弹主人自己的棋子不炸'));
  assert.equal(ev.booms[0].spawns.length, 1, '补一颗');
  assert.equal(st.bombsLeft, 3);
  assert.equal(bombCells(st).length, 4);
  const s = ev.booms[0].spawns[0];
  assert.equal(st.fuse[s], 0, '补的炸弹没点着');
  st.topo.edges[s].concat(st.topo.corners[s]).forEach((x) => assert.equal(st.board[x], Engine.EMPTY, '补的炸弹四周一圈是空的'));
});

test('机关阵：只被一格贴着的炸弹沿直线滑到撞上东西为止，撞上别的炸弹就把它弹出去；推动的炸弹也归你、点着；两格贴着不推；试放不改局面', () => {
  const { st } = bombGame([]);
  clearBombs(st);
  putPiece(st, 2, -1, [[10, 5]]);                                 // 红方的棋子挡在右边
  const A = putBomb(st, 5, 5);
  const before = JSON.stringify([[...st.board], [...st.wordKind], [...st.wordOwner], [...st.fuse], [...st.pieceAt], st.pieces.length]);
  let seen = null;
  const pv = Engine.previewSpread(st, 0, [at(4, 5)], (s, pushes, r) => { seen = { kind: s.wordKind[at(9, 5)], owner: s.wordOwner[at(9, 5)], fuse: s.fuse[at(9, 5)], lit: r.lit }; });
  assert.deepEqual(pv.pushes.map((q) => [q.from, q.to]), [[A, at(9, 5)]]);
  assert.deepEqual(seen, { kind: BOMB, owner: 0, fuse: 4, lit: [at(9, 5)] });
  assert.deepEqual(pv.lit, [at(9, 5)]);
  assert.equal(pv.length, 0, '没有爆炸');
  assert.equal(JSON.stringify([[...st.board], [...st.wordKind], [...st.wordOwner], [...st.fuse], [...st.pieceAt], st.pieces.length]), before, '试放会还原');
  // 弹弹：A 滑到 B 旁边停下，B 接着滑到棋盘边
  const B = putBomb(st, 7, 5);
  st.board[at(10, 5)] = Engine.EMPTY; st.pieceAt[at(10, 5)] = -1;
  const pv2 = Engine.previewSpread(st, 0, [at(4, 5)]);
  assert.deepEqual(pv2.pushes.map((q) => [q.from, q.to]), [[A, at(6, 5)], [B, at(19, 5)]]);
  assert.deepEqual(pv2.lit.slice().sort((a, b) => a - b), [at(6, 5), at(19, 5)]);
  // 两格同时贴着：不推，原地点着
  st.board[B] = Engine.EMPTY; st.wordKind[B] = 0;
  const pv3 = Engine.previewSpread(st, 0, [at(4, 5), at(5, 4), at(4, 4)]);
  assert.equal(pv3.pushes.length, 0);
  assert.deepEqual(pv3.lit, [A]);
});

test('机关阵：碰到别人点着的炸弹就抢过来，引信接着走；炸弹圈里的别的炸弹连环爆炸，算同一个主人', () => {
  const { st } = bombGame([]);
  clearBombs(st);
  st.bombsLeft = 0;
  const A = putBomb(st, 5, 5, 2, 3);                              // 红方点着的，还剩 3 手
  const pv = Engine.previewSpread(st, 0, [at(4, 5), at(5, 4), at(4, 4)], (s) => {
    assert.equal(s.wordOwner[A], 0, '归蓝方');
    assert.equal(s.fuse[A], 2, '引信接着走（这一手也算）');
  });
  assert.deepEqual(pv.lit, [A]);
  // 连环：A 引信 1，圈里的 B 没点着；A 一炸 B 也炸，范围合起来，都算红方的
  st.fuse[A] = 1;
  const B = putBomb(st, 6, 6);
  const blue = putPiece(st, 0, -1, [[7, 7]]);                    // 只在 B 的范围里
  const red = putPiece(st, 2, -1, [[7, 5]]);                     // 炸弹主人自己的棋子不炸
  const pv2 = Engine.previewSpread(st, 1, [at(15, 15)]);         // 黄方在远处下一手，时间走一手
  assert.equal(pv2.booms.length, 1);
  assert.deepEqual(pv2.booms[0].cells.slice().sort((a, b) => a - b), [A, B]);
  assert.equal(pv2.booms[0].owner, 2);
  assert.deepEqual(pv2.map((c) => c.piece), [blue]);
  assert.equal(st.pieces[red].owner, 2);
});

test('机关阵：棋子全被炸光的玩家从起点（或离起点最近的空格）重新开始，不会直接出局', () => {
  const { st } = bombGame([]);
  clearBombs(st);
  const blue = st.players[0];
  putPiece(st, 1, -1, [[0, 0]]);                                 // 起点被别人占了
  blue.placed = 3; blue.wiped = true;
  const moves = Engine.legalMoves(st, 0);
  assert.ok(moves.length > 0);
  moves.forEach((m) => {
    const cells = Engine.placementIndices(st, m.piece, m.orient, m.x, m.y);
    assert.ok(cells.some((c) => c === 1 || c === 20), '盖住离起点最近的空格');
  });
});

test('机关阵：真实对局（方格、三角块、宝石阵）会点着、生效、把棋子炸回手上、染色；结束时没有点着的机关；重放一致；按格子数加星星分排名', () => {
  for (const [mode, ns] of [['infect', [2, 4]], ['infect3', [3]], ['infect6', [3, 4]]]) {
    let lit = 0, booms = 0, back = 0, painted = 0, kinds = new Set();
    for (const n of ns) {
      const cfg = Engine.buildConfig(mode, Engine.MODES[mode].seats.slice(0, n).map((s, i) => ({ seat: i })), { seed: 21 + n });
      const st = Engine.createGame(cfg);
      const start = gadgetCellsOf(st).length;
      assert.ok(start >= 12, mode + ' 开局有机关');
      st.players.forEach((pl) => (pl.startIdx || []).forEach((s0) => gadgetCellsOf(st).forEach((c) => assert.ok(c !== s0 && !st.topo.edges[s0].includes(c), '机关不贴着起点'))));
      let seed = n * 7 + 1;
      const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
      let guard = 0;
      while (!st.over && guard++ < 600) {
        const m = AI.chooseMove(st, 'normal', { rng: rnd });
        assert.equal(Engine.applyAction(st, m ? Object.assign({ type: 'place' }, m) : { type: 'resign' }), null);
      }
      assert.ok(st.over);
      lit += st.events.filter((e) => e.type === 'light').length;
      const bs = st.events.filter((e) => e.type === 'bomb');
      booms += bs.length;
      back += bs.reduce((a, e) => a + e.changes.filter((c) => c.cause === 'bomb').length, 0);
      painted += bs.reduce((a, e) => a + e.changes.filter((c) => c.cause === 'paint').length, 0);
      bs.forEach((e) => e.booms.forEach((b) => b.kinds.forEach((k) => kinds.add(k))));
      assert.ok(gadgetCellsOf(st).every((c) => st.fuse[c] === 0), '结束时没有点着的机关');
      const again = Engine.replay(cfg, st.actions);
      assert.deepEqual([...again.board], [...st.board]);
      assert.deepEqual([...again.wordKind], [...st.wordKind]);
      assert.deepEqual(again.pieces.map((q) => q.owner), st.pieces.map((q) => q.owner));
      const rows = Engine.standings(st);
      rows.forEach((r) => assert.equal(r.score, r.territory + r.stars));
      rows.forEach((r) => assert.equal(r.stars, st.players[r.index].starPts || 0));
      for (let i = 1; i < rows.length; i++) assert.ok(rows[i - 1].score >= rows[i].score);
    }
    assert.ok(lit > 5 && booms > 3 && back > 0 && painted > 0, mode + `：会点着（${lit}）、生效（${booms}）、炸回手上（${back}）、染色（${painted}）`);
    assert.equal(kinds.size, 4, mode + ' 四种机关都生效过');
  }
});

test('机关阵：🎨 颜料把圈里对手的棋子整块染成主人的颜色（不回手）；⭐ 星星给主人 +5 分并计入排名；试放不改局面', () => {
  const { st } = bombGame([]);
  clearBombs(st);
  st.bombsLeft = 0;
  putBomb(st, 5, 5, 0, 1, PAINT);                                // 蓝方点着的颜料，下一手结束时生效
  const yellow = putPiece(st, 1, -1, [[6, 6], [7, 6]]);           // 只有一格在圈里，也整块染
  const ySq = st.players[1].remainingSquares;
  const before = snap(st);
  let mid = null;
  const pv = Engine.previewSpread(st, 0, [at(0, 0)], (s) => { mid = { owner: s.pieces[yellow].owner, b: s.board[at(7, 6)] }; });
  assert.deepEqual(mid, { owner: 0, b: 0 });
  assert.deepEqual(pv.map((c) => [c.piece, c.from, c.to, c.cause]), [[yellow, 1, 0, 'paint']]);
  assert.equal(snap(st), before, '试放会还原');
  play(st, findMove(st, 0, (c, m) => m.piece === 0));
  const ev = st.events.filter((e) => e.type === 'bomb').pop();
  assert.equal(ev.booms[0].kind, PAINT);
  assert.equal(st.pieces[yellow].owner, 0);
  assert.equal(st.pieces[yellow].player, 1, '原主人不变（以后被炸还回黄方手上）');
  assert.equal(st.board[at(6, 6)], 0);
  assert.equal(st.board[at(7, 6)], 0);
  assert.equal(st.players[1].remainingSquares, ySq, '染色不回手');
  assert.equal(Engine.territory(st, 0), 3);
  assert.equal(Engine.territory(st, 1), 0);
  // ⭐：红方点着的星星，黄方下一手结束时生效
  putBomb(st, 12, 12, 2, 1, STAR);
  play(st, findMove(st, 1, (c, m) => m.piece === 0));
  const ev2 = st.events.filter((e) => e.type === 'bomb').pop();
  assert.equal(ev2.booms[0].stars, Engine.STAR_POINTS);
  assert.equal(st.players[2].starPts, 5);
  assert.equal(Engine.infectScore(st, 2), Engine.territory(st, 2) + 5);
  const row = Engine.standings(st).find((r) => r.index === 2);
  assert.equal(row.stars, 5);
  assert.equal(row.score, row.territory + 5);
  assert.equal(st.wordKind[at(12, 12)], 0);
});

test('机关阵：🛡️ 护盾给主人圈里自己的棋子挂上护盾，之后别人的炸弹炸不掉、颜料染不走', () => {
  const { st } = bombGame([]);
  clearBombs(st);
  st.bombsLeft = 0;
  const red = putPiece(st, 2, -1, [[3, 14]]);
  const blue = putPiece(st, 0, -1, [[2, 13]]);                    // 别人的棋子：护盾不管
  putBomb(st, 3, 13, 2, 1, SHIELD);
  play(st, findMove(st, 0, (c, m) => m.piece === 0));
  const ev = st.events.filter((e) => e.type === 'bomb').pop();
  assert.deepEqual(ev.booms[0].shields, [red]);
  assert.equal(st.pieces[red].shield, true);
  assert.ok(!st.pieces[blue].shield);
  assert.deepEqual(ev.changes, [], '护盾不伤人');
  // 蓝方的炸弹、黄方的颜料都罩着红方这格：都动不了它
  putBomb(st, 4, 15, 0, 1);
  putBomb(st, 2, 15, 1, 1, PAINT);
  const threats = Engine.bombThreats(st);
  threats.forEach((t) => assert.ok(!t.victims[2], '威胁里不算有护盾的棋子'));
  const pv = Engine.previewSpread(st, 1, [at(19, 0)]);
  assert.equal(pv.booms.length, 2);
  assert.ok(!pv.some((c) => c.piece === red), '有护盾的棋子不被炸、不被染');
});

test('机关阵：炸弹圈里的颜料、星星跟着一起生效，都算炸弹主人的', () => {
  const { st } = bombGame([]);
  clearBombs(st);
  st.bombsLeft = 0;
  putBomb(st, 8, 8, 1, 1);                                       // 黄方的炸弹，下一手结束时爆炸
  putBomb(st, 9, 9, -1, 0, PAINT);                               // 没点着，在炸弹圈里
  putBomb(st, 7, 7, -1, 0, STAR);
  const foe = putPiece(st, 2, -1, [[10, 10]]);                    // 只在颜料圈里
  let stars = null;
  const pv = Engine.previewSpread(st, 0, [at(0, 0)], (s) => { stars = s.players[1].starPts; });
  assert.equal(pv.booms.length, 1);
  assert.deepEqual(pv.booms[0].kinds.slice().sort(), [BOMB, PAINT, STAR].sort());
  assert.equal(pv.booms[0].owner, 1);
  assert.deepEqual(pv.map((c) => [c.piece, c.to, c.cause]), [[foe, 1, 'paint']]);
  assert.equal(stars, 5);
});

/* ================= 空岛床战：下层是棋子铺成的路，上层是从床发射的东西和放在方块上的东西 ================= */

const I = Engine.ITEM, SKY = Engine.SKY, LAND = Engine.LAND;
function skyGame(n, seed) {
  const cfg = Engine.buildConfig('siege', Engine.MODES.siege.seats.slice(0, n).map((s, i) => ({ seat: i })), { seed: seed || 5 });
  return { cfg, st: Engine.createGame(cfg) };
}
const sq = (st, x, y) => y * st.topo.cols + x;
// 测试用：在 (x, y) 摆一格 p 的方块；opt.turret 放炮塔，opt.obs 换成黑曜石
function blk(st, p, x, y, opt) {
  const i = sq(st, x, y);
  st.board[i] = p;
  st.sky.item[i] = opt && opt.turret ? I.TURRET : 0;
  st.sky.ammo[i] = opt && opt.turret ? SKY.TURRET_AMMO : 0;
  st.sky.obs[i] = (opt && opt.obs) || 0;
  return i;
}
// 测试用：在 (x, y) 放一颗 p 的 TNT
function tntAt(st, p, x, y, fuse) {
  const i = sq(st, x, y);
  if (st.board[i] === Engine.EMPTY) st.board[i] = Engine.BLOCKED;
  st.sky.fuse[i] = fuse || SKY.FUSE;
  st.sky.owner[i] = p;
  return i;
}
// 让 p 下一步满足 pred 的合法棋（extra：带上的东西）
function skyMove(st, p, pred, extra) {
  assert.equal(st.current, p);
  const m = findMove(st, p, pred);
  assert.ok(m, '应当有这样的合法棋步');
  assert.equal(Engine.applyAction(st, Object.assign({ type: 'place' }, m, extra || {})), null);
  return m;
}
// 测试用：TNT 只能从自己的炮塔发射。老的几何测试从床的一格 (at) 发射：把那一格当成一座炮塔（仍然算床），别的炮塔拿掉
function gun(st, p, at, quiet) {
  for (let i = 0; i < st.board.length; i++) if (st.board[i] === p && st.sky.item[i] === I.TURRET) { st.sky.item[i] = 0; st.sky.ammo[i] = 0; }
  st.board[at] = p; st.sky.item[at] = I.TURRET; st.sky.ammo[at] = SKY.TURRET_AMMO;
  if (quiet) st.sky.cool[at] = 120;                                // 一直在装填：不开炮，免得打乱老测试的布局
  return at;
}
// 测试用：拿掉开局床边的两圈方块和炮塔，只留空的基地岛（老的几何测试用）
function bare(st) {
  for (let i = 0; i < st.board.length; i++) {
    if (st.sky.home[i] >= 0 && st.board[i] === st.sky.home[i]) {
      st.board[i] = Engine.EMPTY; st.sky.item[i] = 0; st.sky.ammo[i] = 0; st.sky.obs[i] = 0;
    }
  }
  return st;
}
const xyOf = (st, c) => [c % st.topo.cols, Math.floor(c / st.topo.cols)];
const inBox = (st, x0, y0, x1, y1) => (cells) => cells.every((c) => { const [x, y] = xyOf(st, c); return x >= x0 && x <= x1 && y >= y0 && y <= y1; });
const avoid = (st, x0, y0, x1, y1) => (cells) => !cells.some((c) => { const [x, y] = xyOf(st, c); return x >= x0 && x <= x1 && y >= y0 && y <= y1; });
const both = (a, b) => (cells, m) => a(cells, m) && b(cells, m);
const startEvents = (st, type) => (st.lastMove.sky || []).filter((e) => e.phase === 'start' && e.type === type);
const placeEvents = (st, type) => (st.lastMove.sky || []).filter((e) => e.phase === 'place' && e.type === type);
// 2 人图：蓝方基地岛在左（x 1..8、y 4..11，床在 (4,7)(4,8)），黄方在右（x 31..38，床在 (35,7)(35,8)）
const HOME0 = (st) => inBox(st, 0, 3, 9, 12);
const HOME1 = (st) => inBox(st, 30, 3, 39, 12);
const RIGHT = 1, UP = 0;

test('空岛床战：大地图（2 人 40×40 左右对称、4 人 48×48 转 90° 对称）；床占两格、2❤️，相邻两家的床在同一行 / 列；开局 3🪙，先手已收第一回合的钱', () => {
  assert.equal(Engine.MODES.siege.name, '空岛床战');
  for (const n of [2, 4]) {
    const { st } = skyGame(n);
    const size = n === 2 ? 40 : 48;
    assert.equal(st.topo.cols, size);
    assert.equal(st.topo.rows, size);
    assert.equal(st.sky.rounds, SKY.ROUNDS[n]);
    assert.equal(st.sky.round, 1);
    const land = st.sky.land;
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      if (n === 2) assert.equal(land[y * size + x], land[y * size + (size - 1 - x)], '左右对称');
      else assert.equal(land[y * size + x], land[x * size + (size - 1 - y)], '转 90° 对称');
    }
    const count = (v) => [...land].filter((x) => x === v).length;
    assert.ok(count(LAND.DIA) >= 8, '有不少 💎 格');
    assert.ok(count(LAND.EM) >= 4, '有 💚 格');
    assert.ok(count(LAND.VOID) > size * size / 2, '大半是虚空');
    st.players.forEach((pl, p) => {
      assert.equal(pl.bed, true);
      assert.equal(pl.bedHp, SKY.BED_HP);
      assert.equal(pl.bedCells.length, 2);
      pl.bedCells.forEach((b) => { assert.equal(st.board[b], Engine.BLOCKED); assert.ok(pl.homeCells.includes(b)); });
      pl.homeCells.forEach((h) => assert.equal(st.sky.home[h], p));
      assert.equal(pl.coins, SKY.COIN_START + (p === 0 ? SKY.INCOME_BED : 0));
      assert.equal(pl.dia, 0);
      assert.equal(pl.em, 0);
      assert.equal(pl.out, 0);
    });
    const rowOf = (c) => xyOf(st, c)[1], colOf = (c) => xyOf(st, c)[0];
    const b0 = st.players[0].bedCells, b1 = st.players[1].bedCells;
    assert.ok(b0.some((a) => b1.some((b) => rowOf(a) === rowOf(b))), '蓝、黄的床在同一行上，TNT 可以一路滑过去');
    if (n === 2) assert.deepEqual(b0.map((c) => xyOf(st, c)), [[4, 7], [4, 8]]);
    else assert.ok(b0.some((a) => st.players[3].bedCells.some((b) => colOf(a) === colOf(b))), '蓝、绿的床在同一列上');
    // 每家基地附近（离床 ≤ 10 格）都有一格 💎 和一格 💚，开局几步就够得着
    st.players.forEach((pl) => {
      const near = (v) => [...land].some((x, i) => x === v && pl.bedCells.some((b) => { const [x0, y0] = xyOf(st, b), [x1, y1] = xyOf(st, i); return Math.max(Math.abs(x0 - x1), Math.abs(y0 - y1)) <= 10; }));
      assert.ok(near(LAND.DIA), n + ' 人局：基地附近有 💎');
      assert.ok(near(LAND.EM) || n === 2, n + ' 人局：基地附近有 💚');
    });
  }
});

test('空岛床战：床自带两圈方块和一座炮塔（都在自己的基地岛上）；TNT 等能从基地岛上自己的任意方块发射；黑曜石只能放在自己的基地岛上', () => {
  for (const n of [2, 4]) {
    const { st } = skyGame(n);
    st.players.forEach((pl, p) => {
      const mine = [];
      for (let i = 0; i < st.board.length; i++) if (st.board[i] === p) mine.push(i);
      assert.ok(mine.length >= 20, n + ' 人局：开局有两圈方块（' + mine.length + '）');
      mine.forEach((i) => assert.equal(st.sky.home[i], p, '都在自己的基地岛上'));
      const near = (i) => pl.bedCells.some((b) => { const [x0, y0] = xyOf(st, b), [x1, y1] = xyOf(st, i); return Math.max(Math.abs(x0 - x1), Math.abs(y0 - y1)) <= SKY.BED_RINGS; });
      mine.forEach((i) => assert.ok(near(i) || st.sky.item[i] === I.TURRET, '在床边两圈以内（炮塔除外）'));
      const turrets = mine.filter((i) => st.sky.item[i] === I.TURRET);
      assert.equal(turrets.length, 1, '一座炮塔');
      assert.equal(st.sky.ammo[turrets[0]], SKY.TURRET_AMMO);
    });
    assert.ok(Engine.legalMoves(st, 0).length > 0, '开局有棋可下');
  }
  const { st } = skyGame(2);
  const blue = st.players[0];
  blue.dia = 9;
  const m = findMove(st, 0, HOME0(st));
  const idxs = Engine.placementIndices(st, m.piece, m.orient, m.x, m.y);
  const ring = sq(st, 2, 7);                                        // 床左边的开局方块
  assert.equal(st.board[ring], 0);
  assert.ok(Engine.skyOrigin(st, 0, ring), '开局方块能当发射点');
  assert.ok(!Engine.skyOrigin(st, 0, sq(st, 35, 9)), '别人的岛不行');
  assert.equal(Engine.skyItemCheck(st, 0, { k: I.FIRE, at: ring, dir: UP }, idxs), null);
  assert.equal(Engine.skyItemCheck(st, 0, { k: I.TNT, at: ring, dir: UP }, idxs), 'item', 'TNT 只能从炮塔发射');
  assert.ok(Engine.skyOrigins(st, 0).includes(ring));
  assert.deepEqual(Engine.skyOrigins(st, 0, I.TNT), [sq(st, 6, 8)], 'TNT 的发射点是开局的炮塔');
  assert.equal(Engine.skyItemCheck(st, 0, { k: I.TNT, at: sq(st, 6, 8), dir: 5 }, idxs), null, '炮塔能斜着打');
  const f = Engine.skyFlight(st, 0, I.PAINT, ring, UP);
  assert.ok(f && f.path[0] === sq(st, 2, 6), '从这块方块往上出发');
  // 黑曜石：自己岛上的方块可以，岛外自己的方块不行
  assert.equal(Engine.skyItemCheck(st, 0, { k: I.OBSIDIAN, at: ring }, idxs), null);
  const away = blk(st, 0, 12, 7);
  assert.equal(Engine.skyItemCheck(st, 0, { k: I.OBSIDIAN, at: away }, idxs), 'obsIsland');
  assert.equal(Engine.skyItemCheck(st, 0, { k: I.TURRET, at: away }, idxs), 'turretMax', '每家最多一座炮塔');
  const t0 = sq(st, 6, 8);
  assert.equal(st.sky.item[t0], I.TURRET);
  st.sky.item[t0] = 0; st.sky.ammo[t0] = 0;
  assert.equal(Engine.skyItemCheck(st, 0, { k: I.TURRET, at: away }, idxs), null, '开局的炮塔没了就能再买，放哪块自己的方块都行');
  // 床没了：开局方块也不能发射
  blue.bed = false;
  assert.ok(!Engine.skyOrigin(st, 0, ring));
  assert.deepEqual(Engine.skyOrigins(st, 0), []);
});

test('空岛床战：棋子的规则不变——不能和自己的方块边贴边，要角贴自己的方块；床在时也可以放在自己的基地岛上；床没了就不行', () => {
  const { st } = skyGame(2); bare(st);
  const blue = st.players[0];
  const moves = Engine.legalMoves(st, 0);
  assert.ok(moves.length > 0);
  moves.forEach((m) => assert.ok(Engine.placementIndices(st, m.piece, m.orient, m.x, m.y).some((c) => blue.homeCells.includes(c)), '开局只能下在自己的基地岛'));
  assert.equal(Engine.checkPlacement(st, 0, 0, 0, 20, 20), 'skyCorner');
  assert.equal(Engine.checkPlacement(st, 0, 0, 0, 4, 7), 'occupied', '床占着格子');
  assert.equal(Engine.checkPlacement(st, 0, 0, 0, 2, 5), null, '基地岛上随便放');
  blk(st, 0, 10, 7);                                                // 虚空里的一格蓝方块
  blk(st, 1, 12, 8);                                                // 旁边一格黄方块
  assert.equal(Engine.checkPlacement(st, 0, 0, 0, 11, 7), 'edge', '和自己的方块边贴边不行');
  assert.equal(Engine.checkPlacement(st, 0, 0, 0, 11, 8), null, '角贴自己的方块可以，边贴别人的方块没关系');
  assert.equal(Engine.checkPlacement(st, 0, 0, 0, 12, 9), 'skyCorner', '只角贴别人的方块不行');
  blue.bed = false;
  assert.equal(Engine.checkPlacement(st, 0, 0, 0, 2, 5), 'corner', '床没了就不能从基地岛起步');
  assert.equal(Engine.checkPlacement(st, 0, 0, 0, 11, 8), null);
});

test('空岛床战：下过的棋子床在时过 3 个自己的回合回到手上；每回合 +2🪙（没床 +1），盖住的 💎 / 💚 格每格 +1；🪙 上限 20、宝石上限 12', () => {
  const { st } = skyGame(2); bare(st);
  const blue = st.players[0], yellow = st.players[1];
  const home0 = HOME0(st), home1 = HOME1(st);
  const m = skyMove(st, 0, home0);
  assert.equal(blue.remaining[m.piece], false);
  assert.equal(blue.cooldown[m.piece], SKY.COOLDOWN);
  const back = [];
  for (let r = 0; r < 3; r++) {
    skyMove(st, 1, home1);
    back.push(blue.remaining[m.piece]);
    if (r < 2) skyMove(st, 0, (c, mm) => mm.piece !== m.piece && home0(c));
  }
  assert.deepEqual(back, [false, false, true], '第 3 个回合开始时回到手上');
  // 收入
  assert.deepEqual(Engine.skyIncome(st, 1), { c: SKY.INCOME_BED, d: 0, e: 0 });
  const dias = [], ems = [];
  st.sky.land.forEach((v, i) => { if (v === LAND.DIA) dias.push(i); else if (v === LAND.EM) ems.push(i); });
  const outCore = (i) => st.board[i] === Engine.EMPTY && st.sky.core.indexOf(i) < 0;   // 💠 核心区外，免得多收核心的钱
  const [dx, dy] = xyOf(st, dias.find(outCore));
  const [ex, ey] = xyOf(st, ems.find(outCore));
  blk(st, 1, dx, dy);
  blk(st, 1, ex, ey);
  assert.deepEqual(Engine.skyIncome(st, 1), { c: SKY.INCOME_BED, d: 1, e: 1 });
  yellow.bed = false;
  assert.deepEqual(Engine.skyIncome(st, 1), { c: SKY.INCOME_NOBED, d: 1, e: 1 });
  yellow.bed = true;
  yellow.coins = 19; yellow.dia = 3; yellow.em = SKY.GEM_CAP;
  skyMove(st, 0, home0);
  assert.equal(yellow.coins, SKY.COIN_CAP, '🪙 封顶');
  assert.equal(yellow.dia, 4);
  assert.equal(yellow.em, SKY.GEM_CAP, '宝石封顶');
  assert.deepEqual([yellow.income, yellow.diaInc, yellow.emInc], [SKY.INCOME_BED, 1, 1]);
  // 床没了：下过的棋子不再回来（4 人局，床还剩三张，不会结束）
  const { st: s4 } = skyGame(4); bare(s4);
  const onHome = (p) => (cells) => cells.every((c) => s4.sky.home[c] === p);
  const others = () => { for (let p = 1; p < 4; p++) skyMove(s4, p, onHome(p)); };
  const first = skyMove(s4, 0, onHome(0));
  s4.players[0].bed = false;
  others();
  const m3 = skyMove(s4, 0, () => true);
  assert.equal(s4.players[0].cooldown[m3.piece], 0);
  for (let r = 0; r < 4; r++) { others(); skyMove(s4, 0, () => true); }
  assert.equal(s4.players[0].remaining[m3.piece], false);
  assert.equal(s4.players[0].remaining[first.piece], false, '床没了，冷却也不再走');
  assert.equal(s4.players[0].coins, SKY.COIN_START + SKY.INCOME_BED + 5 * SKY.INCOME_NOBED, '没床每回合 +1🪙');
});

test('空岛床战：落子时可以顺手买一件东西：TNT 3🪙、黑曜石 2💎、炮塔 5💎、弹性 TNT 和染色炸弹 2💚；钱不够、格子不对、方向不对都不行', () => {
  const { st } = skyGame(2); bare(st);
  const blue = st.players[0];
  assert.deepEqual(Engine.ITEM_COST[I.TNT], { c: 3 });
  assert.deepEqual(Engine.ITEM_COST[I.OBSIDIAN], { d: 2 });
  assert.deepEqual(Engine.ITEM_COST[I.TURRET], { d: 5 });
  assert.deepEqual(Engine.ITEM_COST[I.ELASTIC], { e: 2 });
  assert.deepEqual(Engine.ITEM_COST[I.PAINT], { e: 2 });
  const m = findMove(st, 0, both(HOME0(st), avoid(st, 5, 6, 9, 8)));
  const idxs = Engine.placementIndices(st, m.piece, m.orient, m.x, m.y);
  const bed = blue.bedCells[0];
  assert.equal(Engine.skyItemCheck(st, 0, { k: I.TNT, at: bed, dir: RIGHT }, idxs), 'noTurret', '没有炮塔就打不了 TNT');
  gun(st, 0, bed);
  assert.equal(Engine.skyItemCheck(st, 0, { k: I.TNT, at: bed, dir: RIGHT }, idxs), null);
  blue.em = 2;
  assert.equal(Engine.skyItemCheck(st, 0, { k: I.PAINT, at: idxs[0], dir: RIGHT }, idxs), null, '染色炸弹从基地岛上自己的方块（新放的也行）也能发射');
  blue.em = 0;
  assert.equal(Engine.skyItemCheck(st, 0, { k: I.TNT, at: idxs[0], dir: RIGHT }, idxs), 'item', 'TNT 只能从炮塔发射');
  const away = blk(st, 0, 12, 7);
  assert.equal(Engine.skyItemCheck(st, 0, { k: I.TNT, at: away, dir: RIGHT }, idxs), 'item', '基地岛外的方块不能发射');
  st.board[away] = Engine.EMPTY;
  assert.equal(Engine.skyItemCheck(st, 0, { k: I.TNT, at: bed }, idxs), 'item', '发射要带方向');
  assert.equal(Engine.skyItemCheck(st, 0, { k: I.TNT, at: bed, dir: 2 }, idxs), 'launch', '朝自己的另一格床发不出去');
  assert.equal(Engine.skyItemCheck(st, 0, { k: I.OBSIDIAN, at: idxs[0] }, idxs), 'itemPoor');
  assert.equal(Engine.skyItemCheck(st, 0, { k: I.ELASTIC, at: bed, dir: RIGHT }, idxs), 'itemPoor');
  st.sky.item[bed] = 0; st.sky.ammo[bed] = 0; st.board[bed] = -2;
  assert.equal(Engine.skyItemCheck(st, 0, { k: 99, at: idxs[0] }, idxs), 'item');
  blue.dia = 5; blue.em = 2;
  assert.equal(Engine.skyItemCheck(st, 0, { k: I.OBSIDIAN, at: idxs[0] }, idxs), null, '黑曜石换掉自己的一格（新放的也行）');
  assert.equal(Engine.skyItemCheck(st, 0, { k: I.OBSIDIAN, at: sq(st, 12, 12) }, idxs), 'itemCell');
  const theirs = blk(st, 1, 20, 20);
  assert.equal(Engine.skyItemCheck(st, 0, { k: I.OBSIDIAN, at: theirs }, idxs), 'itemCell', '只能换自己的格子');
  assert.equal(Engine.skyItemCheck(st, 0, { k: I.TURRET, at: idxs[0] }, idxs), null);
  assert.equal(Engine.skyItemCheck(st, 0, { k: I.PAINT, at: bed, dir: RIGHT }, idxs), null);
  blue.coins = 2;
  assert.equal(Engine.applyAction(st, Object.assign({ type: 'place', item: { k: I.TNT, at: bed, dir: RIGHT } }, m)), 'itemPoor');
  assert.equal(Engine.applyAction(st, Object.assign({ type: 'place', item: { k: I.TURRET, at: idxs[0] } }, m)), null);
  assert.equal(st.sky.item[idxs[0]], I.TURRET);
  assert.equal(st.sky.ammo[idxs[0]], SKY.TURRET_AMMO);
  assert.equal(blue.dia, 0);
  assert.deepEqual(st.actions[0].item, { k: I.TURRET, at: idxs[0] });
  assert.ok(placeEvents(st, 'item').some((e) => e.item === I.TURRET && e.cell === idxs[0]));
  // 床没了不能发射
  const yellow = st.players[1];
  yellow.bed = false; yellow.coins = 9;
  assert.equal(Engine.skyItemCheck(st, 1, { k: I.TNT, at: yellow.bedCells[0], dir: 3 }, []), 'launchBed');
  // 记录里的东西：发射的留方向，别的不留；坏的扔掉
  assert.deepEqual(Engine.cleanItem({ k: I.TNT, at: 5, dir: 3, x: 1 }), { k: I.TNT, at: 5, dir: 3 });
  assert.deepEqual(Engine.cleanItem({ k: I.OBSIDIAN, at: 5, dir: 3 }), { k: I.OBSIDIAN, at: 5 });
  assert.equal(Engine.cleanItem({ k: I.PAINT, at: 5 }), null);
  assert.equal(Engine.cleanItem({ k: I.ELASTIC, at: 5, dir: 8 }), null);
  assert.deepEqual(Engine.cleanItem({ k: I.TNT, at: 5, dir: 7 }), { k: I.TNT, at: 5, dir: 7 }, '炮塔打 TNT 有斜的方向');
  // 别的模式不能带东西
  const { st: other } = bombGame([]);
  const om = Engine.legalMoves(other, 0)[0];
  assert.equal(Engine.applyAction(other, Object.assign({ type: 'place', item: { k: 1, at: 0 } }, om)), 'item');
});

test('空岛床战：TNT 沿着直路滑（任何颜色的方块都算路，斜着连的不算），路断了再飞最多 5 格；前面是床、TNT、别人的黑曜石或棋盘边就停', () => {
  const { st } = skyGame(2); bare(st);
  const bed = gun(st, 0, sq(st, 4, 7)), F = (k, d) => Engine.skyFlight(st, 0, k || I.TNT, bed, d === undefined ? RIGHT : d);
  // 没有路：飞 5 格
  let f = F();
  assert.deepEqual(f.path, [5, 6, 7, 8, 9].map((x) => sq(st, x, 7)));
  assert.equal(f.slide, 0);
  assert.equal(f.land, sq(st, 9, 7));
  // 有路：蓝、黄方块混着铺的路都能滑，滑完再飞 5 格
  for (let x = 5; x <= 12; x++) blk(st, x % 2, x, 7);
  f = F();
  assert.equal(f.slide, 8);
  assert.equal(f.land, sq(st, 17, 7));
  // 斜着连的不算路：(13,8) 的方块不在直线上，TNT 照样从 (12,7) 飞出去
  blk(st, 1, 13, 8);
  assert.equal(F().land, sq(st, 17, 7));
  // 飞的途中碰到方块就接着滑
  blk(st, 1, 15, 7); blk(st, 1, 16, 7);
  f = F();
  assert.equal(f.slide, 10);
  assert.equal(f.land, sq(st, 21, 7), '(13..14) 飞 2 格，(15..16) 滑 2 格，再飞 5 格');
  // 前面是 TNT 就停
  tntAt(st, 1, 19, 7);
  assert.equal(F().land, sq(st, 18, 7));
  // 别人的黑曜石挡路，自己的黑曜石照样滑
  blk(st, 1, 14, 7, { obs: 3 });
  assert.equal(F().land, sq(st, 13, 7));
  assert.equal(F(I.PAINT).land, sq(st, 13, 7), '染色炸弹也一样');
  blk(st, 0, 14, 7, { obs: 3 });
  assert.equal(F().land, sq(st, 18, 7));
  // 一路铺到对面：停在黄方的床前面
  for (let x = 13; x <= 34; x++) blk(st, 1, x, 7);
  st.sky.fuse[sq(st, 19, 7)] = 0;
  f = F();
  assert.equal(f.land, sq(st, 34, 7));
  assert.equal(f.slide, 30);
  // 棋盘边：往上飞到 y = 0 停下
  f = F(I.TNT, UP);
  assert.equal(f.land, sq(st, 4, 2), '往上飞 5 格');
  for (let y = 2; y <= 6; y++) blk(st, 0, 4, y);
  assert.equal(F(I.TNT, UP).land, sq(st, 4, 0), '滑到 (4,2) 再飞 2 格就到边了');
  assert.equal(F(I.TNT, 2), null, '朝自己的另一格床');
  assert.equal(Engine.skyFlight(st, 0, I.OBSIDIAN, bed, RIGHT), null, '黑曜石不是发射的东西');
  assert.equal(Engine.skyFlight(st, 0, I.TNT, sq(st, 5, 7), RIGHT), null, 'TNT 只能从炮塔发射');
  const ls = Engine.skyLaunches(st, 0);
  assert.ok(ls.length > 6, '染色炸弹等：床和基地岛上自己的方块都能发射');
  ls.forEach((l) => assert.ok(st.players[0].bedCells.includes(l.at) || (st.board[l.at] === 0 && st.sky.home[l.at] === 0)));
  assert.equal(Engine.skyFlight(st, 0, I.PAINT, sq(st, 4, 6), UP).land, sq(st, 4, 0), '从基地岛上 (4,6) 的蓝方块往上发射染色炸弹');
  const tl = Engine.skyLaunches(st, 0, I.TNT);
  assert.ok(tl.length === 7 && tl.every((l) => l.at === bed), 'TNT 只从炮塔发射，八个方向（朝自己的另一格床那个发不出去）');
});

test('空岛床战：TNT 落地 2 回合后（自己的回合开始）爆炸，3×3 里的敌方方块和 TNT 炸掉、黑曜石掉一层、自己的不伤；床掉 1❤️，两次就碎，床只剩一张就结束', () => {
  const { st } = skyGame(2);
  const blue = st.players[0], yellow = st.players[1];
  const home0 = both(HOME0(st), avoid(st, 0, 6, 9, 8)), home1 = inBox(st, 30, 10, 39, 12);
  for (let x = 5; x <= 34; x++) blk(st, x < 20 ? 0 : 1, x, 7);   // 一条直路通到黄方的床前
  const a = blk(st, 1, 33, 6), b = blk(st, 1, 34, 8), obs = blk(st, 1, 33, 8, { obs: SKY.OBSIDIAN_LIFE });
  const mine = blk(st, 0, 35, 6), safe = blk(st, 1, 32, 6);
  const land = sq(st, 34, 7);
  gun(st, 0, blue.bedCells[0]);
  skyMove(st, 0, home0, { item: { k: I.TNT, at: blue.bedCells[0], dir: RIGHT } });
  const launch = placeEvents(st, 'launch')[0];
  assert.deepEqual([launch.player, launch.item, launch.land, launch.slide], [0, I.TNT, land, 30]);
  assert.equal(st.sky.fuse[land], SKY.FUSE);
  assert.equal(st.sky.owner[land], 0);
  assert.equal(st.board[land], 1, 'TNT 压在路尽头的黄方方块上');
  assert.equal(blue.coins, SKY.COIN_START + SKY.INCOME_BED - 3);
  skyMove(st, 1, home1);
  assert.equal(st.sky.fuse[land], 1, '下一个自己的回合：还剩 1 回合');
  assert.equal(startEvents(st, 'boom').length, 0);
  skyMove(st, 0, home0);
  const enemyTnt = tntAt(st, 1, 35, 9);                            // 黄方的 TNT：一颗在 3×3 外……
  const inTnt = tntAt(st, 1, 35, 6);                               // ……一颗压在圈里的蓝方方块上
  skyMove(st, 1, home1);
  const boom = startEvents(st, 'boom')[0];
  assert.ok(boom, '第 2 个自己的回合开始时爆炸');
  assert.deepEqual([boom.player, boom.how, boom.cell], [0, 'tnt', land]);
  [a, b, land, sq(st, 33, 7)].forEach((x) => assert.equal(st.board[x], Engine.EMPTY, '圈里的敌方方块炸掉'));
  assert.equal(st.board[obs], 1, '黑曜石还在');
  assert.equal(st.sky.obs[obs], SKY.OBSIDIAN_LIFE - 1);
  assert.equal(st.board[mine], 0, '自己的不伤');
  assert.equal(st.board[safe], 1, '圈外的不炸');
  assert.equal(st.sky.fuse[inTnt], 0, '圈里敌方的 TNT 一起炸掉');
  assert.ok(boom.hits.some((h) => h.tnt && h.cell === inTnt));
  assert.equal(st.sky.fuse[enemyTnt], SKY.FUSE, '圈外的 TNT 还在');
  assert.equal(st.sky.fuse[land], 0);
  assert.deepEqual(startEvents(st, 'bedhit').map((e) => [e.player, e.victim, e.hp]), [[0, 1, 1]]);
  assert.equal(yellow.bedHp, 1);
  assert.equal(yellow.bed, true);
  // 第二颗：路断了一截，飞过去停在床前，又炸一次——床碎了，蓝方赢
  st.sky.fuse[enemyTnt] = 0; st.board[enemyTnt] = Engine.EMPTY;
  skyMove(st, 0, home0, { item: { k: I.TNT, at: blue.bedCells[0], dir: RIGHT } });
  assert.equal(placeEvents(st, 'launch')[0].land, land);
  assert.equal(st.board[land], Engine.BLOCKED, '落在空格上');
  skyMove(st, 1, home1);
  skyMove(st, 0, home0);
  skyMove(st, 1, home1);
  assert.deepEqual(startEvents(st, 'bed').map((e) => [e.player, e.victim]), [[0, 1]]);
  assert.equal(yellow.bed, false);
  assert.equal(yellow.bedHp, 0);
  assert.equal(blue.kills, 1);
  yellow.bedCells.forEach((c) => assert.equal(st.board[c], Engine.EMPTY));
  // ⚖️ 打完这一回合：床的胜负分出来后，这一回合后面的人还能走一步（还手）
  assert.ok(!st.over, '这一回合还没走完');
  skyMove(st, 0, home0);
  assert.ok(!st.over, '黄方还有一次还手');
  assert.equal(st.current, 1);
  const calls = st.events.filter((e) => e.type === 'lastCall');
  assert.equal(calls.length, 1, '只提醒一次');
  assert.deepEqual(calls[0].players, [1], '提醒的是还没走的黄方');
  Engine.applyAction(st, Engine.legalMoves(st, 1)[0] ? Object.assign({ type: 'place' }, Engine.legalMoves(st, 1)[0]) : { type: 'resign' });
  assert.ok(st.over, '床只剩一张：这一回合走完就结束');
  assert.equal(Engine.standings(st)[0].index, 0);
});

test('空岛床战：炮塔在自己的回合开始开一炮（3 格内敌方的 TNT 优先，再打最近的敌方方块，黑曜石一炮掉一层），开一炮后装填一回合；5 发后消失', () => {
  const { st } = skyGame(2); bare(st);
  const home0 = both(HOME0(st), avoid(st, 3, 6, 9, 11)), home1 = HOME1(st);
  const T = blk(st, 0, 7, 10, { turret: true });
  const ob = blk(st, 1, 8, 10, { obs: 2 });                         // 最近：还剩两层的黑曜石
  const a = blk(st, 1, 5, 10), b = blk(st, 1, 5, 8);
  const tnt = tntAt(st, 1, 10, 9);
  assert.equal(Engine.turretTarget(st, 0, T), tnt, 'TNT 优先，哪怕更远');
  const shots = [], cools = [];
  for (let r = 0; r < 9; r++) {
    skyMove(st, 0, home0);
    skyMove(st, 1, home1);
    shots.push(startEvents(st, 'shot').map((e) => [e.to, !!e.tnt, e.obs == null ? null : e.obs, e.ammo]));
    cools.push(st.sky.cool[T]);
  }
  assert.deepEqual(shots, [[[tnt, true, null, 4]], [], [[ob, false, 1, 3]], [], [[ob, false, null, 2]], [], [[a, false, null, 1]], [], [[b, false, null, 0]]],
    '隔一回合开一炮；黑曜石先掉一层，再一炮打碎');
  assert.deepEqual(cools.slice(0, 8), [1, 0, 1, 0, 1, 0, 1, 0], '开炮后装填 1 回合');
  assert.equal(st.sky.fuse[tnt], 0);
  assert.equal(st.board[tnt], Engine.EMPTY, '射掉的 TNT 不留东西');
  [ob, a, b].forEach((x) => assert.equal(st.board[x], Engine.EMPTY));
  assert.equal(st.sky.item[T], 0, '5 发打完就没了');
  assert.equal(st.sky.cool[T], 0);
  assert.equal(st.board[T], 0, '下面的方块还在');
  assert.equal(Engine.turretTarget(st, 0, T), -1, '没有目标');
});

test('空岛床战：TNT 在床 2 格以内（5×5）爆炸就伤到床；炮塔装填时趁空当落下的 TNT 不会被打掉', () => {
  const { st } = skyGame(2);
  const yellow = st.players[1];
  // (37,9) 离黄方的床 (35,8) 两格：3×3 炸不到床格，5×5 够得着
  assert.deepEqual(Engine.skyBedVictims(st, 0, sq(st, 37, 10)), [1]);
  assert.deepEqual(Engine.skyBedVictims(st, 0, sq(st, 38, 10)), [], '三格就够不着了');
  const T1 = sq(st, 33, 8);                                         // 黄方开局的炮塔
  assert.equal(st.sky.item[T1], I.TURRET);
  // 黄方的炮塔正在装填：下回合不开炮
  st.sky.cool[T1] = 1;
  const land = tntAt(st, 0, 37, 10, 1);
  const free = (cells) => cells.every((c) => st.sky.fuse[c] === 0 && Math.abs(xyOf(st, c)[0] - 37) > 3);
  skyMove(st, 0, both(HOME0(st), free));
  skyMove(st, 1, both(HOME1(st), free));
  assert.equal(st.sky.cool[T1], 0, '装填完了');
  assert.equal(startEvents(st, 'shot').length, 0, '装填中没开炮');
  skyMove(st, 0, both(HOME0(st), free));
  assert.ok(st.events.some((e) => e.type === 'boom' && e.cell === land), 'TNT 爆炸');
  assert.equal(yellow.bedHp, 1, '床在 2 格以内：掉 1❤️');
});

test('空岛床战：弹性 TNT 穿过空格和自己的方块，碰到东西就向右转，第三次停下的地方点着、下次轮到自己时爆炸（中间炮塔打得到）；黑曜石扛 2 次，第 3 次才碎', () => {
  const { st } = skyGame(2); bare(st);
  const blue = st.players[0], bed = gun(st, 0, sq(st, 4, 7), true);
  // 一路畅通：往上到边、向右到边、向下到边
  let f = Engine.skyFlight(st, 0, I.ELASTIC, bed, UP);
  assert.deepEqual(f.turns, [sq(st, 4, 0), sq(st, 39, 0)]);
  assert.equal(f.land, sq(st, 39, 39));
  assert.equal(f.path.length, 7 + 35 + 39);
  // 自己的方块穿过去，敌方的方块挡住
  blk(st, 0, 4, 3);
  blk(st, 1, 4, 1);
  f = Engine.skyFlight(st, 0, I.ELASTIC, bed, UP);
  assert.equal(f.turns[0], sq(st, 4, 2));
  blk(st, 1, 3, 7);
  assert.equal(Engine.skyFlight(st, 0, I.ELASTIC, bed, 3), null, '第一步就挡住：发不出去');
  // 小口袋：向右一格碰到黑曜石，向下一格碰到敌方方块，向左是自己的床——停在 (5,8)
  const obs = blk(st, 1, 6, 7, { obs: SKY.OBSIDIAN_LIFE });
  blk(st, 1, 5, 9);
  f = Engine.skyFlight(st, 0, I.ELASTIC, bed, RIGHT);
  assert.deepEqual(f.path, [sq(st, 5, 7), sq(st, 5, 8)]);
  assert.deepEqual(f.turns, [sq(st, 5, 7), sq(st, 5, 8)]);
  assert.equal(f.land, sq(st, 5, 8));
  const home0 = both(HOME0(st), avoid(st, 3, 5, 7, 9)), home1 = HOME1(st);
  const lives = [];
  for (let r = 0; r < 3; r++) {
    blue.em = 2;
    blk(st, 1, 5, 9);
    skyMove(st, 0, home0, { item: { k: I.ELASTIC, at: bed, dir: RIGHT } });
    assert.equal(placeEvents(st, 'boom').length, 0, '不当场爆炸');
    const lit = sq(st, 5, 8);
    assert.deepEqual([st.sky.fuse[lit], st.sky.owner[lit], st.sky.elas[lit]], [SKY.ELASTIC_FUSE, 0, 1], '停下的地方点着');
    assert.equal(SKY.ELASTIC_FUSE, 1);
    skyMove(st, 1, home1);
    const boom = (st.lastMove.sky || []).find((e) => e.phase === 'start' && e.type === 'boom');
    assert.ok(boom, '下次轮到蓝方时爆炸');
    assert.deepEqual([boom.how, boom.cell], ['elastic', lit]);
    assert.deepEqual([st.sky.fuse[lit], st.sky.elas[lit]], [0, 0]);
    assert.equal(st.board[sq(st, 5, 9)], Engine.EMPTY);
    assert.equal(blue.bed, true, '自己的床不伤');
    lives.push([st.board[obs], st.sky.obs[obs]]);
    if (r === 2) assert.ok(boom.hits.some((h) => h.cell === obs && h.wasObs));
    if (r < 2) skyMove(st, 0, home0);
    if (r < 2) skyMove(st, 1, home1);
  }
  assert.deepEqual(lives, [[1, 2], [1, 1], [Engine.EMPTY, 0]]);

  // 中间轮到黄方：黄方的炮塔打得到就先把它打掉
  const tur = sq(st, 7, 9);
  st.board[tur] = 1; st.sky.item[tur] = I.TURRET; st.sky.ammo[tur] = SKY.TURRET_AMMO; st.sky.cool[tur] = 0;
  blue.em = 2;
  blk(st, 1, 5, 9);
  blk(st, 1, 6, 7);
  skyMove(st, 0, home0, { item: { k: I.ELASTIC, at: bed, dir: RIGHT } });
  const shot = (st.lastMove.sky || []).find((e) => e.phase === 'start' && e.type === 'shot');
  assert.ok(shot && shot.tnt && shot.elastic && shot.to === sq(st, 5, 8), '黄方回合开始，炮塔先打弹性 TNT');
  assert.equal(st.sky.fuse[sq(st, 5, 8)], 0);
});

test('空岛床战：黑曜石把自己的一格换掉；染色炸弹和 TNT 一样飞出去，当场把 3×3 的敌方方块（黑曜石除外，连同炮塔）染成自己的', () => {
  const { st } = skyGame(2);
  const blue = st.players[0], bed = sq(st, 4, 7);
  // 黄方先在自己一格上换黑曜石
  const yellow = st.players[1];
  skyMove(st, 0, both(HOME0(st), avoid(st, 5, 5, 9, 9)));
  yellow.dia = 2;
  const m = findMove(st, 1, HOME1(st));
  const at = Engine.placementIndices(st, m.piece, m.orient, m.x, m.y)[0];
  assert.equal(Engine.applyAction(st, Object.assign({ type: 'place', item: { k: I.OBSIDIAN, at } }, m)), null);
  assert.equal(st.sky.obs[at], SKY.OBSIDIAN_LIFE);
  assert.equal(st.board[at], 1);
  assert.equal(yellow.dia, 0);
  // 蓝方的染色炸弹：被 (8,7) 的黑曜石挡住，停在 (7,7)
  const p1 = blk(st, 1, 8, 6), tur = blk(st, 1, 8, 8, { turret: true }), obs = blk(st, 1, 8, 7, { obs: 3 }), far = blk(st, 1, 2, 10);
  blue.em = 2;
  skyMove(st, 0, both(HOME0(st), avoid(st, 5, 5, 9, 9)), { item: { k: I.PAINT, at: bed, dir: RIGHT } });
  const launch = placeEvents(st, 'launch')[0];
  assert.equal(launch.land, sq(st, 7, 7));
  const paint = placeEvents(st, 'paint')[0];
  assert.ok(paint, '当场染色');
  assert.deepEqual(paint.cells.map((c) => [c.cell, c.from]).sort((x, y) => x[0] - y[0]), [[p1, 1], [tur, 1]]);
  assert.equal(st.board[p1], 0);
  assert.equal(st.board[tur], 0);
  assert.equal(st.sky.item[tur], I.TURRET, '炮塔也归蓝方');
  assert.equal(st.board[obs], 1, '黑曜石染不了');
  assert.equal(st.board[far], 1);
  assert.equal(st.sky.fuse[sq(st, 7, 7)], 0, '染色炸弹不留在地上');
  assert.equal(blue.em, 0);
});

test('空岛床战：连不到陆地的方块掉进虚空（方块之间不分颜色、八个方向都算连着）', () => {
  const { st } = skyGame(2);
  const loose = [blk(st, 0, 9, 20), blk(st, 0, 10, 20, { obs: 3 })];   // 悬在虚空里
  const isle = blk(st, 0, 13, 14);                                       // 小岛上
  const bridge = blk(st, 1, 14, 14);                                     // 虚空上，边贴着别人在岛上的方块
  const tail = blk(st, 0, 15, 15);                                       // 虚空上，斜贴着桥
  [loose[0], bridge, tail].forEach((x) => assert.equal(st.sky.land[x], LAND.VOID));
  assert.notEqual(st.sky.land[isle], LAND.VOID);
  skyMove(st, 0, HOME0(st));
  const fall = placeEvents(st, 'fall')[0];
  assert.ok(fall);
  assert.deepEqual(fall.drops.map((d) => d.cell).sort((a, b) => a - b), loose);
  assert.ok(fall.drops.some((d) => d.obs));
  loose.forEach((x) => { assert.equal(st.board[x], Engine.EMPTY); assert.equal(st.sky.obs[x], 0); });
  [isle, tail].forEach((x) => assert.equal(st.board[x], 0));
  assert.equal(st.board[bridge], 1);
});

test('空岛床战：床没了、场上一格方块都没有就出局；只剩一家时结束；名次：床在 > 活着 > 出局', () => {
  const { st } = skyGame(4); bare(st);
  const home0 = inBox(st, 0, 0, 9, 9);
  // 黄方：床没了，也没有方块
  const y = st.players[1];
  y.bed = false; y.bedHp = 0; y.bedCells.forEach((b) => { st.board[b] = Engine.EMPTY; });
  // 红方：床没了，但还有一格方块
  const r = st.players[2];
  r.bed = false; r.bedHp = 0; r.bedCells.forEach((b) => { st.board[b] = Engine.EMPTY; });
  blk(st, 2, 24, 24);
  skyMove(st, 0, home0);
  assert.ok(st.players[1].out > 0, '黄方出局');
  assert.ok(st.lastMove.sky.some((e) => e.type === 'out' && e.player === 1));
  assert.equal(st.players[2].out, 0);
  assert.equal(st.current, 2, '跳过出局的玩家');
  assert.equal(st.over, false, '还有两张床');
  const rows = Engine.standings(st);
  assert.deepEqual(rows.map((x) => x.index), [0, 3, 2, 1]);
  assert.deepEqual(rows.map((x) => x.tier), [2, 2, 1, 0]);
  rows.forEach((x) => assert.equal(x.score, Engine.blocksOf(st, x.index) + SKY.KILL_POINTS * x.kills));
  assert.equal(Engine.applyAction(st, { type: 'resign' }), null);       // 红方认输
  assert.equal(Engine.applyAction(st, { type: 'resign' }), null);       // 绿方认输
  assert.ok(st.over);
  assert.equal(Engine.standings(st)[0].index, 0);
});

test('空岛床战：电脑完整对局（2、4 人）会发射 TNT、买黑曜石和炮塔、开炮；重放和记录完全一致', () => {
  const Record = require('../js/record.js');
  const seen = {};
  for (const n of [2, 4]) {
    const { cfg, st } = skyGame(n, 7 + n);
    let seed = n * 13 + 7;
    const rnd = () => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return seed / 0x80000000; };
    let guard = 0;
    while (!st.over && guard++ < 400) {
      const m = AI.chooseMove(st, 'normal', { rng: rnd });
      if (m && m.item) assert.equal(Engine.skyItemCheck(st, st.current, m.item, Engine.placementIndices(st, m.piece, m.orient, m.x, m.y)), null);
      assert.equal(Engine.applyAction(st, m ? Object.assign({ type: 'place' }, m) : { type: 'resign' }), null);
    }
    assert.ok(st.over);
    st.events.forEach((e) => { seen[e.type === 'item' ? 'item' + e.item : e.type === 'launch' ? 'launch' + e.item : e.type] = true; });
    assert.ok(st.actions.some((a) => a.item), '记录里有买东西的动作');
    const fields = (s) => ({
      board: [...s.board], item: [...s.sky.item], fuse: [...s.sky.fuse], obs: [...s.sky.obs], owner: [...s.sky.owner],
      players: s.players.map((p) => [p.bed, p.bedHp, p.coins, p.dia, p.em, p.kills, p.out])
    });
    const again = Engine.replay(cfg, st.actions);
    assert.ok(again.over);
    assert.deepEqual(fields(again), fields(st));
    const rec = Record.fromGame(cfg, st.actions);
    assert.ok(rec);
    assert.deepEqual(fields(Record.stateAt(rec)), fields(st));
    const rows = Engine.standings(st);
    for (let i = 1; i < rows.length; i++) assert.ok(rows[i - 1].tier >= rows[i].tier, '床在 > 活着 > 出局');
  }
  ['launch' + I.TNT, 'item' + I.OBSIDIAN, 'item' + I.TURRET, 'boom', 'shot'].forEach((k) => assert.ok(seen[k], '对局里出现过 ' + k));
});
