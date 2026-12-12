/*
 * 角斗士棋（BlockTurf）规则引擎：棋盘拓扑、落子合法性、走法生成、轮转与计分。
 * 同时支持方格棋盘与三角格（六边形）棋盘。不依赖 DOM，可在浏览器和 Node 中运行。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./pieces.js'));
  else root.BlokusEngine = factory(root.BlokusPieces);
})(typeof self !== 'undefined' ? self : this, function (Pieces) {
  'use strict';

  var SETS = Pieces.SETS;
  var EMPTY = -1;
  var BLOCKED = -2;

  var FOUR = [
    { color: 'blue', label: '蓝' },
    { color: 'yellow', label: '黄' },
    { color: 'red', label: '红' },
    { color: 'green', label: '绿' }
  ];

  // 宝石阵：最多 6 方，按棋盘一圈的顺序（左上起顺时针）
  var SIX = [
    { color: 'blue', label: '蓝' },
    { color: 'yellow', label: '黄' },
    { color: 'red', label: '红' },
    { color: 'green', label: '绿' },
    { color: 'violet', label: '紫' },
    { color: 'orange', label: '橙' }
  ];

  var MODES = {
    // 标准盘：四个角按顺时针分配，固定按 蓝 → 黄 → 红 → 绿 行棋
    classic: {
      name: '标准',
      shape: 'square',
      size: 20,
      seats: [
        { color: 'blue', label: '蓝', start: [0, 0] },
        { color: 'yellow', label: '黄', start: [19, 0] },
        { color: 'red', label: '红', start: [19, 19] },
        { color: 'green', label: '绿', start: [0, 19] }
      ]
    },
    // 双人盘：14×14，起点在棋盘内侧
    duo: {
      name: '双人',
      shape: 'square',
      size: 14,
      seats: [
        { color: 'violet', label: '紫', start: [4, 4] },
        { color: 'orange', label: '橙', start: [9, 9] }
      ]
    },
    // 三角块：六边形棋盘，6 个公共起点；人数越少棋盘越小
    trigon: {
      name: '三角块',
      shape: 'tri',
      sizeFor: { 2: 7, 3: 8, 4: 9 },
      seats: FOUR
    },
    // 立体：N×N 地面、限高的空间，棋子受重力竖直落下；各自从地面的一个角出发
    cube: {
      name: '立体',
      shape: 'cube',
      sizeFor: { 2: 5, 3: 6, 4: 7 },
      height: 5,
      seats: FOUR
    },
    // 三棱柱：六边形三角格地面，一格是一个三棱柱，同样受重力堆叠；各自从六边形的一个角出发
    prism: {
      name: '三棱柱',
      shape: 'prism',
      sizeFor: { 2: 3, 3: 3, 4: 4 },
      heightFor: { 2: 5, 3: 6, 4: 4 },
      seats: FOUR
    },
    // 宝石阵（Gemblo）：六边形格的原版棋盘。6 方用整块棋盘，4 方、3 方只用棋盘中划出的区域
    gemblo: {
      name: '宝石阵',
      shape: 'hex',
      sizeFor: { 3: 3, 4: 4, 6: 6 },
      counts: [3, 4, 6],
      // 原版只比剩下的格子数，没有全部放完的奖励分
      bonus: false,
      seats: SIX
    },
    // 空岛床战：很大的浮空群岛（2 人 40×40、4 人 48×48）。下层是棋子铺成的路和桥（原版的角接规则），上层是从床发射的东西和方块上的东西
    siege: {
      name: '空岛床战',
      shape: 'square',
      board: 'sky',
      sizeFor: { 2: 40, 4: 48 },
      counts: [2, 4],
      bonus: false,
      siege: true,
      seats: [
        { color: 'blue', label: '蓝' },
        { color: 'yellow', label: '黄' },
        { color: 'red', label: '红' },
        { color: 'green', label: '绿' }
      ]
    },
    // 机关阵：棋盘上摆着定时炸弹。方格（infect）、三角（infect3）、宝石阵（infect6）三种棋盘，
    // 界面上是同一个模式里选棋盘。按棋盘上占的格子数排名
    infect: {
      name: '机关阵',
      shape: 'square',
      size: 20,
      infect: true,
      blocks: 'bombs',
      family: 'infect',
      seats: [
        { color: 'blue', label: '蓝', start: [0, 0] },
        { color: 'yellow', label: '黄', start: [19, 0] },
        { color: 'red', label: '红', start: [19, 19] },
        { color: 'green', label: '绿', start: [0, 19] }
      ]
    },
    infect3: {
      name: '机关阵·三角',
      shape: 'tri',
      sizeFor: { 2: 7, 3: 8, 4: 9 },
      infect: true,
      blocks: 'bombs',
      family: 'infect',
      seats: FOUR
    },
    infect6: {
      name: '机关阵·宝石阵',
      shape: 'hex',
      sizeFor: { 3: 3, 4: 4, 6: 6 },
      counts: [3, 4, 6],
      bonus: false,
      infect: true,
      blocks: 'bombs',
      family: 'infect',
      seats: SIX
    }
  };

  /* ================= 机关阵：定时机关 ================= */

  // 棋盘上摆着四种定时机关（占一格，不能在上面落子）：💣 炸弹、🎨 颜料、⭐ 星星、🛡️ 护盾。四种的点法、推法、倒数都一样：
  //   点着 / 抢走：新棋子边贴着机关，机关就归你。没点着的从引信 FUSE（= 人数）开始倒数；已经点着的抢过来，引信接着走。
  //   推：只被新棋子一格贴着的机关会被推开，沿直线滑到撞上东西为止；撞上别的机关就像台球一样把它弹出去。
  //       推动、弹出去的机关也都归你、都点着。
  //   倒数：之后每过一手（谁下都算）点着的机关引信减 1，减到 0 就生效——每个人（包括点它的人）都正好还有一手应对。
  //   生效（范围都是机关格和四周一圈：边贴 + 角贴）：
  //     💣 炸弹：圈里不是主人的棋子整块炸掉、回到原主人手上（之后可以重新下）；圈里别的机关跟着一起生效（算同一个主人的）
  //     🎨 颜料：圈里不是主人的棋子整块染成主人的颜色（归主人，算主人的格子）
  //     ⭐ 星星：主人 +5 分
  //     🛡️ 护盾：圈里主人自己的棋子挂上护盾，之后炸弹、颜料都动不了它
  //   用掉的机关在交战区补一颗同样的、没点着的，直到库存用完。
  //   谁都下不了时，点着的机关照样倒数、生效；有人拿回棋子又能下了，就接着下。机关是有限的，所以对局一定会结束。
  // 按棋盘上占的格子数 + 星星分排名（被炸回手上的棋子不算分，得重新下出去）
  var BOMB = 21, PAINT = 22, STAR = 23, SHIELD = 24;
  var STAR_POINTS = 5;
  var KINDS = [BOMB, PAINT, STAR, SHIELD];
  // 摆法里机关种类的顺序：每片按这个顺序轮着摆
  var KIND_CYCLE = [BOMB, PAINT, STAR, SHIELD, BOMB];
  // 调参（自对弈脚本可以改）：fuse 引信（0 = 人数）；perQuad 方格每片（10×10）几个；
  // density 三角 / 宝石阵每片按格子数的比例；supply 补充库存是开局个数的几倍
  var TUNE = { fuse: 0, perQuad: 5, density: 0.05, supply: 1 };
  function fuseOf(state) { return TUNE.fuse || state.players.length; }

  function seededRandom(seed) {
    var a = (seed >>> 0) || 1;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // 方格棋盘的摆法：蓝方那一片（左上 10×10）里 [x, y, 种类]，其余三片绕中心转 90°，四个座位一模一样。
  // 没有种子时用固定的经典摆法；有种子（每局都有）时随机：离起始角远一点（x + y ≥ 6），机关之间至少隔一格
  function rotations(x, y) {
    var out = [[x, y]];
    for (var r = 1; r < 4; r++) { var nx = 19 - y; y = x; x = nx; out.push([x, y]); }
    return out;
  }
  var BOMB_LAYOUT = [[6, 3, BOMB], [8, 8, PAINT], [3, 7, STAR], [9, 5, BOMB], [5, 9, SHIELD]];
  function gadgetLayout(seed) {
    var count = Math.max(1, TUNE.perQuad | 0);
    if (!Number.isInteger(seed)) return BOMB_LAYOUT.slice(0, count);
    var rnd = seededRandom(seed), range = function (a, b) { return a + Math.floor(rnd() * (b - a + 1)); };
    for (var tries = 0; tries < 400; tries++) {
      var out = [], ok = true;
      for (var k = 0; k < count && ok; k++) {
        var placed = false;
        for (var t = 0; t < 80 && !placed; t++) {
          var x = range(1, 9), y = range(1, 9);
          if (x + y < 6) continue;
          // 四片转出来的所有炸弹之间都至少隔一格（中心附近转出来的几份会挨在一起）
          var mine = rotations(x, y), taken = [];
          out.forEach(function (c) { taken = taken.concat(rotations(c[0], c[1])); });
          var near = function (a, b) { return Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1])) < 2; };
          if (mine.some(function (a, i) { return mine.some(function (b, j) { return i !== j && near(a, b); }) || taken.some(function (b) { return near(a, b); }); })) continue;
          out.push([x, y, KIND_CYCLE[k % KIND_CYCLE.length]]);
          placed = true;
        }
        ok = placed;
      }
      if (ok) return out;
    }
    return BOMB_LAYOUT.slice(0, count);
  }
  // 棋盘的对称：返回 { transforms（作用在格子中心上的变换，第 0 个是原样）, mapCell(c, i), sector（第 0 片的格子）}。
  //   方格：转 90°；三角块（6 个公共起点）：转 60°，按角度分 6 片；
  //   宝石阵：3、6 方按座位转圈，4 方左右、上下翻（4 方区域不是转 90° 对称的）
  function boardSymmetry(state) {
    var topo = state.topo, C = topo.centroids, cx = topo.center[0], cy = topo.center[1], n = state.players.length;
    var nearest = function (x, y) {
      var best = -1, bd = 1e9;
      topo.cells.forEach(function (c) { var d = (C[c * 2] - x) * (C[c * 2] - x) + (C[c * 2 + 1] - y) * (C[c * 2 + 1] - y); if (d < bd) { bd = d; best = c; } });
      return bd < 1e-3 ? best : -1;
    };
    var rot = function (a) { return function (x, y) { x -= cx; y -= cy; return [cx + x * Math.cos(a) - y * Math.sin(a), cy + x * Math.sin(a) + y * Math.cos(a)]; }; };
    var transforms = [], starts = state.players.map(function (pl) { return pl.startIdx[0]; }), sector;
    if (topo.kind === 'tri') {
      for (var r = 0; r < 6; r++) transforms.push(rot(Math.PI * r / 3));
      sector = topo.cells.filter(function (c) {
        var a = Math.atan2(C[c * 2 + 1] - cy, C[c * 2] - cx) + 1e-6;
        return a >= 0 && a < Math.PI / 3 - 1e-9;
      });
    } else {
      if (starts.some(function (x) { return x == null; })) return null;
      if (topo.kind === 'hex' && n === 4) {
        transforms = [function (x, y) { return [x, y]; }, function (x, y) { return [2 * cx - x, y]; },
          function (x, y) { return [2 * cx - x, 2 * cy - y]; }, function (x, y) { return [x, 2 * cy - y]; }];
      } else {
        var k = topo.kind === 'square' ? 4 : n, sign = 1;
        [1, -1].some(function (sg) {
          var t = rot(sg * 2 * Math.PI / k)(C[starts[0] * 2], C[starts[0] * 2 + 1]);
          if (nearest(t[0], t[1]) === starts[1]) { sign = sg; return true; }
          return false;
        });
        for (var q = 0; q < k; q++) transforms.push(rot(sign * 2 * Math.PI * q / k));
      }
      var all = topo.kind === 'square' ? transforms.map(function (f) { var t = f(C[starts[0] * 2], C[starts[0] * 2 + 1]); return nearest(t[0], t[1]); }) : starts;
      var dist2 = function (a, b) { var dx = C[a * 2] - C[b * 2], dy = C[a * 2 + 1] - C[b * 2 + 1]; return dx * dx + dy * dy; };
      sector = topo.cells.filter(function (c) {
        var d0 = dist2(c, all[0]);
        return all.every(function (st, i) { return i === 0 || d0 < dist2(c, st) - 1e-6; });
      });
    }
    var mapCell = function (c, i) { var t = transforms[i](C[c * 2], C[c * 2 + 1]); return nearest(t[0], t[1]); };
    return { transforms: transforms, mapCell: mapCell, sector: sector, center: nearest(cx, cy) };
  }
  // 离所有起点至少 gap 步（沿边走）的格子
  function farFromStarts(state, gap) {
    var topo = state.topo, d = new Int16Array(topo.n).fill(-1), queue = [];
    state.players.forEach(function (pl) { pl.startIdx.forEach(function (c) { if (d[c] < 0) { d[c] = 0; queue.push(c); } }); });
    for (var h = 0; h < queue.length; h++) {
      topo.edges[queue[h]].forEach(function (e) { if (d[e] < 0) { d[e] = d[queue[h]] + 1; queue.push(e); } });
    }
    return function (c) { return d[c] < 0 || d[c] >= gap; };
  }
  // 三角块、宝石阵棋盘上的机关：每片按格子数放（TUNE.density，至少 4 个），按棋盘的对称照搬到每一片，机关之间不挨着
  function gadgetCells(state, seed) {
    var sym = boardSymmetry(state);
    if (!sym) return [];
    var rnd = seededRandom(Number.isInteger(seed) ? seed : 1), topo = state.topo, far = farFromStarts(state, 3);
    var count = Math.max(4, Math.round(sym.sector.length * TUNE.density));
    for (var tries = 0; tries < 300; tries++) {
      var used = {}, out = [], ok = true;
      for (var q = 0; q < count && ok; q++) {
        var placed = false;
        for (var t = 0; t < 80 && !placed; t++) {
          var c = sym.sector[Math.floor(rnd() * sym.sector.length)];
          if (!far(c) || used[c] || topo.edges[c].some(function (x) { return used[x]; })) continue;
          var maps = sym.transforms.map(function (f, i) { return sym.mapCell(c, i); });
          if (maps.some(function (m) { return m < 0 || !far(m) || used[m] || topo.edges[m].some(function (x) { return used[x]; }); })) continue;
          if (maps.some(function (m, i) { return maps.indexOf(m) !== i; })) continue;
          maps.forEach(function (m) { used[m] = true; out.push({ i: m, kind: KIND_CYCLE[q % KIND_CYCLE.length], owner: -1 }); });
          placed = true;
        }
        ok = placed;
      }
      if (ok) return out;
    }
    return [];
  }
  function rotateLayout(L) {
    var out = [];
    for (var r = 0; r < 4; r++) {
      L.forEach(function (w) {
        var x = w[0], y = w[1];
        for (var t = 0; t < r; t++) { var nx = 19 - y; y = x; x = nx; }
        out.push({ x: x, y: y, kind: w[2] || BOMB, owner: -1 });
      });
    }
    return out;
  }

  /* ---------- 改动记录：电脑试放时倒着还原 ---------- */

  // log 是扁平的 [对象, 键, 旧值, 对象, 键, 旧值, ...]；log 为 null 时直接改
  function put(log, obj, key, val) {
    if (log) log.push(obj, key, obj[key]);
    obj[key] = val;
  }
  function rollback(log) {
    for (var i = log.length - 3; i >= 0; i -= 3) log[i][log[i + 1]] = log[i + 2];
  }

  /* ---------- 机关阵：落子之后 ---------- */

  // 和第 k 块棋子边贴边的其他棋子（下标）
  function touchingPieces(state, k) {
    var topo = state.topo, cells = state.pieces[k].cells, seen = {}, out = [];
    for (var i = 0; i < cells.length; i++) {
      var e = topo.edges[cells[i]];
      for (var j = 0; j < e.length; j++) {
        var q = state.pieceAt[e[j]];
        if (q >= 0 && q !== k && !seen[q]) { seen[q] = true; out.push(q); }
      }
    }
    return out;
  }

  // 刚放下的格子把贴着的炸弹推开：只被一个格子贴着的炸弹才动（被两格以上贴着、夹住的不动），
  // 沿直线滑到底，碰到棋子、炸弹或棋盘边才停。撞上别的炸弹时像台球一样把它弹出去：自己停在它跟前，
  // 它接着沿同一个方向滑（一串挨着的炸弹只有最前面那个飞出去）。
  // 方格、六边形：沿着格子的第 k 条边一直走；三角块：每一步挑最贴近那条直线的邻格（三角格的直线是一条之字形的带子）。
  // 返回 [{ from, to, kind, owner, fuse, hit }]（按发生顺序）
  function slideDir(state, from, pusher) {
    var topo = state.topo;
    if (topo.kind !== 'tri') { var k = topo.across[pusher].indexOf(from); return k < 0 ? null : { k: k }; }
    var C = topo.centroids, dx = C[from * 2] - C[pusher * 2], dy = C[from * 2 + 1] - C[pusher * 2 + 1], len = Math.sqrt(dx * dx + dy * dy);
    return { dx: dx / len, dy: dy / len, len: len };
  }
  // 沿 dir 滑到底 → { to, hit }：hit 是挡住它的那一格（棋盘边为 -1）
  function slideAlong(state, from, dir) {
    var topo = state.topo, board = state.board, cur = from;
    if (dir.k != null) {
      for (;;) { var nx = topo.across[cur][dir.k]; if (nx < 0 || board[nx] !== EMPTY) return { to: cur, hit: nx }; cur = nx; }
    }
    // 三角格：垂直于那条边的直线穿过三角形的尖，所以一步跨边、一步跨尖，交替前进
    var C = topo.centroids, dx = dir.dx, dy = dir.dy, len = dir.len;
    for (;;) {
      var best = -1, bd = 1e9;
      topo.edges[cur].concat(topo.corners[cur]).forEach(function (nb) {
        var vx = C[nb * 2] - C[cur * 2], vy = C[nb * 2 + 1] - C[cur * 2 + 1], along = vx * dx + vy * dy;
        if (along <= len * 0.2 || Math.abs(vx * dy - vy * dx) > len * 0.15) return;
        if (along < bd) { bd = along; best = nb; }
      });
      if (best < 0 || board[best] !== EMPTY) return { to: cur, hit: best };
      cur = best;
    }
  }
  function pushWords(state, idxs, log) {
    var topo = state.topo, kind = state.wordKind;
    var own = {}, pusherOf = {}, order = [], out = [], landed = {}, i;
    for (i = 0; i < idxs.length; i++) own[idxs[i]] = true;
    for (i = 0; i < idxs.length; i++) {
      topo.edges[idxs[i]].forEach(function (w) {
        if (!kind[w] || own[w]) return;
        if (pusherOf[w] === undefined) { pusherOf[w] = idxs[i]; order.push(w); } else pusherOf[w] = -1;
      });
    }
    var movable = function (c) { return c >= 0 && kind[c] && !own[c] && state.board[c] === BLOCKED; };
    order.sort(function (a, b) { return a - b; });
    order.forEach(function (w) {
      if (pusherOf[w] < 0 || !kind[w] || landed[w]) return;
      var dir = slideDir(state, w, pusherOf[w]);
      if (!dir) return;
      for (var cur = w, guard = 0; cur >= 0 && guard < 64; guard++) {
        var r = slideAlong(state, cur, dir);
        if (r.to !== cur) {
          out.push({ from: cur, to: r.to, kind: kind[cur], owner: state.wordOwner[cur], fuse: state.fuse ? state.fuse[cur] : 0, hit: r.hit });
          moveWord(state, cur, r.to, log);
          landed[r.to] = true;
        }
        cur = movable(r.hit) && !landed[r.hit] ? r.hit : -1;
      }
    });
    return out;
  }
  function moveWord(state, from, to, log) {
    var f = state.fuse;
    put(log, state.wordKind, to, state.wordKind[from]);
    put(log, state.wordOwner, to, state.wordOwner[from]);
    if (f) put(log, f, to, f[from]);
    put(log, state.wordKind, from, 0);
    put(log, state.wordOwner, from, -1);
    if (f) put(log, f, from, 0);
    put(log, state.board, to, BLOCKED);
    put(log, state.board, from, EMPTY);
  }

  // 机关的范围：自己和四周一圈（边贴 + 角贴）
  function bombBlast(state, c) { return [c].concat(state.topo.edges[c], state.topo.corners[c]); }

  // 这一手之后的机关。idxs 是新棋子的格子（null = 谁都下不了、时间空走一手），pushes 是推动的机关。
  // 之前就点着的引信都减 1；这一手碰到的（推走的落点 + 新棋子边贴着的）归 p，没点着的从 FUSE 开始倒数。
  // → { lit: [这一手新点着 / 抢到的格子], booms: [...] }
  function tickBombs(state, p, idxs, pushes, log) {
    var kind = state.wordKind, owner = state.wordOwner, fuse = state.fuse, topo = state.topo;
    var touched = {}, lit = [], due = [], i;
    pushes.forEach(function (q) { touched[q.to] = true; });
    (idxs || []).forEach(function (c) { topo.edges[c].forEach(function (e) { if (kind[e]) touched[e] = true; }); });
    for (i = 0; i < kind.length; i++) {
      if (!kind[i]) continue;
      var f = fuse[i];
      if (f > 0) put(log, fuse, i, f - 1);
      if (touched[i] && p >= 0) {
        if (owner[i] !== p) lit.push(i);
        if (owner[i] !== p) put(log, owner, i, p);
        if (f === 0) put(log, fuse, i, fuseOf(state));
      }
      if (f > 0 && fuse[i] === 0) due.push(i);
    }
    return { lit: lit, booms: due.length ? explode(state, due, p, log) : [] };
  }
  // 引信到 0 的机关生效（炸弹会连带圈里的别的机关一起生效）。
  // → [{ owner, kind（引信到 0 的那个）, cells: [生效的机关格], kinds: [对应的种类], blast: [范围],
  //      changes: [{ piece, from, to（-1 = 炸回手上）, size, owner, cause: 'bomb' / 'paint' }],
  //      stars: 星星分, shields: [挂上护盾的棋子], spawns: [补的机关] }]
  function explode(state, due, mover, log) {
    var kind = state.wordKind, owner = state.wordOwner, fuse = state.fuse, booms = [], gone = {};
    due.forEach(function (start) {
      if (gone[start] || !kind[start]) return;
      var o = owner[start], queue = [start], kinds = [], blast = [], seen = {}, changes = [], spawns = [], shields = [], stars = 0;
      var bombArea = [], paintArea = [], shieldArea = [];
      gone[start] = true;
      var add = function (arr, x) { if (arr.indexOf(x) < 0) arr.push(x); };
      for (var h = 0; h < queue.length; h++) {
        var c = queue[h], k = kind[c];
        kinds.push(k);
        bombBlast(state, c).forEach(function (x) {
          if (!seen[x]) { seen[x] = true; blast.push(x); }
          if (k === BOMB) {
            add(bombArea, x);
            if (kind[x] && !gone[x]) { gone[x] = true; queue.push(x); }
          } else if (k === PAINT) add(paintArea, x);
          else if (k === SHIELD) add(shieldArea, x);
        });
        if (k === STAR) stars += STAR_POINTS;
      }
      queue.forEach(function (c) { put(log, kind, c, 0); put(log, owner, c, -1); put(log, fuse, c, 0); put(log, state.board, c, EMPTY); });
      var piecesIn = function (area, pred) {
        var out = [];
        area.forEach(function (x) { var q = state.pieceAt[x]; if (q >= 0 && out.indexOf(q) < 0 && pred(state.pieces[q])) out.push(q); });
        return out.sort(function (a, b) { return a - b; });
      };
      var foe = function (pc) { return pc.owner !== o && !pc.shield; };
      // 💣 圈里不是主人的棋子整块炸掉，回到原主人手上
      piecesIn(bombArea, foe).forEach(function (q) {
        var pc = state.pieces[q];
        changes.push({ piece: q, from: pc.owner, to: -1, by: mover, owner: o, size: pc.size, sink: true, cause: 'bomb' });
        sinkPiece(state, q, log);
        returnPiece(state, pc.player, pc.piece, log);
      });
      // 🎨 圈里（还在的）不是主人的棋子整块染成主人的颜色
      if (o >= 0) piecesIn(paintArea, foe).forEach(function (q) {
        var pc = state.pieces[q];
        changes.push({ piece: q, from: pc.owner, to: o, by: mover, owner: o, size: pc.size, cause: 'paint' });
        put(log, pc, 'owner', o);
        pc.cells.forEach(function (x) { put(log, state.board, x, o); });
      });
      // 🛡️ 圈里主人自己的棋子挂上护盾
      if (o >= 0) piecesIn(shieldArea, function (pc) { return pc.owner === o && !pc.shield; }).forEach(function (q) {
        put(log, state.pieces[q], 'shield', true);
        shields.push(q);
      });
      // ⭐ 主人 +5 分
      if (stars && o >= 0) put(log, state.players[o], 'starPts', (state.players[o].starPts || 0) + stars);
      // 补充：库存还有就在交战区补一个同样的、没点着的
      queue.forEach(function (c, qi) {
        if (!(state.bombsLeft > 0)) return;
        var sp = spawnContested(state, c);
        if (sp < 0) return;
        put(log, state, 'bombsLeft', state.bombsLeft - 1);
        put(log, kind, sp, kinds[qi]);
        put(log, state.board, sp, BLOCKED);
        spawns.push(sp);
      });
      booms.push({ owner: o, kind: kinds[0], cells: queue, kinds: kinds, blast: blast, changes: changes, stars: o >= 0 ? stars : 0, shields: shields, spawns: spawns });
    });
    return booms;
  }
  function sinkPiece(state, q, log) {
    var pc = state.pieces[q];
    put(log, pc, 'owner', -1);
    put(log, pc, 'sunk', true);
    for (var i = 0; i < pc.cells.length; i++) { put(log, state.board, pc.cells[i], EMPTY); put(log, state.pieceAt, pc.cells[i], -1); }
  }
  // 炸掉的棋子回到原主人手上；因为没地方下而停手的玩家可以接着下
  function returnPiece(state, who, piece, log) {
    var pl = state.players[who];
    if (!pl || piece < 0 || pl.remaining[piece]) return;
    put(log, pl.remaining, piece, true);
    put(log, pl, 'remainingSquares', pl.remainingSquares + state.set.pieces[piece].size);
    if (pl.done && !pl.resigned) put(log, pl, 'done', false);
  }
  // 棋子全被炸光的玩家：下一块从起点（或离起点最近的空格）重新开始
  function markWiped(state) {
    state.players.forEach(function (pl, q) { pl.wiped = pl.placed > 0 && territory(state, q) === 0; });
  }
  // 谁都下不了、还有点着的炸弹：时间空走一手。→ 有没有点着的炸弹
  function burnFuse(state) {
    if (state.blockMode !== 'bombs') return false;
    var any = false;
    for (var i = 0; i < state.wordKind.length && !any; i++) any = state.wordKind[i] > 0 && state.fuse[i] > 0;
    if (!any) return false;
    var r = tickBombs(state, -1, null, [], null);
    recordBombs(state, -1, r);
    return true;
  }
  function recordBombs(state, p, r) {
    var at = state.actions.length, lm = p >= 0 ? state.lastMove : null;
    if (r.lit.length) {
      if (lm) lm.lit = r.lit;
      state.events.push({ type: 'light', player: p, cells: r.lit, at: at });
    }
    if (!r.booms.length) return;
    var changes = [];
    r.booms.forEach(function (b) { changes = changes.concat(b.changes); });
    if (lm) { lm.booms = r.booms; lm.changes = changes; }
    state.events.push({ type: 'bomb', player: p, booms: r.booms, changes: changes, at: at });
    markWiped(state);
  }
  // 点着的机关现在生效会怎样：[{ cell, kind, owner, fuse, victims: { 玩家: 格子数 }（炸弹、颜料）, stars, guard: 护住的格子数 }]
  function bombThreats(state) {
    var out = [];
    if (state.blockMode !== 'bombs') return out;
    for (var c = 0; c < state.wordKind.length; c++) {
      var k = state.wordKind[c];
      if (!k || !(state.fuse[c] > 0)) continue;
      var o = state.wordOwner[c], seen = {}, victims = {}, guard = 0;
      if (k !== STAR) bombBlast(state, c).forEach(function (x) {
        var q = state.pieceAt[x];
        if (q < 0 || seen[q]) return;
        seen[q] = true;
        var pc = state.pieces[q];
        if (k === SHIELD) { if (pc.owner === o && !pc.shield) guard += pc.size; return; }
        if (pc.owner === o || pc.shield) return;
        victims[pc.owner] = (victims[pc.owner] || 0) + pc.size;
      });
      out.push({ cell: c, kind: k, owner: o, fuse: state.fuse[c], victims: victims, stars: k === STAR ? STAR_POINTS : 0, guard: guard });
    }
    return out;
  }

  // 补炸弹的位置：四周一圈全空（不会一补出来就贴着谁）的格子里，再往外一圈棋子最多的那格（交战区），
  // 一样时按局面算出的散列挑；没有这样的格子（或者附近都没人）就退回最空旷的格子
  function spawnContested(state, salt) {
    var topo = state.topo, board = state.board, n = state.actions.length, best = -1, bestV = -1, bestH = -1;
    topo.cells.forEach(function (i) {
      if (board[i] !== EMPTY) return;
      var nb = topo.edges[i].concat(topo.corners[i]), j;
      for (j = 0; j < nb.length; j++) if (board[nb[j]] !== EMPTY) return;
      var seen = {}, v = 0;
      for (j = 0; j < nb.length; j++) {
        var far = topo.edges[nb[j]].concat(topo.corners[nb[j]]);
        for (var q = 0; q < far.length; q++) { var c = far[q]; if (seen[c]) continue; seen[c] = 1; if (board[c] >= 0) v++; }
      }
      var h = (i * 7919 + n * 104729 + salt * 31 + (state.seed || 0)) % 1009;
      if (v > bestV || (v === bestV && h > bestH)) { best = i; bestV = v; bestH = h; }
    });
    if (best >= 0 && bestV > 0) return best;
    return spawnEmptiest(state, salt);
  }
  // 最空旷的空格：四周 8 格里有东西的最少的空格；没有空格就不补
  function spawnEmptiest(state, salt) {
    var best = -1, bestN = 99, bestH = -1, n = state.actions.length;
    state.topo.cells.forEach(function (i) {
      if (state.board[i] !== EMPTY) return;
      var nb = state.topo.edges[i].concat(state.topo.corners[i]), busy = 0;
      for (var j = 0; j < nb.length; j++) if (state.board[nb[j]] !== EMPTY) busy++;
      var h = (i * 7919 + n * 104729 + salt * 31 + (state.seed || 0)) % 1009;
      if (busy < bestN || (busy === bestN && h > bestH)) { best = i; bestN = busy; bestH = h; }
    });
    return best;
  }

  // 试放一块棋子（局面不变）：推机关、点燃、生效之后的变化 → [{ piece, from, to, size, sink, cause }]，
  // 数组上挂着 booms（这一手炸了的）、lit（新点着 / 抢到的）、pushes。
  // inspect(state, pushes, r)：还原之前看一眼落子后的局面
  function previewSpread(state, p, cells, inspect) {
    var k = state.pieces.length, log = [], i;
    state.pieces.push({ owner: p, player: p, piece: -1, size: cells.length, cells: cells });
    for (i = 0; i < cells.length; i++) { put(log, state.board, cells[i], p); put(log, state.pieceAt, cells[i], k); }
    var pushes = state.wordKind ? pushWords(state, cells, log) : [];
    var r = state.blockMode === 'bombs' ? tickBombs(state, p, cells, pushes, log) : { lit: [], booms: [] };
    if (inspect) inspect(state, pushes, r);
    var out = [];
    r.booms.forEach(function (b) { b.changes.forEach(function (c) { out.push({ piece: c.piece, from: c.from, to: c.to, size: c.size, sink: !!c.sink, cause: c.cause }); }); });
    out.booms = r.booms;
    out.lit = r.lit;
    out.pushes = pushes;
    rollback(log);
    state.pieces.pop();
    return out;
  }

  // 机关阵的得分：棋盘上属于自己的格子数 + 星星分
  function territory(state, p) {
    var n = 0, b = state.board;
    for (var i = 0; i < b.length; i++) if (b[i] === p) n++;
    return n;
  }
  function infectScore(state, p) { return territory(state, p) + (state.players[p].starPts || 0); }

  function isMode(m) { return typeof m === 'string' && Object.prototype.hasOwnProperty.call(MODES, m); }

  // 这种棋盘允许几方参战（宝石阵只有 3、4、6 方）
  function validCount(mode, n) {
    var m = MODES[mode];
    if (!m || n < 2 || n > m.seats.length) return false;
    return !m.counts || m.counts.indexOf(n) >= 0;
  }

  /* ================= 棋盘拓扑 ================= */

  /**
   * cellPoly(x, y) 返回格子的顶点（整数顶点坐标），不在棋盘内返回 null。
   * 共享两个顶点 = 边相邻，只共享一个顶点 = 角相邻。
   */
  function buildTopology(kind, cols, rows, unitX, unitY, cellPoly) {
    var n = cols * rows;
    var valid = new Uint8Array(n);
    var polys = new Array(n);
    var vmap = {};
    var i, x, y;
    for (y = 0; y < rows; y++) {
      for (x = 0; x < cols; x++) {
        i = y * cols + x;
        var poly = cellPoly(x, y);
        if (!poly) continue;
        valid[i] = 1;
        polys[i] = poly;
        poly.forEach(function (v) {
          var k = v[0] + ',' + v[1];
          (vmap[k] || (vmap[k] = [])).push(i);
        });
      }
    }
    var edges = new Array(n), corners = new Array(n), across = new Array(n);
    var cells = [];
    var minVX = Infinity, minVY = Infinity, maxVX = -Infinity, maxVY = -Infinity;
    for (i = 0; i < n; i++) {
      if (!valid[i]) continue;
      cells.push(i);
      var shared = {};
      polys[i].forEach(function (v) {
        if (v[0] < minVX) minVX = v[0];
        if (v[0] > maxVX) maxVX = v[0];
        if (v[1] < minVY) minVY = v[1];
        if (v[1] > maxVY) maxVY = v[1];
        vmap[v[0] + ',' + v[1]].forEach(function (j) { if (j !== i) shared[j] = (shared[j] || 0) + 1; });
      });
      edges[i] = [];
      corners[i] = [];
      Object.keys(shared).forEach(function (j) {
        (shared[j] >= 2 ? edges[i] : corners[i]).push(+j);
      });
      edges[i].sort(function (a, b) { return a - b; });
      corners[i].sort(function (a, b) { return a - b; });
      // 每条边对面的格子（画轮廓用）
      var p = polys[i];
      across[i] = p.map(function (v, k) {
        var w = p[(k + 1) % p.length];
        var a = vmap[v[0] + ',' + v[1]], b = vmap[w[0] + ',' + w[1]];
        for (var t = 0; t < a.length; t++) if (a[t] !== i && b.indexOf(a[t]) >= 0) return a[t];
        return -1;
      });
    }
    var cx = 0, cy = 0;
    var centroids = new Float64Array(n * 2);
    cells.forEach(function (c) {
      var sx = 0, sy = 0;
      polys[c].forEach(function (v) { sx += v[0]; sy += v[1]; });
      centroids[c * 2] = sx / polys[c].length * unitX;
      centroids[c * 2 + 1] = sy / polys[c].length * unitY;
      cx += centroids[c * 2];
      cy += centroids[c * 2 + 1];
    });
    cx /= cells.length;
    cy /= cells.length;
    var centerDist = new Float64Array(n);
    cells.forEach(function (c) {
      var dx = centroids[c * 2] - cx, dy = centroids[c * 2 + 1] - cy;
      // 方格用曼哈顿距离，三角格用放大的欧氏距离，两者量级相近
      centerDist[c] = kind === 'square' ? Math.abs(dx) + Math.abs(dy) : Math.sqrt(dx * dx + dy * dy) * 1.6;
    });
    return {
      kind: kind,
      dims: 2,
      parity: kind === 'tri',
      cols: cols,
      rows: rows,
      n: n,
      valid: valid,
      cells: cells,
      polys: polys,
      edges: edges,
      corners: corners,
      across: across,
      centroids: centroids,
      centerDist: centerDist,
      center: [cx, cy],
      unitX: unitX,
      unitY: unitY,
      bounds: { minVX: minVX, minVY: minVY, maxVX: maxVX, maxVY: maxVY }
    };
  }

  function squareTopology(size) {
    var t = buildTopology('square', size, size, 1, 1, function (x, y) {
      return [[x, y], [x + 1, y], [x + 1, y + 1], [x, y + 1]];
    });
    t.size = size;
    t.outline = [[0, 0], [size, 0], [size, size], [0, size]];
    return t;
  }

  // 平顶六边形，边长 side 个三角
  function triTopology(side) {
    var cx = 2 * side + (side % 2 === 0 ? 1 : 0); // 中心顶点 (cx, side)，cx + side 须为奇数
    var cols = cx + 2 * side + 1, rows = 2 * side;
    function inside(v) {
      var dy = Math.abs(v[1] - side);
      return dy <= side && Math.abs(v[0] - cx) + dy <= 2 * side;
    }
    var t = buildTopology('tri', cols, rows, 0.5, Pieces.H, function (x, y) {
      var vs = Pieces.triVerts(x, y);
      return vs.every(inside) ? vs : null;
    });
    t.size = side;
    t.outline = [[cx - side, 0], [cx + side, 0], [cx + 2 * side, side], [cx + side, 2 * side], [cx - side, 2 * side], [cx - 2 * side, side]];
    // 6 个起点：中心到 6 个角的中点附近
    var starts = [];
    for (var k = 0; k < 6; k++) {
      var ang = k * Math.PI / 3;
      var px = t.center[0] + Math.cos(ang) * side * 0.5;
      var py = t.center[1] + Math.sin(ang) * side * 0.5;
      var best = -1, bd = Infinity;
      t.cells.forEach(function (c) {
        var dx = t.centroids[c * 2] - px, dy = t.centroids[c * 2 + 1] - py;
        var d = dx * dx + dy * dy;
        if (d < bd - 1e-9) { bd = d; best = c; }
      });
      starts.push([best % cols, (best - best % cols) / cols]);
    }
    t.starts = starts;
    return t;
  }

  /*
   * 宝石阵棋盘（按原版规则书的图）：平顶六边形格，轴坐标 (q, r)，格子中心纵坐标 v = r + q/2（以对边距离为单位）。
   *   6 方：中心落在外接半径 22（以格子外接半径为单位）的大六边形内的 505 格：|v| ≤ 11 且 |v| ≤ 22 − 1.5|q|
   *   4 方：中间的“方形”区域 |q| ≤ 9、|v| ≤ 7.5（295 格），四角是起点
   *   3 方：外接半径 15 的六边形 |v| ≤ 7.5 且 |v| ≤ 15 − 1.5|q|，隔一个角一个起点
   * 网格坐标 x = q + 14，y = r + 18。
   */
  var HEX_AREAS = {
    6: {
      inside: function (q, v) { return Math.abs(v) <= 11 && Math.abs(v) <= 22 - 1.5 * Math.abs(q); },
      starts: [[-7, -10.5], [7, -10.5], [14, 0], [7, 10.5], [-7, 10.5], [-14, 0]]
    },
    4: {
      inside: function (q, v) { return Math.abs(q) <= 9 && Math.abs(v) <= 7.5; },
      starts: [[-9, -7.5], [9, -7.5], [9, 7.5], [-9, 7.5]]
    },
    3: {
      inside: function (q, v) { return Math.abs(v) <= 7.5 && Math.abs(v) <= 15 - 1.5 * Math.abs(q); },
      starts: [[-5, -7.5], [10, 0], [-5, 7.5]]
    }
  };

  function hexTopology(area) {
    var A = HEX_AREAS[area] || HEX_AREAS[6];
    var Q0 = 14, R0 = 18, cols = 29, rows = 37;
    var t = buildTopology('hex', cols, rows, Pieces.H / 3, 0.5, function (x, y) {
      var q = x - Q0, r = y - R0;
      if (!A.inside(q, r + q / 2)) return null;
      var X = 3 * q, Y = 2 * r + q;
      return [[X - 2, Y], [X - 1, Y - 1], [X + 1, Y - 1], [X + 2, Y], [X + 1, Y + 1], [X - 1, Y + 1]];
    });
    // 角相邻改为“尖对尖”：隔着一条边的两个格子；记下夹着那条边的两个格子（被同一块棋子占住时连接被挡）
    var DIRS = Pieces.HEX_DIRS, APEX = Pieces.HEX_APEX;
    function idx(q, r) {
      var x = q + Q0, y = r + R0;
      return x < 0 || y < 0 || x >= cols || y >= rows ? -1 : y * cols + x;
    }
    var via = new Array(t.n);
    t.cells.forEach(function (i) {
      var q = i % cols - Q0, r = Math.floor(i / cols) - R0;
      var cs = [], vs = [];
      APEX.forEach(function (a) {
        var j = idx(q + a[0], r + a[1]);
        if (j < 0 || !t.valid[j]) return;
        var pair = [];
        DIRS.forEach(function (d) {
          var e = [a[0] - d[0], a[1] - d[1]];
          if (DIRS.some(function (d2) { return d2[0] === e[0] && d2[1] === e[1]; })) pair.push(idx(q + d[0], r + d[1]));
        });
        cs.push(j);
        vs.push(pair);
      });
      t.corners[i] = cs;
      via[i] = vs;
    });
    t.cornerVia = via;
    t.size = area;
    t.area = area;
    // 外框：所有顶点的凸包
    var pts = [];
    t.cells.forEach(function (i) { t.polys[i].forEach(function (v) { pts.push(v); }); });
    t.outline = convexHull(pts);
    t.orderStarts = A.starts.map(function (s) { return [s[0] + Q0, s[1] - s[0] / 2 + R0]; });
    return t;
  }

  function convexHull(points) {
    var ps = points.slice().sort(function (a, b) { return a[0] - b[0] || a[1] - b[1]; });
    function cross(o, a, b) { return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]); }
    var lower = [], upper = [], i;
    for (i = 0; i < ps.length; i++) {
      while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], ps[i]) <= 0) lower.pop();
      lower.push(ps[i]);
    }
    for (i = ps.length - 1; i >= 0; i--) {
      while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], ps[i]) <= 0) upper.pop();
      upper.push(ps[i]);
    }
    upper.pop();
    lower.pop();
    return lower.concat(upper);
  }

  // 尖对尖相接时，夹着中间那条边的两个格子若属于同一块棋子（同色），连接被挡住（宝石阵规则）
  function cornerOpen(topo, board, i, k) {
    var via = topo.cornerVia;
    if (!via) return true;
    var pair = via[i][k];
    if (pair.length < 2) return true;
    var a = pair[0] >= 0 ? board[pair[0]] : -1, b = pair[1] >= 0 ? board[pair[1]] : -1;
    return !(a >= 0 && a === b);
  }

  // 立体棋盘：下标 = x + W·(z + D·y)，y 朝上；共面 = 面相邻，共棱或共顶点 = 角相邻
  function cubeTopology(n, height) {
    var W = n, D = n, H = height, total = W * D * H;
    var valid = new Uint8Array(total), cells = [], edges = new Array(total), corners = new Array(total);
    var centerDist = new Float64Array(total);
    for (var y = 0; y < H; y++) {
      for (var z = 0; z < D; z++) {
        for (var x = 0; x < W; x++) {
          var i = x + W * (z + D * y);
          valid[i] = 1;
          cells.push(i);
          var e = [], c = [];
          for (var dy = -1; dy <= 1; dy++) {
            for (var dz = -1; dz <= 1; dz++) {
              for (var dx = -1; dx <= 1; dx++) {
                if (!dx && !dy && !dz) continue;
                var nx = x + dx, ny = y + dy, nz = z + dz;
                if (nx < 0 || ny < 0 || nz < 0 || nx >= W || ny >= H || nz >= D) continue;
                var j = nx + W * (nz + D * ny);
                (Math.abs(dx) + Math.abs(dy) + Math.abs(dz) === 1 ? e : c).push(j);
              }
            }
          }
          edges[i] = e;
          corners[i] = c;
          var hx = x + 0.5 - W / 2, hz = z + 0.5 - D / 2;
          centerDist[i] = Math.sqrt(hx * hx + hz * hz) * 1.4;
        }
      }
    }
    var colValid = new Uint8Array(W * D);
    colValid.fill(1);
    return {
      kind: 'cube',
      dims: 3,
      gravity: true,
      parity: false,
      cols: W,
      depth: D,
      height: H,
      rows: H,
      n: total,
      size: n,
      valid: valid,
      colValid: colValid,
      cells: cells,
      edges: edges,
      corners: corners,
      centerDist: centerDist,
      seatStarts: [[0, 0, 0], [W - 1, 0, 0], [W - 1, 0, D - 1], [0, 0, D - 1]]
    };
  }

  // 三棱柱棋盘：在六边形三角格上叠 height 层。共享三角面或矩形面 = 面相邻；只共享棱或顶点 = 角相邻
  function prismTopology(side, height) {
    var t2 = triTopology(side);
    var W = t2.cols, D = t2.rows, H = height, layer = W * D, n = layer * H;
    var valid = new Uint8Array(n), cells = [], vmap = {}, verts = new Array(n);
    var x, y, z, i;
    for (y = 0; y < H; y++) {
      for (z = 0; z < D; z++) {
        for (x = 0; x < W; x++) {
          if (!t2.valid[x + W * z]) continue;
          i = x + W * (z + D * y);
          valid[i] = 1;
          cells.push(i);
          var vs = [];
          Pieces.triVerts(x, z).forEach(function (v) { vs.push(v[0] + ',' + v[1] + ',' + y, v[0] + ',' + v[1] + ',' + (y + 1)); });
          verts[i] = vs;
          vs.forEach(function (k) { (vmap[k] || (vmap[k] = [])).push(i); });
        }
      }
    }
    var edges = new Array(n), corners = new Array(n), centerDist = new Float64Array(n);
    cells.forEach(function (c) {
      var shared = {};
      verts[c].forEach(function (k) { vmap[k].forEach(function (j) { if (j !== c) shared[j] = (shared[j] || 0) + 1; }); });
      edges[c] = [];
      corners[c] = [];
      Object.keys(shared).forEach(function (j) { (shared[j] >= 3 ? edges[c] : corners[c]).push(+j); });
      edges[c].sort(function (a, b) { return a - b; });
      corners[c].sort(function (a, b) { return a - b; });
      centerDist[c] = t2.centerDist[c % layer];
    });
    // 每人从六边形的一个角出发：左上、右上、右下、左下
    var cx = t2.center[0], cz = t2.center[1], hh = Pieces.H;
    var seatStarts = [[-0.5, -1], [0.5, -1], [0.5, 1], [-0.5, 1]].map(function (d) {
      var px = cx + d[0] * side, pz = cz + d[1] * side * hh;
      var best = -1, bd = Infinity;
      t2.cells.forEach(function (c) {
        var dx = t2.centroids[c * 2] - px, dz = t2.centroids[c * 2 + 1] - pz;
        var dd = dx * dx + dz * dz;
        if (dd < bd - 1e-9) { bd = dd; best = c; }
      });
      return [best % W, 0, Math.floor(best / W)];
    });
    return {
      kind: 'prism',
      dims: 3,
      gravity: true,
      parity: true,
      cols: W,
      depth: D,
      height: H,
      rows: H,
      n: n,
      size: side,
      valid: valid,
      colValid: t2.valid,
      cells: cells,
      edges: edges,
      corners: corners,
      centerDist: centerDist,
      seatStarts: seatStarts,
      tri: t2
    };
  }

  var topoCache = {};
  // height 只对立体类棋盘有意义；不给时用该模式的默认高度
  function topologyFor(mode, size, height) {
    var m = isMode(mode) ? MODES[mode] : MODES.classic;
    var h = Number.isInteger(height) && height >= 1 && height <= 12 ? height : m.height || (m.heightFor && m.heightFor[4]);
    var key = m.shape + (m.board ? '-' + m.board : '') + ':' + size + (m.shape === 'cube' || m.shape === 'prism' ? ':' + h : '');
    if (!topoCache[key]) {
      topoCache[key] = m.shape === 'tri' ? triTopology(size)
        : m.shape === 'hex' ? hexTopology(size)
        : m.shape === 'cube' ? cubeTopology(size, h)
        : m.shape === 'prism' ? prismTopology(size, h)
        : squareTopology(size);
    }
    return topoCache[key];
  }

  function heightFor(mode, playerCount) {
    var m = MODES[mode];
    if (m.heightFor) return m.heightFor[Math.max(2, Math.min(4, playerCount))];
    return m.height;
  }

  function cellIndex(topo, c) {
    return topo.dims === 3 ? c[0] + topo.cols * (c[2] + topo.depth * c[1]) : c[1] * topo.cols + c[0];
  }

  function inBounds(topo, c) {
    if (topo.dims === 3) {
      return c[0] >= 0 && c[1] >= 0 && c[2] >= 0 && c[0] < topo.cols && c[1] < topo.height && c[2] < topo.depth &&
        topo.valid[c[0] + topo.cols * (c[2] + topo.depth * c[1])] === 1;
    }
    return c[0] >= 0 && c[1] >= 0 && c[0] < topo.cols && c[1] < topo.rows && topo.valid[c[1] * topo.cols + c[0]] === 1;
  }

  function setFor(mode) { return SETS[(isMode(mode) ? MODES[mode] : MODES.classic).shape]; }

  // 按人数取棋盘大小；没有对应人数时取最接近的更大一档
  function sizeFor(mode, playerCount) {
    var m = MODES[mode];
    if (!m.sizeFor) return m.size;
    var keys = Object.keys(m.sizeFor).map(Number).sort(function (a, b) { return a - b; });
    for (var i = 0; i < keys.length; i++) if (keys[i] >= playerCount) return m.sizeFor[keys[i]];
    return m.sizeFor[keys[keys.length - 1]];
  }

  /**
   * 按座位生成对局配置。
   * entries: [{ seat, ...附加信息（name / type / level / owner 等）}]，按座位顺序。
   */
  // opts.seed：机关阵、推字每局随机摆方块的种子（不给就用固定的经典摆法）
  function buildConfig(mode, entries, opts) {
    var m = MODES[mode];
    var size = sizeFor(mode, entries.length);
    var height = heightFor(mode, entries.length);
    var topo = topologyFor(mode, size, height);
    var cfg = {
      mode: mode,
      size: size,
      players: entries.map(function (e, order) {
        var seat = m.seats[e.seat];
        var p = {};
        for (var k in e) if (Object.prototype.hasOwnProperty.call(e, k)) p[k] = e[k];
        p.color = seat.color;
        p.label = seat.label;
        p.starts = m.siege ? []
          : seat.start ? [seat.start.slice()]
          : topo.orderStarts ? [topo.orderStarts[order % topo.orderStarts.length].slice()]
          : topo.seatStarts ? [topo.seatStarts[e.seat].slice()]
          : topo.starts.map(function (s) { return s.slice(); });
        return p;
      })
    };
    if (height) cfg.height = height;
    if ((m.infect || m.siege) && opts && Number.isInteger(opts.seed) && opts.seed > 0) cfg.seed = opts.seed;
    // 空岛床战：skyMap 1 = 按种子随机生成群岛（没有这一项就是经典地图，老的对局记录照样重放）
    if (m.siege && opts && opts.skyMap === 1 && cfg.seed) cfg.skyMap = 1;
    // 空岛床战 2v2：4 人局，座位 0、2 一队，1、3 一队（轮流出手 A B A B）
    if (m.siege && opts && opts.teams === 1 && cfg.players.length === 4) cfg.teams = 1;
    return cfg;
  }

  /* ================= 空岛床战：下层是棋子铺成的路，上层是从床发射的东西和放在方块上的东西 ================= */
  // 地图很大（2 人 40×40、4 人 48×48），一屏只看得到一部分。天上散着浮岛，其余是虚空：
  //   4 人：四角基地岛（8×8，床在中间），基地旁边一个 💎 小岛和一个 💚 小岛、四边的 💎 岛、对角线上的 💚 小岛、中央 💚 岛；
  //   2 人：左右两个基地岛面对面（两张床在同两行上），上下边各一个 💎 岛，💎 / 💚 小岛和中央 💚 岛大多在下半边。
  // 下层（方块）：和原版一样——新棋子不能和自己的方块边贴边，要角贴自己的方块；床还在时也可以放在自己的基地岛上。
  //   虚空上也能放；和陆地断开（八个方向都连不上）的方块掉进虚空。床还在时，下过的棋子过 3 回合回到手上。
  // 资源：床在每回合 +2🪙（床没了 +1）；自己的方块盖住的 💎 / 💚 格，每格每回合 +1。
  // 上层：每次落子可以顺手用一件东西（落子之后生效）：
  //   🧨 TNT（3🪙）：从床或者自己基地岛上的任意一块自己的方块往一个方向发射，沿着方块铺成的直路滑出去（任何颜色的方块都算路，只有边贴边才连得上），
  //       到路的尽头再飞最多 5 格（前面有东西就停），落在空格上，2 回合后（你的回合开始时）爆炸：
  //       周围 3×3 的敌方方块炸掉（黑曜石掉一层），敌方的 TNT 一起炸掉，圈里的床掉 1❤️
  //   🌀 弹性 TNT（2💚）：和 TNT 一样从床或基地岛上的方块发射，穿过自己的方块、空格和虚空，碰到敌方方块、床、TNT 或棋盘边就向右转，
  //       再碰到再向右转，第三次停下的地方点着，下次轮到你时爆炸（3×3，和 TNT 一样；中间炮塔打得到它）
  //   🎨 染色炸弹（2💚）：和 TNT 一样滑出去、飞最多 5 格，落地当场把周围 3×3 的敌方方块（黑曜石除外）染成你的颜色
  //   ⬛ 黑曜石（2💎）：把自己基地岛上的一格自己的方块换成黑曜石，扛得住 2 次爆炸 / 炮击（第 3 次才碎），染不了色，
  //       别人的 TNT / 染色炸弹滑不过去，停在它前面
  //   🗼 炮塔（5💎）：放在自己的一格方块上，你每回合开始时开一炮：先打 3 格内敌方的 TNT，没有就打最近的一格敌方方块（黑曜石掉一层），共 5 发
  // 开局：床自带两圈自己的方块，外圈朝地图中间的一格上有一座炮塔
  // 床 ❤️❤️：被 TNT / 弹性 TNT 炸到就掉 1❤️，两次就没了。床没了：每回合 +1🪙、棋子不再回手、不能从基地岛起步、
  //   不能再发射东西，场上一格方块都没有就出局。
  // 结束：只剩一家、床只剩一张，或者打满回合数。名次：床还在 > 床没了但还活着 > 出局（越晚出局越靠前），同档按方块格数 + 拆床数 × 15。
  var ITEM = { TNT: 1, OBSIDIAN: 2, TURRET: 3, ELASTIC: 4, PAINT: 5 };
  // 价钱：c 金币、d 钻石、e 绿宝石
  var ITEM_COST = {};
  ITEM_COST[ITEM.TNT] = { c: 3 };
  ITEM_COST[ITEM.OBSIDIAN] = { d: 2 };
  ITEM_COST[ITEM.TURRET] = { d: 5 };
  ITEM_COST[ITEM.ELASTIC] = { e: 2 };
  ITEM_COST[ITEM.PAINT] = { e: 2 };
  // 从床发射的东西（动作里要带方向）
  var LAUNCH = {};
  LAUNCH[ITEM.TNT] = true;
  LAUNCH[ITEM.ELASTIC] = true;
  LAUNCH[ITEM.PAINT] = true;
  // 🔥 火球（3💎）：从床或基地岛上自己的方块发射，直线飞过空格和自己的方块，最远 8 格；
  //   打中的第一样东西：敌方方块打掉一格（炮塔一起没了，黑曜石掉一层）、敌方 TNT 当场拆掉；碰到床只停下，不伤床
  ITEM.FIRE = 6;
  ITEM_COST[ITEM.FIRE] = { d: 3 };
  LAUNCH[ITEM.FIRE] = true;
  // 🥚 搭桥蛋：朝一个方向扔出去，越过自己的方块，在前面的空格上铺一排自己的方块（最多 EGG_LEN 格），碰到别的东西就停
  ITEM.EGG = 7;
  ITEM_COST[ITEM.EGG] = { c: 5 };
  LAUNCH[ITEM.EGG] = true;
  // 🛡️ 护床罩（5🪙）：罩在自己的床上，挡掉下一次炸到床的爆炸（床不掉❤️）；挡一次就碎，没挨炸的话 SHIELD_TURNS 个自己的回合后散掉；
  //   同时只能罩一层，床没了就跟着没了
  ITEM.SHIELD = 8;
  ITEM_COST[ITEM.SHIELD] = { c: 7 };
  // ⬆️ 炮塔升级：把自己的一座炮塔升到 2 级（射程 +1、炮弹补满到 TURRET_AMMO + UPGRADE_AMMO）
  ITEM.UPGRADE = 9;
  ITEM_COST[ITEM.UPGRADE] = { d: 4 };
  var LAND = { VOID: 0, LAND: 1, DIA: 2, EM: 3 };
  var SKY = {
    ROUNDS: { 2: 32, 4: 26 },
    COOLDOWN: 3,
    INCOME_BED: 2, INCOME_NOBED: 1,
    COIN_START: 3, DIA_START: 0, COIN_CAP: 20, GEM_CAP: 12,
    FLY: 5, FUSE: 2, ELASTIC_FUSE: 1, OBSIDIAN_LIFE: 3,
    TURRET_RANGE: 3, TURRET_AMMO: 5, TURRET_RELOAD: 1, TURRET_MAX: 1,
    KILL_POINTS: 15, BED_HP: 2, BED_RINGS: 2, BED_REACH: 2
  };
  SKY.FIRE_RANGE = 8;
  // 💠 能量核心：地图中间一块 6×6 的区域（2 人局按左右对称放在中线上、挑岛最多的那几行），
  // 谁在里面的方块最多（并列就没人）谁就是核心的主人，每回合多收 2🪙
  SKY.CORE_HALF = 2.5;
  SKY.CORE_PAY = { c: 2, d: 0, e: 0 };
  // 🏷️ 限时特价：第 SALE_FIRST 回合起每 SALE_EVERY 回合，随机一件东西半价（向上取整）SALE_LEN 回合
  SKY.SALE_FIRST = 4;
  SKY.SALE_EVERY = 6;
  SKY.SALE_LEN = 2;
  // 只挑进攻、搭建类的：黑曜石、护床罩打折会让大家更龟缩（自对弈：经典图拆床从 87 局掉到 79 局）
  SKY.SALE_ITEMS = [ITEM.TNT, ITEM.TURRET, ITEM.ELASTIC, ITEM.PAINT, ITEM.FIRE, ITEM.EGG, ITEM.UPGRADE];
  SKY.EGG_LEN = 4;
  SKY.SHIELD_TURNS = 6;
  SKY.UPGRADE_RANGE = 0;
  SKY.UPGRADE_AMMO = 2;
  SKY.UPGRADE_FLY = 2;   // 2 级炮塔打出去的 TNT 多飞 2 格
  // ⚡ 决战：最后 SHOWDOWN 回合，每回合的金币收入 ×SHOWDOWN_PAY（拖到回合用完的局多一点拆床的火力）
  SKY.SHOWDOWN = 6;
  SKY.SHOWDOWN_PAY = 2;
  // ⚖️ 打完这一回合：床的胜负分出来后，这一回合还没走的人照样走完（先手拆掉最后一张床，后手还有一次还手）；
  //   只剩一家（一队）活着时马上结束
  SKY.FINISH_ROUND = true;
  // ⚖️ 后手贴分：2 人局后走的一方结算时加 KOMI 分（自对弈群岛 2 人：贴 5 分先手赢 57.5%，贴 7 分 55.0%，贴 8 分 54.4%）
  SKY.KOMI = 7;
  SKY.SHOWDOWN_FLY = 3;
  SKY.SHOWDOWN_REACH = 1;
  SKY.SHOWDOWN_HP = 1;
  // 空投补给 📦：从第 DROP_EVERY 回合起，每 DROP_EVERY 回合开始时掉一个（场上同时只有一个），拿到给 DROP_COINS🪙；
  // 掉在离每家的方块都至少 DROP_MIN 格、而且几家远近差不多的空陆地上；放 DROP_EVERY 回合没人拿就换地方
  SKY.DROP_EVERY = 5;
  SKY.DROP_COINS = 5;
  SKY.DROP_MIN = 7;
  SKY.DROP_GAP = 1;   // 最近的两家远近最多差几格
  // ☄️ 陨石雨：每 METEOR_EVERY 回合开始时，在方块最密的地方标出几个落点（人数 + 1 个，彼此隔开 METEOR_GAP 格），
  // 下一回合开始时砸下来：落点周围 3×3 的方块（谁的都算，黑曜石掉一层）和 TNT 都没了，断了的桥接着掉下去。基地岛上不砸
  SKY.METEOR_EVERY = 8;
  SKY.METEOR_GAP = 4;
  SKY.METEOR_MIN = 3;   // 3×3 里至少有几格方块才值得砸
  var DIRS = [[0, -1], [1, 0], [0, 1], [-1, 0]];   // 上、右、下、左（向右转 = 下一个）
  DIRS.push([1, -1], [1, 1], [-1, 1], [-1, -1]);    // 4..7：右上、右下、左下、左上（炮塔打 TNT 才用斜的；向右转同样是下一个）

  function rot90(size, x, y, r) {
    for (var i = 0; i < r; i++) { var nx = size - 1 - y; y = x; x = nx; }
    return [x, y];
  }
  // 地图：{ land, homes: [各家基地岛的格子], beds: [各家的床] }
  //   4 人（48×48，转 90° 对称）：四角基地，床和左右两家的床在同一行 / 同一列上（中间铺满路，TNT 就能一路滑过去）。
  //   2 人（40×40，左右对称）：左右两边的基地面对面，两张床在同两行上（发射线在上半边），资源大多在下半边。
  function skyMap(size, n) {
    var land = new Uint8Array(size * size), homes = [], beds = [], turrets = [], c = size / 2;
    var tf = n === 2 ? function (x, y, r) { return r ? [size - 1 - x, y] : [x, y]; } : function (x, y, r) { return rot90(size, x, y, r); };
    var at = function (x, y, r) { var q = tf(x, y, r); return q[1] * size + q[0]; };
    var fill = function (x0, x1, y0, y1, r, cut) {
      var out = [];
      for (var y = y0; y <= y1; y++) for (var x = x0; x <= x1; x++) {
        if (cut && Math.min(x - x0, x1 - x) + Math.min(y - y0, y1 - y) < cut) continue;
        var i = at(x, y, r);
        if (!land[i]) land[i] = LAND.LAND;
        out.push(i);
      }
      return out;
    };
    var r;
    if (n === 2) {
      for (r = 0; r < 2; r++) {
        homes.push(fill(1, 8, 4, 11, r, 1));                       // 基地岛 8×8
        beds.push([at(4, 7, r), at(4, 8, r)]);
        turrets.push(at(6, 8, r));                                 // 自带的炮塔：床外第二圈、朝地图中间的那一格
        fill(3, 5, 15, 17, r, 0); land[at(4, 16, r)] = LAND.DIA;   // 基地下面、右边的 💎 小岛
        fill(11, 13, 13, 15, r, 0); land[at(12, 14, r)] = LAND.DIA;
        fill(11, 13, 27, 29, r, 0); land[at(12, 28, r)] = LAND.EM; // 下面的 💚 小岛
        fill(5, 7, 33, 35, r, 0); land[at(6, 34, r)] = LAND.DIA;   // 左下角的 💎 小岛
      }
      fill(c - 3, c + 2, 1, 5, 0, 1);                              // 上边的 💎 岛
      land[(3) * size + c - 1] = LAND.DIA;
      land[(3) * size + c] = LAND.DIA;
      fill(c - 3, c + 2, size - 6, size - 2, 0, 1);                // 下边的 💎 岛
      land[(size - 4) * size + c - 1] = LAND.DIA;
      land[(size - 4) * size + c] = LAND.DIA;
      fill(c - 4, c + 3, c - 1, c + 6, 0, 2);                      // 中央岛（偏下）
      [[c - 1, c + 2], [c, c + 2], [c - 1, c + 3], [c, c + 3]].forEach(function (k) { land[k[1] * size + k[0]] = LAND.EM; });
      return { land: land, homes: homes, beds: beds, turrets: turrets };
    } else {
      var q = 16;
      for (r = 0; r < 4; r++) {
        homes.push(fill(1, 8, 1, 8, r, 1));                        // 基地岛 8×8（切掉四个角）
        beds.push([at(4, 4, r), at(5, 4, r)]);
        turrets.push(at(7, 6, r));
        fill(11, 13, 2, 4, r, 0); land[at(12, 3, r)] = LAND.DIA;   // 基地旁边：一个 💎 小岛、一个 💚 小岛
        fill(2, 4, 11, 13, r, 0); land[at(3, 12, r)] = LAND.EM;
        fill(c - 3, c + 2, 1, 5, r, 1);                            // 边上的 💎 岛
        land[at(c - 1, 3, r)] = LAND.DIA;
        land[at(c, 3, r)] = LAND.DIA;
        fill(q, q + 2, q, q + 2, r, 0); land[at(q + 1, q + 1, r)] = LAND.EM;   // 对角线上的 💚 小岛
        fill(9, 10, 17, 18, r, 0); fill(17, 18, 9, 10, r, 0);     // 跳板小岛
      }
    }
    fill(c - 4, c + 3, c - 4, c + 3, 0, 2);                        // 中央岛
    [[c - 1, c - 1], [c, c - 1], [c - 1, c], [c, c]].forEach(function (k) { land[k[1] * size + k[0]] = LAND.EM; });
    return { land: land, homes: homes, beds: beds, turrets: turrets };
  }

  // 随机群岛（config.skyMap === 1，按 config.seed 生成，每局不同）：基地岛、床、开局炮塔和经典图一样，
  //   中央 💚 岛、跨中线的 💎 岛（2 人）/ 边上的 💎 岛（4 人）、各家的 💎 / 💚 小岛和跳板小岛的位置、大小、形状都随机；
  //   生成时整张图照样左右对称（2 人）/ 转 90° 对称（4 人），岛和岛之间至少隔两格虚空，每家离床不远处至少有一座 💎 岛。
  var SKY_ISLES = {
    2: { dia: [3, 4], em: [1, 2], steps: [2, 4], shared: [1, 2] },
    4: { dia: [1, 3], em: [1, 2], steps: [2, 3], shared: [0, 1] }
  };
  function skyIsles(size, n, seed) {
    var rnd = seededRandom(seed), ri = function (a, b) { return a + Math.floor(rnd() * (b - a + 1)); };
    var K = n === 2 ? 2 : 4, c = size / 2, cfgI = SKY_ISLES[K], GAP = 2;
    var tf = n === 2 ? function (x, y, r) { return r ? [size - 1 - x, y] : [x, y]; } : function (x, y, r) { return rot90(size, x, y, r); };
    for (var attempt = 0; attempt < 30; attempt++) {
      var land = new Uint8Array(size * size), id = new Int16Array(size * size).fill(-1), nid = 0, homes = [], beds = [], turrets = [], r;
      // cells：[[x, y, 地形]]（第 0 家的坐标）；shared：转出来的几份是同一座岛（跨在对称轴上）。放得下就放上去，返回 true
      var put = function (cells, shared, force) {
        var copies = [];
        for (var rr = 0; rr < K; rr++) copies.push(cells.map(function (q) { var t = tf(q[0], q[1], rr); return [t[0], t[1], q[2]]; }));
        if (shared) {
          var seen = {}, one = [];
          copies.forEach(function (cp) { cp.forEach(function (q) { var k = q[1] * size + q[0]; if (!seen[k]) { seen[k] = 1; one.push(q); } }); });
          copies = [one];
        }
        var tmp = {}, ids = copies.map(function (cp, k) { return nid + k; });
        for (var k = 0; k < copies.length; k++) {
          for (var j = 0; j < copies[k].length; j++) {
            var x = copies[k][j][0], y = copies[k][j][1];
            if (x < 0 || y < 0 || x >= size || y >= size) return false;
            if (force) continue;
            for (var yy = Math.max(0, y - GAP); yy <= Math.min(size - 1, y + GAP); yy++) {
              for (var xx = Math.max(0, x - GAP); xx <= Math.min(size - 1, x + GAP); xx++) {
                var ii = yy * size + xx, other = id[ii] >= 0 ? id[ii] : tmp[ii];
                if (other != null && other !== ids[k]) return false;
              }
            }
          }
          copies[k].forEach(function (q) { tmp[q[1] * size + q[0]] = ids[k]; });
        }
        copies.forEach(function (cp, k) {
          cp.forEach(function (q) { var i = q[1] * size + q[0]; land[i] = Math.max(land[i], q[2]); id[i] = ids[k]; });
        });
        nid += copies.length;
        return true;
      };
      // 长方形（切掉四个角 cut 格），res 个资源格放在中间
      var blob = function (x0, y0, w, h, cut, kind, res) {
        var out = [], cx = x0 + (w - 1) / 2, cy = y0 + (h - 1) / 2, mid = [];
        for (var y = y0; y < y0 + h; y++) for (var x = x0; x < x0 + w; x++) {
          if (cut && Math.min(x - x0, x0 + w - 1 - x) + Math.min(y - y0, y0 + h - 1 - y) < cut) continue;
          out.push([x, y, LAND.LAND]);
        }
        out.slice().sort(function (a, b) { return (Math.abs(a[0] - cx) + Math.abs(a[1] - cy)) - (Math.abs(b[0] - cx) + Math.abs(b[1] - cy)) || a[1] - b[1] || a[0] - b[0]; })
          .slice(0, res).forEach(function (q) { q[2] = kind; mid.push(q); });
        return out;
      };
      var count = function (cells, kind) { return cells.filter(function (q) { return q[2] === kind; }).length; };
      // 基地岛和床（和经典图一样）
      for (r = 0; r < K; r++) {
        var hc = [], hx0 = 1, hy0 = n === 2 ? 4 : 1, bx = n === 2 ? [[4, 7], [4, 8]] : [[4, 4], [5, 4]], tu = n === 2 ? [6, 8] : [7, 6];
        for (var y = hy0; y < hy0 + 8; y++) for (var x = hx0; x < hx0 + 8; x++) {
          if (Math.min(x - hx0, hx0 + 7 - x) + Math.min(y - hy0, hy0 + 7 - y) < 1) continue;
          var t = tf(x, y, r), i = t[1] * size + t[0];
          land[i] = LAND.LAND; id[i] = nid; hc.push(i);
        }
        nid++;
        homes.push(hc);
        beds.push(bx.map(function (b) { var t = tf(b[0], b[1], r); return t[1] * size + t[0]; }));
        var tt = tf(tu[0], tu[1], r); turrets.push(tt[1] * size + tt[0]);
      }
      var bedX = n === 2 ? 4 : 4.5, bedY = n === 2 ? 7.5 : 4;
      // 中央岛：对称轴上（2 人：上下位置随机；4 人：正中间），中间 4 格 💚，形状是切角长方形或十字
      var hw = ri(3, 5), hh = n === 2 ? ri(3, 4) : hw, cyC = n === 2 ? ri(14 + hh, size - 3 - hh) : c, cross = rnd() < 0.35;
      var mid = blob(c - hw, cyC - hh, 2 * hw, 2 * hh, cross ? 0 : ri(1, 2), LAND.LAND, 0);
      if (cross) mid = mid.filter(function (q) { var dx = Math.min(q[0] - (c - hw), c + hw - 1 - q[0]), dy = Math.min(q[1] - (cyC - hh), cyC + hh - 1 - q[1]); return dx >= Math.floor(hw / 2) || dy >= Math.floor(hh / 2); });
      mid.forEach(function (q) { if ((q[0] === c - 1 || q[0] === c) && (q[1] === cyC - 1 || q[1] === cyC)) q[2] = LAND.EM; });
      if (n === 4) mid = mid.filter(function (q) { return q[0] < c && q[1] < c; });   // 转四份正好拼成一整座
      put(mid, true, true);
      // 跨对称轴的 💎 岛（2 人：中线上；4 人：每条边的中间）
      var wantShared = ri(cfgI.shared[0], cfgI.shared[1]), placed = 0;
      for (var tr = 0; tr < 60 && placed < wantShared; tr++) {
        var sw = ri(2, 3), sh = ri(3, 5), sy = ri(1, size - 1 - sh);
        if (n === 4) sy = ri(1, 4);
        var isl = blob(c - sw, sy, 2 * sw, sh, 1, LAND.LAND, 0);
        isl.forEach(function (q) { if ((q[0] === c - 1 || q[0] === c) && q[1] === sy + Math.floor((sh - 1) / 2)) q[2] = LAND.DIA; });
        if (n === 2) { if (put(isl, true)) placed++; }
        else if (put(isl, false)) placed++;
      }
      // 各家自己的小岛：先在离床不远处放一座 💎 岛，再放其余的 💎、💚 和跳板小岛
      var lim = n === 2 ? c - 3 : c - 2, dia = 0, wantDia = ri(cfgI.dia[0], cfgI.dia[1]), em = 0, wantEm = ri(cfgI.em[0], cfgI.em[1]), steps = 0, wantSteps = ri(cfgI.steps[0], cfgI.steps[1]);
      var tryIsle = function (kind, res, near) {
        for (var k = 0; k < 120; k++) {
          var w = ri(2, 4), h = ri(2, 4);
          if (kind !== LAND.LAND && w * h < 6) { w = 3; h = 3; }
          var x0 = ri(1, lim - w + 1), y0 = ri(1, (n === 2 ? size - 2 : lim) - h + 1);
          var dx = Math.max(Math.abs(x0 + (w - 1) / 2 - bedX), Math.abs(y0 + (h - 1) / 2 - bedY));
          if (near && (dx > 11 || dx < 6)) continue;
          var isl = blob(x0, y0, w, h, w * h >= 12 ? 1 : 0, kind, res);
          if (put(isl, false)) return count(isl, kind) || 1;
        }
        return 0;
      };
      dia += tryIsle(LAND.DIA, 1, true);
      if (!dia) continue;
      for (var g = 0; g < 8 && dia < wantDia; g++) dia += tryIsle(LAND.DIA, wantDia - dia >= 2 && rnd() < 0.4 ? 2 : 1, false);
      if (n === 4) { em += tryIsle(LAND.EM, 1, true); if (!em) continue; }   // 4 人局：离床不远也有一座 💚 岛（和经典图 v8 一样，弹性 TNT 早早用得上）
      for (g = 0; g < 8 && em < wantEm; g++) em += tryIsle(LAND.EM, 1, false);
      for (g = 0; g < 10 && steps < wantSteps; g++) steps += tryIsle(LAND.LAND, 0, false) ? 1 : 0;
      var all = [].slice.call(land), nd = all.filter(function (v) { return v === LAND.DIA; }).length, ne = all.filter(function (v) { return v === LAND.EM; }).length;
      if (dia < cfgI.dia[0] || em < 1 || nd < 8 || ne < 4) continue;
      return { land: land, homes: homes, beds: beds, turrets: turrets };
    }
    return null;
  }

  function skySetup(state) {
    var topo = state.topo, size = topo.cols, n = state.players.length, isl = state.skyMap === 1 && state.seed ? skyIsles(size, n === 2 ? 2 : 4, state.seed) : null, map = isl || skyMap(size, n === 2 ? 2 : 4), N = topo.n;
    var sky = state.sky = {
      land: map.land,
      home: new Int8Array(N).fill(-1),
      item: new Int8Array(N),               // 方块上的炮塔
      ammo: new Int8Array(N),               // 炮塔还剩几发
      cool: new Int8Array(N),               // 炮塔还要装填几个自己的回合（开一炮后装填 1 回合，这期间不开炮）
      fuse: new Int8Array(N),               // > 0：这格有 TNT，还有几回合爆炸（落在空格上时这格算 BLOCKED，落在方块上就压在方块上）
      owner: new Int8Array(N).fill(-1),     // TNT 是谁的
      elas: new Int8Array(N),               // 1：这颗是停下来的弹性 TNT
      obs: new Int8Array(N),                // 黑曜石：> 0 是黑曜石，再挨 obs - 1 次爆炸还在
      lv: new Int8Array(N),                 // 炮塔等级：2 = 升过级（0 / 1 都是 1 级）
      meteors: [],                          // ☄️ 标好、下回合要砸的落点
      meteorAt: 0,                          // 哪一回合开始时砸
      core: [],                             // 💠 核心区域的格子（开局算好，不再改）
      sale: null,                           // 🏷️ 限时特价 { k, from }（换新的时整个换掉）
      lastCall: 0,                          // ⚖️ 床的胜负分出来后，这一回合剩下的人还有一步（发过提醒就是 1）
      coreOwner: -1,                        // 上次报过的核心主人（只用来发事件）
      round: 1,
      rounds: SKY.ROUNDS[n] || 26,
      isles: !!isl   // 随机群岛
    };
    sky.core = skyCoreCells(topo, map.land, n);
    state.players.forEach(function (pl, p) {
      var r = p;
      map.homes[r].forEach(function (i) { sky.home[i] = p; });
      pl.homeCells = map.homes[r].slice();
      pl.bedCells = map.beds[r].slice();
      pl.bedCells.forEach(function (i) { state.board[i] = BLOCKED; });
      // 床自带两圈自己的方块，外圈朝地图中间的一格上有一座炮塔
      pl.bedCells.forEach(function (b) {
        skyArea(state, b, SKY.BED_RINGS).forEach(function (i) { if (state.board[i] === EMPTY) state.board[i] = p; });
      });
      sky.item[map.turrets[r]] = ITEM.TURRET;
      sky.ammo[map.turrets[r]] = SKY.TURRET_AMMO;
      pl.bed = true;
      pl.bedHp = SKY.BED_HP;
      pl.shield = 0;
      pl.coins = SKY.COIN_START;
      pl.dia = SKY.DIA_START;
      pl.em = 0;
      pl.income = 0;
      pl.diaInc = 0;
      pl.emInc = 0;
      pl.kills = 0;
      pl.out = 0;
      pl.cooldown = pl.remaining.map(function () { return 0; });
    });
  }

  function cheb(cols, a, b) {
    var ax = a % cols, ay = (a - ax) / cols, bx = b % cols, by = (b - bx) / cols;
    return Math.max(Math.abs(ax - bx), Math.abs(ay - by));
  }
  function manh(cols, a, b) {
    var ax = a % cols, ay = (a - ax) / cols, bx = b % cols, by = (b - bx) / cols;
    return Math.abs(ax - bx) + Math.abs(ay - by);
  }
  // 以 c 为中心、切比雪夫距离 ≤ R 的格子
  function skyArea(state, c, R) {
    var cols = state.topo.cols, rows = state.topo.rows, x0 = c % cols, y0 = (c - x0) / cols, out = [];
    for (var y = Math.max(0, y0 - R); y <= Math.min(rows - 1, y0 + R); y++) {
      for (var x = Math.max(0, x0 - R); x <= Math.min(cols - 1, x0 + R); x++) out.push(y * cols + x);
    }
    return out;
  }
  // 往方向 d 走一格（出界返回 -1）
  function skyStep(topo, i, d) {
    var cols = topo.cols, x = i % cols + DIRS[d][0], y = (i - i % cols) / cols + DIRS[d][1];
    return x < 0 || y < 0 || x >= cols || y >= topo.rows ? -1 : y * cols + x;
  }
  // 炮塔的目标：射程内敌方的 TNT 优先，再是最近的一格敌方方块（黑曜石也打，打一次掉一层）；一样近时挑曼哈顿距离近的、上面有东西的、下标小的
  // 🤝 2v2：a 和 b 是不是对手（自己不算；没分队时别人都是对手）
  function skyFoe(state, a, b) { return a !== b && a >= 0 && b >= 0 && (!state.teams || state.teams[a] !== state.teams[b]); }
  function skyTeamOf(state, p) { return state.teams ? state.teams[p] : p; }
  // 炮塔的射程：升过级的多 UPGRADE_RANGE 格
  function turretRange(state, at) { return SKY.TURRET_RANGE + (state.sky.lv && state.sky.lv[at] >= 2 ? SKY.UPGRADE_RANGE : 0); }
  function turretTarget(state, p, at) {
    var board = state.board, sky = state.sky, cols = state.topo.cols, best = -1, bk = null;
    skyArea(state, at, turretRange(state, at)).forEach(function (i) {
      var tnt = sky.fuse[i] > 0 && skyFoe(state, sky.owner[i], p), v = board[i];
      if (!tnt && (v < 0 || !skyFoe(state, v, p))) return;
      var key = [tnt ? 0 : 1, cheb(cols, at, i), manh(cols, at, i), sky.item[i] ? 0 : 1, i];
      for (var k = 0; k < key.length; k++) if (!bk || key[k] !== bk[k]) break;
      if (!bk || (k < key.length && key[k] < bk[k])) { bk = key; best = i; }
    });
    return best;
  }
  // 从床发射的轨迹：{ k, at, dir, path: [经过的格子], turns: [转弯处]（弹性 TNT）, slide（在路上滑了几格）, land: 落点 }；发不出去返回 null。
  //   TNT / 染色炸弹：沿着方块（任何颜色）铺成的直路滑；路断了（前面是空格）就飞，最多飞 5 格，
  //     飞的途中碰到方块就接着在路上滑；飞满 5 格、或者前面是床 / TNT / 别人的黑曜石 / 棋盘边就停下（停在空格上或方块上）。
  //   弹性 TNT：穿过空格和自己的方块，碰到敌方方块、床、TNT 或棋盘边就向右转，第三次停下的地方点着（引信 1 回合）。
  // 能从哪里发射：床，或者自己基地岛上自己的方块（床还在时）
  // 发射点：TNT、弹性 TNT 从自己的炮塔打出去（炮塔在哪块自己的方块上都行，不耗炮弹）；
  // 别的东西从床或基地岛上自己的方块扔出去。都要床还在。k 不给就按「别的东西」算
  function skyTntKind(k) { return k === ITEM.TNT || k === ITEM.ELASTIC; }
  // 能往几个方向发射：炮塔打 TNT 八个方向（含斜的），别的东西四个
  function skyDirs(k) { return skyTntKind(k) ? 8 : 4; }
  function skyOrigin(state, p, at, k) {
    var pl = state.players[p];
    if (!pl || !pl.bed) return false;
    if (skyTntKind(k)) return state.board[at] === p && state.sky.item[at] === ITEM.TURRET;
    return pl.bedCells.indexOf(at) >= 0 || (state.board[at] === p && state.sky.home[at] === p);
  }
  function skyFlight(state, p, k, at, dir) {
    var pl = state.players[p], topo = state.topo, board = state.board;
    if (!LAUNCH[k] || !skyOrigin(state, p, at, k) || !(dir >= 0 && dir < skyDirs(k))) return null;
    var first = skyStep(topo, at, dir);
    if (first < 0 || pl.bedCells.indexOf(first) >= 0) return null;
    var path = [], cur = at, nx;
    if (k === ITEM.ELASTIC) {
      var d = dir, turns = [];
      for (var leg = 0; leg < 3; leg++) {
        var moved = 0;
        while ((nx = skyStep(topo, cur, d)) >= 0 && (board[nx] === EMPTY || board[nx] === p) && !(state.sky.fuse[nx] > 0)) { cur = nx; path.push(cur); moved++; }
        if (leg === 0 && !moved) return null;
        if (leg < 2) { turns.push(cur); d = d < 4 ? (d + 1) % 4 : 4 + (d - 3) % 4; }
      }
      return { k: k, at: at, dir: dir, path: path, turns: turns, slide: 0, land: cur };
    }
    if (k === ITEM.FIRE) {
      // 火球：hit 是打中的格子（-1 = 什么也没打中）
      var hit = -1;
      while (path.length < SKY.FIRE_RANGE && (nx = skyStep(topo, cur, dir)) >= 0) {
        if (state.sky.fuse[nx] > 0) { if (skyFoe(state, state.sky.owner[nx], p)) { hit = nx; path.push(nx); cur = nx; } break; }
        if (board[nx] === EMPTY || board[nx] === p || (board[nx] >= 0 && !skyFoe(state, board[nx], p))) { cur = nx; path.push(cur); continue; }   // 自己和队友的方块上面飞过
        if (board[nx] >= 0) { hit = nx; path.push(nx); cur = nx; }
        break;                                                 // 床、别的挡着的东西：停在前面
      }
      if (!path.length) return null;
      return { k: k, at: at, dir: dir, path: path, turns: [], slide: 0, land: cur, hit: hit };
    }
    if (k === ITEM.EGG) {
      // 搭桥蛋：lay 是要铺上方块的空格（至少一格）
      var lay = [];
      while (lay.length < SKY.EGG_LEN && (nx = skyStep(topo, cur, dir)) >= 0 && !(state.sky.fuse[nx] > 0)) {
        if (board[nx] === p && !lay.length) { cur = nx; path.push(cur); continue; }   // 先越过自己的方块
        if (board[nx] !== EMPTY) break;
        cur = nx; path.push(cur); lay.push(cur);
      }
      if (!lay.length) return null;
      return { k: k, at: at, dir: dir, path: path, turns: [], slide: 0, land: cur, lay: lay };
    }
    var slide = 0, fly = 0;
    while ((nx = skyStep(topo, cur, dir)) >= 0 && !(state.sky.fuse[nx] > 0) && fly < SKY.FLY + (skyShowdown(state) ? SKY.SHOWDOWN_FLY : 0) + (k === ITEM.TNT && state.sky.lv && state.sky.lv[at] >= 2 ? SKY.UPGRADE_FLY : 0)) {
      if (board[nx] >= 0) {
        if (state.sky.obs[nx] && skyFoe(state, board[nx], p)) break;   // 对手的黑曜石挡住
        slide++; fly = 0;
      } else if (board[nx] === EMPTY) fly++;
      else break;
      cur = nx;
      path.push(cur);
    }
    if (!path.length) return null;
    return { k: k, at: at, dir: dir, path: path, turns: [], slide: slide, land: cur };
  }
  // p 现在能发射的所有起点和方向：[{ at, dir }]（床的两格在前，再是基地岛上自己的方块）
  function skyOrigins(state, p, k) {
    var pl = state.players[p], home = state.sky.home, board = state.board, out = [], i;
    if (!pl.bed) return out;
    if (skyTntKind(k)) {
      for (i = 0; i < board.length; i++) if (board[i] === p && state.sky.item[i] === ITEM.TURRET) out.push(i);
      return out;
    }
    out = pl.bedCells.slice();
    for (i = 0; i < board.length; i++) if (home[i] === p && board[i] === p) out.push(i);
    return out;
  }
  function skyLaunches(state, p, k) {
    var pl = state.players[p], out = [];
    skyOrigins(state, p, k).forEach(function (at) {
      for (var d = 0; d < skyDirs(k); d++) {
        var nx = skyStep(state.topo, at, d);
        if (nx >= 0 && pl.bedCells.indexOf(nx) < 0) out.push({ at: at, dir: d });
      }
    });
    return out;
  }
  function blocksOf(state, p) {
    var n = 0, b = state.board;
    for (var i = 0; i < b.length; i++) if (b[i] === p) n++;
    return n;
  }
  function breakBed(state, victim, by, how, ev) {
    var q = state.players[victim];
    if (!q.bed) return;
    q.bedHp = 0;
    q.shield = 0;
    q.bed = false;
    q.bedCells.forEach(function (i) { state.board[i] = EMPTY; });
    if (by >= 0) state.players[by].kills++;
    ev.push({ type: 'bed', player: by, victim: victim, how: how, cells: q.bedCells.slice() });
  }
  // 在 c 爆炸会伤到哪几家的床（床在 BED_REACH 格以内，即 5×5）
  function skyBedVictims(state, p, c) {
    var reach = skyArea(state, c, SKY.BED_REACH + (skyShowdown(state) ? SKY.SHOWDOWN_REACH : 0)), out = [];
    state.players.forEach(function (q, qi) {
      if (skyFoe(state, qi, p) && q.bed && q.bedCells.some(function (b) { return reach.indexOf(b) >= 0; })) out.push(qi);
    });
    return out;
  }
  // p 场上有几座炮塔
  function turretsOf(state, p) {
    var n = 0, sky = state.sky, board = state.board;
    for (var i = 0; i < board.length; i++) if (sky.item[i] === ITEM.TURRET && board[i] === p) n++;
    return n;
  }
  // 打掉一格方块（连同上面的炮塔、黑曜石）
  function skyDestroy(state, i) {
    var sky = state.sky;
    state.board[i] = sky.fuse[i] > 0 ? BLOCKED : EMPTY;     // 上面压着的 TNT 还浮在那里
    sky.item[i] = 0;
    sky.ammo[i] = 0;
    sky.cool[i] = 0;
    sky.obs[i] = 0;
    if (sky.lv) sky.lv[i] = 0;
  }
  function clearTnt(state, i) {
    var sky = state.sky;
    if (state.board[i] === BLOCKED) state.board[i] = EMPTY;
    sky.fuse[i] = 0;
    sky.owner[i] = -1;
    sky.elas[i] = 0;
  }
  // 爆炸（TNT / 弹性 TNT）：周围 3×3 的敌方方块炸掉（黑曜石掉一层）、敌方的 TNT 炸掉；5×5（BED_REACH 格）里的敌方床掉 1❤️
  function skyBoom(state, p, c, how, ev) {
    var sky = state.sky, board = state.board, blast = skyArea(state, c, 1), hits = [];
    blast.forEach(function (x) {
      if (sky.fuse[x] > 0 && x !== c && skyFoe(state, sky.owner[x], p)) { hits.push({ cell: x, owner: sky.owner[x], tnt: true, elastic: sky.elas[x] === 1 }); clearTnt(state, x); }
      var v = board[x];
      if (v < 0 || !skyFoe(state, v, p)) return;
      if (sky.obs[x] > 1) { sky.obs[x]--; hits.push({ cell: x, owner: v, obs: sky.obs[x] }); return; }
      hits.push({ cell: x, owner: v, item: sky.item[x], wasObs: sky.obs[x] > 0 });
      skyDestroy(state, x);
    });
    ev.push({ type: 'boom', player: p, how: how, cell: c, blast: blast, hits: hits });
    skyBedVictims(state, p, c).forEach(function (qi) {
      var q = state.players[qi];
      if (q.shield > 0) { q.shield = 0; ev.push({ type: 'shield', player: p, victim: qi, cell: c }); return; }
      if (--q.bedHp > 0) ev.push({ type: 'bedhit', player: p, victim: qi, hp: q.bedHp });
      else breakBed(state, qi, p, how, ev);
    });
  }
  // 染色炸弹落地：周围 3×3 的敌方方块（黑曜石除外）染成 p 的颜色（上面的炮塔也归 p）
  function skyPaint(state, p, c, ev) {
    var sky = state.sky, board = state.board, cells = [];
    skyArea(state, c, 1).forEach(function (x) {
      var v = board[x];
      if (v < 0 || !skyFoe(state, v, p) || sky.obs[x]) return;
      cells.push({ cell: x, from: v });
      board[x] = p;
    });
    ev.push({ type: 'paint', player: p, cell: c, cells: cells });
  }
  // 连不到陆地的方块掉进虚空（方块之间不分颜色，八个方向都算连着）
  // 火球打中 c：敌方 TNT 晚一回合爆炸；黑曜石掉一层；其余敌方方块打掉（上面的炮塔一起没了）
  function skyFire(state, p, c, ev) {
    var sky = state.sky, board = state.board;
    if (c < 0) { ev.push({ type: 'fire', player: p, cell: -1 }); return; }
    if (sky.fuse[c] > 0 && skyFoe(state, sky.owner[c], p)) {
      if (sky.fuse[c] <= (sky.elas[c] ? SKY.ELASTIC_FUSE : SKY.FUSE)) sky.fuse[c]++;   // 引信拨回一回合（最多拨到刚落地时再多一回合）
      ev.push({ type: 'fire', player: p, cell: c, owner: sky.owner[c], tnt: true, fuse: sky.fuse[c] });
    } else if (sky.obs[c] > 1 && skyFoe(state, board[c], p)) {
      sky.obs[c]--;
      ev.push({ type: 'fire', player: p, cell: c, owner: board[c], obs: sky.obs[c] });
    } else if (board[c] >= 0 && skyFoe(state, board[c], p)) {
      ev.push({ type: 'fire', player: p, cell: c, owner: board[c], item: sky.item[c], wasObs: sky.obs[c] > 0 });
      skyDestroy(state, c);
    } else ev.push({ type: 'fire', player: p, cell: -1 });
  }
  function skyCollapse(state, ev) {
    var board = state.board, land = state.sky.land, topo = state.topo, n = topo.n;
    var sup = new Uint8Array(n), queue = [], i;
    for (i = 0; i < n; i++) if (board[i] >= 0 && land[i]) { sup[i] = 1; queue.push(i); }
    for (var h = 0; h < queue.length; h++) {
      var a = queue[h], nb = topo.edges[a].concat(topo.corners[a]);
      for (var k = 0; k < nb.length; k++) if (!sup[nb[k]] && board[nb[k]] >= 0) { sup[nb[k]] = 1; queue.push(nb[k]); }
    }
    var drops = [];
    for (i = 0; i < n; i++) {
      if (board[i] < 0 || sup[i]) continue;
      drops.push({ cell: i, owner: board[i], item: state.sky.item[i], obs: state.sky.obs[i] > 0 });
      skyDestroy(state, i);
    }
    if (drops.length) ev.push({ type: 'fall', drops: drops });
  }
  // 床没了、场上一格方块都没有的玩家出局
  function skyCheckOut(state, ev) {
    state.players.forEach(function (pl, p) {
      if (pl.out || pl.bed || blocksOf(state, p) > 0) return;
      pl.out = state.actions.length + 1;
      pl.done = true;
      ev.push({ type: 'out', player: p });
    });
  }
  // 每回合的收入：{ c: 金币, d: 钻石, e: 绿宝石 }
  // 事件发生在第几回合（结算的精彩回顾用）：落子时的事件记落子那回合，之后的记新回合
  function skyRound(state) { return Math.min(state.sky.round, state.sky.rounds); }
  function skyStamp(state, ev) { var r = skyRound(state); ev.forEach(function (e) { if (e.rd == null) e.rd = r; }); }
  function skyShowdown(state) { return !!state.sky && state.sky.round > state.sky.rounds - SKY.SHOWDOWN; }

  // 💠 能量核心区域：横竖都以 (cols-1)/2 为中心、半宽 CORE_HALF；2 人局（左右对称）竖着挪到陆地最多的那几行
  function skyCoreCells(topo, land, n) {
    var C = topo.cols, R = topo.rows || C, c = (C - 1) / 2, h = SKY.CORE_HALF, xs = [], x, y, y0, out = [];
    for (x = 0; x < C; x++) if (Math.abs(x - c) <= h) xs.push(x);
    var span = xs.length, best = Math.round((R - 1) / 2 - (span - 1) / 2), bestN = -1, cy = (R - 1) / 2;
    if (n === 2) {
      for (y0 = 0; y0 + span <= R; y0++) {
        var cnt = 0;
        for (y = y0; y < y0 + span; y++) xs.forEach(function (xx) { if (land[y * C + xx]) cnt++; });
        var dc = Math.abs(y0 + (span - 1) / 2 - cy);
        if (cnt > bestN || (cnt === bestN && dc < Math.abs(best + (span - 1) / 2 - cy))) { bestN = cnt; best = y0; }
      }
    }
    for (y = best; y < best + span; y++) xs.forEach(function (xx) { out.push(y * C + xx); });
    return out;
  }
  // 核心现在归谁：区域里方块最多的一家（没出局），并列或没人就是 -1
  function skyCoreCount(state) {
    var cnt = state.players.map(function () { return 0; }), core = state.sky.core || [], board = state.board;
    core.forEach(function (i) { var v = board[i]; if (v >= 0 && v < cnt.length && !state.players[v].out) cnt[v]++; });
    return cnt;
  }
  function skyCoreOwner(state) {
    if (!state.sky || !state.sky.core || !state.sky.core.length) return -1;
    var cnt = skyCoreCount(state), best = -1, top = 0, tie = false;
    if (state.teams) {
      // 2v2：按队伍合计；赢的那队里格数多的那位收钱（一样多就座位靠前的）
      var tc = [0, 0];
      cnt.forEach(function (k, q) { tc[state.teams[q]] += k; });
      if (tc[0] === tc[1]) return -1;
      var tw = tc[0] > tc[1] ? 0 : 1;
      cnt.forEach(function (k, q) { if (state.teams[q] === tw && (best < 0 || k > cnt[best])) best = q; });
      return best;
    }
    cnt.forEach(function (k, q) { if (k > top) { top = k; best = q; tie = false; } else if (k === top && k > 0) tie = true; });
    return tie ? -1 : best;
  }
  // 核心换了主人就发一条事件（落子后、每位回合开始后各查一次）
  function skyCoreCheck(state, ev, phase) {
    var sky = state.sky, o = skyCoreOwner(state);
    if (o === sky.coreOwner) return;
    var e = { type: 'core', player: o, prev: sky.coreOwner };
    if (phase) e.phase = phase;
    ev.push(e);
    sky.coreOwner = o;
  }
  // 🏷️ 这件东西现在要多少：特价中的那件半价（向上取整），别的照原价
  function skySaleOn(state) {
    var sky = state.sky, sl = sky && sky.sale;
    return sl && sky.round >= sl.from && sky.round < sl.from + SKY.SALE_LEN ? sl : null;
  }
  function skyCost(state, k) {
    var base = ITEM_COST[k], sl = state && state.sky ? skySaleOn(state) : null;
    if (!base || !sl || sl.k !== k) return base;
    return { c: Math.ceil((base.c || 0) / 2), d: Math.ceil((base.d || 0) / 2), e: Math.ceil((base.e || 0) / 2) };
  }
  // 每轮开始时：到点就挑一件开特价（按种子和回合定，不动随机数；和上一次的不一样）
  function skySale(state, ev) {
    var sky = state.sky, r = sky.round;
    if (r < SKY.SALE_FIRST || (r - SKY.SALE_FIRST) % SKY.SALE_EVERY || r > sky.rounds - SKY.SALE_LEN + 1) return;
    var prev = sky.sale ? sky.sale.k : 0, pool = SKY.SALE_ITEMS.filter(function (k) { return k !== prev; });
    var h = (((state.seed || 0) * 977 + r * 7919 + state.players.length * 131) >>> 0) % 9973;
    var k = pool[h % pool.length];
    sky.sale = { k: k, from: r };
    ev.push({ type: 'sale', item: k, rounds: SKY.SALE_LEN, cost: skyCost(state, k), phase: 'start' });
  }
  function skyIncome(state, p) {
    var pl = state.players[p], board = state.board, land = state.sky.land, inc = { c: pl.bed ? SKY.INCOME_BED : SKY.INCOME_NOBED, d: 0, e: 0 };
    if (skyShowdown(state)) inc.c *= SKY.SHOWDOWN_PAY;
    if (skyCoreOwner(state) === p) { inc.c += SKY.CORE_PAY.c; inc.d += SKY.CORE_PAY.d; inc.e += SKY.CORE_PAY.e; }
    for (var i = 0; i < board.length; i++) {
      if (board[i] !== p) continue;
      if (land[i] === LAND.DIA) inc.d++;
      else if (land[i] === LAND.EM) inc.e++;
    }
    return inc;
  }
  // 轮到 p：收入、棋子回手，然后自己的 TNT 倒数（到 0 爆炸）、炮塔开火，断桥坠落，结算出局
  function skyTurnStart(state, p) {
    var sky = state.sky, pl = state.players[p], board = state.board, ev = [], i;
    var inc = skyIncome(state, p);
    pl.income = inc.c;
    pl.diaInc = inc.d;
    pl.emInc = inc.e;
    pl.coins = Math.min(SKY.COIN_CAP, pl.coins + inc.c);
    pl.dia = Math.min(SKY.GEM_CAP, pl.dia + inc.d);
    pl.em = Math.min(SKY.GEM_CAP, pl.em + inc.e);
    if (pl.shield > 0 && --pl.shield === 0) ev.push({ type: 'shieldGone', player: p });
    if (pl.bed) {
      pl.cooldown.forEach(function (cd, pi) {
        if (cd <= 0) return;
        pl.cooldown[pi] = cd - 1;
        if (cd - 1 === 0 && !pl.remaining[pi]) { pl.remaining[pi] = true; pl.remainingSquares += state.set.pieces[pi].size; }
      });
    }
    var tnts = [], turrets = [];
    for (i = 0; i < board.length; i++) {
      if (sky.fuse[i] > 0 && sky.owner[i] === p) tnts.push(i);
      if (sky.item[i] === ITEM.TURRET && board[i] === p) turrets.push(i);
    }
    tnts.forEach(function (c) {
      if (!(sky.fuse[c] > 0) || sky.owner[c] !== p) return;      // 已经被炸掉 / 射掉了
      if (--sky.fuse[c] > 0) return;
      var how = sky.elas[c] ? 'elastic' : 'tnt';
      clearTnt(state, c);
      skyBoom(state, p, c, how, ev);
    });
    turrets.forEach(function (c) {
      if (board[c] !== p || sky.item[c] !== ITEM.TURRET) return;
      if (sky.cool[c] > 0) { sky.cool[c]--; return; }             // 装填中：这回合不开炮
      var t = turretTarget(state, p, c);
      if (t < 0) return;
      if (sky.fuse[t] > 0 && skyFoe(state, sky.owner[t], p)) {
        ev.push({ type: 'shot', player: p, from: c, to: t, owner: sky.owner[t], tnt: true, elastic: sky.elas[t] === 1, ammo: sky.ammo[c] - 1 });
        clearTnt(state, t);
      } else if (sky.obs[t] > 1) {
        sky.obs[t]--;
        ev.push({ type: 'shot', player: p, from: c, to: t, owner: board[t], obs: sky.obs[t], ammo: sky.ammo[c] - 1 });
      } else {
        ev.push({ type: 'shot', player: p, from: c, to: t, owner: board[t], item: sky.item[t], wasObs: sky.obs[t] > 0, ammo: sky.ammo[c] - 1 });
        skyDestroy(state, t);
      }
      if (--sky.ammo[c] <= 0) { sky.item[c] = 0; sky.ammo[c] = 0; sky.cool[c] = 0; if (sky.lv) sky.lv[c] = 0; }
      else sky.cool[c] = SKY.TURRET_RELOAD;
    });
    skyCollapse(state, ev);
    skyCheckOut(state, ev);
    return ev;
  }
  function canPay(pl, cost) { return (pl.coins || 0) >= (cost.c || 0) && (pl.dia || 0) >= (cost.d || 0) && (pl.em || 0) >= (cost.e || 0); }
  // 这一手用的东西合不合规则（idxs：新棋子的格子，算作已经放下）→ null 或原因代码
  function skyItemCheck(state, p, item, idxs) {
    if (!item || typeof item !== 'object' || !ITEM_COST[item.k]) return 'item';
    var at = item.at, pl = state.players[p], board = state.board;
    if (!Number.isInteger(at) || at < 0 || at >= state.topo.n) return 'itemCell';
    if (!canPay(pl, skyCost(state, item.k))) return 'itemPoor';
    if (LAUNCH[item.k] && !pl.bed) return 'launchBed';
    var put = (idxs || []).filter(function (c) { return board[c] === EMPTY; });
    put.forEach(function (c) { board[c] = p; });
    var bad = null;
    if (LAUNCH[item.k]) {
      if (skyTntKind(item.k) && !turretsOf(state, p)) bad = 'noTurret';
      else if (!skyOrigin(state, p, at, item.k) || !Number.isInteger(item.dir)) bad = 'item';
      else if (!skyFlight(state, p, item.k, at, item.dir)) bad = 'launch';
    } else if (item.k === ITEM.SHIELD) bad = !pl.bed || pl.bedCells.indexOf(at) < 0 ? 'itemCell' : pl.shield > 0 ? 'shieldMax' : null;
    else if (board[at] !== p) bad = 'itemCell';
    else if (item.k === ITEM.OBSIDIAN && state.sky.home[at] !== p) bad = 'obsIsland';
    else if (item.k === ITEM.OBSIDIAN && state.sky.obs[at]) bad = 'itemCell';
    else if (item.k === ITEM.UPGRADE && state.sky.item[at] !== ITEM.TURRET) bad = 'itemCell';
    else if (item.k === ITEM.UPGRADE && state.sky.lv[at] >= 2) bad = 'upgradeMax';
    else if (item.k === ITEM.TURRET && state.sky.item[at]) bad = 'itemCell';
    else if (item.k === ITEM.TURRET && turretsOf(state, p) >= SKY.TURRET_MAX) bad = 'turretMax';
    put.forEach(function (c) { board[c] = EMPTY; });
    return bad;
  }
  // 落子之后：用东西、棋子进冷却、断桥坠落、结算出局
  function skyAfterPlace(state, p, piece, idxs, item, ev) {
    var pl = state.players[p], sky = state.sky;
    if (item) {
      var cost = skyCost(state, item.k), onSale = cost !== ITEM_COST[item.k], ev0 = ev.length;
      pl.coins -= cost.c || 0;
      pl.dia -= cost.d || 0;
      pl.em -= cost.e || 0;
      if (LAUNCH[item.k]) {
        var f = skyFlight(state, p, item.k, item.at, item.dir);
        ev.push({ type: 'launch', player: p, item: item.k, from: item.at, dir: item.dir, path: f.path, turns: f.turns, slide: f.slide, land: f.land });
        if (item.k === ITEM.TNT) {
          if (state.board[f.land] === EMPTY) state.board[f.land] = BLOCKED;
          sky.fuse[f.land] = SKY.FUSE;
          sky.owner[f.land] = p;
          sky.elas[f.land] = 0;
        } else if (item.k === ITEM.PAINT) skyPaint(state, p, f.land, ev);
        else if (item.k === ITEM.FIRE) skyFire(state, p, f.hit, ev);
        else if (item.k === ITEM.EGG) {
          f.lay.forEach(function (c) { state.board[c] = p; });
          ev.push({ type: 'egg', player: p, cells: f.lay.slice() });
        }
        else {
          // 弹性 TNT 停下来就点着：下次轮到你时爆炸（中间每家各有一个回合，炮塔打得到它）
          if (state.board[f.land] === EMPTY) state.board[f.land] = BLOCKED;
          sky.fuse[f.land] = SKY.ELASTIC_FUSE;
          sky.owner[f.land] = p;
          sky.elas[f.land] = 1;
        }
      } else {
        if (item.k === ITEM.SHIELD) pl.shield = SKY.SHIELD_TURNS;
        else if (item.k === ITEM.OBSIDIAN) sky.obs[item.at] = SKY.OBSIDIAN_LIFE;
        else if (item.k === ITEM.UPGRADE) { sky.lv[item.at] = 2; sky.ammo[item.at] = SKY.TURRET_AMMO + SKY.UPGRADE_AMMO; sky.cool[item.at] = 0; }
        else { sky.item[item.at] = ITEM.TURRET; sky.ammo[item.at] = SKY.TURRET_AMMO; sky.cool[item.at] = 0; if (sky.lv) sky.lv[item.at] = 0; }
        ev.push({ type: 'item', player: p, item: item.k, cell: item.at });
      }
      if (onSale) ev[ev0].sale = 1;                         // 🏷️ 特价买的（挑战、战报用）
    }
    skyLoot(state, p, idxs, ev);
    pl.cooldown[piece] = pl.bed ? SKY.COOLDOWN : 0;
    skyCollapse(state, ev);
    skyCheckOut(state, ev);
  }
  // 空投补给：挑一格空陆地（不是资源格、不在谁的基地岛上），离每家最近的方块都 ≥ DROP_MIN 格（谁都没法下一步就拿到），
  // 最近的两家远近最多差 DROP_GAP 格；还一样就按种子和回合数定，联机和回放都掉在同一格。找不到这样的格子这次就不掉。
  // 箱子放了 DROP_EVERY 回合还没人拿，就收走换个地方再掉
  function skyDrop(state, ev) {
    var sky = state.sky, board = state.board, topo = state.topo, cols = topo.cols, rows = topo.rows, N = topo.n;
    if (sky.round % SKY.DROP_EVERY || sky.round >= sky.rounds) return;
    if (sky.crate >= 0) {
      if (sky.round - sky.crateAt < SKY.DROP_EVERY) return;
      ev.push({ type: 'crateGone', cell: sky.crate, phase: 'start' });
      sky.crate = -1;
    }
    // 每家（还在场上、有方块的）到最近一块自己方块的切比雪夫距离：两遍扫描的距离变换
    var dists = [];
    state.players.forEach(function (pl, q) {
      if (pl.out) return;
      var d = new Int16Array(N), any = false, i, x, y;
      for (i = 0; i < N; i++) { d[i] = board[i] === q ? 0 : 9999; if (board[i] === q) any = true; }
      if (!any) return;
      for (y = 0; y < rows; y++) for (x = 0; x < cols; x++) {
        i = y * cols + x;
        if (x > 0) d[i] = Math.min(d[i], d[i - 1] + 1);
        if (y > 0) {
          d[i] = Math.min(d[i], d[i - cols] + 1);
          if (x > 0) d[i] = Math.min(d[i], d[i - cols - 1] + 1);
          if (x < cols - 1) d[i] = Math.min(d[i], d[i - cols + 1] + 1);
        }
      }
      for (y = rows - 1; y >= 0; y--) for (x = cols - 1; x >= 0; x--) {
        i = y * cols + x;
        if (x < cols - 1) d[i] = Math.min(d[i], d[i + 1] + 1);
        if (y < rows - 1) {
          d[i] = Math.min(d[i], d[i + cols] + 1);
          if (x < cols - 1) d[i] = Math.min(d[i], d[i + cols + 1] + 1);
          if (x > 0) d[i] = Math.min(d[i], d[i + cols - 1] + 1);
        }
      }
      dists.push(d);
    });
    if (dists.length < 2) return;
    var salt = ((state.seed || 0) * 31 + sky.round * 7919) >>> 0;
    // 最近的两家离箱子一样远最好（别的家更远无所谓，箱子就掉在两家中间）；再挑这两家都近一点的
    var best = -1, bestKey = null;
    for (var c = 0; c < N; c++) {
      if (sky.land[c] !== LAND.LAND || board[c] !== EMPTY || sky.fuse[c] > 0 || sky.home[c] >= 0) continue;
      var a = Infinity, b = Infinity;
      for (var k = 0; k < dists.length; k++) {
        var v = dists[k][c];
        if (v < a) { b = a; a = v; } else if (v < b) b = v;
      }
      if (a < SKY.DROP_MIN || b - a > SKY.DROP_GAP) continue;
      var key = [b - a, a + b, Math.imul((c + 1) ^ salt, 2654435761) >>> 0];
      if (!bestKey || key[0] < bestKey[0] || (key[0] === bestKey[0] && (key[1] < bestKey[1] || (key[1] === bestKey[1] && key[2] < bestKey[2])))) { best = c; bestKey = key; }
    }
    if (best < 0) return;
    sky.crate = best;
    sky.crateAt = sky.round;
    ev.push({ type: 'crate', cell: best, coins: SKY.DROP_COINS, phase: 'start' });
  }
  // ☄️ 陨石雨：先砸上回合标好的，再看这回合要不要标新的
  function skyMeteor(state, ev) {
    var sky = state.sky, board = state.board, N = state.topo.n;
    if (sky.meteors && sky.meteors.length && sky.round >= sky.meteorAt) {
      var hits = [], seen = new Uint8Array(N);
      sky.meteors.forEach(function (c) {
        skyArea(state, c, 1).forEach(function (x) {
          if (seen[x] || sky.home[x] >= 0) return;
          seen[x] = 1;
          if (sky.fuse[x] > 0) { hits.push({ cell: x, owner: sky.owner[x], tnt: true, elastic: sky.elas[x] === 1 }); clearTnt(state, x); }
          var v = board[x];
          if (v < 0) return;
          if (sky.obs[x] > 1) { sky.obs[x]--; hits.push({ cell: x, owner: v, obs: sky.obs[x] }); return; }
          hits.push({ cell: x, owner: v, item: sky.item[x], wasObs: sky.obs[x] > 0 });
          skyDestroy(state, x);
        });
      });
      ev.push({ type: 'meteor', cells: sky.meteors.slice(), hits: hits, phase: 'start' });
      sky.meteors = [];
      skyCollapse(state, ev);
      skyCheckOut(state, ev);
    }
    if (sky.round % SKY.METEOR_EVERY || sky.round >= sky.rounds) return;
    var picks = skyMeteorTargets(state);
    if (!picks.length) return;
    sky.meteors = picks;
    sky.meteorAt = sky.round + 1;
    ev.push({ type: 'meteorWarn', cells: picks.slice(), phase: 'start' });
  }
  // 落点：3×3 里（不算基地岛）方块最多的格子，TNT 也算半格；一样多按种子和回合数定
  function skyMeteorTargets(state) {
    var sky = state.sky, board = state.board, topo = state.topo, N = topo.n, cols = topo.cols, want = state.players.length + 1;
    var salt = ((state.seed || 0) * 131 + sky.round * 104729) >>> 0, cand = [];
    for (var c = 0; c < N; c++) {
      if (!topo.valid[c] || sky.home[c] >= 0) continue;
      var v = 0;
      skyArea(state, c, 1).forEach(function (x) {
        if (sky.home[x] >= 0) return;
        if (board[x] >= 0) v++;
        if (sky.fuse[x] > 0) v += 0.5;
      });
      if (v >= SKY.METEOR_MIN) cand.push({ c: c, v: v, k: Math.imul((c + 1) ^ salt, 2654435761) >>> 0 });
    }
    cand.sort(function (a, b) { return b.v - a.v || a.k - b.k; });
    var out = [];
    for (var i = 0; i < cand.length && out.length < want; i++) {
      var x = cand[i].c % cols, y = (cand[i].c - x) / cols;
      if (out.some(function (o) { var ox = o % cols; return Math.max(Math.abs(ox - x), Math.abs((o - ox) / cols - y)) < SKY.METEOR_GAP; })) continue;
      out.push(cand[i].c);
    }
    return out;
  }
  // 这一步的方块盖住箱子或贴着它的边：箱子归这家
  function skyLoot(state, p, idxs, ev) {
    var sky = state.sky, c = sky.crate;
    if (!(c >= 0)) return;
    var e = state.topo.edges[c];
    if (!idxs.some(function (x) { return x === c || e.indexOf(x) >= 0; })) return;
    var pl = state.players[p], got = Math.min(SKY.DROP_COINS, Math.max(0, SKY.COIN_CAP - pl.coins));
    pl.coins += got;
    sky.crate = -1;
    ev.push({ type: 'loot', player: p, cell: c, coins: got });
  }
  function skyAlive(state) { return state.players.filter(function (pl) { return !pl.out; }).length; }
  // 结束了吗：只剩一家，或者床只剩一张（剩下那张床的主人赢定了）
  // 现在就结束吗：只剩一家 / 一队活着就马上结束；床分出胜负的话，要等这一回合走完（roundEnd）
  function skyEndNow(state, roundEnd) {
    if (!skyDecided(state)) return false;
    if (!SKY.FINISH_ROUND || roundEnd) return true;
    if (state.teams) {
      var alive = {};
      state.players.forEach(function (pl, q) { if (!pl.out) alive[state.teams[q]] = 1; });
      return Object.keys(alive).length <= 1;
    }
    return skyAlive(state) <= 1;
  }
  function skyDecided(state) {
    if (state.teams) {
      // 2v2：只剩一队还有人，或者只剩一队还有床
      var alive = {}, beds = {};
      state.players.forEach(function (pl, q) { if (!pl.out) alive[state.teams[q]] = 1; if (pl.bed) beds[state.teams[q]] = 1; });
      return Object.keys(alive).length <= 1 || Object.keys(beds).length <= 1;
    }
    return skyAlive(state) <= 1 || state.players.filter(function (pl) { return pl.bed; }).length <= 1;
  }
  function skyOver(state) {
    state.players.forEach(function (pl) { pl.done = true; });
    state.over = true;
    state.events.push({ type: 'over', at: state.actions.length });
  }
  // 轮到下一位还在场上的玩家（每轮开始回合数 +1）；ev 收集这期间发生的事
  function skyAdvance(state, ev) {
    var n = state.players.length, sky = state.sky;
    skyCoreCheck(state, ev);
    for (var guard = 0; guard < 10000; guard++) {
      var next = (state.current + 1) % n;
      if (skyEndNow(state, next <= state.current)) return skyOver(state);
      if (SKY.FINISH_ROUND && !sky.lastCall && skyDecided(state) && next > state.current) {
        // ⚖️ 床的胜负刚分出来：这一回合还没走的人还有一步
        var left = [];
        for (var q = next; q < n; q++) if (!state.players[q].out) left.push(q);
        sky.lastCall = 1;
        ev.push({ type: 'lastCall', players: left });
      }
      if (next <= state.current) {
        skyStamp(state, ev);
        sky.round++;
        if (sky.round > sky.rounds) return skyOver(state);
        if (sky.round === sky.rounds - SKY.SHOWDOWN + 1) {
          var cut = [];
          state.players.forEach(function (q, qi) { if (q.bed && q.bedHp > SKY.SHOWDOWN_HP) { q.bedHp = SKY.SHOWDOWN_HP; cut.push(qi); } });
          ev.push({ type: 'showdown', rounds: SKY.SHOWDOWN, pay: SKY.SHOWDOWN_PAY, hp: SKY.SHOWDOWN_HP, beds: cut, phase: 'start' });
        }
        skyDrop(state, ev);
        skyMeteor(state, ev);
        skySale(state, ev);
        if (skyEndNow(state, true)) return skyOver(state);
      }
      state.current = next;
      var pl = state.players[next];
      if (pl.out) continue;
      var tev = skyTurnStart(state, next);
      tev.forEach(function (e) { e.phase = 'start'; ev.push(e); });
      if (skyEndNow(state, false)) return skyOver(state);
      if (pl.out) continue;
      skyCoreCheck(state, ev, 'start');
      if (hasAnyMove(state, next)) return;
      ev.push({ type: 'pass', player: next });
    }
    skyOver(state);
  }
  // 能落子的格子：不和自己的方块边贴边的空格里，角贴自己方块的；床还在时，自己基地岛上的也行
  function skyAnchors(state, p, forb) {
    var board = state.board, topo = state.topo, n = topo.n, mark = new Uint8Array(n), list = [], pl = state.players[p], home = state.sky.home, i;
    forb = forb || forbiddenMask(board, topo, p);
    for (i = 0; i < n; i++) {
      if (forb[i]) continue;
      var ok = pl.bed && home[i] === p;
      if (!ok) {
        var c = topo.corners[i];
        for (var k = 0; k < c.length; k++) if (board[c[k]] === p) { ok = true; break; }
      }
      if (ok) { mark[i] = 1; list.push(i); }
    }
    return { mark: mark, list: list };
  }
  // 2v2 的名次：按队伍排（队里最好的档 > 队伍合计分数），同队两人名次一样；队内按自己的档和分数排先后
  function skyTeamStandings(state, rows) {
    var team = [{ tier: -1, score: 0 }, { tier: -1, score: 0 }];
    rows.forEach(function (r) {
      var t = team[state.teams[r.index]];
      t.tier = Math.max(t.tier, r.tier);
      t.score += r.score;
    });
    rows.forEach(function (r) { r.team = state.teams[r.index]; r.teamScore = team[r.team].score; r.teamTier = team[r.team].tier; });
    rows.sort(function (a, b) {
      return (b.teamTier - a.teamTier) || (b.teamScore - a.teamScore) || (a.team - b.team) || (b.tier - a.tier) || (b.score - a.score) || a.index - b.index;
    });
    var t0 = team[0], t1 = team[1], tie = t0.tier === t1.tier && t0.score === t1.score;
    rows.forEach(function (r) { r.rank = tie || r.team === rows[0].team ? 1 : 3; });
    return rows;
  }
  function skyKomi(state, p) {
    return state.sky && !state.teams && state.players.length === 2 && p === 1 ? SKY.KOMI : 0;
  }

  function skyScore(state, p) {
    var pl = state.players[p];
    return blocksOf(state, p) + SKY.KILL_POINTS * pl.kills + skyKomi(state, p);
  }

  // 联机、记录里收到的道具字段：只留整数的 k（1..5）、at，发射的再加 dir（0..7，斜的只有炮塔打 TNT 能用）
  function cleanItem(it) {
    if (!it || typeof it !== 'object' || !Number.isInteger(it.k) || !ITEM_COST[it.k]) return null;
    if (!Number.isInteger(it.at) || it.at < 0 || it.at >= 1e5) return null;
    if (!LAUNCH[it.k]) return { k: it.k, at: it.at };
    if (!Number.isInteger(it.dir) || it.dir < 0 || it.dir > 7) return null;
    return { k: it.k, at: it.at, dir: it.dir };
  }

  // 完整复制一局（电脑推演、界面预览用）
  function cloneState(s) {
    var c = {};
    for (var k in s) if (Object.prototype.hasOwnProperty.call(s, k)) c[k] = s[k];
    c.board = s.board.slice();
    if (s.wordKind) { c.wordKind = s.wordKind.slice(); c.wordOwner = s.wordOwner.slice(); }
    if (s.fuse) c.fuse = s.fuse.slice();
    if (s.pieceAt) {
      c.pieceAt = s.pieceAt.slice();
      c.pieces = s.pieces.map(function (pc) { var q = {}; for (var key in pc) q[key] = pc[key]; return q; });
    }
    c.players = s.players.map(function (pl) {
      var q = {};
      for (var key in pl) if (Object.prototype.hasOwnProperty.call(pl, key)) q[key] = pl[key];
      q.remaining = pl.remaining.slice();
      if (pl.cooldown) q.cooldown = pl.cooldown.slice();
      return q;
    });
    c.actions = s.actions.slice();
    c.events = s.events.slice();
    if (s.sky) {
      c.sky = {};
      for (var sk in s.sky) c.sky[sk] = s.sky[sk];
      ['item', 'ammo', 'cool', 'fuse', 'owner', 'elas', 'obs', 'lv'].forEach(function (key) { if (s.sky[key]) c.sky[key] = s.sky[key].slice(); });
    }
    return c;
  }


  /* ================= 对局状态 ================= */

  /**
   * config: { mode, size, players: [{ starts: [[x, y], ...] | start: [x, y], ...附加信息 }] }
   * 玩家数组顺序即行棋顺序。
   */
  function createGame(config) {
    var mode = isMode(config.mode) ? config.mode : 'classic';
    var topo = topologyFor(mode, config.size, config.height);
    var set = setFor(mode);
    var board = new Int8Array(topo.n);
    for (var i = 0; i < topo.n; i++) board[i] = topo.valid[i] ? EMPTY : BLOCKED;
    var state = {
      mode: mode,
      size: config.size,
      topo: topo,
      set: set,
      board: board,
      players: config.players.map(function (p, idx) {
        var pl = {};
        for (var k in p) if (Object.prototype.hasOwnProperty.call(p, k)) pl[k] = p[k];
        var starts = p.starts || [p.start];
        pl.index = idx;
        pl.starts = starts.map(function (s) { return s.slice(); });
        pl.startIdx = starts.filter(function (s) { return Array.isArray(s) && s.length === topo.dims && inBounds(topo, s); })
          .map(function (s) { return cellIndex(topo, s); });
        pl.remaining = [];
        for (var j = 0; j < set.count; j++) pl.remaining.push(true);
        pl.remainingSquares = set.total;
        pl.placed = 0;
        pl.lastPiece = -1;
        pl.noBonus = !!(MODES[config.mode] && MODES[config.mode].bonus === false);
        pl.done = false;
        pl.resigned = false;
        return pl;
      }),
      current: 0,
      actions: [],
      events: [],
      lastMove: null,
      over: false
    };
    if (MODES[mode].infect) {
      state.pieceAt = new Int16Array(topo.n).fill(-1);   // 每格属于第几块落下的棋子
      state.pieces = [];                                  // [{ owner（现在的主人，炸掉后 -1）, player（原主）, piece, size, cells, sunk }]
      state.wordKind = new Int8Array(topo.n);             // 棋盘上的炸弹
      state.wordOwner = new Int8Array(topo.n).fill(-1);   // 炸弹归谁（点着它的人）
      state.fuse = new Int8Array(topo.n);                 // 引信：还有几手爆炸（0 = 没点着）
      state.blockMode = MODES[mode].blocks || null;
      if (Number.isInteger(config.seed)) state.seed = config.seed;
      var blocks = state.blockMode !== 'bombs' ? []
        : topo.kind === 'square' ? rotateLayout(Array.isArray(config.layout) ? config.layout : gadgetLayout(config.seed))
        : Array.isArray(config.layout) ? config.layout : gadgetCells(state, config.seed);
      var count = 0;
      blocks.forEach(function (w) {
        var i = w.i != null ? w.i : w.y * topo.cols + w.x;
        if (i < 0 || i >= topo.n || !topo.valid[i] || board[i] !== EMPTY) return;
        board[i] = BLOCKED; state.wordKind[i] = KINDS.indexOf(w.kind) >= 0 ? w.kind : BOMB; state.wordOwner[i] = -1;
        count++;
      });
      state.bombsLeft = Math.round(count * TUNE.supply);     // 还能补几个
      state.players.forEach(function (pl) { pl.starPts = 0; });
    }
    if (MODES[mode].siege) {
      if (Number.isInteger(config.seed)) state.seed = config.seed;
      if (config.skyMap === 1) state.skyMap = 1;
      if (config.teams === 1 && state.players.length === 4) state.teams = [0, 1, 0, 1];
      skySetup(state);
      var ev0 = skyTurnStart(state, 0);
      ev0.forEach(function (e) { e.at = 0; e.phase = 'start'; e.rd = 1; state.events.push(e); });
      return state;
    }
    settle(state);
    return state;
  }

  function placementCells(state, pieceIndex, orient, x, y, z) {
    var flat = state.set.pieces[pieceIndex].orients[orient].flat;
    var out = [];
    var k;
    if (state.topo.dims === 3) {
      for (k = 0; k < flat.length; k += 3) out.push([x + flat[k], y + flat[k + 1], z + flat[k + 2]]);
    } else {
      for (k = 0; k < flat.length; k += 2) out.push([x + flat[k], y + flat[k + 1]]);
    }
    return out;
  }

  function placementIndices(state, pieceIndex, orient, x, y, z) {
    var topo = state.topo;
    return placementCells(state, pieceIndex, orient, x, y, z).map(function (c) { return cellIndex(topo, c); });
  }

  /* ---------- 立体：重力 ---------- */

  // 每一列最高的方块之上一格（空列为 0）
  function heightMap(board, topo) {
    var W = topo.cols, D = topo.depth, H = topo.height, layer = W * D;
    var hm = new Int8Array(layer);
    for (var y = 0; y < H; y++) {
      for (var c = 0; c < layer; c++) if (board[c + layer * y] !== EMPTY) hm[c] = y + 1;
    }
    return hm;
  }

  // 棋子在 (x, z) 处竖直落下后的高度；出界返回 -1；ignoreCeiling 时允许超过限高
  function dropY(state, pieceIndex, orient, x, z, ignoreCeiling, hm) {
    var topo = state.topo;
    var o = state.set.pieces[pieceIndex].orients[orient];
    if (x < 0 || z < 0 || x + o.w > topo.cols || z + o.d > topo.depth) return -1;
    if (topo.parity && ((x + z) & 1)) return -1;
    hm = hm || heightMap(state.board, topo);
    var y = 0, foot = o.foot;
    for (var k = 0; k < foot.length; k += 3) {
      var need = hm[(z + foot[k + 1]) * topo.cols + x + foot[k]] - foot[k + 2];
      if (need > y) y = need;
    }
    if (!ignoreCeiling && y + o.h > topo.height) return -1;
    return y;
  }

  // 按列枚举：每个 (棋子, 朝向, x, z) 至多一个落点
  function forEachDrop(state, p, visit, remaining, forb, mark) {
    var topo = state.topo, board = state.board;
    var W = topo.cols, D = topo.depth, H = topo.height, layer = W * D;
    var hm = heightMap(board, topo);
    var pieces = state.set.pieces;
    for (var pi = 0; pi < pieces.length; pi++) {
      if (!remaining[pi] || !state.players[p].remaining[pi]) continue;
      var orients = pieces[pi].orients;
      for (var oi = 0; oi < orients.length; oi++) {
        var o = orients[oi], flat = o.flat, foot = o.foot, len = flat.length;
        for (var z = 0; z + o.d <= D; z++) {
          for (var x = 0; x + o.w <= W; x++) {
            // 三棱柱：平移须保持三角形朝向
            if (topo.parity && ((x + z) & 1)) continue;
            var y = 0, k;
            for (k = 0; k < foot.length; k += 3) {
              var need = hm[(z + foot[k + 1]) * W + x + foot[k]] - foot[k + 2];
              if (need > y) y = need;
            }
            if (y + o.h > H) continue;
            var ok = true, touch = false;
            for (k = 0; k < len; k += 3) {
              var idx = x + flat[k] + W * (z + flat[k + 2]) + layer * (y + flat[k + 1]);
              if (forb[idx]) { ok = false; break; }
              if (mark[idx]) touch = true;
            }
            if (ok && touch && visit(pi, oi, x, y, z)) return true;
          }
        }
      }
    }
    return false;
  }

  // 1 表示玩家 p 不能占用：已有棋子 / 棋盘外，或与 p 的棋子边相邻
  function forbiddenMask(board, topo, p) {
    var n = topo.n;
    var forb = new Uint8Array(n);
    for (var i = 0; i < n; i++) {
      var v = board[i];
      if (v !== EMPTY) {
        forb[i] = 1;
        if (v === p) {
          var e = topo.edges[i];
          for (var k = 0; k < e.length; k++) forb[e[k]] = 1;
        }
      }
    }
    return forb;
  }

  // 起点；起点被占了（机关阵里棋子全被炸光、重新开始时）就用离起点最近的空格
  function restartCells(board, topo, player) {
    var out = player.startIdx.filter(function (s) { return board[s] === EMPTY; });
    if (out.length || player.placed === 0) return out;
    var seen = {}, front = player.startIdx.slice();
    front.forEach(function (c) { seen[c] = true; });
    while (front.length && !out.length) {
      var next = [];
      front.forEach(function (c) {
        topo.edges[c].forEach(function (nb) {
          if (seen[nb]) return;
          seen[nb] = true;
          if (board[nb] === EMPTY) out.push(nb); else next.push(nb);
        });
      });
      front = next;
    }
    return out;
  }

  // 角点：玩家 p 下一块棋子必须覆盖其中之一
  function anchorMask(board, topo, p, player, forb, state) {
    // 空岛床战：角贴自己的方块，床还在时自己的基地岛上也行
    if (state && state.sky) return skyAnchors(state, p, forb);
    var n = topo.n;
    var mark = new Uint8Array(n);
    var list = [];
    var i;
    if (player.placed === 0 || player.wiped) {
      var st = restartCells(board, topo, player);
      for (i = 0; i < st.length; i++) {
        if (!forb[st[i]] && !mark[st[i]]) { mark[st[i]] = 1; list.push(st[i]); }
      }
      return { mark: mark, list: list };
    }
    for (i = 0; i < n; i++) {
      if (forb[i] || mark[i]) continue;
      var c = topo.corners[i];
      for (var k = 0; k < c.length; k++) {
        if (board[c[k]] === p && cornerOpen(topo, board, i, k)) {
          mark[i] = 1;
          list.push(i);
          break;
        }
      }
    }
    return { mark: mark, list: list };
  }

  /**
   * 遍历玩家 p 的全部合法落子（每个落子恰好访问一次）。
   * visit(pieceIndex, orient, x, y) 返回 true 时提前结束。
   * pieceFilter 可限定只考虑某些棋子（布尔数组）。
   */
  function forEachMove(state, p, visit, pieceFilter) {
    var board = state.board, topo = state.topo;
    var cols = topo.cols, rows = topo.rows, parity = topo.parity;
    var player = state.players[p];
    var forb = forbiddenMask(board, topo, p);
    var anchors = anchorMask(board, topo, p, player, forb, state);
    var mark = anchors.mark, list = anchors.list;
    if (!list.length) return;
    var remaining = pieceFilter || player.remaining;
    if (topo.gravity) {
      forEachDrop(state, p, visit, remaining, forb, mark);
      return;
    }
    var pieces = state.set.pieces;
    for (var pi = 0; pi < pieces.length; pi++) {
      if (!remaining[pi] || !player.remaining[pi]) continue;
      var orients = pieces[pi].orients;
      for (var oi = 0; oi < orients.length; oi++) {
        var flat = orients[oi].flat;
        var len = flat.length;
        for (var a = 0; a < list.length; a++) {
          var ai = list[a];
          var ax = ai % cols, ay = (ai - ax) / cols;
          for (var c = 0; c < len; c += 2) {
            var ox = ax - flat[c], oy = ay - flat[c + 1];
            // 三角格：平移必须保持尖的朝向
            if (parity && ((ox + oy) & 1)) continue;
            var ok = true;
            for (var k = 0; k < len; k += 2) {
              var x = ox + flat[k], y = oy + flat[k + 1];
              if (x < 0 || y < 0 || x >= cols || y >= rows) { ok = false; break; }
              var idx = y * cols + x;
              if (forb[idx]) { ok = false; break; }
              // 去重：若更靠前的格子也在角点上，这个落子会在那里被枚举
              if (k < c && mark[idx]) { ok = false; break; }
            }
            if (ok && visit(pi, oi, ox, oy)) return;
          }
        }
      }
    }
  }

  function legalMoves(state, p, pieceFilter) {
    var moves = [];
    forEachMove(state, p, function (piece, orient, x, y, z) {
      var m = { piece: piece, orient: orient, x: x, y: y };
      if (z !== undefined) m.z = z;
      moves.push(m);
    }, pieceFilter);
    return moves;
  }

  function hasAnyMove(state, p) {
    var found = false;
    forEachMove(state, p, function () { found = true; return true; });
    return found;
  }

  // 每块剩余棋子当前可落子的数量
  function movesPerPiece(state, p) {
    var counts = new Array(state.set.count).fill(0);
    forEachMove(state, p, function (piece) { counts[piece]++; });
    return counts;
  }

  /**
   * 检查落子，合法返回 null，否则返回原因代码：
   * used / bounds / ceiling / occupied / float / edge / start / corner
   */
  function checkPlacement(state, p, pieceIndex, orient, x, y, z) {
    var player = state.players[p];
    if (!Number.isInteger(pieceIndex) || !Number.isInteger(orient)) return 'used';
    var piece = state.set.pieces[pieceIndex];
    if (!player || player.done || !piece || !player.remaining[pieceIndex] || !piece.orients[orient]) return 'used';
    var topo = state.topo, board = state.board;
    if (!Number.isInteger(x) || !Number.isInteger(y) || (topo.dims === 3 && !Number.isInteger(z))) return 'bounds';
    if (topo.parity && ((topo.dims === 3 ? x + z : x + y) & 1)) return 'bounds';
    var cells = placementCells(state, pieceIndex, orient, x, y, z);
    var idx = [];
    var i, k;
    for (i = 0; i < cells.length; i++) {
      if (!inBounds(topo, cells[i])) {
        var c3 = cells[i];
        if (topo.dims === 3 && c3[1] >= topo.height && c3[0] >= 0 && c3[2] >= 0 && c3[0] < topo.cols && c3[2] < topo.depth &&
          topo.colValid[c3[0] + topo.cols * c3[2]]) return 'ceiling';
        return 'bounds';
      }
      idx.push(cellIndex(topo, cells[i]));
    }
    for (i = 0; i < idx.length; i++) if (board[idx[i]] !== EMPTY) return 'occupied';
    if (topo.gravity && dropY(state, pieceIndex, orient, x, z, true) !== y) return 'float';
    for (i = 0; i < idx.length; i++) {
      var e = topo.edges[idx[i]];
      for (k = 0; k < e.length; k++) if (board[e[k]] === p) return 'edge';
    }
    // 空岛床战：角贴自己的方块，或者（床还在时）放在自己的基地岛上
    if (state.sky) {
      for (i = 0; i < idx.length; i++) {
        if (player.bed && state.sky.home[idx[i]] === p) return null;
        var sc = topo.corners[idx[i]];
        for (k = 0; k < sc.length; k++) if (board[sc[k]] === p) return null;
      }
      return player.bed ? 'skyCorner' : 'corner';
    }
    if (player.placed === 0 || player.wiped) {
      var st = restartCells(board, topo, player);
      for (i = 0; i < idx.length; i++) if (st.indexOf(idx[i]) >= 0) return null;
      return 'start';
    }
    for (i = 0; i < idx.length; i++) {
      var c = topo.corners[idx[i]];
      for (k = 0; k < c.length; k++) if (board[c[k]] === p && cornerOpen(topo, board, idx[i], k)) return null;
    }
    return topo.cornerVia ? 'apex' : 'corner';
  }

  // 轮到下一位仍可行棋的玩家；无路可走者停手。
  // 机关阵：大家都停手时，点着的炸弹照样倒数、爆炸；有人拿回棋子能下了就接着下
  function settle(state) {
    var n = state.players.length;
    for (var guard = 0; guard < 1000; guard++) {
      for (var tries = 0; tries <= n; tries++) {
        var pl = state.players[state.current];
        if (!pl.done) {
          if (hasAnyMove(state, state.current)) return;
          pl.done = true;
          state.events.push({ type: 'blocked', player: state.current, at: state.actions.length });
        }
        if (state.players.every(function (q) { return q.done; })) break;
        state.current = (state.current + 1) % n;
      }
      if (!burnFuse(state)) break;
    }
    state.over = true;
    state.events.push({ type: 'over', at: state.actions.length });
  }

  function advance(state) {
    state.current = (state.current + 1) % state.players.length;
    settle(state);
  }

  /**
   * 执行一个动作并轮到下一位玩家。
   * action: { type: 'place', piece, orient, x, y } 或 { type: 'resign' }
   * 返回 null 表示成功，否则返回原因代码。
   */
  function applyAction(state, action) {
    if (state.over) return 'over';
    if (!action || (action.type !== 'place' && action.type !== 'resign')) return 'invalid';
    var p = state.current;
    var player = state.players[p];
    if (action.type === 'resign') {
      player.done = true;
      player.resigned = true;
      state.actions.push({ type: 'resign', player: p });
      state.events.push({ type: 'resign', player: p, at: state.actions.length });
      if (state.sky) {
        player.out = state.actions.length;
        var rev = [];
        skyAdvance(state, rev);
        skyStamp(state, rev);
        rev.forEach(function (e) { e.at = state.actions.length; state.events.push(e); });
      } else advance(state);
      return null;
    }
    var reason = checkPlacement(state, p, action.piece, action.orient, action.x, action.y, action.z);
    if (reason) return reason;
    var cells = placementCells(state, action.piece, action.orient, action.x, action.y, action.z);
    var idxs = cells.map(function (c) { return cellIndex(state.topo, c); });
    // 空岛床战：落子时可以顺手在自己的一格方块上放一件东西
    if (action.item != null) {
      if (!state.sky) return 'item';
      if (!cleanItem(action.item)) return 'item';
      var bad = skyItemCheck(state, p, cleanItem(action.item), idxs);
      if (bad) return bad;
    }
    for (var i = 0; i < idxs.length; i++) state.board[idxs[i]] = p;
    player.remaining[action.piece] = false;
    player.remainingSquares -= state.set.pieces[action.piece].size;
    player.placed++;
    player.lastPiece = action.piece;
    var record = { type: 'place', player: p, piece: action.piece, orient: action.orient, x: action.x, y: action.y };
    if (state.topo.dims === 3) record.z = action.z;
    if (action.item != null) record.item = cleanItem(action.item);
    state.actions.push(record);
    state.lastMove = { player: p, piece: action.piece, cells: cells };
    if (state.sky) {
      var ev = [];
      skyAfterPlace(state, p, action.piece, idxs, action.item != null ? cleanItem(action.item) : null, ev);
      var rd0 = skyRound(state);
      ev.forEach(function (e) { e.phase = 'place'; e.rd = rd0; });
      skyAdvance(state, ev);
      skyStamp(state, ev);
      ev.forEach(function (e) { e.at = state.actions.length; state.events.push(e); });
      state.lastMove.sky = ev;
      return null;
    }
    if (state.pieceAt) {
      var k = state.pieces.length;
      state.pieces.push({ owner: p, player: p, piece: action.piece, size: idxs.length, cells: idxs });
      idxs.forEach(function (ci) { state.pieceAt[ci] = k; });
      var pushes = pushWords(state, idxs, null);
      if (pushes.length) {
        state.lastMove.pushes = pushes;
        state.events.push({ type: 'push', player: p, pushes: pushes, at: state.actions.length });
      }
      if (state.blockMode === 'bombs') recordBombs(state, p, tickBombs(state, p, idxs, pushes, null));
    }
    advance(state);
    return null;
  }

  // 从头重放动作序列（用于悔棋、读档、联机同步）；遇到非法动作即停止
  function replay(config, actions) {
    var state = createGame(config);
    for (var i = 0; i < actions.length; i++) {
      var a = actions[i];
      if (state.over || !a || a.player !== state.current) break;
      if (applyAction(state, a)) break;
    }
    return state;
  }

  // 官方计分：每个未放置的格子 -1；全部放完 +15，最后一块是单格再 +5（宝石阵没有奖励分）
  function scoreOf(player) {
    var s = 0 - player.remainingSquares;
    if (player.remainingSquares === 0 && !player.noBonus) {
      s += 15;
      if (player.lastPiece === Pieces.MONOMINO) s += 5;
    }
    return s;
  }

  function standings(state) {
    var total = state.set.total;
    var rows = state.players.map(function (pl) {
      return {
        index: pl.index,
        player: pl,
        score: state.pieceAt ? infectScore(state, pl.index) : scoreOf(pl),
        territory: state.pieceAt ? territory(state, pl.index) : null,
        stars: state.pieceAt ? (pl.starPts || 0) : 0,
        placedSquares: total - pl.remainingSquares,
        remainingSquares: pl.remainingSquares,
        piecesLeft: pl.remaining.filter(Boolean).length,
        allPlaced: pl.remainingSquares === 0,
        monoLast: pl.remainingSquares === 0 && !pl.noBonus && pl.lastPiece === Pieces.MONOMINO
      };
    });
    if (state.sky) {
      // 床还在 > 床没了但还活着 > 出局（越晚出局越靠前）；同档按分数（方块格数 + 拆床数 × 15）
      rows.forEach(function (r) {
        var pl = r.player;
        r.territory = blocksOf(state, r.index);
        r.score = skyScore(state, r.index);
        r.komi = skyKomi(state, r.index);
        r.kills = pl.kills;
        r.bed = !!pl.bed;
        r.out = pl.out;
        r.alive = !pl.out;
        r.tier = r.alive ? (r.bed ? 2 : 1) : 0;
      });
      if (state.teams) return skyTeamStandings(state, rows);
      rows.sort(function (a, b) {
        return (b.tier - a.tier) || (a.alive ? 0 : b.out - a.out) || (b.score - a.score) || a.index - b.index;
      });
      rows.forEach(function (r, i) {
        var prev = rows[i - 1];
        var same = i > 0 && prev.tier === r.tier && prev.score === r.score && (r.alive || prev.out === r.out);
        r.rank = same ? prev.rank : i + 1;
      });
      return rows;
    }
    rows.sort(function (a, b) { return b.score - a.score || b.placedSquares - a.placedSquares || a.index - b.index; });
    var rank = 0;
    rows.forEach(function (r, i) {
      if (i === 0 || r.score !== rows[i - 1].score) rank = i + 1;
      r.rank = rank;
    });
    return rows;
  }

  return {
    EMPTY: EMPTY,
    BLOCKED: BLOCKED,
    territory: territory,
    touchingPieces: touchingPieces,
    previewSpread: previewSpread,
    _forbiddenMask: forbiddenMask,
    _anchorMask: anchorMask,
    _tune: TUNE,
    WORD: { BOMB: BOMB, PAINT: PAINT, STAR: STAR, SHIELD: SHIELD },
    STAR_POINTS: STAR_POINTS,
    fuseOf: fuseOf,
    bombBlast: bombBlast,
    bombThreats: bombThreats,
    gadgetLayout: gadgetLayout,
    infectScore: infectScore,
    pushWords: pushWords,
    ITEM: ITEM,
    ITEM_COST: ITEM_COST,
    LAND: LAND,
    SKY: SKY,
    skyArea: skyArea,
    skyIsles: skyIsles,
    skyFire: skyFire,
    skyAnchors: skyAnchors,
    skyItemCheck: skyItemCheck,
    skyIncome: skyIncome,
    skyCoreOwner: skyCoreOwner,
    skyFoe: skyFoe,
    skyBoom: skyBoom,
    skyPaint: skyPaint,
    skyDecided: skyDecided,
    skyTeamOf: skyTeamOf,
    skyCost: skyCost,
    skySaleOn: skySaleOn,
    skyCoreCount: skyCoreCount,
    turretRange: turretRange,
    skyShowdown: skyShowdown,
    skyScore: skyScore,
    skyKomi: skyKomi,
    turretTarget: turretTarget,
    skyFlight: skyFlight,
    skyLaunches: skyLaunches,
    skyOrigin: skyOrigin,
    skyOrigins: skyOrigins,
    skyTntKind: skyTntKind,
    skyDirs: skyDirs,
    turretsOf: turretsOf,
    skyBedVictims: skyBedVictims,
    skyStep: skyStep,
    canPay: canPay,
    LAUNCH: LAUNCH,
    DIRS: DIRS,
    blocksOf: blocksOf,
    cleanItem: cleanItem,
    cloneState: cloneState,
    MODES: MODES,
    SETS: SETS,
    isMode: isMode,
    validCount: validCount,
    cornerOpen: cornerOpen,
    PIECES: SETS.square.pieces,
    TOTAL_SQUARES: SETS.square.total,
    topologyFor: topologyFor,
    cellIndex: cellIndex,
    inBounds: inBounds,
    heightMap: heightMap,
    dropY: dropY,
    setFor: setFor,
    sizeFor: sizeFor,
    heightFor: heightFor,
    buildConfig: buildConfig,
    createGame: createGame,
    placementCells: placementCells,
    placementIndices: placementIndices,
    forbiddenMask: forbiddenMask,
    anchorMask: anchorMask,
    forEachMove: forEachMove,
    legalMoves: legalMoves,
    hasAnyMove: hasAnyMove,
    movesPerPiece: movesPerPiece,
    checkPlacement: checkPlacement,
    applyAction: applyAction,
    replay: replay,
    scoreOf: scoreOf,
    standings: standings
  };
});
