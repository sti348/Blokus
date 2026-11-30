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

/* ================= 成句（棋子上印着字） ================= */

function wordsGame() {
  return Engine.createGame(Engine.buildConfig('words', [0, 1, 2, 3].map((i) => ({ seat: i }))));
}
const WK = Engine.WORD;
// 测试用：直接摆字 / 中立 IS / 棋子（跳过合法性检查）
function putWord(st, x, y, word, p) {
  const i = y * st.topo.cols + x;
  st.board[i] = p < 0 ? Engine.BLOCKED : p; st.wordKind[i] = word; st.wordOwner[i] = p;
}
function putIS(st, x, y) { putWord(st, x, y, WK.IS, -1); }
function pieceIndex(st, id) { return st.set.pieces.findIndex((pc) => pc.id === id); }
// 找到这块棋子的某个朝向：格子（flat）和字都对得上
function orientOf(st, id, flat, words) {
  const pc = st.set.pieces[pieceIndex(st, id)];
  return pc.orients.findIndex((o) => o.flat.join() === flat && o.words.join() === words.join());
}

test('成句：每块棋子都印着字，有的每格都有、有的只有一两格；字跟着格子转；同一块棋子不自带整句', () => {
  const st = wordsGame();
  let full = 0, few = 0;
  for (const pc of st.set.pieces) {
    const n = pc.orients[0].words.filter(Boolean).length;
    assert.ok(n >= 1, pc.id + ' 至少一个字');
    if (n === pc.size) full++;
    if (n <= 2) few++;
    // 每个朝向的字数和种类都一样（只是换了位置）
    for (const o of pc.orients) assert.deepEqual(o.words.filter(Boolean).sort(), pc.orients[0].words.filter(Boolean).sort());
  }
  assert.ok(full >= 2 && few >= 10, `全字 ${full} 块，一两个字 ${few} 块`);
  // 二连「颜色 IS」：横放有「颜色 IS」和「IS 颜色」两种朝向，竖放也是
  const i2 = st.set.pieces[pieceIndex(st, 'I2')];
  assert.equal(i2.orients.length, 4);
  const o = orientOf(st, 'I2', '0,0,1,0', [WK.IS, WK.NOUN]);
  assert.ok(o >= 0);
  assert.deepEqual(Engine.wordCellsOf(st, pieceIndex(st, 'I2'), o, 3, 4), [{ cell: 4 * 20 + 3, word: WK.IS }, { cell: 4 * 20 + 4, word: WK.NOUN }]);
  // 不自带整句：引擎载入时已检查，这里再查一遍所有朝向
  for (const pc of st.set.pieces) for (const or of pc.orients) {
    const at = new Map(or.cells.map((c, k) => [c.join(), or.words[k]]));
    or.cells.forEach((c, k) => {
      if (or.words[k] !== WK.NOUN) return;
      for (const [dx, dy] of Engine.READ_DIRS) {
        const b = at.get([c[0] + dx, c[1] + dy].join()), e = at.get([c[0] + 2 * dx, c[1] + 2 * dy].join());
        assert.ok(!(b === WK.IS && [WK.STOP, WK.MORE, WK.FREE, WK.NOT].includes(e)), pc.id);
      }
    });
  }
});

test('成句：上下左右四个方向都读，顺序必须是 颜色 IS 效果；断开不算；没有 WIN', () => {
  assert.ok(!Engine.WORD_EFFECTS.includes(Engine.WORD.WIN), '成句模式没有 WIN');
  for (const [dx, dy] of Engine.READ_DIRS) {
    const st = wordsGame();
    const x = 9, y = 9;
    putWord(st, x, y, WK.NOUN, 2); putIS(st, x + dx, y + dy); putWord(st, x + 2 * dx, y + 2 * dy, WK.MORE, 1);
    const said = Engine.sentencesWith(st, (y + 2 * dy) * 20 + x + 2 * dx);
    assert.equal(said.length, 1);
    assert.ok(said[0].target === 2 && said[0].prop === WK.MORE && !said[0].not);
  }
  const st = wordsGame();
  putWord(st, 2, 2, WK.MORE, 1); putIS(st, 3, 2); putWord(st, 4, 2, WK.NOUN, 2);   // MORE IS RED：反过来就是 RED IS MORE（从右往左读）
  assert.equal(Engine.sentencesWith(st, 4 * 1 + 2 * 20).length, 1);
  putWord(st, 2, 6, WK.NOUN, 2); putWord(st, 4, 6, WK.IS, 1); putWord(st, 5, 6, WK.STOP, 1);   // 颜色和 IS 之间断开
  assert.equal(Engine.sentencesWith(st, 5 + 6 * 20).length, 0);
  putWord(st, 2, 10, WK.IS, 1); putWord(st, 3, 10, WK.NOUN, 2); putWord(st, 4, 10, WK.STOP, 3);  // IS 颜色 STOP：顺序不对
  assert.equal(Engine.sentencesWith(st, 4 + 10 * 20).length, 0);
});

test('成句：「颜色 IS」二连对准场上的 MORE，一步给自己成句、马上再走；「IS STOP」四连对准对手颜色，一步让他停一回合', () => {
  const BLUE = 0, YELLOW = 1, RED = 2, GREEN = 3, at = (x, y) => y * 20 + x;
  // 黄方的 MORE 在 (7,2)；蓝方二连「BLUE IS」放在 (5,2)(6,2)
  let st = wordsGame();
  putWord(st, 7, 2, WK.MORE, YELLOW);
  st.board[at(4, 1)] = BLUE; st.players[BLUE].placed = 1;
  st.current = BLUE;
  const i2 = pieceIndex(st, 'I2'), o2 = orientOf(st, 'I2', '0,0,1,0', [WK.NOUN, WK.IS]);
  assert.equal(Engine.applyAction(st, { type: 'place', piece: i2, orient: o2, x: 5, y: 2 }), null);
  assert.ok(st.events.some((e) => e.type === 'rule' && e.prop === WK.MORE && e.target === BLUE && e.player === BLUE));
  assert.equal(st.current, BLUE, '蓝方多走一回合');
  // 这个 MORE 用掉了：别人再用颜色 + IS 对准它也不成句
  assert.equal(st.wordSpent[at(7, 2)], 1);
  putWord(st, 9, 2, WK.NOUN, GREEN); putIS(st, 8, 2);
  assert.equal(Engine.sentencesWith(st, at(9, 2)).length, 0);
  st.board[at(9, 2)] = 0; st.wordKind[at(9, 2)] = 0; st.board[at(8, 2)] = 0; st.wordKind[at(8, 2)] = 0; st.wordOwner[at(9, 2)] = -1;
  const m2 = Engine.legalMoves(st, BLUE)[0];
  assert.equal(Engine.applyAction(st, Object.assign({ type: 'place' }, m2)), null);
  assert.equal(st.current, YELLOW, '然后轮回黄方');

  // 红方的颜色在 (5,2)；黄方四连「IS STOP . .」从 (6,2) 往右放
  st = wordsGame();
  putWord(st, 5, 2, WK.NOUN, RED);
  st.board[at(10, 1)] = YELLOW; st.players[YELLOW].placed = 1;
  st.current = YELLOW;
  const i4 = pieceIndex(st, 'I4'), o4 = orientOf(st, 'I4', '0,0,1,0,2,0,3,0', [WK.IS, WK.STOP, 0, 0]);
  assert.ok(o4 >= 0);
  assert.equal(Engine.applyAction(st, { type: 'place', piece: i4, orient: o4, x: 6, y: 2 }), null);
  assert.ok(st.events.some((e) => e.type === 'rule' && e.prop === WK.STOP && e.target === RED));
  assert.equal(st.current, GREEN, '红方被跳过');
  assert.equal(st.players[RED].free, 1, '红方回来后下一块不用角接');
  for (let k = 0; k < 3; k++) {
    const m = Engine.legalMoves(st, st.current)[0];
    assert.equal(Engine.applyAction(st, Object.assign({ type: 'place' }, m)), null);
  }
  assert.equal(st.current, RED);
  assert.equal(st.events.filter((e) => e.type === 'skip' && e.player === RED).length, 1);
});

test('成句：随机对局能正常结束，只按格子数排名，重放结果一致', () => {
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
    assert.deepEqual([...again.wordKind], [...st.wordKind]);
    const rows = Engine.standings(st);
    for (let k = 1; k < rows.length; k++) assert.ok(rows[k - 1].score >= rows[k].score);
  }
});

test('成句电脑：能用「颜色 IS」给自己成句时就下', () => {
  const BLUE = 0, at = (x, y) => y * 20 + x;
  for (const level of ['normal', 'hard', 'expert']) {
    const st = wordsGame();
    putWord(st, 7, 2, WK.MORE, 1);
    st.board[at(4, 1)] = BLUE; st.players[BLUE].placed = 1;
    st.current = BLUE;
    const m = AI.chooseMove(st, level, { rng: () => 0.3 });
    const ev0 = st.events.length;
    assert.equal(Engine.applyAction(st, Object.assign({ type: 'place' }, m)), null);
    assert.ok(st.events.slice(ev0).some((e) => e.type === 'rule' && e.target === BLUE && e.prop === WK.MORE), level + ' 应当给自己成句');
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

test('成句：FREE 让下一块不用角接（只一次，卡住的人也能再下）；NOT 护盾两轮；STOP 之后送一次 FREE', () => {
  const BLUE = 0, RED = 2, K = Engine.WORD;
  const st = wordsGame();
  st.players[BLUE].done = true;
  Engine._fireSentences(st, RED, [{ target: BLUE, prop: K.FREE, not: false, cells: [] }]);
  assert.equal(st.players[BLUE].free, 1);
  assert.equal(st.players[BLUE].done, false);
  st.current = BLUE;
  const far = Engine.legalMoves(st, BLUE).find((m) => Engine.placementIndices(st, m.piece, m.orient, m.x, m.y).includes(10 * 20 + 10));
  assert.ok(far, '能下到棋盘中央');
  assert.equal(Engine.applyAction(st, Object.assign({ type: 'place' }, far)), null);
  assert.equal(st.players[BLUE].free, 0, '用掉了');
  st.players[RED].skip = 2;
  Engine._fireSentences(st, BLUE, [{ target: RED, prop: K.STOP, not: true, cells: [] }]);
  assert.equal(st.players[RED].skip, 0);
  Engine._fireSentences(st, BLUE, [{ target: RED, prop: K.STOP, not: false, cells: [] }]);
  assert.equal(st.players[RED].skip, 0);
  assert.ok(st.events.some((e) => e.type === 'rule' && e.shielded));
  assert.ok(Engine.isImmune(st, RED, K.STOP));
  for (let i = 0; i < 8; i++) st.actions.push({ type: 'pass' });
  assert.ok(!Engine.isImmune(st, RED, K.STOP));
  Engine._fireSentences(st, BLUE, [{ target: RED, prop: K.STOP, not: false, cells: [] }]);
  assert.equal(st.players[RED].skip, 1);
  assert.equal(st.players[RED].free, 1);
  // 「颜色 IS NOT」读成护盾
  const st2 = wordsGame();
  putWord(st2, 10, 2, K.NOUN, BLUE); putIS(st2, 10, 3); putWord(st2, 10, 4, K.NOT, 3);
  const said = Engine.sentencesWith(st2, 10 + 4 * 20);
  assert.equal(said.length, 1);
  assert.ok(said[0].not && said[0].prop === K.STOP && said[0].target === BLUE);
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
  // 颜色 + 中立 IS + 效果：成句
  const [x, y] = Engine.NEUTRAL_IS[0];
  st.wordKind[y * cols + x - 1] = K.NOUN; st.wordOwner[y * cols + x - 1] = 2;
  st.wordKind[y * cols + x + 1] = K.FREE; st.wordOwner[y * cols + x + 1] = 1;
  assert.equal(Engine.sentencesWith(st, y * cols + x + 1).length, 1);
});

/* ================= 侵占（外圈过半就归你） ================= */

function infectGame() {
  return Engine.createGame(Engine.buildConfig('infect', [0, 1, 2, 3].map((i) => ({ seat: i }))));
}
// 测试用：直接把一块棋子摆到棋盘上（跳过合法性检查），返回它在 state.pieces 里的下标
function infectPut(st, p, cells) {
  const k = st.pieces.length, idx = cells.map(([x, y]) => y * 20 + x);
  st.pieces.push({ owner: p, player: p, piece: -1, size: idx.length, cells: idx });
  idx.forEach((i) => { st.board[i] = p; st.pieceAt[i] = k; });
  return k;
}

test('侵占：放下棋子后，它碰到的对手棋子外圈一半以上是你的颜色，就变成你的；不到一半不变', () => {
  const BLUE = 0, RED = 2;
  // 红方单格在 (5,5)，外圈 4 格。蓝方先占上、左两格（2/4，不过半），再放一块占右边 → 3/4 过半
  const st = infectGame();
  const red = infectPut(st, RED, [[5, 5]]);
  let k = infectPut(st, BLUE, [[5, 4], [4, 4], [4, 5]]);   // 盖住上、左
  assert.deepEqual(Engine.rimShare(st, red, BLUE), { mine: 2, total: 4 });
  assert.equal(Engine._spread(st, k).length, 0, '一半不算过半');
  k = infectPut(st, BLUE, [[6, 5], [7, 5]]);
  const ch = Engine._spread(st, k);
  assert.deepEqual(ch.map((c) => [c.piece, c.from, c.to]), [[red, RED, BLUE]]);
  assert.equal(st.board[5 * 20 + 5], BLUE);
  assert.equal(st.pieces[red].owner, BLUE);
});

test('侵占：大棋子外圈长，要包住更多格才吃得下；棋盘边不算外圈（靠边的棋子更容易被包住）', () => {
  const BLUE = 0, RED = 2;
  // 红方直五在 (5..9, 5)，外圈 12 格；蓝方占上面 5 格 + 左 1 格 = 6/12，不过半
  let st = infectGame();
  const red5 = infectPut(st, RED, [[5, 5], [6, 5], [7, 5], [8, 5], [9, 5]]);
  infectPut(st, BLUE, [[4, 5]]);
  const k = infectPut(st, BLUE, [[5, 4], [6, 4], [7, 4], [8, 4], [9, 4]]);
  assert.deepEqual(Engine.rimShare(st, red5, BLUE), { mine: 6, total: 12 });
  assert.equal(Engine._spread(st, k).length, 0);
  // 贴着上边的红方直五：外圈只有 7 格（下面 5 + 左右 2），蓝方占下面 4 格就过半
  st = infectGame();
  const top = infectPut(st, RED, [[5, 0], [6, 0], [7, 0], [8, 0], [9, 0]]);
  const k2 = infectPut(st, BLUE, [[5, 1], [6, 1], [7, 1], [8, 1]]);
  assert.deepEqual(Engine.rimShare(st, top, BLUE), { mine: 4, total: 7 });
  assert.equal(Engine._spread(st, k2).length, 1);
  assert.equal(st.pieces[top].owner, BLUE);
});

test('侵占：只有刚落子的人能吃子——新棋子自己钻进对手包围里不会被吃；别人的颜色不算你的', () => {
  const BLUE = 0, YELLOW = 1, RED = 2;
  const st = infectGame();
  infectPut(st, RED, [[4, 5]]); infectPut(st, RED, [[6, 5]]); infectPut(st, RED, [[5, 4]]);
  const k = infectPut(st, BLUE, [[5, 5]]);                 // 三面都是红方
  assert.equal(Engine._spread(st, k).length, 0);
  assert.equal(st.pieces[k].owner, BLUE);
  // 黄方单格：外圈两格是红、两格是蓝，蓝方放下后蓝只有 2/4，不过半（红方的格子不算蓝方的）
  const y = infectPut(st, YELLOW, [[10, 10]]);
  infectPut(st, RED, [[10, 9]]); infectPut(st, RED, [[9, 10]]);
  const k2 = infectPut(st, BLUE, [[11, 10], [11, 11], [10, 11]]);
  assert.equal(Engine.rimShare(st, y, BLUE).mine, 2);
  assert.equal(Engine._spread(st, k2).length, 0);
  assert.equal(st.pieces[y].owner, YELLOW);
});

test('侵占：真实落子会报告吃子事件、改变格子颜色；随机对局按棋盘格子排名，重放一致；电脑整局能下完', () => {
  const cfg = Engine.buildConfig('infect', [0, 1, 2, 3].map((i) => ({ seat: i })));
  let total = 0;
  for (let seed0 = 1; seed0 <= 4; seed0++) {
    const st = Engine.createGame(cfg);
    let seed = seed0;
    const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
    while (!st.over) {
      const moves = Engine.legalMoves(st, st.current);
      assert.equal(Engine.applyAction(st, Object.assign({ type: 'place' }, moves[Math.floor(rnd() * moves.length)])), null);
    }
    total += st.events.filter((e) => e.type === 'infect').length;
    const again = Engine.replay(cfg, st.actions);
    assert.deepEqual([...again.board], [...st.board]);
    const rows = Engine.standings(st);
    rows.forEach((r) => assert.equal(r.score, [...st.board].filter((v) => v === r.index).length));
    for (let k = 1; k < rows.length; k++) assert.ok(rows[k - 1].score >= rows[k].score);
    st.pieces.forEach((pc) => pc.cells.forEach((i) => assert.equal(st.board[i], pc.owner)));
  }
  assert.ok(total > 0, '随机对局里也会吃子');
  let seed = 7;
  const rng = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  const st = Engine.createGame(cfg);
  const levels = ['hard', 'normal', 'easy', 'expert'];
  let n = 0;
  while (!st.over && n < 200) {
    const m = AI.chooseMove(st, levels[st.current], { rng });
    assert.equal(Engine.applyAction(st, m ? Object.assign({ type: 'place' }, m) : { type: 'resign' }), null);
    n++;
  }
  assert.ok(st.over);
});

test('侵占电脑：能把对手棋子包过半时去吃', () => {
  const BLUE = 0, RED = 2;
  for (const level of ['normal', 'hard']) {
    const st = infectGame();
    infectPut(st, RED, [[5, 5], [6, 5], [7, 5]]);                  // 红方三连，外圈 8 格
    infectPut(st, BLUE, [[4, 4], [5, 4], [6, 4], [7, 4], [4, 5]]);  // 蓝方已占 4 格（正好一半）；(8,5) 是角接点，补上就过半
    st.players[BLUE].placed = 1;
    st.current = BLUE;
    const m = AI.chooseMove(st, level, { rng: () => 0.3 });
    assert.equal(Engine.applyAction(st, Object.assign({ type: 'place' }, m)), null);
    assert.ok(st.events.some((e) => e.type === 'infect' && e.changes.some((c) => c.to === BLUE)), level + ' 应当吃掉红方三连');
  }
});

test('侵占字块：字块可以放在任何空位（不用角接、不算放过棋子），IS 前面那格的棋子就是句子的名词', () => {
  const BLUE = 0, RED = 2, K = Engine.WORD;
  const st = infectGame();
  const ws = st.set.pieces.findIndex((pc) => pc.id === 'WS'), ww = st.set.pieces.findIndex((pc) => pc.id === 'WW');
  assert.ok(Engine.WORD_TILE[ws] === K.STRONG && Engine.WORD_TILE[ww] === K.WEAK);
  // 默认的走法列表不含字块（哪里都能放，会淹没棋子的走法）；要的时候单独列
  assert.ok(Engine.legalMoves(st, BLUE).every((m) => !Engine.WORD_TILE[m.piece]));
  assert.ok(Engine.legalMoves(st, BLUE, null, true).some((m) => m.piece === ww));
  // 红方单格在 (10,10)；蓝方第一手就把「IS WEAK」从 (11,10) 往右放：读作 RED IS WEAK
  infectPut(st, RED, [[10, 10]]);
  const o = st.set.pieces[ww].orients.findIndex((or) => or.flat.join() === '0,0,1,0' && or.words.join() === [K.IS, K.WEAK].join());
  assert.ok(o >= 0);
  assert.equal(Engine.checkPlacement(st, BLUE, ww, o, 11, 10), null, '不用角接、不用盖起始角');
  assert.equal(Engine.applyAction(st, { type: 'place', piece: ww, orient: o, x: 11, y: 10 }), null);
  assert.equal(st.board[10 * 20 + 11], Engine.BLOCKED);
  assert.equal(st.wordKind[10 * 20 + 11], K.IS);
  assert.equal(st.wordKind[10 * 20 + 12], K.WEAK);
  assert.equal(st.players[BLUE].placed, 0, '字块不算放过棋子');
  assert.ok(!st.players[BLUE].remaining[ww]);
  assert.deepEqual(st.laws.map((l) => [l.target, l.kind]), [[RED, K.WEAK]]);
  assert.ok(st.events.some((e) => e.type === 'law' && e.on.length === 1));
});

test('侵占字块：STRONG 吃别人一半就够、WEAK 被吃一半就够；名词棋子被吃，句子跟着换人；字块格不算外圈', () => {
  const BLUE = 0, YELLOW = 1, RED = 2, K = Engine.WORD;
  const tile = (st, kind, isCell, effCell, noun) => {
    st.board[isCell] = Engine.BLOCKED; st.board[effCell] = Engine.BLOCKED;
    st.wordKind[isCell] = K.IS; st.wordKind[effCell] = kind;
    st.wordTiles.push({ is: isCell, eff: effCell, noun, kind });
    st.laws = Engine.infectLaws(st);
  };
  // 红方单格 (5,5)，外圈 4 格；蓝方只占 2 格（一半）——平常吃不下，红方 WEAK 时吃得下
  let st = infectGame();
  const r1 = infectPut(st, RED, [[5, 5]]);
  const rNoun = infectPut(st, RED, [[15, 15]]);
  tile(st, K.WEAK, 15 * 20 + 16, 15 * 20 + 17, 15 * 20 + 15);    // RED IS WEAK
  infectPut(st, BLUE, [[4, 5]]);
  let k = infectPut(st, BLUE, [[5, 4]]);
  assert.equal(Engine._spread(st, k).length, 1);
  assert.equal(st.pieces[r1].owner, BLUE);
  // STRONG：蓝方 STRONG 时，一半也能吃黄方
  st = infectGame();
  const y1 = infectPut(st, YELLOW, [[5, 5]]);
  infectPut(st, BLUE, [[15, 15]]);
  tile(st, K.STRONG, 15 * 20 + 16, 15 * 20 + 17, 15 * 20 + 15);  // BLUE IS STRONG
  infectPut(st, BLUE, [[4, 5]]);
  k = infectPut(st, BLUE, [[5, 4]]);
  assert.equal(Engine._spread(st, k).length, 1);
  assert.equal(st.pieces[y1].owner, BLUE);
  // 名词棋子被吃：RED IS WEAK 变成 BLUE IS WEAK（吃到诅咒）；字块那一格不算外圈，所以只要包住 3 格中的 2 格以上
  st = infectGame();
  const noun = infectPut(st, RED, [[10, 10]]);
  tile(st, K.WEAK, 10 * 20 + 11, 10 * 20 + 12, 10 * 20 + 10);    // RED IS WEAK，字块在右边
  assert.equal(Engine.rimShare(st, noun, BLUE).total, 3, '字块格不算外圈');
  infectPut(st, BLUE, [[10, 9]]);
  k = infectPut(st, BLUE, [[9, 10]]);
  assert.equal(Engine._spread(st, k).length, 1, 'RED 是 WEAK：3 格里占 2 格就够');
  assert.deepEqual(Engine.infectLaws(st).map((l) => [l.target, l.kind]), [[BLUE, K.WEAK]]);
});

test('侵占电脑：手里有字块、又没子可吃时，会给自己写 STRONG 或给对手写 WEAK', () => {
  const BLUE = 0, RED = 2, K = Engine.WORD;
  const st = infectGame();
  infectPut(st, BLUE, [[0, 0], [1, 0], [0, 1], [1, 1]]); st.players[BLUE].placed = 1;
  infectPut(st, RED, [[15, 15], [16, 15], [15, 16], [16, 16]]); st.players[RED].placed = 1;
  st.current = BLUE;
  const m = AI.chooseMove(st, 'hard', { rng: () => 0.3 });
  assert.ok(Engine.WORD_TILE[m.piece], '应当写一句');
  assert.equal(Engine.applyAction(st, Object.assign({ type: 'place' }, m)), null);
  const law = st.laws[0];
  assert.ok(law && ((law.kind === K.STRONG && law.target === BLUE) || (law.kind === K.WEAK && law.target === RED)));
});
