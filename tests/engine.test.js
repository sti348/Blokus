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

/* ================= 成句（颜色 IS WIN） ================= */

function wordsGame() {
  return Engine.createGame(Engine.buildConfig('words', [0, 1, 2, 3].map((i) => ({ seat: i }))));
}
// 直接在棋盘上摆一块棋子（测试用：跳过合法性检查）
function putIS(st, x, y) {
  const i = y * st.topo.cols + x;
  st.board[i] = Engine.BLOCKED; st.wordKind[i] = Engine.WORD.IS; st.wordOwner[i] = -1;
}
function putPiece(st, p, piece, orient, x, y) {
  for (const i of Engine.placementIndices(st, piece, orient, x, y)) st.board[i] = p;
  const wc = Engine.wordCellOf(st, piece, orient, x, y);
  if (wc >= 0) { st.wordKind[wc] = Engine.WORD_PIECES[piece].word; st.wordOwner[wc] = p; }
  st.players[p].remaining[piece] = false;
  st.players[p].placed++;
}

test('成句：单格印颜色、二连的第一格印 IS、三连的中间印 WIN，转向后跟着走', () => {
  const st = wordsGame();
  const cols = st.topo.cols;
  assert.equal(Engine.pieceWord(st, 0).word, Engine.WORD.NOUN);
  assert.equal(Engine.wordCellOf(st, 1, 0, 3, 4), 4 * cols + 3);       // 二连也印颜色：横放在左边一格
  assert.equal(Engine.wordCellOf(st, 1, 1, 3, 4), 4 * cols + 3);       // 竖放：上面一格
  assert.equal(Engine.pieceWord(st, 1).word, Engine.WORD.NOUN);
  assert.equal(Engine.wordCellOf(st, 2, 0, 3, 4), 4 * cols + 4);       // 横放：中间
  assert.equal(Engine.wordCellOf(st, 2, 1, 3, 4), 5 * cols + 3);       // 竖放：中间
  assert.equal(Engine.wordCellOf(st, 4, 0, 3, 4), -1);                 // 四连直条不印字
  // 新词：小角的拐角、L 四的拐弯、T 四的中心、田字的左上
  assert.equal(Engine.pieceWord(st, 3).word, Engine.WORD.NOT);
  assert.equal(Engine.wordCellOf(st, 3, 0, 3, 4), 5 * cols + 3);       // [0,0][0,1][1,1] 的拐角 (0,1)
  assert.equal(Engine.wordCellOf(st, 5, 0, 3, 4), 6 * cols + 3);       // [0,0][0,1][0,2][1,2] 的拐弯 (0,2)
  assert.equal(Engine.wordCellOf(st, 6, 0, 3, 4), 4 * cols + 4);       // [0,0][1,0][2,0][1,1] 的中心 (1,0)
  assert.equal(Engine.pieceWord(st, 8).word, Engine.WORD.MORE);
  assert.equal(Engine.pieceWord(st, 6).word, Engine.WORD.FREE);
  assert.equal(Engine.pieceWord(st, 5).word, Engine.WORD.STOP);
  // 其他模式没有字
  const classic = Engine.createGame(Engine.buildConfig('classic', [0, 1, 2, 3].map((i) => ({ seat: i }))));
  assert.equal(Engine.pieceWord(classic, 0), null);
});

test('成句：借对手的 IS 连成「RED IS WIN」，红方立刻获胜、对局结束', () => {
  const st = wordsGame();
  const RED = 2, BLUE = 0;
  putPiece(st, RED, 0, 0, 5, 5);           // RED 在 (5,5)
  putIS(st, 6, 5);
  st.board[3 * st.topo.cols + 8] = RED;     // 红方的一格，给三连提供角接点 (8,3)
  st.current = RED;
  assert.deepEqual(Engine.sentenceWinners(st), []);
  // 红方把 WIN（三连竖放，中间在 (7,5)）放进去
  assert.equal(Engine.applyAction(st, { type: 'place', piece: 2, orient: 1, x: 7, y: 4 }), null);
  assert.deepEqual(st.winners, [RED]);
  assert.ok(st.over);
  const rows = Engine.standings(st);
  assert.equal(rows[0].player.index, RED);
  assert.equal(rows[0].rank, 1);
  assert.ok(rows.slice(1).every((r) => r.rank > 1));
  assert.equal(Engine.applyAction(st, { type: 'place', piece: 3, orient: 0, x: 0, y: 0 }), 'over');
});

test('成句：句子里是哪个颜色就是哪方赢；上下左右四个方向都读，但顺序必须是 颜色 IS 效果；断开不算', () => {
  const st = wordsGame();
  const cols = st.topo.cols, K = Engine.WORD;
  const set = (x, y, w, p) => { st.wordKind[y * cols + x] = w; st.wordOwner[y * cols + x] = p; };
  // 从右往左读：WIN IS BLUE 的排列 = BLUE IS WIN
  set(2, 2, K.WIN, 1); set(3, 2, K.IS, 2); set(4, 2, K.NOUN, 0);
  assert.deepEqual(Engine.sentenceWinners(st), [0]);
  set(2, 2, 0, -1); set(3, 2, 0, -1); set(4, 2, 0, -1);
  // 顺序不对（IS 不在中间）不算
  set(2, 2, K.IS, 1); set(3, 2, K.NOUN, 0); set(4, 2, K.WIN, 2);
  assert.deepEqual(Engine.sentenceWinners(st), []);
  set(2, 2, 0, -1); set(3, 2, 0, -1); set(4, 2, 0, -1);
  // 中间空一格不算
  set(10, 10, K.NOUN, 3); set(11, 10, K.IS, 0); set(13, 10, K.WIN, 3);
  assert.deepEqual(Engine.sentenceWinners(st), []);
  // 竖着：GREEN / IS / WIN，WIN 是黄方的、IS 是蓝方的 → 绿方赢
  set(15, 3, K.NOUN, 3); set(15, 4, K.IS, 0); set(15, 5, K.WIN, 1);
  assert.deepEqual(Engine.sentenceWinners(st), [3]);
});

test('成句：随机对局能正常结束，重放结果一致（含成句获胜）', () => {
  const cfg = Engine.buildConfig('words', [0, 1, 2, 3].map((i) => ({ seat: i })));
  for (let seed0 = 1; seed0 <= 6; seed0++) {
    const st = Engine.createGame(cfg);
    let seed = seed0;
    const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
    while (!st.over) {
      const moves = Engine.legalMoves(st, st.current);
      const m = moves[Math.floor(rnd() * moves.length)];
      assert.equal(Engine.applyAction(st, Object.assign({ type: 'place' }, m)), null);
    }
    const again = Engine.replay(cfg, st.actions);
    assert.deepEqual([...again.board], [...st.board]);
    assert.deepEqual(again.winners, st.winners);
  }
});

test('成句电脑：能连成自己的句子就下；对手差一个字时去占那一格；不替对手成句', () => {
  const RED = 2, BLUE = 0, YELLOW = 1;
  const cols = 20, at = (x, y) => y * cols + x;
  for (const level of ['easy', 'normal', 'hard', 'expert']) {
    // 1. 红方：RED(5,5) + 蓝方 IS(6,5)，红方有角接点 (8,3)，WIN 竖放中间落在 (7,5) 就赢
    const st = wordsGame();
    putPiece(st, RED, 0, 0, 5, 5);
    putIS(st, 6, 5);
    st.board[at(8, 3)] = RED;
    st.current = RED;
    const m = AI.chooseMove(st, level, { rng: () => 0.3 });
    assert.equal(Engine.applyAction(st, Object.assign({ type: 'place' }, m)), null, level);
    assert.deepEqual(st.winners, [RED], level + ' 应当直接成句');
  }
  for (const level of ['normal', 'hard', 'expert']) {
    // 2. 轮到蓝方：红方 RED(5,5) + 黄方 IS(6,5)，红方手里有 WIN，(7,5) 空着 → 蓝方要占住 (7,5)
    const st = wordsGame();
    putPiece(st, RED, 0, 0, 5, 5);
    putIS(st, 6, 5);
    st.board[at(8, 4)] = BLUE;              // 蓝方在旁边有棋子，够得着 (7,5)
    st.players[BLUE].placed = 3;
    st.current = BLUE;
    assert.deepEqual(AI._gapCells(st, RED), [at(7, 5)]);
    const m = AI.chooseMove(st, level, { rng: () => 0.3 });
    const cells = Engine.placementIndices(st, m.piece, m.orient, m.x, m.y);
    assert.ok(cells.includes(at(7, 5)), level + ' 应当堵住 (7,5)');
  }
  for (const level of ['easy', 'normal', 'hard', 'expert']) {
    // 3. 轮到黄方：BLUE(5,5) + 红方 IS(6,5)；黄方把自己的 WIN 放到 (7,5) 会让蓝方赢 → 不能这样下
    const st = wordsGame();
    putPiece(st, BLUE, 0, 0, 5, 5);
    putIS(st, 6, 5);
    st.board[at(8, 3)] = YELLOW;
    st.players[YELLOW].placed = 3;
    st.players[YELLOW].remaining.forEach((_, i) => { if (i !== 2 && i !== 4) st.players[YELLOW].remaining[i] = false; });
    st.current = YELLOW;
    for (let k = 0; k < 5; k++) {
      const m = AI.chooseMove(st, level, { rng: () => k / 5 });
      if (!m) break;
      const cell = Engine.wordCellOf(st, m.piece, m.orient, m.x, m.y);
      assert.ok(cell !== at(7, 5), level + ' 不能替蓝方成句');
    }
  }
  {
    // 4. 同样的局面，但黄方剩下的每一步都会让蓝方赢：普通及以上宁可停手，简单难度照下
    const st = wordsGame();
    putPiece(st, BLUE, 0, 0, 5, 5);
    putIS(st, 6, 5);
    st.board[at(8, 3)] = YELLOW;
    st.players[YELLOW].placed = 3;
    st.current = YELLOW;
    const losing = Engine.legalMoves(st, YELLOW).filter((m) => m.piece === 2 && Engine.wordCellOf(st, m.piece, m.orient, m.x, m.y) === at(7, 5));
    assert.ok(losing.length > 0);
    for (const level of ['normal', 'hard', 'expert']) assert.deepEqual(AI._wordPlan(st, YELLOW, losing, level, () => 0.3), { resign: true }, level);
    assert.ok(!AI._wordPlan(st, YELLOW, losing, 'easy', () => 0.3).resign);
  }
});

test('成句电脑：整局对弈能下完', () => {
  const cfg = Engine.buildConfig('words', [0, 1, 2, 3].map((i) => ({ seat: i })));
  const levels = ['normal', 'hard', 'easy', 'hard'];
  let seed = 3;
  const rng = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  const st = Engine.createGame(cfg);
  let n = 0;
  while (!st.over && n < 200) {
    const m = AI.chooseMove(st, levels[st.current], { rng });
    assert.equal(Engine.applyAction(st, m ? Object.assign({ type: 'place' }, m) : { type: 'resign' }), null);
    n++;
  }
  assert.ok(st.over);
});


test('成句：STOP 跳过目标的下一个回合；MORE 马上多走一回合，然后轮回原来的下一位', () => {
  const BLUE = 0, YELLOW = 1, RED = 2, GREEN = 3, K = Engine.WORD;
  const cols = 20, at = (x, y) => y * cols + x;
  // RED(5,5) + 蓝方 IS(6,5 竖放)；黄方把 STOP（L 四，拐弯在 (7,5)）放上去 → RED IS STOP
  let st = wordsGame();
  putPiece(st, RED, 0, 0, 5, 5);
  putIS(st, 6, 5);
  st.board[at(10, 4)] = YELLOW; st.players[YELLOW].placed = 2;
  st.current = YELLOW;
  const lOrient = st.set.pieces[5].orients.findIndex((o) => o.flat.join() === '0,0,1,0,2,0,0,1');
  assert.equal(Engine.wordCellOf(st, 5, lOrient, 7, 5), at(7, 5));
  assert.equal(Engine.applyAction(st, { type: 'place', piece: 5, orient: lOrient, x: 7, y: 5 }), null);
  assert.ok(st.events.some((e) => e.type === 'rule' && e.prop === K.STOP && e.target === RED));
  assert.equal(st.current, GREEN, '红方被跳过');
  assert.equal(st.players[RED].skip, 0);
  // 绿、蓝、黄各走一步后，又轮到红方（只跳过一回合）
  for (let k = 0; k < 3; k++) {
    const m = Engine.legalMoves(st, st.current).find((mv) => !Engine.WORD_PIECES[mv.piece]);
    assert.equal(Engine.applyAction(st, Object.assign({ type: 'place' }, m)), null);
  }
  assert.equal(st.current, RED);
  assert.equal(st.events.filter((e) => e.type === 'skip' && e.player === RED).length, 1);

  // BLUE(5,5) + 中立 IS(6,5)；蓝方把 MORE（田字，左上 (7,5)）放上去 → 蓝方马上再走一步
  st = wordsGame();
  putPiece(st, BLUE, 0, 0, 5, 5);
  putIS(st, 6, 5);
  st.board[at(9, 4)] = BLUE;
  st.current = BLUE;
  assert.equal(Engine.applyAction(st, { type: 'place', piece: 8, orient: 0, x: 7, y: 5 }), null);
  assert.equal(st.current, BLUE, '蓝方多走一回合');
  const m2 = Engine.legalMoves(st, BLUE).find((mv) => !Engine.WORD_PIECES[mv.piece]);
  assert.equal(Engine.applyAction(st, Object.assign({ type: 'place' }, m2)), null);
  assert.equal(st.current, YELLOW, '然后轮回黄方');
});

test('成句：FREE 让下一块不用角接（只一次，卡住的人也能再下）；NOT 护盾；句子只触发一次', () => {
  const BLUE = 0, RED = 2, K = Engine.WORD;
  const st = wordsGame();
  // FREE：蓝方下一块可以落在离自己很远的地方
  st.players[BLUE].done = true;
  Engine._fireSentences(st, RED, [{ target: BLUE, prop: K.FREE, not: false, cells: [] }]);
  assert.equal(st.players[BLUE].free, 1);
  assert.equal(st.players[BLUE].done, false);
  st.current = BLUE;
  const far = Engine.legalMoves(st, BLUE).find((m) => Engine.placementIndices(st, m.piece, m.orient, m.x, m.y).includes(10 * 20 + 10));
  assert.ok(far, '能下到棋盘中央');
  assert.equal(Engine.checkPlacement(st, BLUE, far.piece, far.orient, far.x, far.y), null);
  assert.equal(Engine.applyAction(st, Object.assign({ type: 'place' }, far)), null);
  assert.equal(st.players[BLUE].free, 0, '用掉了');
  // NOT STOP：护盾挡住之后的 STOP，也清掉正在跳过的回合
  st.players[RED].skip = 2;
  Engine._fireSentences(st, BLUE, [{ target: RED, prop: K.STOP, not: true, cells: [] }]);
  assert.equal(st.players[RED].skip, 0);
  Engine._fireSentences(st, BLUE, [{ target: RED, prop: K.STOP, not: false, cells: [] }]);
  assert.equal(st.players[RED].skip, 0);
  assert.ok(st.events.some((e) => e.type === 'rule' && e.shielded));
  // 护盾只管两轮：四个人各走两步之后，STOP 又能打中
  assert.ok(Engine.isImmune(st, RED, K.STOP));
  for (let i = 0; i < 8; i++) st.actions.push({ type: 'pass' });
  assert.ok(!Engine.isImmune(st, RED, K.STOP));
  Engine._fireSentences(st, BLUE, [{ target: RED, prop: K.STOP, not: false, cells: [] }]);
  assert.equal(st.players[RED].skip, 1);
  assert.equal(st.players[RED].free, 1, '被 STOP 的人回来后下一块不用角接');
  // NOT WIN：有护盾的颜色连成 WIN 也不算赢
  const st2 = wordsGame();
  const cols = 20, set = (x, y, w, p) => { st2.wordKind[y * cols + x] = w; st2.wordOwner[y * cols + x] = p; };
  set(3, 3, K.NOUN, RED); set(4, 3, K.IS, BLUE); set(5, 3, K.WIN, BLUE);
  assert.deepEqual(Engine.sentenceWinners(st2), [RED]);
  st2.players[RED].immune[K.WIN] = true;
  assert.deepEqual(Engine.sentenceWinners(st2), []);
  // 「颜色 IS NOT」：对 STOP 的护盾；只经过新放的字才读
  set(10, 2, K.NOUN, BLUE); set(10, 3, K.IS, -1); set(10, 4, K.NOT, 3);
  const said = Engine.sentencesWith(st2, 10 + 4 * cols);
  assert.equal(said.length, 1);
  assert.ok(said[0].not && said[0].prop === K.STOP && said[0].target === BLUE);
  assert.equal(Engine.sentencesWith(st2, 15 * cols + 15).length, 0);
});


test('成句：开局 8 个中立 IS 绕中心转 90° 对称，谁都不能压上去，横竖都能用来成句', () => {
  const st = wordsGame();
  const cols = 20, K = Engine.WORD;
  const cells = Engine.NEUTRAL_IS.map((c) => c[1] * cols + c[0]);
  assert.equal(cells.length, 8);
  const set = new Set(Engine.NEUTRAL_IS.map((c) => c.join(',')));
  for (const [x, y] of Engine.NEUTRAL_IS) assert.ok(set.has((19 - y) + ',' + x), '转 90° 还在');
  // 每个角落门口都有一个只离自己近的 IS（自己慢慢凑加成句的地方）
  for (const [cx, cy] of [[0, 0], [19, 0], [19, 19], [0, 19]]) {
    const d = (a, b, [x, y]) => Math.max(Math.abs(x - a), Math.abs(y - b));
    const home = Engine.NEUTRAL_IS.filter((c) => d(cx, cy, c) <= 5);
    assert.equal(home.length, 1);
    for (const [ox, oy] of [[0, 0], [19, 0], [19, 19], [0, 19]]) if (ox !== cx || oy !== cy) assert.ok(d(ox, oy, home[0]) > 10);
  }
  for (const c of cells) { assert.equal(st.wordKind[c], K.IS); assert.equal(st.wordOwner[c], -1); assert.notEqual(st.board[c], Engine.EMPTY); }
  for (const m of Engine.legalMoves(st, 0)) for (const i of Engine.placementIndices(st, m.piece, m.orient, m.x, m.y)) assert.ok(!cells.includes(i));
  // 自己的颜色 + 中立 IS + 自己的 WIN：自己就能成句
  const [x, y] = Engine.NEUTRAL_IS[0];
  st.wordKind[y * cols + x - 1] = K.NOUN; st.wordOwner[y * cols + x - 1] = 2;
  st.wordKind[y * cols + x + 1] = K.WIN; st.wordOwner[y * cols + x + 1] = 2;
  assert.deepEqual(Engine.sentenceWinners(st), [2]);
});
