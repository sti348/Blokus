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
