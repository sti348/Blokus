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
    // 空岛床战：浮空群岛（2 人 24×24、4 人 28×28）。下层是棋子铺成的路和桥，上层是放在方块上的道具
    siege: {
      name: '空岛床战',
      shape: 'square',
      board: 'sky',
      sizeFor: { 2: 24, 4: 28 },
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

  /* ================= 机关阵：定时炸弹 ================= */

  // 棋盘上摆着炸弹 💣（占一格，不能在上面落子）。
  //   点燃 / 抢走：新棋子边贴着炸弹，炸弹就归你。没点着的从引信 FUSE（= 人数）开始倒数；已经点着的抢过来，引信接着走。
  //   推：只被新棋子一格贴着的炸弹会被推开，沿直线滑到撞上东西为止；撞上别的炸弹就像台球一样把它弹出去。
  //       推动、弹出去的炸弹也都归你、都点燃。
  //   倒数：之后每过一手（谁下都算）点着的炸弹引信减 1，减到 0 就爆炸——每个人（包括点它的人）都正好还有一手应对。
  //   爆炸：炸弹格和四周一圈（边贴 + 角贴）里，不是炸弹主人的棋子整块炸掉、回到原主人手上（之后可以重新下）；
  //       圈里别的炸弹跟着连环爆炸（算同一个主人的）。炸掉的炸弹在交战区补一颗没点着的，直到库存用完。
  //   谁都下不了时，点着的炸弹照样倒数、爆炸；有人拿回棋子又能下了，就接着下。炸弹是有限的，所以对局一定会结束。
  // 按棋盘上占的格子数排名（被炸回手上的棋子不算分，得重新下出去）
  var BOMB = 21;
  // 调参（自对弈脚本可以改）：fuse 引信（0 = 人数）；perQuad 方格每片（10×10）几颗；
  // density 三角 / 宝石阵每片按格子数的比例；supply 补弹库存是开局颗数的几倍
  var TUNE = { fuse: 0, perQuad: 3, density: 0.035, supply: 1 };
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

  // 方格棋盘的摆法：蓝方那一片（左上 10×10）里 [x, y, BOMB]，其余三片绕中心转 90°，四个座位一模一样。
  // 没有种子时用固定的经典摆法；有种子（每局都有）时随机：离起始角远一点（x + y ≥ 6），炸弹之间至少隔一格
  function rotations(x, y) {
    var out = [[x, y]];
    for (var r = 1; r < 4; r++) { var nx = 19 - y; y = x; x = nx; out.push([x, y]); }
    return out;
  }
  var BOMB_LAYOUT = [[6, 3, BOMB], [8, 8, BOMB], [3, 7, BOMB], [9, 5, BOMB], [5, 9, BOMB]];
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
          out.push([x, y, BOMB]);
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
  // 三角块、宝石阵棋盘上的炸弹：每片按格子数放（TUNE.density，至少 2 颗），按棋盘的对称照搬到每一片，炸弹之间不挨着
  function gadgetCells(state, seed) {
    var sym = boardSymmetry(state);
    if (!sym) return [];
    var rnd = seededRandom(Number.isInteger(seed) ? seed : 1), topo = state.topo, far = farFromStarts(state, 3);
    var count = Math.max(2, Math.round(sym.sector.length * TUNE.density));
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
          maps.forEach(function (m) { used[m] = true; out.push({ i: m, kind: BOMB, owner: -1 }); });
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

  // 炸弹格的爆炸范围：自己和四周一圈（边贴 + 角贴）
  function bombBlast(state, c) { return [c].concat(state.topo.edges[c], state.topo.corners[c]); }

  // 这一手之后的炸弹。idxs 是新棋子的格子（null = 谁都下不了、时间空走一手），pushes 是推动的炸弹。
  // 之前就点着的引信都减 1；这一手碰到的（推走的落点 + 新棋子边贴着的）归 p，没点着的从 FUSE 开始倒数。
  // → { lit: [这一手新点着 / 抢到的格子], booms: [...] }
  function tickBombs(state, p, idxs, pushes, log) {
    var kind = state.wordKind, owner = state.wordOwner, fuse = state.fuse, topo = state.topo;
    var touched = {}, lit = [], due = [], i;
    pushes.forEach(function (q) { touched[q.to] = true; });
    (idxs || []).forEach(function (c) { topo.edges[c].forEach(function (e) { if (kind[e] === BOMB) touched[e] = true; }); });
    for (i = 0; i < kind.length; i++) {
      if (kind[i] !== BOMB) continue;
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
  // 引信到 0 的炸弹爆炸（连环）。→ [{ owner, cells: [炸弹格], blast: [范围], changes: [{ piece, from, size, owner }], spawns: [补的炸弹] }]
  function explode(state, due, mover, log) {
    var kind = state.wordKind, owner = state.wordOwner, fuse = state.fuse, booms = [], gone = {};
    due.forEach(function (start) {
      if (gone[start] || kind[start] !== BOMB) return;
      var o = owner[start], queue = [start], blast = [], seen = {}, hit = [], changes = [], spawns = [];
      gone[start] = true;
      for (var h = 0; h < queue.length; h++) {
        bombBlast(state, queue[h]).forEach(function (x) {
          if (!seen[x]) { seen[x] = true; blast.push(x); }
          if (kind[x] === BOMB && !gone[x]) { gone[x] = true; queue.push(x); }
        });
      }
      queue.forEach(function (c) { put(log, kind, c, 0); put(log, owner, c, -1); put(log, fuse, c, 0); put(log, state.board, c, EMPTY); });
      // 圈里不是炸弹主人的棋子整块炸掉，回到原主人手上
      blast.forEach(function (x) { var q = state.pieceAt[x]; if (q >= 0 && hit.indexOf(q) < 0 && state.pieces[q].owner !== o) hit.push(q); });
      hit.sort(function (a, b) { return a - b; });
      hit.forEach(function (q) {
        var pc = state.pieces[q];
        changes.push({ piece: q, from: pc.owner, to: -1, by: mover, owner: o, size: pc.size, sink: true, cause: 'bomb' });
        sinkPiece(state, q, log);
        returnPiece(state, pc.player, pc.piece, log);
      });
      // 补弹：库存还有就在交战区补一颗没点着的
      queue.forEach(function (c) {
        if (!(state.bombsLeft > 0)) return;
        var s = spawnContested(state, c);
        if (s < 0) return;
        put(log, state, 'bombsLeft', state.bombsLeft - 1);
        put(log, kind, s, BOMB);
        put(log, state.board, s, BLOCKED);
        spawns.push(s);
      });
      booms.push({ owner: o, cells: queue, blast: blast, changes: changes, spawns: spawns });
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
    for (var i = 0; i < state.wordKind.length && !any; i++) any = state.wordKind[i] === BOMB && state.fuse[i] > 0;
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
  // 点着的炸弹现在会炸到谁：[{ cell, owner, fuse, victims: { 玩家: 格子数 } }]
  function bombThreats(state) {
    var out = [];
    if (state.blockMode !== 'bombs') return out;
    for (var c = 0; c < state.wordKind.length; c++) {
      if (state.wordKind[c] !== BOMB || !(state.fuse[c] > 0)) continue;
      var o = state.wordOwner[c], seen = {}, victims = {};
      bombBlast(state, c).forEach(function (x) {
        var q = state.pieceAt[x];
        if (q < 0 || seen[q] || state.pieces[q].owner === o) return;
        seen[q] = true;
        victims[state.pieces[q].owner] = (victims[state.pieces[q].owner] || 0) + state.pieces[q].size;
      });
      out.push({ cell: c, owner: o, fuse: state.fuse[c], victims: victims });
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

  // 试放一块棋子（局面不变）：推炸弹、点燃、爆炸之后的变化 → [{ piece, from, to: -1, size, sink, cause }]，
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
    r.booms.forEach(function (b) { b.changes.forEach(function (c) { out.push({ piece: c.piece, from: c.from, to: -1, size: c.size, sink: true, cause: 'bomb' }); }); });
    out.booms = r.booms;
    out.lit = r.lit;
    out.pushes = pushes;
    rollback(log);
    state.pieces.pop();
    return out;
  }

  // 机关阵的得分：棋盘上属于自己的格子数
  function territory(state, p) {
    var n = 0, b = state.board;
    for (var i = 0; i < b.length; i++) if (b[i] === p) n++;
    return n;
  }
  function infectScore(state, p) { return territory(state, p); }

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
    return cfg;
  }

  /* ================= 空岛床战：下层是路，上层是方块上放的东西 ================= */
  // 地图：天上散着浮岛，其余都是虚空。4 人 28×28：四角基地岛（床 2 格）、四边钻石岛（💎 资源格）、
  //   四个跳板小岛、中央岛（🟢 绿宝石资源格）。2 人 24×24：基地在对角，另外两个角是带 💎 的前哨岛。
  // 下层（方块）：每回合下一块棋子。新棋子要边贴着自己的方块，或者落在自己的基地岛上（床还在时）；
  //   虚空上也能铺，就是桥。连不到陆地的方块（桥被打断）整段掉进虚空，上面的东西一起掉。
  // 上层（方块上的东西）：落子之后可以花金币，在自己的任意一格方块上放一件东西，每格只能放一件：
  //   🧱 加固：这一格不会被箭塔打掉；挨一次 TNT 只掉加固
  //   ⛏️ 矿机：只能放在资源格上，每回合 +1🪙（💎 钻石格）/ +2🪙（🟢 绿宝石格）
  //   🗼 箭塔：每回合开始打掉射程 3 格内最近的一格敌方方块（加固的打不动），打 3 次就散架
  //   💣 TNT：下一回合开始爆炸，炸掉周围一圈的敌方方块和上面的东西；床在圈里就被炸掉。
  //          别人的新棋子边贴到它，它就被拆掉——所以 TNT 四周最好都是自己的方块
  //   🚀 导弹：下一回合开始飞向射程 8 格内的一件敌方的东西（TNT 优先，再挑近的），连同下面那格方块一起打掉；只能用一次
  // 床：只有 TNT 炸得掉，要炸两次——敌方的 TNT 爆炸时床在圈里，床掉一格耐久（❤️❤️ → ❤️ → 没了）。
  //   所以 TNT 得放在床边一圈以内的方块上；床边一圈都是自己的方块时，敌人得先用 TNT 炸开缺口。床在时每回合 +2🪙、下过的棋子过 3 回合回到手上；
  //   床没了每回合 +1🪙、棋子不再回来、不能再从基地岛起步，场上一格方块都没有了就出局。
  // 结束：只剩一家，或者打满回合数。名次：床还在 > 床没了但还活着 > 出局（越晚出局越靠前），
  //   同档按分数：方块格数 + 拆床数 × 15。
  var ITEM = { FORT: 1, MINER: 2, TURRET: 3, TNT: 4, MISSILE: 5 };
  var ITEM_COST = {};
  ITEM_COST[ITEM.FORT] = 1;
  ITEM_COST[ITEM.MINER] = 2;
  ITEM_COST[ITEM.TURRET] = 3;
  ITEM_COST[ITEM.TNT] = 3;
  ITEM_COST[ITEM.MISSILE] = 3;
  var LAND = { VOID: 0, LAND: 1, DIA: 2, EM: 3 };
  var SKY = {
    ROUNDS: { 2: 30, 4: 24 },
    COOLDOWN: 3,
    INCOME_BED: 2, INCOME_NOBED: 1, MINER_DIA: 1, MINER_EM: 2,
    COIN_START: 3, COIN_CAP: 20,
    TURRET_RANGE: 3, TURRET_AMMO: 3, MISSILE_RANGE: 8,
    KILL_POINTS: 15, BED_HP: 2
  };
  // 导弹先打哪种：TNT > 箭塔 > 导弹 > 矿机（加固不打）
  var MISSILE_PRIORITY = {};
  MISSILE_PRIORITY[ITEM.TNT] = 4;
  MISSILE_PRIORITY[ITEM.TURRET] = 3;
  MISSILE_PRIORITY[ITEM.MISSILE] = 2;
  MISSILE_PRIORITY[ITEM.MINER] = 1;

  function rot90(size, x, y, r) {
    for (var i = 0; i < r; i++) { var nx = size - 1 - y; y = x; x = nx; }
    return [x, y];
  }
  // 地图（转 90° 对称）：{ land, homes: [4 个角的基地岛格子], beds: [4 个角的床] }
  function skyMap(size) {
    var land = new Uint8Array(size * size), homes = [], beds = [], c = size / 2, big = size >= 28;
    var at = function (x, y, r) { var q = rot90(size, x, y, r); return q[1] * size + q[0]; };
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
    for (var r = 0; r < 4; r++) {
      homes.push(fill(0, 5, 0, 5, r, 1));                       // 基地岛 6×6（切掉四个角）
      beds.push([at(2, 2, r), at(3, 2, r)]);
      fill(c - 2, c + 1, 1, 4, r, 0);                           // 边上的钻石岛 4×4
      land[at(c - 1, 2, r)] = LAND.DIA;
      land[at(c, 3, r)] = LAND.DIA;
      if (big) fill(7, 9, 7, 9, r, 0); else fill(7, 8, 7, 8, r, 0);   // 跳板小岛
    }
    fill(c - 3, c + 2, c - 3, c + 2, 0, 2);                     // 中央岛
    [[c - 1, c - 1], [c, c - 1], [c - 1, c], [c, c]].forEach(function (q) { land[q[1] * size + q[0]] = LAND.EM; });
    return { land: land, homes: homes, beds: beds };
  }

  function skySetup(state) {
    var topo = state.topo, size = topo.cols, n = state.players.length, map = skyMap(size);
    var sky = state.sky = {
      land: map.land,
      home: new Int8Array(topo.n).fill(-1),
      item: new Int8Array(topo.n),
      ammo: new Int8Array(topo.n),          // 箭塔还能打几次
      round: 1,
      rounds: SKY.ROUNDS[n] || 24
    };
    var used = {};
    state.players.forEach(function (pl, p) {
      var r = n === 2 ? p * 2 : p;          // 2 人用对角的两个基地
      used[r] = true;
      map.homes[r].forEach(function (i) { sky.home[i] = p; });
      pl.homeCells = map.homes[r].slice();
      pl.bedCells = map.beds[r].slice();
      pl.bedCells.forEach(function (i) { state.board[i] = BLOCKED; });
      pl.bed = true;
      pl.bedHp = SKY.BED_HP;
      pl.coins = SKY.COIN_START;
      pl.income = 0;
      pl.kills = 0;
      pl.out = 0;
      pl.cooldown = pl.remaining.map(function () { return 0; });
    });
    // 2 人：没人用的两个角是前哨岛，床的位置换成两个 💎 资源格
    map.beds.forEach(function (b, r) { if (!used[r]) b.forEach(function (i) { sky.land[i] = LAND.DIA; }); });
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
  // 箭塔的目标：射程内最近的一格敌方方块（加固的不算）；一样近时挑曼哈顿距离近的、上面有东西的、下标小的
  function turretTarget(state, p, at) {
    var board = state.board, item = state.sky.item, cols = state.topo.cols, best = -1, bk = null;
    skyArea(state, at, SKY.TURRET_RANGE).forEach(function (i) {
      var v = board[i];
      if (v < 0 || v === p || item[i] === ITEM.FORT) return;
      var key = [cheb(cols, at, i), manh(cols, at, i), item[i] ? 0 : 1, i];
      if (!bk || key[0] < bk[0] || (key[0] === bk[0] && (key[1] < bk[1] || (key[1] === bk[1] && (key[2] < bk[2] || (key[2] === bk[2] && key[3] < bk[3])))))) { bk = key; best = i; }
    });
    return best;
  }
  // 导弹的目标：射程内的敌方的东西，TNT 优先，再按近、下标小
  function missileTarget(state, p, at) {
    var board = state.board, item = state.sky.item, cols = state.topo.cols, best = -1, bk = null;
    skyArea(state, at, SKY.MISSILE_RANGE).forEach(function (i) {
      var v = board[i], k = item[i];
      if (v < 0 || v === p || !MISSILE_PRIORITY[k]) return;
      var key = [-MISSILE_PRIORITY[k], cheb(cols, at, i), manh(cols, at, i), i];
      if (!bk || key[0] < bk[0] || (key[0] === bk[0] && (key[1] < bk[1] || (key[1] === bk[1] && (key[2] < bk[2] || (key[2] === bk[2] && key[3] < bk[3])))))) { bk = key; best = i; }
    });
    return best;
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
    q.bed = false;
    q.bedCells.forEach(function (i) { state.board[i] = EMPTY; });
    if (by >= 0) state.players[by].kills++;
    ev.push({ type: 'bed', player: by, victim: victim, how: how, cells: q.bedCells.slice() });
  }
  // 打掉一格方块（连同上面的东西）
  function skyDestroy(state, i) {
    state.board[i] = EMPTY;
    state.sky.item[i] = 0;
    state.sky.ammo[i] = 0;
  }
  // TNT 爆炸：周围一圈的敌方方块（加固的只掉加固）和床
  function skyBlast(state, p, c, ev) {
    var sky = state.sky, board = state.board, blast = skyArea(state, c, 1), hits = [];
    sky.item[c] = 0;
    blast.forEach(function (x) {
      var v = board[x];
      if (v < 0 || v === p) return;
      if (sky.item[x] === ITEM.FORT) { sky.item[x] = 0; hits.push({ cell: x, owner: v, fort: true }); return; }
      hits.push({ cell: x, owner: v, item: sky.item[x] });
      skyDestroy(state, x);
    });
    ev.push({ type: 'tnt', player: p, cell: c, blast: blast, hits: hits });
    state.players.forEach(function (q, qi) {
      if (qi === p || !q.bed || !q.bedCells.some(function (b) { return blast.indexOf(b) >= 0; })) return;
      if (--q.bedHp > 0) ev.push({ type: 'bedhit', player: p, victim: qi, hp: q.bedHp });
      else breakBed(state, qi, p, 'tnt', ev);
    });
  }
  // 连不到陆地的方块掉进虚空（方块之间不分颜色，互相撑着）
  function skyCollapse(state, ev) {
    var board = state.board, land = state.sky.land, topo = state.topo, n = topo.n;
    var sup = new Uint8Array(n), queue = [], i;
    for (i = 0; i < n; i++) if (board[i] >= 0 && land[i]) { sup[i] = 1; queue.push(i); }
    for (var h = 0; h < queue.length; h++) {
      var e = topo.edges[queue[h]];
      for (var k = 0; k < e.length; k++) if (!sup[e[k]] && board[e[k]] >= 0) { sup[e[k]] = 1; queue.push(e[k]); }
    }
    var drops = [];
    for (i = 0; i < n; i++) {
      if (board[i] < 0 || sup[i]) continue;
      drops.push({ cell: i, owner: board[i], item: state.sky.item[i] });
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
  function skyIncome(state, p) {
    var pl = state.players[p], board = state.board, sky = state.sky, inc = pl.bed ? SKY.INCOME_BED : SKY.INCOME_NOBED;
    for (var i = 0; i < board.length; i++) {
      if (board[i] !== p || sky.item[i] !== ITEM.MINER) continue;
      inc += sky.land[i] === LAND.EM ? SKY.MINER_EM : sky.land[i] === LAND.DIA ? SKY.MINER_DIA : 0;
    }
    return inc;
  }
  // 轮到 p：收钱、棋子回手，然后自己的 TNT 爆炸、导弹和箭塔开火，断桥坠落，结算出局
  function skyTurnStart(state, p) {
    var sky = state.sky, pl = state.players[p], board = state.board, ev = [], i;
    var inc = skyIncome(state, p);
    pl.income = inc;
    pl.coins = Math.min(SKY.COIN_CAP, pl.coins + inc);
    if (pl.bed) {
      pl.cooldown.forEach(function (cd, pi) {
        if (cd <= 0) return;
        pl.cooldown[pi] = cd - 1;
        if (cd - 1 === 0 && !pl.remaining[pi]) { pl.remaining[pi] = true; pl.remainingSquares += state.set.pieces[pi].size; }
      });
    }
    var tnts = [], missiles = [], turrets = [];
    for (i = 0; i < board.length; i++) {
      if (board[i] !== p) continue;
      if (sky.item[i] === ITEM.TNT) tnts.push(i);
      else if (sky.item[i] === ITEM.MISSILE) missiles.push(i);
      else if (sky.item[i] === ITEM.TURRET) turrets.push(i);
    }
    tnts.forEach(function (c) { if (board[c] === p && sky.item[c] === ITEM.TNT) skyBlast(state, p, c, ev); });
    missiles.forEach(function (c) {
      if (board[c] !== p || sky.item[c] !== ITEM.MISSILE) return;
      var t = missileTarget(state, p, c);
      if (t < 0) return;
      ev.push({ type: 'missile', player: p, from: c, to: t, owner: board[t], item: sky.item[t] });
      sky.item[c] = 0;
      skyDestroy(state, t);
    });
    turrets.forEach(function (c) {
      if (board[c] !== p || sky.item[c] !== ITEM.TURRET) return;
      var t = turretTarget(state, p, c);
      if (t < 0) return;
      ev.push({ type: 'shot', player: p, from: c, to: t, owner: board[t], item: sky.item[t], ammo: sky.ammo[c] - 1 });
      skyDestroy(state, t);
      if (--sky.ammo[c] <= 0) { sky.item[c] = 0; sky.ammo[c] = 0; }
    });
    skyCollapse(state, ev);
    skyCheckOut(state, ev);
    return ev;
  }
  // 这一手放的东西合不合规则（idxs：新棋子的格子）→ null 或原因代码
  function skyItemCheck(state, p, item, idxs) {
    if (!item || typeof item !== 'object' || !ITEM_COST[item.k]) return 'item';
    var at = item.at;
    if (!Number.isInteger(at) || at < 0 || at >= state.topo.n) return 'itemCell';
    if (state.board[at] !== p && idxs.indexOf(at) < 0) return 'itemCell';
    if (state.sky.item[at]) return 'itemCell';
    if (item.k === ITEM.MINER && state.sky.land[at] !== LAND.DIA && state.sky.land[at] !== LAND.EM) return 'itemTile';
    if (state.players[p].coins < ITEM_COST[item.k]) return 'itemPoor';
    return null;
  }
  // 落子之后：拆掉边贴着的敌方 TNT、放东西、棋子进冷却
  function skyAfterPlace(state, p, piece, idxs, item, ev) {
    var pl = state.players[p], topo = state.topo, sky = state.sky, defused = [];
    idxs.forEach(function (c) {
      topo.edges[c].forEach(function (e) {
        if (sky.item[e] !== ITEM.TNT || state.board[e] < 0 || state.board[e] === p || defused.indexOf(e) >= 0) return;
        defused.push(e);
        ev.push({ type: 'defuse', player: p, cell: e, owner: state.board[e] });
        sky.item[e] = 0;
      });
    });
    if (item) {
      state.sky.item[item.at] = item.k;
      state.sky.ammo[item.at] = item.k === ITEM.TURRET ? SKY.TURRET_AMMO : 0;
      pl.coins -= ITEM_COST[item.k];
      ev.push({ type: 'item', player: p, item: item.k, cell: item.at });
    }
    pl.cooldown[piece] = pl.bed ? SKY.COOLDOWN : 0;
    skyCheckOut(state, ev);
  }
  function skyAlive(state) { return state.players.filter(function (pl) { return !pl.out; }).length; }
  function skyOver(state) {
    state.players.forEach(function (pl) { pl.done = true; });
    state.over = true;
    state.events.push({ type: 'over', at: state.actions.length });
  }
  // 轮到下一位还在场上的玩家（每轮开始回合数 +1）；ev 收集这期间发生的事
  function skyAdvance(state, ev) {
    var n = state.players.length, sky = state.sky;
    for (var guard = 0; guard < 10000; guard++) {
      if (skyAlive(state) <= 1) return skyOver(state);
      var next = (state.current + 1) % n;
      if (next <= state.current) {
        sky.round++;
        if (sky.round > sky.rounds) return skyOver(state);
      }
      state.current = next;
      var pl = state.players[next];
      if (pl.out) continue;
      var tev = skyTurnStart(state, next);
      tev.forEach(function (e) { e.phase = 'start'; ev.push(e); });
      if (skyAlive(state) <= 1) return skyOver(state);
      if (pl.out) continue;
      if (hasAnyMove(state, next)) return;
      ev.push({ type: 'pass', player: next });
    }
    skyOver(state);
  }
  // 能落子的格子：边贴着自己方块的空格；床还在时，自己基地岛上的空格也行
  function skyAnchors(state, p) {
    var board = state.board, topo = state.topo, n = topo.n, mark = new Uint8Array(n), list = [], pl = state.players[p], i;
    for (i = 0; i < n; i++) {
      if (board[i] !== p) continue;
      var e = topo.edges[i];
      for (var k = 0; k < e.length; k++) if (board[e[k]] === EMPTY && !mark[e[k]]) { mark[e[k]] = 1; list.push(e[k]); }
    }
    if (pl.bed) pl.homeCells.forEach(function (c) { if (board[c] === EMPTY && !mark[c]) { mark[c] = 1; list.push(c); } });
    return { mark: mark, list: list };
  }
  function skyScore(state, p) {
    var pl = state.players[p];
    return blocksOf(state, p) + SKY.KILL_POINTS * pl.kills;
  }

  // 联机、记录里收到的道具字段：只留整数的 k（1..5）和 at
  function cleanItem(it) {
    if (!it || typeof it !== 'object' || !Number.isInteger(it.k) || !ITEM_COST[it.k]) return null;
    if (!Number.isInteger(it.at) || it.at < 0 || it.at >= 1e5) return null;
    return { k: it.k, at: it.at };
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
      c.sky.item = s.sky.item.slice();
      c.sky.ammo = s.sky.ammo.slice();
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
        board[i] = BLOCKED; state.wordKind[i] = BOMB; state.wordOwner[i] = -1;
        count++;
      });
      state.bombsLeft = Math.round(count * TUNE.supply);     // 还能补几颗
    }
    if (MODES[mode].siege) {
      if (Number.isInteger(config.seed)) state.seed = config.seed;
      skySetup(state);
      var ev0 = skyTurnStart(state, 0);
      ev0.forEach(function (e) { e.at = 0; e.phase = 'start'; state.events.push(e); });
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

  // 空岛床战：只是不能压在别的东西上
  function occupiedMask(board) {
    var forb = new Uint8Array(board.length);
    for (var i = 0; i < board.length; i++) if (board[i] !== EMPTY) forb[i] = 1;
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
    // 空岛床战：没有角接，边贴着自己的方块（或落在自己的基地岛上）就行
    if (state && state.sky) return skyAnchors(state, p);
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
    var forb = state.sky ? occupiedMask(board) : forbiddenMask(board, topo, p);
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
    // 空岛床战：边贴着自己的方块，或者落在自己的基地岛上（床还在时）
    if (state.sky) {
      var sa = skyAnchors(state, p).mark;
      for (i = 0; i < idx.length; i++) if (sa[idx[i]]) return null;
      return player.bed ? 'connect' : 'connectBedless';
    }
    if (topo.gravity && dropY(state, pieceIndex, orient, x, z, true) !== y) return 'float';
    for (i = 0; i < idx.length; i++) {
      var e = topo.edges[idx[i]];
      for (k = 0; k < e.length; k++) if (board[e[k]] === p) return 'edge';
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
      var bad = skyItemCheck(state, p, action.item, idxs);
      if (bad) return bad;
    }
    for (var i = 0; i < idxs.length; i++) state.board[idxs[i]] = p;
    player.remaining[action.piece] = false;
    player.remainingSquares -= state.set.pieces[action.piece].size;
    player.placed++;
    player.lastPiece = action.piece;
    var record = { type: 'place', player: p, piece: action.piece, orient: action.orient, x: action.x, y: action.y };
    if (state.topo.dims === 3) record.z = action.z;
    if (action.item != null) record.item = { k: action.item.k, at: action.item.at };
    state.actions.push(record);
    state.lastMove = { player: p, piece: action.piece, cells: cells };
    if (state.sky) {
      var ev = [];
      skyAfterPlace(state, p, action.piece, idxs, action.item != null ? { k: action.item.k, at: action.item.at } : null, ev);
      ev.forEach(function (e) { e.phase = 'place'; });
      skyAdvance(state, ev);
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
        r.kills = pl.kills;
        r.bed = !!pl.bed;
        r.out = pl.out;
        r.alive = !pl.out;
        r.tier = r.alive ? (r.bed ? 2 : 1) : 0;
      });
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
    WORD: { BOMB: BOMB },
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
    skyAnchors: skyAnchors,
    skyItemCheck: skyItemCheck,
    skyIncome: skyIncome,
    skyScore: skyScore,
    turretTarget: turretTarget,
    missileTarget: missileTarget,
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
