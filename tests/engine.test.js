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

/* ================= 机关阵（方格、三角块、宝石阵）：推方块、机关，没有吃子 ================= */

// words=false：拿掉开局的机关
function infectGame(words) {
  const cfg = Engine.buildConfig('infect', [0, 1, 2, 3].map((i) => ({ seat: i })));
  if (!words) cfg.layout = [];
  return Engine.createGame(cfg);
}
// 测试用：直接把一块棋子摆到棋盘上（跳过合法性检查），返回它在 state.pieces 里的下标
function infectPut(st, p, cells) {
  const k = st.pieces.length, idx = cells.map(([x, y]) => y * 20 + x);
  st.pieces.push({ owner: p, player: p, piece: -1, size: idx.length, cells: idx });
  idx.forEach((i) => { st.board[i] = p; st.pieceAt[i] = k; });
  return k;
}

test('机关阵：三种棋盘（方格、三角块、宝石阵），被对手围住的棋子不会变色（没有外圈吃子）', () => {
  assert.equal(Engine.MODES.infect.name, '机关阵');
  ['infect', 'infect3', 'infect6'].forEach((m) => {
    assert.equal(Engine.MODES[m].blocks, 'gadgets');
    assert.equal(Engine.MODES[m].family, 'infect');
  });
  assert.equal(Engine.MODES.infect3.shape, 'tri');
  assert.equal(Engine.MODES.infect6.shape, 'hex');
  const BLUE = 0, RED = 2;
  const st = infectGame();
  const red = infectPut(st, RED, [[5, 5]]);
  infectPut(st, BLUE, [[5, 4], [4, 4], [4, 5]]);
  const pv = Engine.previewSpread(st, BLUE, [6 * 20 + 5, 6 * 20 + 6, 5 * 20 + 6]);
  assert.equal(pv.length, 0);
  assert.equal(st.pieces[red].owner, RED);
});

test('机关阵：棋子全被炸光的玩家从起点（或离起点最近的空格）重新开始，不会直接出局', () => {
  const st = infectGame();
  const blue = st.players[0];
  infectPut(st, 1, [[0, 0]]);                   // 起点被别人占了
  blue.placed = 3; blue.wiped = true;
  const moves = Engine.legalMoves(st, 0);
  assert.ok(moves.length > 0);
  moves.forEach((m) => {
    const cells = Engine.placementIndices(st, m.piece, m.orient, m.x, m.y);
    assert.ok(cells.some((c) => c === 1 || c === 20), '盖住离起点最近的空格');
  });
});

/* ---------- 机关阵：棋子把方块推开，方块滑到撞上东西为止；炸弹、颜料、护盾、星星 ---------- */

const at = (x, y) => y * 20 + x;
// 测试用：摆一个方块
function block(st, x, y, kind) {
  st.board[at(x, y)] = Engine.BLOCKED; st.wordKind[at(x, y)] = kind; st.wordOwner[at(x, y)] = -1;
}
// 测试用：落一块棋子并推方块，不检查角接
function place(st, p, cells) {
  const k = infectPut(st, p, cells);
  const pushes = Engine.pushWords(st, st.pieces[k].cells);
  return { k, pushes };
}
const count = (st, kind) => [...st.wordKind].filter((k) => k === kind).length;

test('机关阵：开局 20 个方块（星星、护盾、颜料、炸弹）绕中心转 90° 对称；有种子时每局随机，离起始角远一点', () => {
  const K = Engine.WORD;
  const st = infectGame(true);
  assert.equal([...st.wordKind].filter(Boolean).length, 20);
  assert.deepEqual([K.STAR, K.SHIELD, K.PAINT, K.BOMB].map((k) => count(st, k)), [4, 4, 4, 8]);
  const seen = new Set();
  for (let seed = 1; seed <= 40; seed++) {
    const g = Engine.createGame(Engine.buildConfig('infect', [0, 1, 2, 3].map((i) => ({ seat: i })), { seed }));
    const cells = [...g.wordKind.keys()].filter((i) => g.wordKind[i]);
    assert.equal(cells.length, 20);
    assert.equal(count(g, K.STAR), 4);
    assert.equal(count(g, K.SHIELD), 4);
    assert.equal(count(g, K.PAINT) + count(g, K.BOMB), 12);
    cells.forEach((i) => {
      const x = i % 20, y = (i - x) / 20;
      assert.equal(g.wordKind[x * 20 + (19 - y)], g.wordKind[i], '转 90° 对称');
      assert.ok(Math.min(x, 19 - x) + Math.min(y, 19 - y) >= 6, '离起始角远一点');
    });
    seen.add(JSON.stringify(Engine.gadgetLayout(seed)));
  }
  assert.ok(seen.size > 35);
});

test('机关阵：棋子把贴着的方块推开，方块沿直线滑到碰上东西为止；撞上别的方块就弹弹连锁；两面夹住的不动；试放会还原', () => {
  const K = Engine.WORD, BLUE = 0;
  let st = infectGame();
  block(st, 5, 5, K.STAR);
  block(st, 12, 5, K.SHIELD);
  let r = place(st, BLUE, [[4, 5]]);
  // 星星滑到护盾跟前停下，护盾被撞得接着滑到棋盘边
  assert.deepEqual(r.pushes.map((q) => [q.from, q.to]), [[at(5, 5), at(11, 5)], [at(12, 5), at(19, 5)]]);
  assert.equal(st.wordKind[at(11, 5)], K.STAR);
  assert.equal(st.wordKind[at(19, 5)], K.SHIELD);
  assert.equal(st.board[at(5, 5)], Engine.EMPTY);
  r = place(st, BLUE, [[11, 6]]);
  assert.equal(st.wordKind[at(11, 0)], K.STAR, '从下面推：滑到棋盘上边');
  st = infectGame();
  block(st, 5, 5, K.STAR);
  r = place(st, BLUE, [[4, 5], [4, 6], [5, 6]]);
  assert.equal(r.pushes.length, 0, '两面夹住不动');
  const before = [...st.board], kinds = [...st.wordKind];
  Engine.previewSpread(st, BLUE, [at(6, 5)], () => {});
  assert.deepEqual([...st.board], before);
  assert.deepEqual([...st.wordKind], kinds);
});

// 测试用：和真实落子一样的顺序——推方块 → 炸弹 / 颜料
function placeFull(st, p, cells) {
  const k = infectPut(st, p, cells);
  const pushes = Engine.pushWords(st, st.pieces[k].cells);
  const g = Engine._fireGadgets(st, p, pushes, k);
  return { k, pushes, fired: g.fired, gadget: g.changes };
}

test('机关阵炸弹：推过去停在别人的棋子旁边就爆炸，炸掉贴着的别人的棋子（有护盾的不炸），炸弹用掉后在空地补一个；没碰到人就不炸', () => {
  const K = Engine.WORD, BLUE = 0, RED = 2, YELLOW = 1;
  let st = infectGame();
  const red = infectPut(st, RED, [[10, 4], [10, 5], [10, 6]]);
  const yel = infectPut(st, YELLOW, [[9, 6]]);
  block(st, 8, 6, K.SHIELD);                                   // 黄方单格贴着护盾
  block(st, 5, 5, K.BOMB);
  const before = [...st.board], kinds = [...st.wordKind];
  const pv = Engine.previewSpread(st, BLUE, [at(4, 5)]);
  assert.deepEqual(pv.map((c) => [c.piece, c.to, c.cause]), [[red, -1, 'bomb']]);
  assert.deepEqual([...st.board], before, '试放后还原');
  assert.deepEqual([...st.wordKind], kinds);
  const r = placeFull(st, BLUE, [[4, 5]]);
  assert.equal(r.fired.length, 1);
  assert.equal(r.fired[0].cell, at(9, 5));
  assert.equal(st.pieces[red].owner, -1);
  [[10, 4], [10, 5], [10, 6]].forEach(([x, y]) => assert.equal(st.board[at(x, y)], Engine.EMPTY));
  assert.equal(st.pieces[yel].owner, YELLOW, '贴着护盾的不炸');
  assert.equal(st.wordKind[at(9, 5)], 0, '炸弹用掉了');
  assert.equal(count(st, K.BOMB), 1, '在别处补了一个');
  const sp = r.fired[0].spawn;
  st.topo.edges[sp].concat(st.topo.corners[sp]).forEach((j) => assert.equal(st.board[j], Engine.EMPTY, '补在四周都空着的地方'));
  // 没碰到别人的棋子：只滑过去，不炸
  st = infectGame();
  block(st, 5, 5, K.BOMB);
  const r2 = placeFull(st, BLUE, [[4, 5]]);
  assert.equal(r2.fired.length, 0);
  assert.equal(st.wordKind[at(19, 5)], K.BOMB);
});

test('机关阵颜料：推过去撞上别人的棋子，只把撞上的那一块染成推的人的颜色；颜料用掉后补在交战区；撞墙不生效', () => {
  const K = Engine.WORD, BLUE = 0, RED = 2;
  let st = infectGame();
  const r1 = infectPut(st, RED, [[10, 5], [11, 5]]);
  const r2 = infectPut(st, RED, [[9, 6], [9, 7]]);
  block(st, 5, 5, K.PAINT);
  const r = placeFull(st, BLUE, [[4, 5]]);
  assert.equal(r.fired[0].cell, at(9, 5));
  assert.deepEqual(r.gadget.map((c) => [c.piece, c.to, c.cause]), [[r1, BLUE, 'paint']]);
  assert.equal(st.board[at(11, 5)], BLUE);
  assert.equal(st.board[at(9, 7)], RED, '只是贴着、没被撞上的不变色');
  assert.equal(st.pieces[r1].player, RED, '原主人记着（界面上画原色小圆点）');
  assert.equal(count(st, K.PAINT), 1);
  const sp = r.fired[0].spawn;
  st.topo.edges[sp].concat(st.topo.corners[sp]).forEach((j) => assert.equal(st.board[j], Engine.EMPTY, '补在四周都空着的地方'));
  // 撞上的是自己的棋子：不生效，颜料留在那里
  st = infectGame();
  infectPut(st, BLUE, [[10, 5]]);
  infectPut(st, RED, [[9, 6]]);
  block(st, 5, 5, K.PAINT);
  const r3 = placeFull(st, BLUE, [[4, 5]]);
  assert.equal(r3.fired.length, 0);
  assert.equal(st.wordKind[at(9, 5)], K.PAINT);
  assert.equal(st.board[at(9, 6)], RED);
});

test('机关阵星星：星星归四周 8 格里占得最多的颜色，值 5 分，计入名次', () => {
  const K = Engine.WORD, BLUE = 0, RED = 2;
  const st = infectGame();
  block(st, 10, 10, K.STAR);
  assert.equal(Engine.starOwner(st, at(10, 10)), -1);
  infectPut(st, BLUE, [[9, 9], [10, 9]]);
  infectPut(st, RED, [[11, 11]]);
  assert.equal(Engine.starOwner(st, at(10, 10)), BLUE, '蓝 2 格、红 1 格');
  infectPut(st, RED, [[9, 11], [10, 11]]);
  assert.equal(Engine.starOwner(st, at(10, 10)), RED, '红 3 格');
  infectPut(st, BLUE, [[11, 9]]);
  assert.equal(Engine.starOwner(st, at(10, 10)), -1, '一样多就谁都不算');
  infectPut(st, BLUE, [[9, 10]]);
  assert.equal(Engine.starOwner(st, at(10, 10)), BLUE);
  assert.equal(Engine.starPoints(st, BLUE), Engine.STAR_POINTS);
  const row = Engine.standings(st).find((x) => x.index === BLUE);
  assert.equal(row.score, row.territory + 5);
});

test('机关阵：真实对局里方块会被推动、机关会触发、方块总数不变；重放一致；电脑会推炸弹去炸大块的棋子', () => {
  const K = Engine.WORD;
  let fired = 0, pushes = 0;
  for (let g = 1; g <= 3; g++) {
    const cfg = Engine.buildConfig('infect', [0, 1, 2, 3].map((i) => ({ seat: i })), { seed: g * 17 });
    const st = Engine.createGame(cfg);
    let seed = g;
    const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
    while (!st.over) {
      const m = AI.chooseMove(st, 'normal', { rng: rnd });
      assert.equal(Engine.applyAction(st, m ? Object.assign({ type: 'place' }, m) : { type: 'resign' }), null);
    }
    fired += st.events.filter((e) => e.type === 'gadget').length;
    pushes += st.events.filter((e) => e.type === 'push').length;
    assert.equal([...st.wordKind].filter(Boolean).length, 20, '用掉的都补回来了');
    const again = Engine.replay(cfg, st.actions);
    assert.deepEqual([...again.board], [...st.board]);
    assert.deepEqual([...again.wordKind], [...st.wordKind]);
    const rows = Engine.standings(st);
    rows.forEach((r) => assert.equal(r.score, r.territory + r.stars));
  }
  assert.ok(pushes > 30 && fired > 10, '方块会被推动、机关会触发');
  // 电脑：炸弹和红方的大块在一条线上，从左边推一下就炸
  for (const level of ['normal', 'hard', 'expert']) {
    const st = infectGame();
    infectPut(st, 0, [[0, 0], [1, 1], [2, 2], [3, 3]]); st.players[0].placed = 4;
    infectPut(st, 2, [[11, 4], [11, 5], [11, 6], [12, 5], [12, 4]]);
    block(st, 5, 5, K.BOMB);
    st.current = 0;
    const m = AI.chooseMove(st, level, { rng: () => 0.3 });
    assert.equal(Engine.applyAction(st, Object.assign({ type: 'place' }, m)), null);
    assert.ok(st.events.some((e) => e.type === 'gadget'), level + ' 应当推炸弹');
  }
});

test('机关阵（三角块、宝石阵）：机关按棋盘对称摆（每个座位一样多），离起点远一点；真实对局会推方块、触发机关，重放一致', () => {
  const K = Engine.WORD;
  for (const [mode, ns] of [['infect3', [2, 3, 4]], ['infect6', [3, 4, 6]]]) {
    let pushes = 0, fired = 0;
    for (const n of ns) {
      const cfg = Engine.buildConfig(mode, Engine.MODES[mode].seats.slice(0, n).map((s, i) => ({ seat: i })), { seed: 11 + n });
      const st = Engine.createGame(cfg);
      const cells = [...st.wordKind.keys()].filter((i) => st.wordKind[i]);
      const total = cells.length;
      assert.ok(total >= 12);
      [K.STAR, K.SHIELD, K.PAINT, K.BOMB].forEach((k) => assert.ok(count(st, k) > 0));
      st.players.forEach((pl) => pl.startIdx.forEach((s0) => cells.forEach((c) => assert.ok(!st.topo.edges[s0].includes(c) && c !== s0))));
      let seed = n;
      const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
      while (!st.over) {
        const m = AI.chooseMove(st, 'normal', { rng: rnd });
        assert.equal(Engine.applyAction(st, m ? Object.assign({ type: 'place' }, m) : { type: 'resign' }), null);
      }
      pushes += st.events.filter((e) => e.type === 'push').length;
      fired += st.events.filter((e) => e.type === 'gadget').length;
      assert.equal([...st.wordKind].filter(Boolean).length, total, '用掉的都补回来了');
      const again = Engine.replay(cfg, st.actions);
      assert.deepEqual([...again.board], [...st.board]);
      assert.deepEqual([...again.wordKind], [...st.wordKind]);
    }
    assert.ok(pushes > 10 && fired > 3, mode + '：方块会被推动、机关会触发');
  }
});

test('机关阵（三角块）：方块沿垂直于那条边的直线滑（一步跨边、一步跨尖），滑到碰上东西为止', () => {
  const st = Engine.createGame(Engine.buildConfig('infect3', [0, 1, 2, 3].map((i) => ({ seat: i }))));
  for (let i = 0; i < st.board.length; i++) if (st.wordKind[i]) st.board[i] = Engine.EMPTY;
  st.wordKind.fill(0);
  const T = st.topo, C = T.centroids;
  const mid = T.cells.reduce((a, b) => (Math.hypot(C[a * 2] - T.center[0], C[a * 2 + 1] - T.center[1]) <= Math.hypot(C[b * 2] - T.center[0], C[b * 2 + 1] - T.center[1]) ? a : b));
  for (const pusher of T.edges[mid]) {
    st.board[mid] = Engine.BLOCKED; st.wordKind[mid] = Engine.WORD.BOMB;
    const r = Engine.pushWords(st, [pusher]);
    assert.equal(r.length, 1);
    const to = r[0].to;
    assert.notEqual(to, mid);
    // 终点在 pusher → mid 这条直线上，而且滑到了棋盘边（前面没有空格了）
    const dx = C[mid * 2] - C[pusher * 2], dy = C[mid * 2 + 1] - C[pusher * 2 + 1], len = Math.hypot(dx, dy);
    const vx = C[to * 2] - C[pusher * 2], vy = C[to * 2 + 1] - C[pusher * 2 + 1];
    assert.ok(Math.abs(vx * dy - vy * dx) / len < len * 0.2, '在直线上');
    assert.ok((vx * dx + vy * dy) / len > len * 3, '滑出去好几格');
    st.board[to] = Engine.EMPTY; st.wordKind[to] = 0;
  }
});

/* ---------- 推字（宝石阵）：钉住的 IS，贴着同一个 IS 的颜色和效果字连成句子 ---------- */

function hexGame(n, seed) {
  return Engine.createGame(Engine.buildConfig('hexwords', Engine.MODES.hexwords.seats.slice(0, n).map((s, i) => ({ seat: i })), { seed }));
}

test('推字：3、4、6 方的摆法都按棋盘对称照搬（每个座位的字一样多），开局没有句子，IS 推不动', () => {
  const K = Engine.WORD;
  for (const n of [3, 4, 6]) {
    for (const seed of [1, 2, 3]) {
      const st = hexGame(n, seed);
      const kinds = [...st.wordKind];
      assert.equal(kinds.filter((k) => k === K.NOUN).length, n);
      assert.equal(kinds.filter((k) => k === K.IS).length, 2 * n + 1, '每片两个 IS，中心一个');
      Engine.WORD_EFFECTS.forEach((e) => assert.equal(kinds.filter((k) => k === e).length % n, 0, '每种效果字的个数是人数的倍数'));
      assert.deepEqual(st.laws, []);
      for (let q = 0; q < n; q++) assert.ok(kinds.some((k, i) => k === K.NOUN && st.wordOwner[i] === q));
    }
  }
  // IS 钉住：贴着 IS 放棋子，IS 不动
  const st = hexGame(4, 5);
  const hub = [...st.wordKind.keys()].find((i) => st.wordKind[i] === K.IS);
  const nb = st.topo.edges[hub].find((c) => st.board[c] === Engine.EMPTY);
  const pushes = Engine.pushWords(st, [nb]);
  assert.ok(!pushes.some((q) => q.from === hub));
  assert.equal(st.wordKind[hub], K.IS);
});

test('推字：棋子把字沿六边形的直线推到底；贴着同一个 IS 的颜色名字或棋子和效果字都成句', () => {
  const K = Engine.WORD, BLUE = 0, RED = 2;
  const st = hexGame(4, 9);
  for (let i = 0; i < st.board.length; i++) if (st.wordKind[i]) st.board[i] = Engine.EMPTY;
  st.wordKind.fill(0); st.wordOwner.fill(-1);
  const T = st.topo, step = (c, k) => T.across[c][k];
  const put = (c, kind, owner = -1) => { st.board[c] = Engine.BLOCKED; st.wordKind[c] = kind; st.wordOwner[c] = owner; };
  const hub = T.cells.find((c) => T.centerDist[c] < 1e-6) ?? T.cells[Math.floor(T.cells.length / 2)];
  put(hub, K.IS);
  // 名字贴在 IS 的一个面上，效果字在另一条线上隔两格：从外面推一下就滑过来贴住 IS
  const nameCell = step(hub, 0);
  put(nameCell, K.NOUN, RED);
  const far = step(step(step(hub, 2), 2), 2);
  put(far, K.SAFE);
  assert.deepEqual(Engine.infectLaws(st), []);
  const pusher = step(far, 2);
  const pushes = Engine.pushWords(st, [pusher]);
  assert.equal(pushes.length, 1);
  assert.equal(pushes[0].to, step(hub, 2), '滑到贴着 IS 才停');
  st.laws = Engine.infectLaws(st);
  assert.deepEqual(st.laws.map((l) => [l.target, l.kind]), [[RED, K.SAFE]]);
  // 蓝方的棋子贴上同一个 IS：也拿到 SAFE
  const blueCell = step(hub, 4);
  st.board[blueCell] = BLUE;
  st.laws = Engine.infectLaws(st);
  assert.deepEqual(st.laws.map((l) => [l.target, l.kind]).sort(), [[RED, K.SAFE], [BLUE, K.SAFE]].sort());
});

// 测试用：清空推字棋盘上的字，在 IS 旁边给 target 颜色摆一句「名字 IS 效果」
function lawBoard(seed) {
  const st = hexGame(4, seed);
  for (let i = 0; i < st.board.length; i++) if (st.wordKind[i]) st.board[i] = Engine.EMPTY;
  st.wordKind.fill(0); st.wordOwner.fill(-1);
  return st;
}
function giveLaw(st, target, kind, hub) {
  const K = Engine.WORD, T = st.topo;
  const put = (c, k, owner = -1) => { st.board[c] = Engine.BLOCKED; st.wordKind[c] = k; st.wordOwner[c] = owner; };
  put(hub, K.IS); put(T.across[hub][0], K.NOUN, target); put(T.across[hub][3], kind);
  st.laws = Engine.infectLaws(st);
  st.players.forEach((pl, q) => { pl.tele = st.laws.some((l) => l.target === q && l.kind === K.TELE); });
}
function hexPut(st, p, cells) {
  const k = st.pieces.length;
  st.pieces.push({ owner: p, player: p, piece: -1, size: cells.length, cells });
  cells.forEach((i) => { st.board[i] = p; st.pieceAt[i] = k; });
  return k;
}

test('推字：字撞上别的字会弹弹连锁，被撞的字接着滑；IS 钉住不动，连锁到 IS 就停', () => {
  const K = Engine.WORD;
  const st = lawBoard(9), T = st.topo;
  const line = (c) => { const a = [c]; for (let i = 1; i < 8 && a[i - 1] >= 0; i++) a.push(T.across[a[i - 1]][1]); return a; };
  const a = T.cells.map(line).find((l) => l.length === 8 && l.every((c) => c >= 0));
  const put = (c, k) => { st.board[c] = Engine.BLOCKED; st.wordKind[c] = k; st.wordOwner[c] = -1; };
  put(a[1], K.MORE); put(a[3], K.TELE); put(a[7], K.IS);
  const pushes = Engine.pushWords(st, [a[0]]);
  assert.deepEqual(pushes.map((q) => [q.from, q.to]), [[a[1], a[2]], [a[3], a[6]]]);
  assert.equal(st.wordKind[a[2]], K.MORE);
  assert.equal(st.wordKind[a[6]], K.TELE);
  assert.equal(st.wordKind[a[7]], K.IS, 'IS 不动');
});

test('推字效果：WEAK 的颜色被别人的新棋子边贴着就归他（抢一次 WEAK 就飞走）；SAFE 不受 WEAK 影响；试放会还原', () => {
  const K = Engine.WORD, BLUE = 0, RED = 1;
  const st = lawBoard(3), T = st.topo;
  const hub = T.cells[10];
  giveLaw(st, RED, K.WEAK, hub);
  const far = T.cells.find((c) => T.edges[c].length === 6 && T.edges[c].every((e) => T.edges[e].length === 6 && st.board[e] === Engine.EMPTY) && T.edges[c].every((e) => !T.edges[e].includes(hub)) && c !== hub && !T.edges[hub].includes(c) && T.cells.indexOf(c) > 200);
  const red = hexPut(st, RED, [far]);
  const nb = T.edges[far][0];
  const pv = Engine.previewSpread(st, BLUE, [nb]);
  assert.deepEqual(pv.map((c) => [c.piece, c.to, c.cause]), [[red, BLUE, 'weak']]);
  assert.equal(st.pieces[red].owner, RED, '试放后还原');
  // 抢过一次：这句的 WEAK 被震飞到别处，句子断开；试放后放回原处
  const weakCell = T.across[hub][3];
  let seen = null;
  Engine.previewSpread(st, BLUE, [nb], (s) => {
    seen = { here: s.wordKind[weakCell], weakLaws: s.laws.filter((l) => l.kind === K.WEAK).length, weakWords: [...s.wordKind].filter((k) => k === K.WEAK).length };
  });
  assert.deepEqual(seen, { here: 0, weakLaws: 0, weakWords: 1 });
  assert.equal(st.wordKind[weakCell], K.WEAK, '试放后 WEAK 回到原处');
  assert.equal(st.laws.filter((l) => l.kind === K.WEAK).length, 1);
  giveLaw(st, RED, K.SAFE, T.cells[40]);
  st.laws = Engine.infectLaws(st);
  assert.equal(Engine.previewSpread(st, BLUE, [nb]).length, 0, 'SAFE 不被抢');
});

test('推字效果：RICH 每下一块 +2 分；MORE 每回合多下一块；TELE 不用角接', () => {
  const K = Engine.WORD;
  // 真实对局：把句子直接塞进局面，看 applyAction 的结果
  const run = (kind) => {
    const st = lawBoard(5);
    const hub = st.topo.cells.find((c) => st.topo.across[c].every((x) => x >= 0) && st.players.every((pl) => pl.startIdx.every((s0) => Math.abs(s0 - c) > 60)));
    giveLaw(st, 0, kind, hub);
    return st;
  };
  let st = run(K.RICH);
  let m = Engine.legalMoves(st, 0)[0];
  assert.equal(Engine.applyAction(st, Object.assign({ type: 'place' }, m)), null);
  assert.equal(st.points[0], Engine.RICH_POINTS);
  assert.ok(st.events.some((e) => e.type === 'rich' && e.player === 0));
  assert.equal(Engine.standings(st).find((r) => r.index === 0).score, Engine.territory(st, 0) + Engine.RICH_POINTS);
  st = run(K.MORE);
  m = Engine.legalMoves(st, 0)[0];
  Engine.applyAction(st, Object.assign({ type: 'place' }, m));
  assert.equal(st.current, 0, 'MORE：再下一块');
  m = Engine.legalMoves(st, 0)[0];
  Engine.applyAction(st, Object.assign({ type: 'place' }, m));
  assert.equal(st.current, 1, '多下的那一块之后不再续');
  st = run(K.TELE);
  m = Engine.legalMoves(st, 0)[0];
  Engine.applyAction(st, Object.assign({ type: 'place' }, m));
  while (st.current !== 0) Engine.applyAction(st, Object.assign({ type: 'place' }, Engine.legalMoves(st, st.current)[0]));
  assert.ok(st.players[0].tele);
  const far = Engine.legalMoves(st, 0).filter((mv) => {
    const cells = Engine.placementIndices(st, mv.piece, mv.orient, mv.x, mv.y);
    return cells.every((c) => st.topo.corners[c].every((x) => st.board[x] !== 0));
  });
  assert.ok(far.length > 0, 'TELE：不贴着自己的角也能下');
});

test('推字：真实对局（3、4、6 方）能下完，字会被推动、句子会变化，重放一致', () => {
  for (const n of [3, 4, 6]) {
    const cfg = Engine.buildConfig('hexwords', Engine.MODES.hexwords.seats.slice(0, n).map((s, i) => ({ seat: i })), { seed: 40 + n });
    const st = Engine.createGame(cfg);
    let seed = n;
    const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
    while (!st.over) {
      const m = AI.chooseMove(st, 'normal', { rng: rnd });
      assert.equal(Engine.applyAction(st, m ? Object.assign({ type: 'place' }, m) : { type: 'resign' }), null);
    }
    assert.ok(st.events.some((e) => e.type === 'push'), n + ' 方：字会被推动');
    assert.ok(st.events.some((e) => e.type === 'law'), n + ' 方：句子会变化');
    const again = Engine.replay(cfg, st.actions);
    assert.deepEqual([...again.board], [...st.board]);
    assert.deepEqual([...again.wordKind], [...st.wordKind]);
    const rows = Engine.standings(st);
    rows.forEach((r) => assert.equal(r.score, r.territory + st.points[r.index]));
  }
});

/* ---------- 空岛床战 ---------- */

function siegeGame(n, seed) {
  const cfg = Engine.buildConfig('siege', Engine.MODES.siege.seats.slice(0, n).map((s, i) => ({ seat: i })), { seed: seed || 1 });
  return { cfg, st: Engine.createGame(cfg) };
}
const W = Engine.WORD, I = Engine.ITEM;
function putBlock(st, at, kind, owner, hp) {
  st.board[at] = Engine.BLOCKED; st.wordKind[at] = kind; st.wordOwner[at] = owner == null ? -1 : owner;
  if (st.siege && st.siege.hp) st.siege.hp[at] = hp || (kind === W.OBSIDIAN ? 2 : 1);
}
function putPiece(st, owner, pieceIdx, cells) {
  const pid = st.siege.pieces.length;
  st.siege.pieces.push({ id: pid, owner, piece: pieceIdx, cells: cells.slice(), alive: true });
  cells.forEach((ci) => { st.board[ci] = owner; st.siege.pieceAt[ci] = pid; });
  st.players[owner].placed++;
  return pid;
}

test('空岛床战：宏大群岛（2人30×30、4人34×34），远距基地、2×2床、三资源初始、钻石/绿宝石圣岛与中央火药桶', () => {
  for (const n of [2, 4]) {
    const { st } = siegeGame(n);
    const size = n === 2 ? 30 : 34;
    assert.equal(st.topo.cols, size);
    const sg = st.siege;
    const isl = st.topo.cells.filter((i) => sg.island[i] === 1).length;
    assert.ok(isl > 160 && isl < size * size / 2, '广袤虚空与多层次浮岛群');
    st.players.forEach((pl, p) => {
      assert.equal(pl.core.length, 4, '2×2 对称大床');
      pl.core.forEach((i) => { assert.equal(st.wordKind[i], W.CORE); assert.equal(st.wordOwner[i], p); assert.ok(sg.island[i] === 1); });
      assert.equal(pl.coreRing.length, 8, '8 格床边出发圈');
      assert.equal(pl.gold, Engine.SIEGE.GOLD_START);
      assert.equal(pl.dia, 0);
      assert.equal(pl.em, 0);
    });
    const b0 = st.players[0].core[0], b1 = st.players[1].core[0];
    const dist = Math.abs((b0 % size) - (b1 % size)) + Math.abs(Math.floor(b0 / size) - Math.floor(b1 / size));
    assert.ok(dist >= 24, '队伍间距离足够远，需要跨虚空搭桥');
    assert.equal(sg.gens.filter((g) => g.kind === 'diamond').length, n);
    assert.equal(sg.gens.filter((g) => g.kind === 'emerald').length, 1);
    assert.equal(sg.spawners.length, n, '中央圣岛火药桶刷新点');
    sg.spawners.forEach((sp) => assert.equal(st.wordKind[sp.cell], W.KEG));
    const ring = new Set(st.players[0].coreRing);
    const moves = Engine.legalMoves(st, 0);
    assert.ok(moves.length > 0);
    moves.forEach((m) => assert.ok(Engine.placementIndices(st, m.piece, m.orient, m.x, m.y).some((c) => ring.has(c))));
  }
});

test('空岛床战：8 向搭桥蛋（直线+斜线）与 8 向火球炸毁石桥触发断桥坠落；石墙替床挡 1 发火球', () => {
  const { st } = siegeGame(4, 2);
  const me = st.players[0], sg = st.siege, c = st.topo.cols;
  // 1) 8 向搭桥蛋：直线 (5,2)->(6..9,2) 与斜线 (4,5)->(5,6)? 先试 (5,4) 斜角 (6,5)
  putPiece(st, 0, 0, [2 * c + 5]); // (5,2) 东缘
  const orthoStart = 2 * c + 6;
  assert.equal(Engine.bridgeRay(st, 0, orthoStart).length, Engine.SIEGE.BRIDGE_LEN, '直线铺 4 格石桥');
  putPiece(st, 0, 0, [4 * c + 4]); // (4,4) 斜角点 (5,5) 是虚空（切角）
  const diagVoid = 5 * c + 5;
  assert.equal(sg.island[diagVoid], 0);
  const dRay = Engine.bridgeRay(st, 0, diagVoid);
  assert.ok(dRay.length >= 2 && dRay[1] === 6 * c + 6, '纯斜角自动沿斜线铺石桥');
  // withItem 试算与克隆隔离
  const seen = Engine.withItem(st, { k: I.BRIDGE, at: orthoStart }, (s, bad) => {
    assert.equal(bad, null);
    return [s.siege.island[orthoStart], s.siege.island[orthoStart + 3], s.players[0].gold];
  });
  assert.deepEqual(seen, [2, 2, 0]);
  assert.equal(sg.island[orthoStart], 0, 'withItem 不污染原状态');
  assert.equal(me.gold, 2);

  // 2) 火球炸毁石桥（island 2->0）并引发断桥坠落
  const row = 12;
  for (let x = 0; x < c; x++) { const i = row * c + x; sg.island[i] = 0; st.board[i] = Engine.EMPTY; st.wordKind[i] = 0; st.wordOwner[i] = -1; sg.pieceAt[i] = -1; }
  sg.island[row * c + 6] = 2; sg.island[row * c + 7] = 2; // 敌方石桥
  const pMid = putPiece(st, 1, 0, [row * c + 7]);        // 站在石桥上
  const pTail = putPiece(st, 1, 0, [row * c + 9]);       // 悬空只靠角接 pMid（改成角接）
  st.board[row * c + 9] = Engine.EMPTY; sg.pieceAt[row * c + 9] = -1; sg.pieces[pTail].alive = false;
  const pTail2 = putPiece(st, 1, 0, [(row + 1) * c + 8]); // 角接 (7,12)，纯虚空
  putPiece(st, 0, 0, [row * c + 2]);
  me.gold = 12;
  const fireStart = row * c + 3;
  const fray = Engine.fireballRay(st, 0, fireStart);
  assert.ok(fray && fray.impact === row * c + 7, '火球命中 4 格外的敌方棋子');
  const m0 = Engine.legalMoves(st, 0)[0];
  assert.equal(Engine.applyAction(st, Object.assign({ type: 'place', item: { k: I.FIREBALL, at: fireStart } }, m0)), null);
  assert.equal(sg.island[row * c + 6], 0, '火球炸碎石桥回虚空');
  assert.equal(sg.island[row * c + 7], 0, '爆心石桥也变回虚空');
  assert.equal(sg.pieces[pMid].alive, false, '命中棋子炸碎');
  assert.equal(sg.pieces[pTail2].alive, false, '断桥后方悬空棋子连锁坠海');
  assert.ok(st.lastMove.siege.some((e) => e.type === 'collapse'));

  // 3) 护床机制：石墙替床挡 1 发火球（breach），第二发火球直击裸床拆床！
  const { st: s2 } = siegeGame(4, 3);
  const q = s2.players[1];
  const r0 = 2 * c + (c - 5); // P1 床左侧床环
  assert.ok(q.coreRing.includes(r0));
  putBlock(s2, r0, W.STONE, 1);
  s2.siege.island[r0 - 4] = 2;
  putPiece(s2, 0, 0, [r0 - 4]);
  s2.players[0].gold = 12;
  const mv1 = Engine.legalMoves(s2, 0)[0];
  assert.equal(Engine.applyAction(s2, Object.assign({ type: 'place', item: { k: I.FIREBALL, at: r0 - 3 } }, mv1)), null);
  assert.equal(s2.wordKind[r0], 0, '外层石墙被火球炸碎');
  assert.equal(q.coreAlive, true, '石墙替床吸收了本次爆炸');
  assert.ok(s2.lastMove.siege.some((e) => e.type === 'breach' && e.victim === 1 && e.by === 'wall'));
  // 轮回 P0 再射一发火球：床已裸露直接拆床！
  s2.current = 0; s2.players[0].gold = 12;
  const mv2 = Engine.legalMoves(s2, 0)[0];
  assert.equal(Engine.applyAction(s2, Object.assign({ type: 'place', item: { k: I.FIREBALL, at: r0 - 3 } }, mv2)), null);
  assert.equal(q.coreAlive, false, '第二发火球直接炸毁裸床');
  assert.ok(s2.lastMove.siege.some((e) => e.type === 'bed' && e.victim === 1 && e.how === 'fire'));
  assert.equal(s2.players[0].dia, 1, '破床获得 +1💎 赏金');
});

test('空岛床战：黑曜石(2血+防超炸+禁珍珠)、抛投超级炸弹(穿石墙碎黑曜石)、基地陷阱与锋利升级', () => {
  const { st } = siegeGame(4, 4);
  const c = st.topo.cols, q = st.players[1];
  const r0 = 2 * c + (c - 5);
  // 1) 黑曜石 2 血：第 1 发火球裂开剩 1 血，且周围 2 格禁止敌方珍珠落点
  putBlock(st, r0, W.OBSIDIAN, 1, 2);
  st.siege.island[r0 - 4] = 2;
  putPiece(st, 0, 0, [r0 - 4]);
  st.players[0].gold = 12; st.players[0].em = 6;
  const pMask = Engine.pearlMask(st.board, st.topo, 0, st.wordKind, st.wordOwner);
  assert.equal(pMask[r0 - 2], 0, '黑曜石周围 2 格禁止敌方末影珍珠落点');
  const mv1 = Engine.legalMoves(st, 0)[0];
  assert.equal(Engine.applyAction(st, Object.assign({ type: 'place', item: { k: I.FIREBALL, at: r0 - 3 } }, mv1)), null);
  assert.equal(st.wordKind[r0], W.OBSIDIAN, '黑曜石扛住 1 发火球未碎');
  assert.equal(st.siege.hp[r0], 1, '黑曜石剩 1 点血');
  assert.equal(q.coreAlive, true);

  // 2) 抛投超级炸弹：落点距前线 ≤ 3 格，一击粉碎黑曜石（黑曜石替床挡住这一次）
  st.current = 0; st.players[0].em = 6;
  st.siege.island[r0 - 2] = 2;
  putPiece(st, 0, 0, [r0 - 2]);
  const mv2 = Engine.legalMoves(st, 0)[0];
  assert.equal(Engine.applyAction(st, Object.assign({ type: 'place', item: { k: I.MEGATNT, at: r0 } }, mv2)), null);
  assert.equal(st.wordKind[r0], 0, '超级炸弹一击粉碎黑曜石');
  assert.equal(q.coreAlive, true, '黑曜石成功替床挡下超级炸弹');
  assert.ok(st.lastMove.siege.some((e) => e.type === 'breach' && e.by === 'obsidian'));

  // 3) 换放石墙再用超级炸弹：超级炸弹直接穿透石墙破床！
  st.current = 0; st.players[0].em = 6;
  putBlock(st, r0, W.STONE, 1);
  const mv3 = Engine.legalMoves(st, 0)[0];
  assert.equal(Engine.applyAction(st, Object.assign({ type: 'place', item: { k: I.MEGATNT, at: r0 } }, mv3)), null);
  assert.equal(q.coreAlive, false, '超级炸弹穿透石墙直接拆床');

  // 4) 基地陷阱：埋在床环上，敌方贴床入侵时瞬间震碎入侵棋子并保住床，奖励 +2🪙
  const { st: s3 } = siegeGame(4, 5);
  const victim = s3.players[0];
  victim.trap = true;
  const gBefore = victim.gold;
  const target = victim.coreRing[0];
  const diag = s3.topo.corners[target].find((k) => s3.board[k] === Engine.EMPTY && !victim.coreRing.includes(k) && !s3.topo.edges[k].some((e) => victim.coreRing.includes(e)));
  putPiece(s3, 1, 0, [diag]);
  s3.current = 1;
  const hit = Engine.legalMoves(s3, 1).find((mv) => Engine.placementIndices(s3, mv.piece, mv.orient, mv.x, mv.y).includes(target));
  assert.ok(hit);
  assert.equal(Engine.applyAction(s3, Object.assign({ type: 'place' }, hit)), null);
  assert.equal(victim.trap, false, '基地陷阱已触发消耗');
  assert.equal(victim.coreAlive, true, '基地陷阱保住了床');
  assert.equal(victim.gold, gBefore + 2, '基地陷阱奖励 +2🪙');
  assert.ok(s3.lastMove.siege.some((e) => e.type === 'trap' && e.victim === 1 && e.owner === 0));

  // 5) 锋利升级：敌方踩在石桥(2)上的棋子对无锋利者稳固，对持⚔️锋利者脆化可一碰即碎
  const brgCell = 12 * c + 6;
  s3.siege.island[brgCell] = 2;
  const pidBrg = putPiece(s3, 0, 0, [brgCell]);
  assert.equal(Engine.isFragilePiece(s3, pidBrg, 1), false, '无锋利时石桥棋子稳固');
  s3.players[1].sharp = true;
  assert.equal(Engine.isFragilePiece(s3, pidBrg, 1), true, '持⚔️锋利时敌方石桥棋子脆化');
  assert.equal(Engine.cleanItem({ k: 10, at: 5, extra: 1 }).extra, undefined);
  assert.equal(Engine.cleanItem({ k: 11 }), null);
});

test('空岛床战：三幕进程（R8绿宝石狂潮、R18/R20全床碎裂与虚空风暴预警+外围岛屿崩塌）', () => {
  const { st } = siegeGame(2, 6);
  // 推演到第 18 轮全床碎裂后，验证 stormWarningCells 预警及下一轮风暴真实吞噬外圈陆地
  let guard = 0;
  while (!st.over && st.siege.round < st.siege.suddenDeath && guard++ < 200) {
    const m = AI.chooseMove(st, 'easy');
    Engine.applyAction(st, m ? Object.assign({ type: 'place' }, m) : { type: 'resign' });
  }
  assert.equal(st.siege.surgeTriggered, true, '第 8 轮触发绿宝石狂潮');
  if (!st.over) {
    assert.equal(st.siege.suddenTriggered, true, '第 18 轮触发全床碎裂');
    assert.ok(st.players.every((q) => !q.coreAlive));
    const warn = Engine.stormWarningCells(st);
    assert.ok(warn.length > 0, '碎床当轮即给出下一轮虚空风暴预警');
    const prevRound = st.siege.round;
    while (!st.over && st.siege.round === prevRound && guard++ < 220) {
      const m = AI.chooseMove(st, 'easy');
      Engine.applyAction(st, m ? Object.assign({ type: 'place' }, m) : { type: 'resign' });
    }
    if (!st.over) {
      assert.ok(st.siege.stormLayer >= 2, '进入风暴轮后外圈陆地崩塌沉入虚空');
      assert.equal(st.siege.island[warn[0]], 0, '预警格已真实坍缩为虚空');
    }
  }
});

test('空岛床战：电脑完整对局（2、4 人）使用三资源商店与团队升级，重放与记录完全一致（含石桥、黑曜石血量与风暴）', () => {
  const Record = require('../js/record.js');
  for (const n of [2, 4]) {
    const { cfg, st } = siegeGame(n, 7 + n);
    let seed = n * 13 + 7;
    const rnd = () => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return seed / 0x80000000; };
    let guard = 0;
    while (!st.over && guard++ < 400) {
      const m = AI.chooseMove(st, 'normal', { rng: rnd });
      assert.equal(Engine.applyAction(st, m ? Object.assign({ type: 'place' }, m) : { type: 'resign' }), null);
    }
    assert.ok(st.over);
    assert.ok(st.events.some((e) => e.type === 'item'), n + ' 人：买过道具或升级');
    assert.ok(st.actions.some((a) => a.item), '记录里有商店动作');
    const again = Engine.replay(cfg, st.actions);
    assert.ok(again.over);
    assert.deepEqual([...again.board], [...st.board]);
    assert.deepEqual([...again.wordKind], [...st.wordKind]);
    assert.deepEqual([...again.siege.island], [...st.siege.island], '重放石桥与风暴地形完全一致');
    assert.deepEqual([...again.siege.hp], [...st.siege.hp], '重放黑曜石血量完全一致');
    const rec = Record.fromGame(cfg, st.actions);
    assert.ok(rec);
    const back = Record.stateAt(rec);
    assert.deepEqual([...back.board], [...st.board]);
    assert.deepEqual([...back.siege.island], [...st.siege.island]);
    const rows = Engine.standings(st);
    for (let i = 1; i < rows.length; i++) assert.ok(rows[i - 1].alive >= rows[i].alive, '存活者排在出局者前面');
  }
});
