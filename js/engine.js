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
    // 推字：宝石阵的六边形棋盘和落子规则；棋盘上的字被棋子推着滑动，
    // 贴着同一个钉住的 IS 的颜色和效果字连成句子。按棋盘上占的格子数 + 句子给的分排名
    hexwords: {
      name: '推字',
      shape: 'hex',
      sizeFor: { 3: 3, 4: 4, 6: 6 },
      counts: [3, 4, 6],
      bonus: false,
      infect: true,
      blocks: 'words',
      seats: SIX
    },
    // 空岛床战：宏大浮空群岛（2 人 30×30、4 人 34×34），四角基地隔海相望，搭桥远征、争岛升级、推弹拆床
    siege: {
      name: '空岛床战',
      shape: 'square',
      board: 'sky',
      sizeFor: { 2: 30, 4: 34 },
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
    // 机关阵：棋盘上摆着炸弹、颜料、护盾、星星，放下的棋子把贴着的方块推开。方格（infect）、三角（infect3）、
    // 宝石阵（infect6）三种棋盘，界面上是同一个模式里选棋盘。按棋盘上占的格子数 + 星星分排名
    infect: {
      name: '机关阵',
      shape: 'square',
      size: 20,
      infect: true,
      blocks: 'gadgets',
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
      blocks: 'gadgets',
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
      blocks: 'gadgets',
      family: 'infect',
      seats: SIX
    }
  };

  /* ================= 棋盘上的方块（机关阵的机关、推字的字） ================= */

  // 两个模式共用一套「推」：放下的棋子把贴着它的方块推开，方块沿直线滑到撞上棋子、方块或棋盘边为止。
  //   机关阵（方格、三角块、宝石阵）：机关方块——炸弹、颜料、护盾、星星，被推动停下时直接生效
  //   推字（宝石阵，六边形）：字——颜色名词、IS、效果字；贴着同一个 IS 的颜色（名字或棋子）和效果字连成句子
  var NOUN = 1, IS = 2, MORE = 6, WEAK = 9, SAFE = 10, TELE = 12, RICH = 13;
  // 推字的效果字，句子成立时每一手都在起作用：
  //   MORE 每回合多下一块；TELE 除了角接还能隔一格跳着下；RICH 每下一块 +RICH_POINTS 分；
  //   WEAK 别人的新棋子边贴着你的棋子，那块就归他；SAFE 不受 WEAK 影响
  var WORD_EFFECTS = [SAFE, WEAK, MORE, TELE, RICH];
  var RICH_POINTS = 2;
  // 机关阵的机关：
  //   BOMB 炸弹：被推动后停在别人的棋子旁边就爆炸，炸掉贴着它的别人的棋子（整块消失），炸弹也没了
  //   PAINT 颜料：被推动后停在别人的棋子旁边，贴着它的别人的棋子全部染成推它的人的颜色，颜料用掉
  //   SHIELD 护盾：贴着它的棋子不会被吃、被染、被炸（推走护盾，保护就没了）
  //   STAR 星星：终局时归它四周格子最多的那个颜色，值 STAR_POINTS 分
  var BOMB = 21, PAINT = 22, SHIELD = 23, STAR = 24;
  var GADGETS = [BOMB, PAINT, SHIELD, STAR];
  var STAR_POINTS = 5;

  function seededRandom(seed) {
    var a = (seed >>> 0) || 1;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // 机关阵（方格）的摆法：蓝方那一片（左上 10×10）里 [x, y, 机关]，其余三片绕中心转 90°，四个座位一模一样。
  // 没有种子时用固定的经典摆法；有种子（每局都有）时随机生成：每片一颗星星、一个护盾、一个颜料、
  // 一个炸弹，再随机补一个炸弹或颜料；离起始角远一点，方块之间至少隔一格
  var GADGET_LAYOUT = [[6, 3, STAR], [8, 8, BOMB], [3, 7, PAINT], [5, 6, SHIELD], [9, 5, BOMB]];
  function gadgetLayout(seed) {
    if (!Number.isInteger(seed)) return GADGET_LAYOUT;
    var rnd = seededRandom(seed), range = function (a, b) { return a + Math.floor(rnd() * (b - a + 1)); };
    for (var tries = 0; tries < 400; tries++) {
      var out = [], kinds = [STAR, SHIELD, PAINT, BOMB, rnd() < 0.5 ? BOMB : PAINT], ok = true;
      for (var k = 0; k < kinds.length && ok; k++) {
        var placed = false;
        for (var t = 0; t < 80 && !placed; t++) {
          var x = range(1, 9), y = range(1, 9);
          if (x + y < 6) continue;
          if (out.some(function (c) { return Math.max(Math.abs(c[0] - x), Math.abs(c[1] - y)) < 2; })) continue;
          out.push([x, y, kinds[k]]);
          placed = true;
        }
        ok = placed;
      }
      if (ok) return out;
    }
    return GADGET_LAYOUT;
  }
  // 推字（宝石阵）的摆法：棋盘中心钉一个 IS；每个座位那一片（离这个座位的起点比离别人都近的格子）里
  // 钉一个 IS，旁边贴着这个颜色的名字，再沿某条通向 IS 的直线、隔 1–3 格摆一个效果字（推一下就贴上 IS、成句）；
  // 再钉一个旁边贴着效果字的 IS，散放四个效果字。其余座位的那一片按棋盘的对称（3、6 方转圈，4 方左右上下翻）照搬，
  // 所以座位之间公平。自对弈（4 方普通电脑）：效果字改成每手都起作用的 MORE / TELE / RICH / WEAK / SAFE 以后，
  // 每局约 14 次句子变化、14 次 WEAK 抢子、10 次多下一块、20 次 RICH 加分。
  // 每局按种子随机；没有种子时用固定种子 1。开局不能有现成的句子，字不能挨着起点
  var EXTRA_EFFECTS = 4;     // 每片散放的效果字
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
  // 三角块、宝石阵棋盘上的机关：每片按格子数放（约 5%：至少星星、护盾、颜料、炸弹各一），方块之间不挨着
  function gadgetCells(state, seed) {
    var sym = boardSymmetry(state);
    if (!sym) return [];
    var rnd = seededRandom(Number.isInteger(seed) ? seed : 1), topo = state.topo, far = farFromStarts(state, 3);
    var count = Math.max(4, Math.round(sym.sector.length * (topo.kind === 'tri' ? 0.08 : 0.05)));   // 三角格的推动少，摆得密一点
    for (var tries = 0; tries < 300; tries++) {
      var used = {}, out = [], ok = true;
      var kinds = [STAR, SHIELD, PAINT, BOMB];
      while (kinds.length < count) kinds.push(rnd() < 0.5 ? BOMB : PAINT);
      for (var q = 0; q < kinds.length && ok; q++) {
        var placed = false;
        for (var t = 0; t < 80 && !placed; t++) {
          var c = sym.sector[Math.floor(rnd() * sym.sector.length)];
          if (!far(c) || used[c] || topo.edges[c].some(function (x) { return used[x]; })) continue;
          var maps = sym.transforms.map(function (f, i) { return sym.mapCell(c, i); });
          if (maps.some(function (m) { return m < 0 || used[m] || topo.edges[m].some(function (x) { return used[x]; }); })) continue;
          if (maps.some(function (m, i) { return maps.indexOf(m) !== i; })) continue;
          maps.forEach(function (m) { used[m] = true; out.push({ i: m, kind: kinds[q], owner: -1 }); });
          placed = true;
        }
        ok = placed;
      }
      if (ok) return out;
    }
    return [];
  }
  function wordLayout(state, config) {
    var topo = state.topo, n = state.players.length, rnd = seededRandom(Number.isInteger(config.seed) ? config.seed : 1);
    var C = topo.centroids;
    var starts = state.players.map(function (pl) { return pl.startIdx[0]; });
    var sym = boardSymmetry(state);
    if (!sym) return [];
    var mapCell = sym.mapCell, sector = sym.sector, center = sym.center;
    var dist2 = function (a, b) { var dx = C[a * 2] - C[b * 2], dy = C[a * 2 + 1] - C[b * 2 + 1]; return dx * dx + dy * dy; };
    var pick = function (list) { return list[Math.floor(rnd() * list.length)]; };
    for (var tries = 0; tries < 300; tries++) {
      var words = [], used = {}, ok = true;
      var take = function (c, kind, owner) {
        for (var i = 0; i < n; i++) {
          var m = mapCell(c, i);
          if (m < 0 || used[m]) return false;
        }
        for (i = 0; i < n; i++) { var mm = mapCell(c, i); used[mm] = true; words.push({ i: mm, kind: kind, owner: kind === NOUN ? i : -1 }); }
        return true;
      };
      var nearStart = function (c) { return starts.some(function (s) { return dist2(c, s) < 9; }) || topo.edges[c].length < 6; };
      var hub = pick(sector);
      if (nearStart(hub) || hub === center) continue;
      var k = Math.floor(rnd() * 6), noun = stepFrom(topo, hub, k), back = (k + 1 + Math.floor(rnd() * 5)) % 6;
      if (noun < 0 || sector.indexOf(noun) < 0 || nearStart(noun)) continue;
      // 效果字：从 IS 往 back 方向的直线上隔 1–3 格（往 IS 推就会停在 IS 旁边）
      var e = stepFrom(topo, hub, back), steps = 1 + Math.floor(rnd() * 3), clear = e >= 0;
      for (var st = 0; st < steps && clear; st++) { e = stepFrom(topo, e, back); clear = e >= 0 && sector.indexOf(e) >= 0; }
      if (!clear || nearStart(e)) continue;
      used = {};
      if (center >= 0) { used[center] = true; words.push({ i: center, kind: IS, owner: -1 }); }
      if (!take(hub, IS) || !take(noun, NOUN)) continue;
      var kinds = WORD_EFFECTS.slice().sort(function () { return rnd() - 0.5; });
      if (!take(e, kinds[0])) continue;
      for (var q = 1; q < 1 + EXTRA_EFFECTS && ok; q++) {
        var placed = false;
        for (var t = 0; t < 60 && !placed; t++) {
          var c = pick(sector);
          if (nearStart(c) || used[c] || topo.edges[c].some(function (x) { return used[x]; })) continue;
          placed = take(c, kinds[q % kinds.length]);
        }
        ok = placed;
      }
      // 再钉一个 IS，旁边先贴一个效果字（谁的棋子先贴上这个 IS，谁就拿到这句）
      for (var hb = 1; hb < 2 && ok; hb++) {
        var placedH = false;
        for (var t2 = 0; t2 < 80 && !placedH; t2++) {
          var h2 = pick(sector);
          if (nearStart(h2) || used[h2] || topo.edges[h2].some(function (x) { return used[x]; })) continue;
          if (!take(h2, IS)) continue;
          placedH = true;
          var adj = stepFrom(topo, h2, Math.floor(rnd() * 6));
          if (adj < 0 || used[adj] || nearStart(adj) || sector.indexOf(adj) < 0 || !take(adj, pick(kinds))) ok = false;
        }
        ok = ok && placedH;
      }
      if (!ok) continue;
      // 开局不能有现成的句子
      var probe = { wordKind: new Int8Array(topo.n), wordOwner: new Int8Array(topo.n).fill(-1), board: new Int8Array(topo.n).fill(EMPTY), topo: topo, blockMode: 'words' };
      words.forEach(function (w) { probe.wordKind[w.i] = w.kind; probe.wordOwner[w.i] = w.owner; });
      if (infectLaws(probe).length) continue;
      return words;
    }
    return [];
  }
  function rotateLayout(L) {
    var out = [];
    for (var r = 0; r < 4; r++) {
      L.forEach(function (w) {
        var x = w[0], y = w[1];
        for (var t = 0; t < r; t++) { var nx = 19 - y; y = x; x = nx; }
        out.push({ x: x, y: y, kind: w[2], owner: -1 });
      });
    }
    return out;
  }

  // 读句子 / 推方块的方向：格子的第 k 条边对面就是那个方向的邻格；对边是 k + 边数/2（方格 4 条边，六边形 6 条）
  function stepFrom(topo, c, k) { var a = topo.across[c]; return a ? a[k] : -1; }

  /* ================= 机关阵、推字：落子之后 ================= */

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
  function recolor(state, k, owner) {
    var pc = state.pieces[k];
    pc.owner = owner;
    for (var i = 0; i < pc.cells.length; i++) state.board[pc.cells[i]] = owner;
  }
  // 推字的句子：同一个 IS 周围（六边形有 6 个面），贴着它的每个颜色（颜色名字，或者那个颜色的棋子）
  // 和每个效果字都连成一句
  // → [{ target, kind, cells: [名词, IS, 效果] }]
  function infectLaws(state) {
    var out = [], kind = state.wordKind, topo = state.topo;
    if (!kind || state.blockMode !== 'words') return out;
    for (var b = 0; b < kind.length; b++) {
      if (kind[b] !== IS) continue;
      var nouns = [], effects = [], seen = {};
      topo.across[b].forEach(function (c) {
        if (c < 0) return;
        if (kind[c] === NOUN) nouns.push([c, state.wordOwner[c]]);
        else if (state.board[c] >= 0) nouns.push([c, state.board[c]]);     // 棋子也算它颜色的名字
        else if (WORD_EFFECTS.indexOf(kind[c]) >= 0) effects.push(c);
      });
      nouns.forEach(function (a) {
        effects.forEach(function (c) {
          var key = a[1] + ':' + kind[c];
          if (seen[key]) return;
          seen[key] = true;
          out.push({ target: a[1], kind: kind[c], cells: [a[0], b, c] });
        });
      });
    }
    return out;
  }
  function lawHas(laws, p, kind) {
    for (var i = 0; i < laws.length; i++) if (laws[i].target === p && laws[i].kind === kind) return true;
    return false;
  }

  // 机关阵：贴着护盾的棋子
  function shielded(state, q) {
    if (state.blockMode !== 'gadgets') return false;
    var cells = state.pieces[q].cells, edges = state.topo.edges, kind = state.wordKind;
    for (var i = 0; i < cells.length; i++) {
      var e = edges[cells[i]];
      for (var j = 0; j < e.length; j++) if (kind[e[j]] === SHIELD) return true;
    }
    return false;
  }
  // 星星归谁：四周 8 格里占得最多（而且比别人都多）的颜色，没有就 -1
  function starOwner(state, c) {
    var e = state.topo.edges[c].concat(state.topo.corners[c]), count = {}, best = -1, bestN = 0, tie = false;
    for (var i = 0; i < e.length; i++) {
      var v = state.board[e[i]];
      if (v < 0) continue;
      count[v] = (count[v] || 0) + 1;
    }
    for (var o in count) {
      if (count[o] > bestN) { best = +o; bestN = count[o]; tie = false; }
      else if (count[o] === bestN) tie = true;
    }
    return tie ? -1 : best;
  }
  function starPoints(state, p) {
    if (state.blockMode !== 'gadgets') return 0;
    var n = 0, kind = state.wordKind;
    for (var i = 0; i < kind.length; i++) if (kind[i] === STAR && starOwner(state, i) === p) n += STAR_POINTS;
    return n;
  }
  // 机关阵、推字的得分：棋盘上属于自己的格子 + 星星分 + 句子给的分（RICH）
  function infectScore(state, p) { return territory(state, p) + starPoints(state, p) + ((state.points && state.points[p]) || 0); }

  // 机关阵的炸弹和颜料：这一步被推动、停下来的那一格贴着别人的棋子就生效。返回 { changes, fired }：
  //   changes [{ piece, from, to, by, sink?, cause }]（炸掉的 to = -1）；fired [{ kind, cell, removed? }]
  function fireGadgets(state, p, pushes, k) {
    var changes = [], fired = [], kind = state.wordKind, edges = state.topo.edges;
    pushes.forEach(function (q) {
      var c = q.to, kd = kind[c];
      if (kd !== BOMB && kd !== PAINT) return;
      var targets = [];
      edges[c].forEach(function (e) {
        var t = state.pieceAt[e];
        if (t < 0 || targets.indexOf(t) >= 0) return;
        var o = state.pieces[t].owner;
        if (o >= 0 && o !== p && !shielded(state, t)) targets.push(t);
      });
      if (!targets.length) return;
      targets.forEach(function (t) {
        var from = state.pieces[t].owner;
        if (kd === BOMB) { changes.push({ piece: t, from: from, to: -1, by: k, sink: true, cause: 'bomb' }); sinkPiece(state, t); }
        else { changes.push({ piece: t, from: from, to: p, by: k, cause: 'paint' }); recolor(state, t, p); }
      });
      // 用掉就从棋盘上拿走，然后在最空旷的空格补一个同种的（位置由局面决定，重放一致）；
      // 自对弈：不补时机关到第 40 手就基本用光了，补了之后每局触发从 8 次升到 18 次，一直打到终局
      fired.push({ kind: kd, cell: c, removed: true });
      kind[c] = 0; state.wordOwner[c] = -1; state.board[c] = EMPTY;
      var spawn = spawnCell(state, c);
      if (spawn >= 0) { kind[spawn] = kd; state.board[spawn] = BLOCKED; fired[fired.length - 1].spawn = spawn; }
    });
    return { changes: changes, fired: fired };
  }
  // 补方块的位置：四周 8 格里有东西的最少的空格（最好四周全空），一样时按局面算出的散列挑；没有空格就不补
  function spawnCell(state, salt) {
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

  // 还原顺序：先撤掉补出来的方块，再把棋子还原，最后放回用掉的方块（补的位置可能正好是被炸空的格子）
  function undoGadgets(state, g) {
    var i;
    for (i = g.fired.length - 1; i >= 0; i--) {
      var f = g.fired[i];
      if (f.spawn != null) { state.wordKind[f.spawn] = 0; state.board[f.spawn] = EMPTY; }
    }
    for (i = g.changes.length - 1; i >= 0; i--) {
      var c = g.changes[i];
      if (c.sink) unsinkPiece(state, c.piece, c.from);
      else recolor(state, c.piece, c.from);
    }
    for (i = g.fired.length - 1; i >= 0; i--) {
      if (g.fired[i].removed) { state.wordKind[g.fired[i].cell] = g.fired[i].kind; state.board[g.fired[i].cell] = BLOCKED; }
    }
  }


  // 刚放下的格子把贴着的方块推开：只被一个格子贴着的方块才动（被两格以上贴着、夹住的不动），
  // 沿直线滑到底，碰到棋子、方块或棋盘边才停（推字模式里的 IS 钉在棋盘上，推不动）。
  // 方格、六边形：沿着格子的第 k 条边一直走；三角块：每一步挑最贴近那条直线的邻格（三角格的直线是一条之字形的带子）。
  // 返回 [{ from, to, kind, owner }]（按发生顺序）
  function slideTo(state, from, pusher) {
    var topo = state.topo, board = state.board, cur = from;
    if (topo.kind !== 'tri') {
      var k = topo.across[pusher].indexOf(from);
      if (k < 0) return from;
      for (;;) { var nx = topo.across[cur][k]; if (nx < 0 || board[nx] !== EMPTY) return cur; cur = nx; }
    }
    // 三角格：垂直于那条边的直线穿过三角形的尖，所以一步跨边、一步跨尖，交替前进
    var C = topo.centroids, dx = C[from * 2] - C[pusher * 2], dy = C[from * 2 + 1] - C[pusher * 2 + 1], len = Math.sqrt(dx * dx + dy * dy);
    dx /= len; dy /= len;
    for (;;) {
      var best = -1, bd = 1e9;
      topo.edges[cur].concat(topo.corners[cur]).forEach(function (nb) {
        var vx = C[nb * 2] - C[cur * 2], vy = C[nb * 2 + 1] - C[cur * 2 + 1], along = vx * dx + vy * dy;
        if (along <= len * 0.2 || Math.abs(vx * dy - vy * dx) > len * 0.15) return;
        if (along < bd) { bd = along; best = nb; }
      });
      if (best < 0 || board[best] !== EMPTY) return cur;
      cur = best;
    }
  }
  function pushWords(state, idxs) {
    var topo = state.topo, kind = state.wordKind, fixed = state.fixedKinds || [];
    var own = {}, pusherOf = {}, order = [], out = [], i;
    for (i = 0; i < idxs.length; i++) own[idxs[i]] = true;
    for (i = 0; i < idxs.length; i++) {
      topo.edges[idxs[i]].forEach(function (w) {
        if (!kind[w] || own[w] || fixed.indexOf(kind[w]) >= 0) return;
        if (pusherOf[w] === undefined) { pusherOf[w] = idxs[i]; order.push(w); } else pusherOf[w] = -1;
      });
    }
    order.sort(function (a, b) { return a - b; });
    order.forEach(function (w) {
      if (pusherOf[w] < 0) return;
      var to = slideTo(state, w, pusherOf[w]);
      if (to === w) return;
      out.push({ from: w, to: to, kind: kind[w], owner: state.wordOwner[w] });
      moveWord(state, w, to);
    });
    return out;
  }
  function moveWord(state, from, to) {
    state.wordKind[to] = state.wordKind[from]; state.wordOwner[to] = state.wordOwner[from];
    state.wordKind[from] = 0; state.wordOwner[from] = -1;
    state.board[to] = BLOCKED; state.board[from] = EMPTY;
  }
  function undoPushes(state, pushes) {
    for (var i = pushes.length - 1; i >= 0; i--) moveWord(state, pushes[i].to, pushes[i].from);
  }

  // 推字的效果在落子时生效：WEAK——新棋子边贴着的别人的棋子，如果那个颜色 WEAK（又没有 SAFE），就归落子的人
  function weakSteal(state, k) {
    var changes = [], p = state.pieces[k].owner, laws = state.laws || [];
    touchingPieces(state, k).forEach(function (q) {
      var o = state.pieces[q].owner;
      if (o < 0 || o === p || !lawHas(laws, o, WEAK) || lawHas(laws, o, SAFE)) return;
      changes.push({ piece: q, from: o, to: p, by: k, cause: 'weak' });
      recolor(state, q, p);
    });
    return changes;
  }
  // 句子决定的、每个玩家此刻的状态：TELE 能隔一格跳着下
  function applyLawFlags(state) {
    state.players.forEach(function (pl, q) { pl.tele = lawHas(state.laws, q, TELE); });
  }

  function sinkPiece(state, q) {
    var pc = state.pieces[q];
    pc.owner = -1;
    pc.sunk = true;
    for (var i = 0; i < pc.cells.length; i++) { state.board[pc.cells[i]] = EMPTY; state.pieceAt[pc.cells[i]] = -1; }
  }
  function unsinkPiece(state, q, owner) {
    var pc = state.pieces[q];
    pc.owner = owner;
    pc.sunk = false;
    for (var i = 0; i < pc.cells.length; i++) { state.board[pc.cells[i]] = owner; state.pieceAt[pc.cells[i]] = q; }
  }

  // 试放一块棋子（局面不变）：推方块、机关、WEAK 之后的变化 → [{ piece, from, to, size, sink?, cause }]，数组的 fired 是触发的机关。
  // inspect(state, pushes, fired)：还原之前看一眼落子后的局面
  function previewSpread(state, p, cells, inspect) {
    var k = state.pieces.length, i, laws0 = state.laws;
    state.pieces.push({ owner: p, player: p, piece: -1, size: cells.length, cells: cells });
    for (i = 0; i < cells.length; i++) { state.board[cells[i]] = p; state.pieceAt[cells[i]] = k; }
    var pushes = state.wordKind ? pushWords(state, cells) : [];
    if (state.blockMode === 'words') state.laws = infectLaws(state);
    var g = state.blockMode === 'gadgets' ? fireGadgets(state, p, pushes, k) : { changes: [], fired: [] };
    var weak = state.blockMode === 'words' ? weakSteal(state, k) : [];
    if (inspect) inspect(state, pushes, g.fired);
    for (i = weak.length - 1; i >= 0; i--) recolor(state, weak[i].piece, weak[i].from);
    undoGadgets(state, g);
    if (pushes.length) undoPushes(state, pushes);
    state.laws = laws0;
    var out = g.changes.concat(weak).map(function (c) { return { piece: c.piece, from: c.from, to: c.to, size: state.pieces[c.piece].size, sink: !!c.sink, cause: c.cause }; });
    out.fired = g.fired;
    for (i = 0; i < cells.length; i++) { state.board[cells[i]] = EMPTY; state.pieceAt[cells[i]] = -1; }
    state.pieces.pop();
    return out;
  }

  // 机关阵、推字的得分：棋盘上属于自己的格子数
  function territory(state, p) {
    var n = 0, b = state.board;
    for (var i = 0; i < b.length; i++) if (b[i] === p) n++;
    return n;
  }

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
        : m.board === 'sky' ? skyTopology(size)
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

  /* ================= 空岛床战：宏大浮空群岛、真实虚空搭桥、床与升级、推弹破防 ================= */
  // 地图：4 人 34×34 四角群岛（4 基地岛 + 4 边中钻石岛 + 4 跳板岛 + 中央绿宝石圣岛）；
  //       2 人 30×30 专属对角三线群岛（2 基地岛 + 2 侧翼钻石岛 + 6 跳板岛 + 中央绿宝石圣岛）。
  // 地形与真实虚空：浮岛（1）与搭桥蛋铺出的石桥（2）都是稳固陆地，虚空（0）没有地基。
  //   - 站稳法则：有床且至少 1 格踩在陆地上的整块棋子稳固；纯悬在虚空里的桥或失床者的任意棋子，被对手新棋子边贴会整块击碎。
  //   - 断桥坠落：每步结算后，未通过己方棋子（边或角）连回任意陆地（或存活床边）的悬空棋子块，整块坠入虚空。
  // 床（2×2，8 格床边）：对手新棋子盖到床边一圈、或 TNT 3×3 炸到床本体即拆床（持有钻石床盾先抵挡 1 次）。
  //   - 床在时：床边一圈永远是出发点；每轮自动给 1 💰；放下的棋子过「格数 + 5」回合回手，阵亡/坠落的棋子 2 回合快速复活（占 1+ 钻石 1 回合复活）。
  //   - 床破后：不再回手与复活，全场棋子失庇脆化；无处可下（含清场）即出局（最终击杀）。
  // 资源与团队升级：开局 2 💰，上限 8 💰。床在 +1 💰/轮；💎 钻石岛每座 +1 💰/轮（占 1 钻闪电复活，占 2 钻开启床护盾 🛡️）；
  //   💚 中央绿宝石圣岛 +2 💰/轮，且圣岛边缘定期刷新天然 🧨 TNT。
  // 商店（和落子一起用）：
  //   🧱 墙（1💰）：放贴己空格；本回合刚放不自推，之后可被推滑、停虚空掉下去。
  //   🥚 搭桥蛋（2💰）：选贴己的虚空格，沿直线把最多 4 格空虚空永久铺成石桥陆地。
  //   🧨 TNT（3💰）：放贴己空格；新棋子单格顶推直线滑行——撞敌棋/敌床/墙则 3×3 炸碎敌方整块棋子与墙并炸床，撞己方则稳停可二段变向！
  //   🔮 珍珠（5💰）：本回合无视角接，离自己棋子 2 格内都能下（不能直碰敌床边）。
  // 终局碎床：2 人第 18 轮、4 人第 20 轮所有存活的床自动碎裂；最后存活者获胜。
  var CORE = 31, STONE = 32, TNT = 34, GEN = 35;
  var ITEM = { WALL: 1, TNT: 2, BRIDGE: 3, PEARL: 4 };
  var PRICE = {}; PRICE[ITEM.WALL] = 1; PRICE[ITEM.TNT] = 3; PRICE[ITEM.BRIDGE] = 2; PRICE[ITEM.PEARL] = 5;
  var SIEGE_ROUNDS = 36, SUDDEN_2P = 18, SUDDEN_4P = 20, BRIDGE_LEN = 4, PEARL_RANGE = 2;
  var RES_START = 2, RES_MAX = 8, GEN_RANGE = 2, TNT_SPAWN_CD = 3;
  var CYCLE_BASE = 5, RESPAWN_CD = 2, RESPAWN_FAST = 1;
  var GEN_PAY = { diamond: 1, emerald: 2 };

  function skyTopology(size) {
    return squareTopology(size);
  }
  // 把 (x, y) 绕棋盘中心顺时针转 r 个 90°（左上 → 右上 → 右下 → 左下）
  function rot90(size, x, y, r) {
    for (var i = 0; i < r; i++) { var nx = size - 1 - y; y = x; x = nx; }
    return [x, y];
  }
  function rot180(size, x, y, r) {
    return r ? [size - 1 - x, size - 1 - y] : [x, y];
  }
  // 宏大空岛群地图：4 人 34×34 四角群岛；2 人 30×30 专属对角三线群岛
  function skyMap(size) {
    var c = size / 2, island = new Uint8Array(size * size), beds = [], diamonds = [], spawners = [];
    var is4P = size >= 34;
    var tr = function (x, y, r) { return is4P ? rot90(size, x, y, r) : rot180(size, x, y, r); };
    var rect = function (x0, x1, y0, y1, r, cut) {
      for (var y = y0; y <= y1; y++) for (var x = x0; x <= x1; x++) {
        if (cut && (x === x0 || x === x1) && (y === y0 || y === y1)) continue;
        var q = tr(x, y, r);
        island[q[1] * size + q[0]] = 1;
      }
    };
    var at = function (x, y, r) { var q = tr(x, y, r); return q[1] * size + q[0]; };
    if (is4P) {
      for (var r = 0; r < 4; r++) {
        rect(0, 5, 0, 5, r, true);                             // 四角基地岛（32 格）
        beds.push([at(2, 2, r), at(3, 2, r), at(2, 3, r), at(3, 3, r)]);
        rect(c - 3, c + 2, 2, 6, r, true);                     // 四边钻石岛（26 格，距基地隔 8 格虚空，直连中央仅 6 格）
        diamonds.push([at(c - 1, 4, r), at(c, 4, r)]);
        rect(8, 10, 8, 10, r, false);                          // 对角天空跳板岛（9 格，中路跳板）
        spawners.push(at(c - 3, c - 1, r));                    // 中央圣岛四向天然 TNT 刷新点
      }
    } else {
      for (var k = 0; k < 2; k++) {
        rect(0, 5, 0, 5, k, true);                             // NW / SE 基地岛（32 格，对角隔海相望）
        beds.push([at(2, 2, k), at(3, 2, k), at(2, 3, k), at(3, 3, k)]);
        rect(size - 12, size - 8, 5, 9, k, true);              // NE / SW 侧翼钻石岛（21 格，三线战略要冲）
        diamonds.push([at(size - 10, 7, k)]);
        rect(10, 12, 3, 5, k, false);                          // 北/南侧翼跳板岛（直连基地与钻石岛）
        rect(3, 5, 10, 12, k, false);                          // 西/东侧翼跳板岛（直连基地与另一侧钻石岛）
        spawners.push(at(c - 3, c - 1, k));                    // 中央圣岛双天然 TNT 刷新点
      }
    }
    // 中央八角绿宝石圣岛（52 格）
    for (var y = c - 4; y <= c + 3; y++) for (var x = c - 4; x <= c + 3; x++) {
      var dx = Math.min(x - (c - 4), (c + 3) - x), dy = Math.min(y - (c - 4), (c + 3) - y);
      if (dx + dy < 2) continue;
      island[y * size + x] = 1;
    }
    var emerald = [(c - 1) * size + c - 1, (c - 1) * size + c, c * size + c - 1, c * size + c];
    return { island: island, beds: beds, diamonds: diamonds, emerald: emerald, spawners: spawners };
  }

  function siegeSetup(state, config) {
    var topo = state.topo, size = topo.cols, n = state.players.length, board = state.board;
    var map = skyMap(size);
    state.wordKind = new Int8Array(topo.n);
    state.wordOwner = new Int8Array(topo.n).fill(-1);
    var sg = state.siege = {
      round: 1,
      rounds: SIEGE_ROUNDS,
      suddenDeath: n === 2 ? SUDDEN_2P : SUDDEN_4P,
      suddenTriggered: false,
      kills: [], turns: [], out: [],
      rng: (Number.isInteger(config.seed) ? config.seed : 1) * 7919 + 17,
      island: map.island,
      gens: [],
      spawners: [],
      pieces: [],
      pieceAt: new Int16Array(topo.n).fill(-1),
      freshWall: -1
    };
    var put = function (i, kind, owner) { board[i] = BLOCKED; state.wordKind[i] = kind; state.wordOwner[i] = owner; };
    state.players.forEach(function (pl, p) {
      var bed = map.beds[p], ring = [];
      bed.forEach(function (i) { put(i, CORE, p); });
      bed.forEach(function (i) { topo.edges[i].forEach(function (e) { if (bed.indexOf(e) < 0 && ring.indexOf(e) < 0) ring.push(e); }); });
      pl.core = bed;
      pl.coreRing = ring;
      pl.startIdx = ring.slice();
      pl.coreAlive = true;
      pl.bedShield = false;
      pl.side = p;
      pl.res = RES_START;
      pl.cooldown = pl.remaining.map(function () { return 0; });
      pl.noBonus = true;
      sg.kills[p] = 0; sg.turns[p] = 0; sg.out[p] = 0;
    });
    map.diamonds.forEach(function (cells) {
      cells.forEach(function (i) { put(i, GEN, -1); });
      sg.gens.push({ kind: 'diamond', cells: cells });
    });
    map.emerald.forEach(function (i) { put(i, GEN, -1); });
    sg.gens.push({ kind: 'emerald', cells: map.emerald });
    map.spawners.forEach(function (cell) {
      put(cell, TNT, -1);
      sg.spawners.push({ cell: cell, cd: 0 });
    });
  }

  function siegeFlags(state) {
    return state.players.map(function (pl) { return !pl.done; });
  }

  // 资源坛现在归谁：周围 GEN_RANGE 格内存活玩家棋子最多者（一样多就没人）
  function genHolder(state, g) {
    var topo = state.topo, c = topo.cols, cnt = state.players.map(function () { return 0; }), seen = {};
    g.cells.forEach(function (cell) {
      var x0 = cell % c, y0 = (cell - x0) / c;
      for (var y = Math.max(0, y0 - GEN_RANGE); y <= Math.min(topo.rows - 1, y0 + GEN_RANGE); y++)
        for (var x = Math.max(0, x0 - GEN_RANGE); x <= Math.min(c - 1, x0 + GEN_RANGE); x++) {
          var i = y * c + x, v = state.board[i];
          if (seen[i]) continue;
          seen[i] = 1;
          if (v >= 0 && !state.players[v].done) cnt[v]++;
        }
    });
    var best = -1, bv = 0, tie = false;
    cnt.forEach(function (k, p) { if (k > bv) { bv = k; best = p; tie = false; } else if (k === bv && k > 0) tie = true; });
    return tie ? -1 : best;
  }

  function diamondCount(state, p) {
    var n = 0;
    state.siege.gens.forEach(function (g) { if (g.kind === 'diamond' && genHolder(state, g) === p) n++; });
    return n;
  }

  function mineAt(state, p, i) { return state.board[i] === p || (state.wordKind[i] === CORE && state.wordOwner[i] === p); }

  // 搭桥蛋：从贴着己方棋子或床的虚空格 at 沿远离己方的方向铺出最多 BRIDGE_LEN 格石桥
  function bridgeRay(state, p, at) {
    var topo = state.topo, c = topo.cols, sg = state.siege;
    if (!Number.isInteger(at) || at < 0 || at >= topo.n || !topo.valid[at]) return [];
    if (state.board[at] !== EMPTY || sg.island[at] > 0) return [];
    var ax = at % c, ay = (at - ax) / c, mid = (c - 1) / 2;
    var best = [], bestDist = Infinity;
    [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(function (d) {
      var px = ax - d[0], py = ay - d[1];
      if (px < 0 || py < 0 || px >= c || py >= topo.rows || !mineAt(state, p, py * c + px)) return;
      var ray = [];
      for (var step = 0; step < BRIDGE_LEN; step++) {
        var nx = ax + d[0] * step, ny = ay + d[1] * step;
        if (nx < 0 || ny < 0 || nx >= c || ny >= topo.rows) break;
        var ni = ny * c + nx;
        if (state.board[ni] !== EMPTY || sg.island[ni] > 0) break;
        ray.push(ni);
      }
      if (!ray.length) return;
      var end = ray[ray.length - 1];
      var dist = Math.hypot((end % c) - mid, Math.floor(end / c) - mid);
      if (ray.length > best.length || (ray.length === best.length && dist < bestDist)) {
        best = ray; bestDist = dist;
      }
    });
    return best;
  }

  // 买东西能不能这样用：返回 null 或原因
  function itemCheck(state, p, it) {
    var pl = state.players[p], topo = state.topo, board = state.board;
    if (!it || !PRICE[it.k]) return 'item';
    if (pl.res < PRICE[it.k]) return 'money';
    var kind = it.k, at = it.at;
    if (kind === ITEM.PEARL) return null;
    if (!Number.isInteger(at) || at < 0 || at >= topo.n || !topo.valid[at]) return 'item';
    if (kind === ITEM.WALL || kind === ITEM.TNT) {
      if (board[at] !== EMPTY) return 'item';
      return topo.edges[at].some(function (e) { return mineAt(state, p, e); }) ? null : 'item';
    }
    if (kind === ITEM.BRIDGE) {
      return bridgeRay(state, p, at).length > 0 ? null : 'item';
    }
    return 'item';
  }
  // TNT 炸到的格子：3×3
  function blastCells(state, at) {
    var topo = state.topo, c = topo.cols, x0 = at % c, y0 = (at - x0) / c, out = [];
    for (var dy = -1; dy <= 1; dy++) for (var dx = -1; dx <= 1; dx++) {
      var x = x0 + dx, y = y0 + dy;
      if (x >= 0 && y >= 0 && x < c && y < topo.rows) out.push(y * c + x);
    }
    return out;
  }
  function clearCell(state, i) {
    state.board[i] = EMPTY;
    state.wordKind[i] = 0; state.wordOwner[i] = -1;
    state.siege.pieceAt[i] = -1;
  }
  function pieceOnLand(state, pid) {
    var rec = state.siege.pieces[pid];
    return !!(rec && rec.alive && rec.cells.some(function (ci) { return state.siege.island[ci] > 0; }));
  }
  // 棋子是否处于脆化状态（纯悬空在虚空里，或主人已无床）
  function isFragilePiece(state, pid) {
    var rec = state.siege.pieces[pid];
    if (!rec || !rec.alive) return false;
    return !state.players[rec.owner].coreAlive || !pieceOnLand(state, pid);
  }
  // 整块移除一块棋子：有床时缩短为快速复活冷却（不重复叠加已在手的棋子）
  function siegeRemovePiece(state, pid) {
    var sg = state.siege, rec = sg.pieces[pid];
    if (!rec || !rec.alive) return null;
    rec.alive = false;
    rec.cells.forEach(function (ci) {
      if (sg.pieceAt[ci] === pid) {
        state.board[ci] = EMPTY;
        sg.pieceAt[ci] = -1;
      }
    });
    var pl = state.players[rec.owner];
    if (pl.coreAlive && !pl.done && !pl.remaining[rec.piece]) {
      var fast = diamondCount(state, rec.owner) >= 1 ? RESPAWN_FAST : RESPAWN_CD;
      if (pl.cooldown[rec.piece] === 0 || pl.cooldown[rec.piece] > fast) pl.cooldown[rec.piece] = fast;
    }
    return rec;
  }

  function useItem(state, p, it) {
    var pl = state.players[p], sg = state.siege, kind = it.k;
    var ev = { type: 'item', player: p, item: kind, cell: it.at, at: state.actions.length };
    pl.res -= PRICE[kind];
    if (kind === ITEM.WALL || kind === ITEM.TNT) {
      state.board[it.at] = BLOCKED; state.wordKind[it.at] = kind === ITEM.WALL ? STONE : TNT; state.wordOwner[it.at] = p;
      if (kind === ITEM.WALL) sg.freshWall = it.at;
    } else if (kind === ITEM.BRIDGE) {
      var ray = bridgeRay(state, p, it.at);
      ray.forEach(function (ci) { sg.island[ci] = 2; });
      ev.cells = ray;
    } else if (kind === ITEM.PEARL) {
      pl.pearl = true;
    }
    return ev;
  }
  function pearlMask(board, topo, p) {
    var mark = new Uint8Array(topo.n), c = topo.cols;
    for (var o = 0; o < topo.n; o++) {
      if (board[o] !== p) continue;
      var x0 = o % c, y0 = (o - x0) / c;
      for (var y = Math.max(0, y0 - PEARL_RANGE); y <= Math.min(topo.rows - 1, y0 + PEARL_RANGE); y++)
        for (var x = Math.max(0, x0 - PEARL_RANGE); x <= Math.min(c - 1, x0 + PEARL_RANGE); x++) mark[y * c + x] = 1;
    }
    return mark;
  }

  function pearlBlocked(state, p, i) {
    return state.players.some(function (q, qi) { return qi !== p && q.coreAlive && q.coreRing.indexOf(i) >= 0; });
  }
  // 攻击/拆床：若持有 2 钻床盾先碎盾抵挡 1 次（终局全员碎床直接破床）
  function hitBed(state, p, q, ev, how) {
    var pl = state.players[q];
    if (!pl.coreAlive) return;
    if (how !== 'sudden' && pl.bedShield) {
      pl.bedShield = false;
      ev.push({ type: 'shield', player: p, victim: q, how: how, at: state.actions.length });
      return;
    }
    pl.coreAlive = false;
    pl.bedShield = false;
    pl.cooldown.fill(0);
    pl.core.forEach(function (i) { if (state.wordKind[i] === CORE) clearCell(state, i); });
    if (p >= 0) state.siege.kills[p]++;
    ev.push({ type: 'bed', player: p, victim: q, how: how, at: state.actions.length });
  }
  // TNT 在 at 爆炸（连锁）：炸碎 3×3 内敌方整块棋子、墙，波及敌床本体则攻床；推弹者己方免疫
  function explode(state, p, at, ev) {
    var sg = state.siege, queue = [at], hit = [], beds = {}, done = {}, pids = {};
    clearCell(state, at);
    while (queue.length) {
      var c0 = queue.shift();
      if (done[c0]) continue;
      done[c0] = 1;
      blastCells(state, c0).forEach(function (i) {
        var v = state.board[i], k = state.wordKind[i];
        if (v >= 0 && v !== p) {
          var pid = sg.pieceAt[i];
          if (pid >= 0 && !pids[pid]) {
            pids[pid] = 1;
            var rec = siegeRemovePiece(state, pid);
            if (rec) rec.cells.forEach(function (ci) { hit.push({ cell: ci, owner: rec.owner, piece: rec.piece }); });
          } else if (pid < 0) {
            hit.push({ cell: i, owner: v });
            clearCell(state, i);
          }
        } else if (v === BLOCKED && k === STONE) {
          hit.push({ cell: i, owner: -1, kind: STONE });
          clearCell(state, i);
        } else if (v === BLOCKED && k === TNT) {
          hit.push({ cell: i, owner: -1, kind: TNT });
          clearCell(state, i);
          queue.push(i);
        } else if (v === BLOCKED && k === CORE && state.wordOwner[i] !== p) {
          beds[state.wordOwner[i]] = 1;
        }
      });
    }
    ev.push({ type: 'boom', player: p, cell: at, hit: hit, chain: Object.keys(done).length, at: state.actions.length });
    Object.keys(beds).forEach(function (q) { hitBed(state, p, +q, ev, 'tnt'); });
  }
  // 推方块：新棋子单格边贴的墙（不含本回合刚买的那块）与 TNT 沿直线滑到撞上东西；
  // 墙出界或停虚空就掉下去；TNT 撞到/停在敌方棋子、敌床或墙旁就 3×3 爆炸，撞到己方则稳停可二段变向！
  function siegePush(state, p, idxs, ev) {
    var topo = state.topo, sg = state.siege, c = topo.cols, isNew = {}, pushes = [], moves = [];
    idxs.forEach(function (i) { isNew[i] = 1; });
    var seen = {};
    idxs.forEach(function (i) {
      topo.edges[i].forEach(function (b) {
        var k = state.wordKind[b];
        if (seen[b] || (k !== STONE && k !== TNT)) return;
        if (k === STONE && b === sg.freshWall) return;
        seen[b] = 1;
        var by = topo.edges[b].filter(function (e) { return isNew[e]; });
        if (by.length === 1) pushes.push({ cell: b, from: by[0] });
      });
    });
    var isHostile = function (idx) {
      if (idx < 0) return false;
      var v = state.board[idx], wk = state.wordKind[idx];
      if (v >= 0 && v !== p) return true;
      if (v === BLOCKED && wk === CORE && state.wordOwner[idx] !== p) return true;
      if (v === BLOCKED && wk === STONE) return true;
      return false;
    };
    pushes.forEach(function (q) {
      var b = q.cell, k = state.wordKind[b], owner = state.wordOwner[b];
      if (k !== STONE && k !== TNT) return;
      var dx = b % c - q.from % c, dy = Math.floor(b / c) - Math.floor(q.from / c);
      var x = b % c, y = Math.floor(b / c), fell = false, hitCell = -1;
      clearCell(state, b);
      for (;;) {
        var nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= c || ny >= topo.rows) { fell = true; break; }
        var ni = ny * c + nx;
        if (state.board[ni] !== EMPTY) { hitCell = ni; break; }
        x = nx; y = ny;
      }
      var to = y * c + x;
      if (!fell && k === STONE && !sg.island[to]) fell = true;
      var detonate = !fell && k === TNT && (isHostile(hitCell) || topo.edges[to].some(isHostile));
      var mv = { from: b, to: fell ? -1 : to, end: to, kind: k, fell: fell, moved: to !== b || fell || detonate, detonate: detonate, parked: !fell && k === TNT && !detonate };
      moves.push(mv);
      if (!fell) {
        state.board[to] = BLOCKED; state.wordKind[to] = k; state.wordOwner[to] = detonate ? p : (k === TNT ? -1 : owner);
      }
    });
    if (moves.length) ev.push({ type: 'push', player: p, moves: moves, at: state.actions.length });
    moves.forEach(function (mv) {
      if (mv.detonate && state.wordKind[mv.to] === TNT) explode(state, p, mv.to, ev);
    });
  }
  // 断桥坠落：任何未连到任意陆地（浮岛/石桥）或己方存活床边的连通棋子块，整块坠入虚空
  function siegeCollapse(state, p, ev) {
    var topo = state.topo, board = state.board, sg = state.siege, drops = [];
    state.players.forEach(function (pl, q) {
      var vis = new Uint8Array(topo.n), bedAdj = {};
      if (pl.coreAlive) pl.coreRing.forEach(function (r) { bedAdj[r] = 1; });
      for (var i = 0; i < topo.n; i++) {
        if (board[i] !== q || vis[i]) continue;
        var queue = [i], anchored = false, pids = {};
        vis[i] = 1;
        for (var h = 0; h < queue.length; h++) {
          var cur = queue[h];
          if (sg.island[cur] > 0 || bedAdj[cur]) anchored = true;
          if (sg.pieceAt[cur] >= 0) pids[sg.pieceAt[cur]] = 1;
          var e = topo.edges[cur], k;
          for (k = 0; k < e.length; k++) if (board[e[k]] === q && !vis[e[k]]) { vis[e[k]] = 1; queue.push(e[k]); }
          var cs = topo.corners[cur];
          for (k = 0; k < cs.length; k++) if (board[cs[k]] === q && !vis[cs[k]]) { vis[cs[k]] = 1; queue.push(cs[k]); }
        }
        if (!anchored) {
          Object.keys(pids).forEach(function (pid) {
            var rec = siegeRemovePiece(state, +pid);
            if (rec) drops.push({ owner: rec.owner, piece: rec.piece, cells: rec.cells.slice() });
          });
        }
      }
    });
    if (drops.length) ev.push({ type: 'collapse', player: p, drops: drops, at: state.actions.length });
  }

  // 轮到 p：床还在时棋子冷却回到手里
  function siegeTurnStart(state, p) {
    var sg = state.siege, pl = state.players[p], set = state.set;
    sg.turns[p]++;
    pl.pearl = false;
    if (!pl.coreAlive) return;
    pl.cooldown.forEach(function (cd, i) {
      if (cd > 0 && --pl.cooldown[i] === 0 && !pl.remaining[i]) {
        pl.remaining[i] = true;
        pl.remainingSquares += set.pieces[i].size;
      }
    });
  }
  // 每轮开始：终局全员碎床、发资源、钻石升级、中央 TNT 矿井刷新
  function siegeRoundStart(state) {
    var sg = state.siege, gains = [];
    if (!sg.suddenTriggered && sg.round >= sg.suddenDeath) {
      sg.suddenTriggered = true;
      var victims = [];
      state.players.forEach(function (pl, pi) {
        if (!pl.coreAlive || pl.done) return;
        victims.push(pi);
        pl.coreAlive = false;
        pl.bedShield = false;
        pl.cooldown.fill(0);
        pl.core.forEach(function (i) { if (state.wordKind[i] === CORE) clearCell(state, i); });
      });
      if (victims.length) state.events.push({ type: 'sudden', round: sg.round, victims: victims, at: state.actions.length });
    }
    state.players.forEach(function (pl, pi) {
      if (pl.done) return;
      var inc = pl.coreAlive ? 1 : 0, dias = 0;
      sg.gens.forEach(function (g) {
        if (genHolder(state, g) === pi) {
          inc += GEN_PAY[g.kind];
          if (g.kind === 'diamond') dias++;
        }
      });
      var add = Math.min(inc, RES_MAX - pl.res);
      if (add > 0) { pl.res += add; gains.push({ player: pi, n: add }); }
      if (pl.coreAlive && dias >= 2) pl.bedShield = true;
    });
    if (gains.length) state.events.push({ type: 'pay', round: sg.round, gains: gains, at: state.actions.length });
    var spawned = [];
    sg.spawners.forEach(function (sp) {
      if (state.board[sp.cell] === EMPTY) {
        sp.cd++;
        if (sp.cd >= TNT_SPAWN_CD) {
          state.board[sp.cell] = BLOCKED; state.wordKind[sp.cell] = TNT; state.wordOwner[sp.cell] = -1;
          sp.cd = 0;
          spawned.push(sp.cell);
        }
      } else {
        sp.cd = 0;
      }
    });
    if (spawned.length) state.events.push({ type: 'spawn', cells: spawned, at: state.actions.length });
  }

  // 落子之后：1.推方块与TNT爆炸 → 2.贴床攻床 → 3.贴边击碎敌方悬空桥/无床棋子 → 4.断桥连锁坠落
  function siegeAfterPlace(state, p, idxs, ev) {
    var sg = state.siege, topo = state.topo, own = {};
    idxs.forEach(function (i) { own[i] = true; });
    siegePush(state, p, idxs, ev);
    sg.freshWall = -1;
    state.players.forEach(function (q, qi) {
      if (qi === p || !q.coreAlive) return;
      if (q.coreRing.some(function (r) { return own[r]; })) hitBed(state, p, qi, ev, 'touch');
    });
    // 站稳法则：对手纯悬空在虚空中的棋子，或失床者的任意棋子，被新棋子边贴就整块击碎
    var shatterMap = {}, hits = [];
    idxs.forEach(function (ci) {
      topo.edges[ci].forEach(function (e) {
        var v = state.board[e];
        if (v < 0 || v === p) return;
        var ep = sg.pieceAt[e];
        if (ep < 0 || shatterMap[ep]) return;
        if (!isFragilePiece(state, ep)) return;
        shatterMap[ep] = 1;
        var why = state.players[v].coreAlive ? 'void' : 'bedless';
        var rec = siegeRemovePiece(state, ep);
        if (rec) hits.push({ owner: rec.owner, piece: rec.piece, cells: rec.cells.slice(), why: why });
      });
    });
    if (hits.length) ev.push({ type: 'shatter', player: p, hits: hits, at: state.actions.length });
    siegeCollapse(state, p, ev);
  }

  // 轮转：没床又无处可下就出局；有床无处可下就跳过；只剩一人或打满上限轮数结束
  function siegeSettle(state, moved) {
    var n = state.players.length, sg = state.siege;
    for (var guard = 0; guard < n * (SIEGE_ROUNDS + 4); guard++) {
      if (siegeFlags(state).filter(Boolean).length <= 1) break;
      if (moved) {
        var next = state.current;
        do { next = (next + 1) % n; } while (state.players[next].done && next !== state.current);
        if (next <= state.current) { sg.round++; if (sg.round > sg.rounds) break; siegeRoundStart(state); }
        state.current = next;
      }
      moved = true;
      var pl = state.players[state.current];
      if (pl.done) continue;
      siegeTurnStart(state, state.current);
      if (hasAnyMove(state, state.current)) return;
      if (pl.coreAlive) { state.events.push({ type: 'pass', player: state.current, at: state.actions.length }); continue; }
      pl.done = true;
      sg.out[state.current] = state.actions.length + 1;
      state.events.push({ type: 'out', player: state.current, at: state.actions.length });
    }
    state.players.forEach(function (pl) { pl.done = true; });
    state.over = true;
    state.events.push({ type: 'over', at: state.actions.length });
  }

  function siegeSnapshot(state) {
    var p = state.current, pl = state.players[p], sg = state.siege;
    return {
      board: state.board.slice(), kind: state.wordKind.slice(), owner: state.wordOwner.slice(),
      island: sg.island.slice(), freshWall: sg.freshWall,
      res: pl.res, pearl: pl.pearl, p: p
    };
  }
  function siegeRestore(state, s) {
    state.board.set(s.board); state.wordKind.set(s.kind); state.wordOwner.set(s.owner);
    state.siege.island.set(s.island); state.siege.freshWall = s.freshWall;
    var pl = state.players[s.p];
    pl.res = s.res; pl.pearl = s.pearl;
  }
  // 界面、电脑用：先假装用了物资，看看局面（fn 的返回值原样返回），再还原
  function withItem(state, item, fn) {
    if (item == null || !state.siege) return fn(state, null);
    var bad = itemCheck(state, state.current, item);
    if (bad) return fn(state, bad);
    var snap = siegeSnapshot(state), ev = useItem(state, state.current, item);
    try { return fn(state, null, ev); } finally { siegeRestore(state, snap); }
  }
  // 联机、记录里收到的物资字段：只留整数的 k 和 at
  function cleanItem(it) {
    if (!it || typeof it !== 'object' || !Number.isInteger(it.k) || it.k < 0 || it.k > 9) return null;
    var o = { k: it.k };
    if (Number.isInteger(it.at) && it.at >= 0 && it.at < 1e5) o.at = it.at;
    return o;
  }
  // 完整复制一局（电脑推演、界面预览用）
  function cloneState(s) {
    var c = {};
    for (var k in s) if (Object.prototype.hasOwnProperty.call(s, k)) c[k] = s[k];
    c.board = s.board.slice();
    if (s.wordKind) { c.wordKind = s.wordKind.slice(); c.wordOwner = s.wordOwner.slice(); }
    c.players = s.players.map(function (pl) {
      var q = {};
      for (var key in pl) if (Object.prototype.hasOwnProperty.call(pl, key)) q[key] = pl[key];
      q.remaining = pl.remaining.slice();
      if (pl.cooldown) q.cooldown = pl.cooldown.slice();
      return q;
    });
    c.actions = s.actions.slice();
    c.events = s.events.slice();
    if (s.siege) {
      c.siege = {};
      for (var sk in s.siege) c.siege[sk] = s.siege[sk];
      c.siege.island = s.siege.island.slice();
      c.siege.pieceAt = s.siege.pieceAt.slice();
      c.siege.pieces = s.siege.pieces.map(function (rec) {
        return { id: rec.id, owner: rec.owner, piece: rec.piece, cells: rec.cells, alive: rec.alive };
      });
      c.siege.spawners = s.siege.spawners.map(function (sp) { return { cell: sp.cell, cd: sp.cd }; });
      c.siege.kills = s.siege.kills.slice();
      c.siege.turns = s.siege.turns.slice();
      c.siege.out = s.siege.out.slice();
    }
    return c;
  }
  // 陆地（浮岛 + 石桥）上的格子数
  function islandCells(state, p) {
    var n = 0, isl = state.siege.island;
    for (var i = 0; i < state.board.length; i++) if (state.board[i] === p && isl[i] > 0) n++;
    return n;
  }
  function siegeScore(state, p) {
    return islandCells(state, p) + 10 * state.siege.kills[p] + (state.players[p].coreAlive ? 20 : 0);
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
      state.pieces = [];                                  // [{ owner（现在的主人）, player（原主）, piece, size, cells }]
      state.wordKind = new Int8Array(topo.n);             // 棋盘上的方块（机关或字）
      state.wordOwner = new Int8Array(topo.n).fill(-1);   // 颜色名词是谁的颜色
      state.points = state.players.map(function () { return 0; });   // 句子给的分（RICH）
      state.blockMode = MODES[mode].blocks || null;
      if (Number.isInteger(config.seed)) state.seed = config.seed;
      state.laws = [];
      state.bonus = [];
      state.returnTo = null;
      var blocks = state.blockMode === 'words' ? wordLayout(state, config)
        : state.blockMode !== 'gadgets' ? []
        : topo.kind === 'square' ? rotateLayout(Array.isArray(config.layout) ? config.layout : gadgetLayout(config.seed))
        : Array.isArray(config.layout) ? config.layout : gadgetCells(state, config.seed);
      blocks.forEach(function (w) {
        var i = w.i != null ? w.i : w.y * topo.cols + w.x;
        if (i < 0 || i >= topo.n || !topo.valid[i] || board[i] !== EMPTY) return;
        if (w.owner >= state.players.length) return;      // 少于满员：没人用的颜色不摆
        board[i] = BLOCKED; state.wordKind[i] = w.kind; state.wordOwner[i] = w.owner;
      });
      if (state.blockMode === 'words') { state.fixedKinds = [IS]; state.laws = infectLaws(state); applyLawFlags(state); }
    }
    if (MODES[mode].siege) {
      if (Number.isInteger(config.seed)) state.seed = config.seed;
      siegeSetup(state, config);
      siegeSettle(state, false);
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

  // TELE 能跳到的格子：离自己的棋子正好两步（中间那一格贴着自己的棋子）
  function teleMask(board, topo, p) {
    var n = topo.n, near = new Uint8Array(n), hop = new Uint8Array(n), i, k;
    for (i = 0; i < n; i++) {
      if (board[i] !== p) continue;
      var e = topo.edges[i];
      for (k = 0; k < e.length; k++) if (board[e[k]] !== p) near[e[k]] = 1;
    }
    for (i = 0; i < n; i++) {
      if (!near[i]) continue;
      var e2 = topo.edges[i];
      for (k = 0; k < e2.length; k++) if (!near[e2[k]] && board[e2[k]] !== p) hop[e2[k]] = 1;
    }
    return hop;
  }

  // 角点：玩家 p 下一块棋子必须覆盖其中之一
  function anchorMask(board, topo, p, player, forb) {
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
    // TELE（推字）：除了角接，还能隔一格跳着下——和自己的棋子之间隔着一个空格（或别的东西）的格子也算角点
    var hop = player.tele ? teleMask(board, topo, p) : player.pearl ? pearlMask(board, topo, p) : null;
    // 据点战：据点四周一圈永远是角点
    if (player.coreAlive && player.coreRing) player.coreRing.forEach(function (r) { if (!forb[r] && !mark[r]) { mark[r] = 1; list.push(r); } });
    for (i = 0; i < n; i++) {
      if (forb[i] || mark[i]) continue;
      if (hop && hop[i]) { mark[i] = 1; list.push(i); continue; }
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
    // 空岛床战：用末影珍珠的这一步不能碰别人的床
    if (player.pearl && state.siege) state.players.forEach(function (q, qi) { if (qi !== p && q.coreAlive) q.coreRing.forEach(function (r) { forb[r] = 1; }); });
    var anchors = anchorMask(board, topo, p, player, forb);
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
    if (player.placed === 0 || player.wiped) {
      var st = restartCells(board, topo, player);
      for (i = 0; i < idx.length; i++) if (st.indexOf(idx[i]) >= 0) return null;
      return 'start';
    }
    if (player.pearl && state.siege && idx.some(function (ci) { return pearlBlocked(state, p, ci); })) return 'pearl';
    if (player.tele || player.pearl) {
      var hop = player.tele ? teleMask(board, topo, p) : pearlMask(board, topo, p);
      for (i = 0; i < idx.length; i++) if (hop[idx[i]]) return null;
    }
    if (player.coreAlive && player.coreRing) {
      for (i = 0; i < idx.length; i++) if (player.coreRing.indexOf(idx[i]) >= 0) return null;
    }
    for (i = 0; i < idx.length; i++) {
      var c = topo.corners[idx[i]];
      for (k = 0; k < c.length; k++) if (board[c[k]] === p && cornerOpen(topo, board, idx[i], k)) return null;
    }
    return topo.cornerVia ? 'apex' : 'corner';
  }

  // 轮到下一位仍可行棋的玩家；无路可走者自动出局
  function settle(state) {
    var n = state.players.length;
    var limit = n + 1;
    for (var tries = 0; tries < limit; tries++) {
      var pl = state.players[state.current];
      if (!pl.done) {
        if (hasAnyMove(state, state.current)) return;
        pl.done = true;
        state.events.push({ type: 'blocked', player: state.current, at: state.actions.length });
      }
      if (state.players.every(function (q) { return q.done; })) break;
      state.current = (state.current + 1) % n;
    }
    state.over = true;
    state.events.push({ type: 'over', at: state.actions.length });
  }

  function advance(state) {
    if (state.siege) { siegeSettle(state, true); return; }
    var n = state.players.length;
    if (state.players.every(function (pl) { return pl.done; })) {
      state.over = true;
      state.events.push({ type: 'over', at: state.actions.length });
      return;
    }
    // 推字 MORE：马上多走一回合（之后轮回到原来的下一位）
    while (state.bonus && state.bonus.length) {
      var t = state.bonus.shift(), bp = state.players[t];
      if (!bp.done && hasAnyMove(state, t)) {
        if (state.returnTo == null) state.returnTo = (state.current + 1) % n;
        state.current = t;
        state.extra = true;
        state.events.push({ type: 'bonus', player: t, at: state.actions.length });
        return;
      }
    }
    state.extra = false;
    if (state.returnTo != null) {
      state.current = state.returnTo;
      state.returnTo = null;
    } else {
      state.current = (state.current + 1) % n;
    }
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
      if (state.siege) state.siege.out[p] = state.actions.length + 1;
      state.actions.push({ type: 'resign', player: p });
      state.events.push({ type: 'resign', player: p, at: state.actions.length });
      advance(state);
      return null;
    }
    // 据点战：先用物资（不合规则就整步作废、还原）
    var itemEv = null;
    if (action.item != null) {
      if (!state.siege) return 'item';
      var bad = itemCheck(state, p, action.item);
      if (bad) return bad;
      var snap = siegeSnapshot(state);
      itemEv = useItem(state, p, action.item);
      var why = checkPlacement(state, p, action.piece, action.orient, action.x, action.y, action.z);
      if (why) { siegeRestore(state, snap); return why; }
    }
    var reason = itemEv ? null : checkPlacement(state, p, action.piece, action.orient, action.x, action.y, action.z);
    if (reason) return reason;
    var cells = placementCells(state, action.piece, action.orient, action.x, action.y, action.z);
    for (var i = 0; i < cells.length; i++) state.board[cellIndex(state.topo, cells[i])] = p;
    player.remaining[action.piece] = false;
    player.remainingSquares -= state.set.pieces[action.piece].size;
    player.placed++;
    player.lastPiece = action.piece;
    var record = { type: 'place', player: p, piece: action.piece, orient: action.orient, x: action.x, y: action.y };
    if (state.topo.dims === 3) record.z = action.z;
    if (itemEv) record.item = action.item.at != null ? { k: action.item.k, at: action.item.at } : { k: action.item.k };
    state.actions.push(record);
    state.lastMove = { player: p, piece: action.piece, cells: cells };
    if (state.siege) {
      var sg = state.siege, sev = [], sIdxs = cells.map(function (c) { return cellIndex(state.topo, c); });
      var pid = sg.pieces.length;
      sg.pieces.push({ id: pid, owner: p, piece: action.piece, cells: sIdxs, alive: true });
      sIdxs.forEach(function (ci) { sg.pieceAt[ci] = pid; });
      if (itemEv) { itemEv.at = state.actions.length; sev.push(itemEv); }
      player.cooldown[action.piece] = player.coreAlive ? state.set.pieces[action.piece].size + CYCLE_BASE : 0;
      player.pearl = false;
      siegeAfterPlace(state, p, sIdxs, sev);
      sev.forEach(function (e) { state.events.push(e); });
      state.lastMove.siege = sev;
    }
    if (state.pieceAt) {
      var k = state.pieces.length, idxs = cells.map(function (c) { return cellIndex(state.topo, c); });
      state.pieces.push({ owner: p, player: p, piece: action.piece, size: idxs.length, cells: idxs });
      idxs.forEach(function (ci) { state.pieceAt[ci] = k; });
      var pushes = pushWords(state, idxs);
      if (pushes.length) {
        state.lastMove.pushes = pushes;
        state.events.push({ type: 'push', player: p, pushes: pushes, at: state.actions.length });
      }
      if (state.blockMode === 'words') updateLaws(state, p);
      var g = state.blockMode === 'gadgets' ? fireGadgets(state, p, pushes, k) : { changes: [], fired: [] };
      if (g.fired.length) {
        state.lastMove.fired = g.fired;
        state.events.push({ type: 'gadget', player: p, fired: g.fired, changes: g.changes, at: state.actions.length });
      }
      var changes = state.blockMode === 'words' ? weakSteal(state, k) : [];
      if (changes.length) {
        state.events.push({ type: 'infect', player: p, changes: changes, at: state.actions.length });
        updateLaws(state, p);     // 抢来的棋子可能正贴着 IS
      }
      if (g.changes.length || changes.length) state.lastMove.changes = g.changes.concat(changes);
      // 棋子全被炸光、染走的玩家：下一块从起点（或离起点最近的空格）重新开始
      state.players.forEach(function (pl, q) { pl.wiped = pl.placed > 0 && territory(state, q) === 0; });
      if (state.blockMode === 'words') {
        // RICH：每次落子 +2 分
        if (lawHas(state.laws, p, RICH)) {
          state.points[p] += RICH_POINTS;
          state.lastMove.rich = RICH_POINTS;
          state.events.push({ type: 'rich', player: p, points: RICH_POINTS, at: state.actions.length });
        }
        // MORE：每回合多下一块（多下的那一块之后不再续）
        if (!state.extra && lawHas(state.laws, p, MORE)) state.bonus.push(p);
        applyLawFlags(state);
      }
    }
    advance(state);
    return null;
  }

  // 字被推动后重新读句子，报告新成立 / 失效的句子
  function updateLaws(state, p) {
    var laws = infectLaws(state), key = function (l) { return l.target + ':' + l.kind; };
    var before = {}, after = {};
    state.laws.forEach(function (l) { before[key(l)] = l; });
    laws.forEach(function (l) { after[key(l)] = l; });
    var on = laws.filter(function (l) { return !before[key(l)]; }), off = state.laws.filter(function (l) { return !after[key(l)]; });
    state.laws = laws;
    if (on.length || off.length) {
      state.lastMove.laws = on;
      state.events.push({ type: 'law', player: p, on: on, off: off, at: state.actions.length });
    }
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
        stars: state.pieceAt ? starPoints(state, pl.index) : null,
        placedSquares: total - pl.remainingSquares,
        remainingSquares: pl.remainingSquares,
        piecesLeft: pl.remaining.filter(Boolean).length,
        allPlaced: pl.remainingSquares === 0,
        monoLast: pl.remainingSquares === 0 && !pl.noBonus && pl.lastPiece === Pieces.MONOMINO
      };
    });
    if (state.siege) {
      // 纯粹生存胜负：存活排最前，出局按存活先后排；同活则按床在 → 拆床数 → 陆地格数 → 总格数决胜
      var sg = state.siege;
      rows.forEach(function (r) {
        r.score = siegeScore(state, r.index);
        r.territory = islandCells(state, r.index);
        r.totalCells = territory(state, r.index);
        r.kills = sg.kills[r.index];
        r.bed = !!r.player.coreAlive;
        r.out = sg.out[r.index];
        r.alive = !r.out;
      });
      rows.sort(function (a, b) {
        return (b.alive - a.alive) ||
          (a.alive
            ? (b.bed - a.bed) || (b.kills - a.kills) || (b.territory - a.territory) || (b.totalCells - a.totalCells)
            : (b.out - a.out)) ||
          a.index - b.index;
      });
      rows.forEach(function (r, i) {
        var prev = rows[i - 1];
        var same = i > 0 && prev.alive === r.alive && (r.alive
          ? prev.bed === r.bed && prev.kills === r.kills && prev.territory === r.territory && prev.totalCells === r.totalCells
          : prev.out === r.out);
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
    _fireGadgets: fireGadgets,
    _siegePush: siegePush,
    infectLaws: infectLaws,
    previewSpread: previewSpread,
    _forbiddenMask: forbiddenMask,
    _anchorMask: anchorMask,
    WORD: { NOUN: NOUN, IS: IS, MORE: MORE, WEAK: WEAK, SAFE: SAFE, TELE: TELE, RICH: RICH, BOMB: BOMB, PAINT: PAINT, SHIELD: SHIELD, STAR: STAR, CORE: CORE, STONE: STONE, TNT: TNT, GEN: GEN, BED: CORE },
    ITEM: ITEM,
    SIEGE: { ROUNDS: SIEGE_ROUNDS, SUDDEN_2P: SUDDEN_2P, SUDDEN_4P: SUDDEN_4P, BRIDGE_LEN: BRIDGE_LEN, PEARL_RANGE: PEARL_RANGE, RES_START: RES_START, RES_MAX: RES_MAX, GEN_RANGE: GEN_RANGE, GEN_PAY: GEN_PAY, TNT_SPAWN_CD: TNT_SPAWN_CD, CYCLE_BASE: CYCLE_BASE, RESPAWN_CD: RESPAWN_CD, RESPAWN_FAST: RESPAWN_FAST },
    PRICE: PRICE,
    genHolder: genHolder,
    diamondCount: diamondCount,
    bridgeRay: bridgeRay,
    isFragilePiece: isFragilePiece,
    islandCells: islandCells,
    cloneState: cloneState,
    itemCheck: itemCheck,
    blastCells: blastCells,
    siegeScore: siegeScore,
    cleanItem: cleanItem,
    pearlMask: pearlMask,
    withItem: withItem,
    WORD_EFFECTS: WORD_EFFECTS,
    RICH_POINTS: RICH_POINTS,
    GADGETS: GADGETS,
    STAR_POINTS: STAR_POINTS,
    gadgetLayout: gadgetLayout,
    starOwner: starOwner,
    starPoints: starPoints,
    infectScore: infectScore,
    shielded: shielded,
    pushWords: pushWords,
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
