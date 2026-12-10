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

const BOMB = Engine.WORD.BOMB;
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
// 测试用：在 (x, y) 摆一颗炸弹（owner = -1、fuse = 0 是没点着的）
function putBomb(st, x, y, owner = -1, fuse = 0) {
  const i = at(x, y);
  st.board[i] = Engine.BLOCKED; st.wordKind[i] = BOMB; st.wordOwner[i] = owner; st.fuse[i] = fuse;
  return i;
}
function clearBombs(st) {
  for (let i = 0; i < st.wordKind.length; i++) if (st.wordKind[i]) { st.board[i] = Engine.EMPTY; st.wordKind[i] = 0; st.wordOwner[i] = -1; st.fuse[i] = 0; }
}
const bombCells = (st) => [...st.wordKind.keys()].filter((i) => st.wordKind[i] === BOMB);
// 找一步合法棋：cells 满足 pred
function findMove(st, p, pred) {
  return Engine.legalMoves(st, p).find((m) => pred(Engine.placementIndices(st, m.piece, m.orient, m.x, m.y), m));
}
function play(st, m) {
  assert.ok(m, '应当有这样的合法棋步');
  assert.equal(Engine.applyAction(st, Object.assign({ type: 'place' }, m)), null);
}

test('机关阵：三种棋盘都用定时炸弹；方格开局 12 颗绕中心转 90° 对称、离起始角远一点，补弹库存和开局一样多', () => {
  assert.equal(Engine.MODES.infect.name, '机关阵');
  ['infect', 'infect3', 'infect6'].forEach((m) => {
    assert.equal(Engine.MODES[m].blocks, 'bombs');
    assert.equal(Engine.MODES[m].family, 'infect');
  });
  assert.equal(Engine.MODES.hexwords, undefined, '推字已经去掉');
  for (const seed of [undefined, 3, 99]) {
    const { st } = bombGame(null, seed);
    const cells = bombCells(st);
    assert.equal(cells.length, 12);
    assert.equal(st.bombsLeft, 12);
    cells.forEach((i) => {
      const x = i % 20, y = (i - x) / 20;
      assert.equal(st.wordKind[at(19 - y, x)], BOMB, '转 90° 对称');
      assert.equal(st.board[i], Engine.BLOCKED);
      assert.equal(st.fuse[i], 0, '开局都没点着');
      const d = Math.min(x + y, 19 - x + y, 19 - x + 19 - y, x + 19 - y);
      assert.ok(d >= 6, '离起始角远一点');
    });
  }
  assert.notDeepEqual(bombCells(bombGame(null, 3).st), bombCells(bombGame(null, 99).st), '有种子时每局随机');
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

test('机关阵：真实对局（方格、三角块、宝石阵）会点着、爆炸、把棋子炸回手上；结束时没有点着的炸弹；重放一致；按棋盘上的格子数排名', () => {
  for (const [mode, ns] of [['infect', [2, 4]], ['infect3', [3]], ['infect6', [3, 4]]]) {
    let lit = 0, booms = 0, back = 0;
    for (const n of ns) {
      const cfg = Engine.buildConfig(mode, Engine.MODES[mode].seats.slice(0, n).map((s, i) => ({ seat: i })), { seed: 21 + n });
      const st = Engine.createGame(cfg);
      const start = bombCells(st).length;
      assert.ok(start >= 6, mode + ' 开局有炸弹');
      st.players.forEach((pl) => (pl.startIdx || []).forEach((s0) => bombCells(st).forEach((c) => assert.ok(c !== s0 && !st.topo.edges[s0].includes(c), '炸弹不贴着起点'))));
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
      back += bs.reduce((a, e) => a + e.changes.length, 0);
      assert.ok(bombCells(st).every((c) => st.fuse[c] === 0), '结束时没有点着的炸弹');
      const again = Engine.replay(cfg, st.actions);
      assert.deepEqual([...again.board], [...st.board]);
      assert.deepEqual([...again.wordKind], [...st.wordKind]);
      assert.deepEqual(again.pieces.map((q) => q.owner), st.pieces.map((q) => q.owner));
      const rows = Engine.standings(st);
      rows.forEach((r) => assert.equal(r.score, r.territory));
      for (let i = 1; i < rows.length; i++) assert.ok(rows[i - 1].score >= rows[i].score);
    }
    assert.ok(lit > 5 && booms > 3 && back > 0, mode + `：会点着（${lit}）、爆炸（${booms}）、炸回手上（${back}）`);
  }
});

/* ================= 空岛床战：下层是棋子铺成的路，上层是方块上的东西 ================= */

const I = Engine.ITEM, SKY = Engine.SKY, LAND = Engine.LAND;
function skyGame(n, seed) {
  const cfg = Engine.buildConfig('siege', Engine.MODES.siege.seats.slice(0, n).map((s, i) => ({ seat: i })), { seed: seed || 5 });
  return { cfg, st: Engine.createGame(cfg) };
}
// 测试用：在 (x, y) 摆一格 p 的方块（可带一件东西）
function blk(st, p, x, y, item) {
  const i = y * st.topo.cols + x;
  st.board[i] = p;
  st.sky.item[i] = item || 0;
  st.sky.ammo[i] = item === I.TURRET ? SKY.TURRET_AMMO : 0;
  return i;
}
const sq = (st, x, y) => y * st.topo.cols + x;
// 让 p 在 box 里下一步合法棋（不放东西）
function skyMove(st, p, pred, extra) {
  assert.equal(st.current, p);
  const m = findMove(st, p, pred);
  assert.ok(m, '应当有这样的合法棋步');
  assert.equal(Engine.applyAction(st, Object.assign({ type: 'place' }, m, extra || {})), null);
  return m;
}
const inBox = (st, x0, y0, x1, y1) => (cells) => cells.every((c) => { const x = c % st.topo.cols, y = (c - x) / st.topo.cols; return x >= x0 && x <= x1 && y >= y0 && y <= y1; });
const startEvents = (st, type) => (st.lastMove.sky || []).filter((e) => e.phase === 'start' && e.type === type);

test('空岛床战：浮空群岛（2 人 24×24 对角、4 人 28×28），转 90° 对称；床占两格、2 点耐久；开局 3🪙，先手已收第一回合的钱', () => {
  assert.equal(Engine.MODES.siege.name, '空岛床战');
  for (const n of [2, 4]) {
    const { st } = skyGame(n);
    const size = n === 2 ? 24 : 28;
    assert.equal(st.topo.cols, size);
    assert.equal(st.sky.rounds, SKY.ROUNDS[n]);
    assert.equal(st.sky.round, 1);
    const land = st.sky.land;
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      assert.equal(!!land[y * size + x], !!land[x * size + (size - 1 - y)], '陆地转 90° 对称');
    }
    assert.equal([...land].filter((v) => v === LAND.EM).length, 4, '中央 4 格绿宝石');
    assert.ok([...land].filter((v) => v === LAND.VOID).length > size * size / 2, '大半是虚空');
    st.players.forEach((pl, p) => {
      assert.equal(pl.bed, true);
      assert.equal(pl.bedHp, SKY.BED_HP);
      assert.equal(pl.bedCells.length, 2);
      pl.bedCells.forEach((b) => { assert.equal(st.board[b], Engine.BLOCKED); assert.ok(pl.homeCells.includes(b)); });
      pl.homeCells.forEach((h) => assert.equal(st.sky.home[h], p));
      assert.equal(pl.coins, SKY.COIN_START + (p === 0 ? SKY.INCOME_BED : 0));
      assert.equal(pl.out, 0);
    });
    if (n === 2) {
      const b = st.players[1].bedCells[0];
      assert.equal(b, sq(st, size - 3, size - 3), '2 人用对角的两个基地');
      assert.equal(land[sq(st, size - 3, 2)], LAND.DIA, '没人用的角上床的位置换成钻石');
    }
  }
});

test('空岛床战：棋子须边贴自己的方块（床在时也可以下在自己的基地岛上）；同色可以边贴；床没了就不能从基地岛起步', () => {
  const { st } = skyGame(2);
  const blue = st.players[0];
  const moves = Engine.legalMoves(st, 0);
  assert.ok(moves.length > 0);
  moves.forEach((m) => assert.ok(Engine.placementIndices(st, m.piece, m.orient, m.x, m.y).some((c) => blue.homeCells.includes(c)), '开局只能下在自己的基地岛'));
  assert.equal(Engine.checkPlacement(st, 0, 0, 0, 12, 12), 'connect');
  assert.equal(Engine.checkPlacement(st, 0, 0, 0, 2, 2), 'occupied', '床占着格子');
  const m = skyMove(st, 0, (c, mm) => mm.piece === 1 && c.includes(sq(st, 5, 3)) && c.includes(sq(st, 6, 3)));
  assert.equal(st.board[sq(st, 6, 3)], 0, '伸到虚空上的是桥');
  st.current = 0;
  assert.equal(Engine.checkPlacement(st, 0, 0, 0, 7, 3), null, '同色可以边贴，能接着往虚空里搭');
  assert.equal(Engine.checkPlacement(st, 0, 0, 0, 7, 4), 'connect', '只角贴不行');
  blue.bed = false;
  assert.equal(Engine.checkPlacement(st, 0, 0, 0, 1, 4), 'connectBedless');
  assert.equal(Engine.checkPlacement(st, 0, 0, 0, 7, 3), null);
  assert.ok(m);
});

test('空岛床战：下过的棋子床在时过 3 个自己的回合回到手上；每回合收钱（床 +2，没床 +1，矿机另算），上限 20', () => {
  const { st } = skyGame(2);
  const blue = st.players[0];
  const home0 = inBox(st, 0, 0, 5, 5), home1 = inBox(st, 18, 18, 23, 23);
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
  // 收钱
  const yellow = st.players[1];
  assert.equal(Engine.skyIncome(st, 1), SKY.INCOME_BED);
  const d = blk(st, 1, 11, 2, I.MINER);
  assert.equal(st.sky.land[d], LAND.DIA);
  blk(st, 1, 11, 11, I.MINER);
  assert.equal(Engine.skyIncome(st, 1), SKY.INCOME_BED + SKY.MINER_DIA + SKY.MINER_EM);
  yellow.bed = false;
  assert.equal(Engine.skyIncome(st, 1), SKY.INCOME_NOBED + SKY.MINER_DIA + SKY.MINER_EM);
  yellow.bed = true;
  yellow.coins = 19;
  skyMove(st, 0, home0);
  assert.equal(yellow.coins, SKY.COIN_CAP);
  // 床没了：下过的棋子不再回来
  blue.bed = false;
  const m2 = skyMove(st, 1, home1);
  assert.ok(m2);
  const m3 = skyMove(st, 0, (c) => c.some((x) => st.topo.edges[x].some((e) => st.board[e] === 0)) && home0(c));
  assert.equal(blue.cooldown[m3.piece], 0);
  for (let r = 0; r < 4; r++) { skyMove(st, 1, home1); skyMove(st, 0, (c) => true); }
  assert.equal(blue.remaining[m3.piece], false);
});

test('空岛床战：落子时花钱在自己的一格方块上放东西；矿机只能放在资源格；钱不够、格子不对都不行', () => {
  const { st } = skyGame(2);
  const blue = st.players[0];
  const m = findMove(st, 0, inBox(st, 0, 0, 5, 5));
  const idxs = Engine.placementIndices(st, m.piece, m.orient, m.x, m.y);
  assert.equal(Engine.skyItemCheck(st, 0, { k: I.TURRET, at: idxs[0] }, idxs), null);
  assert.equal(Engine.skyItemCheck(st, 0, { k: I.TURRET, at: sq(st, 12, 12) }, idxs), 'itemCell');
  assert.equal(Engine.skyItemCheck(st, 0, { k: I.MINER, at: idxs[0] }, idxs), 'itemTile');
  assert.equal(Engine.skyItemCheck(st, 0, { k: 9, at: idxs[0] }, idxs), 'item');
  blue.coins = 2;
  assert.equal(Engine.skyItemCheck(st, 0, { k: I.TNT, at: idxs[0] }, idxs), 'itemPoor');
  assert.equal(Engine.applyAction(st, Object.assign({ type: 'place', item: { k: I.TNT, at: idxs[0] } }, m)), 'itemPoor');
  blue.coins = 5;
  assert.equal(Engine.applyAction(st, Object.assign({ type: 'place', item: { k: I.TURRET, at: idxs[0] } }, m)), null);
  assert.equal(st.sky.item[idxs[0]], I.TURRET);
  assert.equal(st.sky.ammo[idxs[0]], SKY.TURRET_AMMO);
  assert.equal(blue.coins, 2);
  assert.deepEqual(st.actions[0].item, { k: I.TURRET, at: idxs[0] });
  assert.ok(st.lastMove.sky.some((e) => e.type === 'item' && e.phase === 'place' && e.item === I.TURRET));
  // 别的模式不能带东西
  const { st: other } = bombGame([]);
  const om = Engine.legalMoves(other, 0)[0];
  assert.equal(Engine.applyAction(other, Object.assign({ type: 'place', item: { k: 1, at: 0 } }, om)), 'item');
});

test('空岛床战：箭塔每个自己的回合开始打射程 3 内最近的敌方方块（不打加固的），3 发后消失', () => {
  const { st } = skyGame(2);
  const home0 = inBox(st, 0, 0, 5, 5), home1 = inBox(st, 18, 18, 23, 23);
  const T = blk(st, 0, 10, 10, I.TURRET);
  const fort = blk(st, 1, 11, 10, I.FORT);
  const a = blk(st, 1, 12, 10), b = blk(st, 1, 13, 10), c = blk(st, 1, 10, 13);
  assert.equal(Engine.turretTarget(st, 0, T), a, '最近的、不是加固的');
  st.current = 1;
  const shots = [];
  for (let r = 0; r < 3; r++) {
    skyMove(st, 1, home1);
    shots.push(startEvents(st, 'shot').map((e) => e.to));
    if (r < 2) skyMove(st, 0, home0);
  }
  assert.deepEqual(shots, [[a], [b], [c]]);
  [a, b, c].forEach((x) => assert.equal(st.board[x], Engine.EMPTY));
  assert.equal(st.board[fort], 1);
  assert.equal(st.sky.item[fort], I.FORT);
  assert.equal(st.sky.item[T], 0, '3 发打完就没了');
  assert.equal(st.board[T], 0, '下面的方块还在');
});

test('空岛床战：TNT 在下一回合开始炸掉周围一圈的敌方方块（加固的只掉加固），床在圈里掉 1 点耐久，两次就碎；敌人边贴 TNT 就拆掉它', () => {
  const { st } = skyGame(2);
  const home0 = inBox(st, 0, 0, 5, 5), far1 = inBox(st, 21, 21, 23, 23);
  const yellow = st.players[1];
  const T = blk(st, 0, 19, 20, I.TNT);                            // 黄方床（20,21）、（21,21）边上
  const hit = blk(st, 1, 18, 19), fort = blk(st, 1, 18, 20, I.FORT), safe = blk(st, 1, 17, 20);
  st.current = 1;
  skyMove(st, 1, (cells) => far1(cells) && !cells.some((x) => st.topo.edges[x].includes(T)));
  const tnt = startEvents(st, 'tnt')[0];
  assert.ok(tnt && tnt.player === 0 && tnt.cell === T);
  assert.equal(st.board[hit], Engine.EMPTY);
  assert.equal(st.board[fort], 1);
  assert.equal(st.sky.item[fort], 0, '加固的只掉加固');
  assert.equal(st.board[safe], 1, '圈外的不炸');
  assert.equal(st.sky.item[T], 0, 'TNT 用掉了');
  assert.equal(st.board[T], 0);
  assert.deepEqual(startEvents(st, 'bedhit').map((e) => [e.victim, e.hp]), [[1, 1]]);
  assert.equal(yellow.bedHp, 1);
  assert.equal(yellow.bed, true);
  // 第二颗：床碎了，拆床数 +1，床的格子空出来
  st.sky.item[T] = I.TNT;
  skyMove(st, 0, home0);
  skyMove(st, 1, (cells) => far1(cells) && !cells.some((x) => st.topo.edges[x].includes(T)));
  assert.deepEqual(startEvents(st, 'bed').map((e) => [e.player, e.victim]), [[0, 1]]);
  assert.equal(yellow.bed, false);
  assert.equal(yellow.bedHp, 0);
  assert.equal(st.players[0].kills, 1);
  yellow.bedCells.forEach((b) => assert.equal(st.board[b], Engine.EMPTY));
  // 拆 TNT：黄方的新棋子边贴着蓝方的 TNT
  const T2 = blk(st, 0, 19, 22, I.TNT);                          // 在黄方的基地岛上（陆地，不会掉下去）
  blk(st, 1, 19, 23);                                             // 黄方没床了，得边贴自己的方块才能下
  skyMove(st, 0, home0);
  skyMove(st, 1, (cells) => cells.some((x) => st.topo.edges[x].includes(T2)));
  const def = st.lastMove.sky.filter((e) => e.type === 'defuse');
  assert.deepEqual(def.map((e) => [e.player, e.cell, e.owner, e.phase]), [[1, T2, 0, 'place']]);
  assert.equal(st.sky.item[T2], 0);
  assert.equal(st.board[T2], 0);
});

test('空岛床战：导弹在下一回合开始打射程 8 内的敌方东西（TNT 优先），连同下面的方块，用一次就没了', () => {
  const { st } = skyGame(2);
  const home1 = inBox(st, 18, 18, 23, 23);
  const M = blk(st, 0, 10, 10, I.MISSILE);
  const tur = blk(st, 1, 11, 11, I.TURRET), tnt = blk(st, 1, 14, 11, I.TNT), plain = blk(st, 1, 10, 9);
  assert.equal(Engine.missileTarget(st, 0, M), tnt, 'TNT 优先，哪怕更远');
  st.current = 1;
  skyMove(st, 1, home1);
  const ev = startEvents(st, 'missile');
  assert.deepEqual(ev.map((e) => [e.player, e.from, e.to, e.owner, e.item]), [[0, M, tnt, 1, I.TNT]]);
  assert.equal(st.board[tnt], Engine.EMPTY);
  assert.equal(st.sky.item[M], 0, '只能用一次');
  assert.equal(st.board[M], 0);
  assert.equal(st.board[tur], 1);
  assert.equal(st.board[plain], 1, '只打一样东西');
});

test('空岛床战：连不到陆地的方块在回合开始掉进虚空（方块之间不分颜色互相撑着）', () => {
  const { st } = skyGame(2);
  const home1 = inBox(st, 18, 18, 23, 23);
  const loose = [blk(st, 0, 6, 2), blk(st, 0, 7, 2, I.FORT)];     // 悬在虚空里
  const isle = blk(st, 0, 8, 8);                                   // 跳板小岛上
  const bridge = blk(st, 1, 9, 8);                                 // 虚空上，但边贴着别人在岛上的方块
  [loose[0], bridge].forEach((x) => assert.equal(st.sky.land[x], LAND.VOID));
  assert.notEqual(st.sky.land[isle], LAND.VOID);
  st.current = 1;
  skyMove(st, 1, home1);
  const fall = startEvents(st, 'fall')[0];
  assert.ok(fall);
  assert.deepEqual(fall.drops.map((d) => d.cell).sort((a, b) => a - b), loose);
  loose.forEach((x) => { assert.equal(st.board[x], Engine.EMPTY); assert.equal(st.sky.item[x], 0); });
  assert.equal(st.board[isle], 0);
  assert.equal(st.board[bridge], 1);
});

test('空岛床战：床没了、场上一格方块都没有就出局；只剩一家时结束；名次：床在 > 活着 > 出局', () => {
  const { st } = skyGame(4);
  const home0 = inBox(st, 0, 0, 5, 5);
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
  const rows = Engine.standings(st);
  assert.deepEqual(rows.map((x) => x.index), [0, 3, 2, 1]);
  assert.deepEqual(rows.map((x) => x.tier), [2, 2, 1, 0]);
  rows.forEach((x) => assert.equal(x.score, Engine.blocksOf(st, x.index) + SKY.KILL_POINTS * x.kills));
  // 绿方认输、红方也没了：只剩蓝方
  assert.equal(Engine.applyAction(st, { type: 'resign' }), null);       // 红方认输
  assert.equal(Engine.applyAction(st, { type: 'resign' }), null);       // 绿方认输
  assert.ok(st.over);
  assert.equal(Engine.standings(st)[0].index, 0);
});

test('空岛床战：电脑完整对局（2、4 人）会买东西、开火、拆床；重放和记录完全一致', () => {
  const Record = require('../js/record.js');
  const seen = {};
  for (const n of [2, 4]) {
    const { cfg, st } = skyGame(n, 7 + n);
    let seed = n * 13 + 7;
    const rnd = () => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return seed / 0x80000000; };
    let guard = 0;
    while (!st.over && guard++ < 400) {
      const m = AI.chooseMove(st, 'normal', { rng: rnd });
      assert.equal(Engine.applyAction(st, m ? Object.assign({ type: 'place' }, m) : { type: 'resign' }), null);
    }
    assert.ok(st.over);
    st.events.forEach((e) => { seen[e.type === 'item' ? 'item' + e.item : e.type] = true; });
    assert.ok(st.actions.some((a) => a.item), '记录里有买东西的动作');
    const again = Engine.replay(cfg, st.actions);
    assert.ok(again.over);
    assert.deepEqual([...again.board], [...st.board]);
    assert.deepEqual([...again.sky.item], [...st.sky.item]);
    assert.deepEqual(again.players.map((p) => [p.bed, p.bedHp, p.coins, p.kills, p.out]), st.players.map((p) => [p.bed, p.bedHp, p.coins, p.kills, p.out]));
    const rec = Record.fromGame(cfg, st.actions);
    assert.ok(rec);
    const back = Record.stateAt(rec);
    assert.deepEqual([...back.board], [...st.board]);
    assert.deepEqual([...back.sky.item], [...st.sky.item]);
    const rows = Engine.standings(st);
    for (let i = 1; i < rows.length; i++) assert.ok(rows[i - 1].tier >= rows[i].tier, '床在 > 活着 > 出局');
  }
  ['item' + I.MINER, 'item' + I.TURRET, 'item' + I.TNT, 'shot', 'tnt'].forEach((k) => assert.ok(seen[k], '对局里出现过 ' + k));
});
