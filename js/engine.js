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
    // 推字：宝石阵的六边形棋盘和落子规则，加上侵占的包围吃子；棋盘上的字被棋子推着滑动，
    // 隔着钉住的 IS 相对的「颜色」和「效果字」连成句子。按棋盘上占的格子数排名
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
    // 侵占：标准棋盘和落子规则；放下的棋子把外圈过半被你包住的对手棋子变成你的。按棋盘上占的格子数排名
    infect: {
      name: '侵占',
      shape: 'square',
      size: 20,
      infect: true,
      blocks: 'gadgets',
      seats: [
        { color: 'blue', label: '蓝', start: [0, 0] },
        { color: 'yellow', label: '黄', start: [19, 0] },
        { color: 'red', label: '红', start: [19, 19] },
        { color: 'green', label: '绿', start: [0, 19] }
      ]
    }
  };

  /* ================= 棋盘上的方块（侵占的机关、推字的字） ================= */

  // 两个模式共用一套「推」：放下的棋子把贴着它的方块推开，方块沿直线滑到撞上棋子、方块或棋盘边为止。
  //   侵占（方格）：机关方块——炸弹、颜料、护盾、星星，被推动停下时直接生效，不用拼句子
  //   推字（宝石阵，六边形）：字——颜色名词、IS、效果字，隔着 IS 相对的两个字连成句子
  var NOUN = 1, IS = 2, MORE = 6, STRONG = 8, WEAK = 9, SAFE = 10, SINK = 11;
  var WORD_EFFECTS = [SAFE, WEAK, STRONG, SINK];     // 推字（宝石阵）不用 MORE：多下一块会放大先手优势（自对弈蓝方胜率 36% → 42%）
  // 侵占的机关：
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

  // 侵占的摆法：蓝方那一片（左上 10×10）里 [x, y, 机关]，其余三片绕中心转 90°，四个座位一模一样。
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
  // 所以座位之间公平。自对弈：一片只有一个 IS、两个效果字时每局只有约 1.5 次句子变化；加上棋子也算名字、
  // 第二个 IS 和更多效果字以后约 18 次。
  // 每局按种子随机；没有种子时用固定种子 1。开局不能有现成的句子，字不能挨着起点
  var EXTRA_EFFECTS = 4;     // 每片散放的效果字
  function wordLayout(state, config) {
    var topo = state.topo, n = state.players.length, rnd = seededRandom(Number.isInteger(config.seed) ? config.seed : 1);
    var C = topo.centroids, cx = topo.center[0], cy = topo.center[1];
    var starts = state.players.map(function (pl) { return pl.startIdx[0]; });
    if (starts.some(function (x) { return x == null; })) return [];
    // 座位 0 → 座位 i 的变换（作用在格子中心上），找回落在哪一格
    var nearest = function (x, y) {
      var best = -1, bd = 1e9;
      topo.cells.forEach(function (c) { var d = (C[c * 2] - x) * (C[c * 2] - x) + (C[c * 2 + 1] - y) * (C[c * 2 + 1] - y); if (d < bd) { bd = d; best = c; } });
      return bd < 1e-3 ? best : -1;
    };
    var transforms = [];
    if (n === 4) {
      transforms = [function (x, y) { return [x, y]; }, function (x, y) { return [2 * cx - x, y]; },
        function (x, y) { return [2 * cx - x, 2 * cy - y]; }, function (x, y) { return [x, 2 * cy - y]; }];
    } else {
      // 转圈的方向：选让座位 0 的起点转到座位 1 的那个方向
      var sign = 1;
      [1, -1].some(function (sg) {
        var a = sg * 2 * Math.PI / n, x = C[starts[0] * 2] - cx, y = C[starts[0] * 2 + 1] - cy;
        if (nearest(cx + x * Math.cos(a) - y * Math.sin(a), cy + x * Math.sin(a) + y * Math.cos(a)) === starts[1]) { sign = sg; return true; }
        return false;
      });
      for (var r = 0; r < n; r++) {
        (function (a) {
          transforms.push(function (x, y) { x -= cx; y -= cy; return [cx + x * Math.cos(a) - y * Math.sin(a), cy + x * Math.sin(a) + y * Math.cos(a)]; });
        })(sign * 2 * Math.PI * r / n);
      }
    }
    var mapCell = function (c, i) { var t = transforms[i](C[c * 2], C[c * 2 + 1]); return nearest(t[0], t[1]); };
    if (transforms.some(function (f, i) { return mapCell(starts[0], i) !== starts[i]; })) return [];
    var dist2 = function (a, b) { var dx = C[a * 2] - C[b * 2], dy = C[a * 2 + 1] - C[b * 2 + 1]; return dx * dx + dy * dy; };
    var sector = topo.cells.filter(function (c) {
      var d0 = dist2(c, starts[0]);
      return starts.every(function (s, i) { return i === 0 || d0 < dist2(c, s) - 1e-6; });
    });
    var center = nearest(cx, cy);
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

  /* ================= 侵占：包围 ================= */

  // 规则只有一条：你放下一块棋子后，它边贴边碰到的每块对手棋子——要是那块棋子的外圈（边相邻的棋盘格）
  // 一半以上是你的颜色，它就变成你的。最后按棋盘上的格子数排名。
  //
  // 这是自对弈比较了七种写法之后留下的（见 README）：比大小、同归于尽、传导、句子、奖杯都去掉了。
  // 外圈过半天然照顾大小（单格外圈 4 格，围住 3 格就归你；直五外圈 12 格，要占 7 格），不用比数字；
  // 只有刚落子的人能吃子，所以不会自己钻进去被吃。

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
  // 棋子的外圈：边相邻、在棋子外面的棋盘格（字占着的格子不算，和棋盘边一样）
  function rimOf(state, k) {
    var topo = state.topo, pc = state.pieces[k], own = {}, seen = {}, out = [];
    pc.cells.forEach(function (c) { own[c] = true; });
    pc.cells.forEach(function (c) {
      topo.edges[c].forEach(function (e) { if (!own[e] && !seen[e] && state.board[e] !== BLOCKED) { seen[e] = true; out.push(e); } });
    });
    return out;
  }
  function recolor(state, k, owner) {
    var pc = state.pieces[k];
    pc.owner = owner;
    for (var i = 0; i < pc.cells.length; i++) state.board[pc.cells[i]] = owner;
  }
  // 第 k 块棋子的外圈里，玩家 p 占了几格、外圈一共几格
  function rimShare(state, k, p) {
    var rim = rimOf(state, k), n = 0;
    for (var i = 0; i < rim.length; i++) if (state.board[rim[i]] === p) n++;
    return { mine: n, total: rim.length };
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

  // 侵占：贴着护盾的棋子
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
  // 侵占模式的得分：棋盘上属于自己的格子 + 星星
  function infectScore(state, p) { return territory(state, p) + starPoints(state, p); }

  // 侵占的炸弹和颜料：这一步被推动、停下来的那一格贴着别人的棋子就生效。返回 { changes, fired }：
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


  // 刚放下的格子把贴着的方块推开：只从一面被推的方块才动（被两面夹住的不动），
  // 沿直线滑到底，碰到棋子、方块或棋盘边才停（推字模式里的 IS 钉在棋盘上，推不动）。
  // 连在一起的方块整块一起动。返回 [{ from, to, kind, owner, unit }]（按发生顺序）
  function wordUnit(state, w) {
    var l = state.wordLink ? state.wordLink[w] : -1;
    return l >= 0 ? (w < l ? [w, l] : [l, w]) : [w];
  }
  function pushWords(state, idxs) {
    var topo = state.topo, kind = state.wordKind, board = state.board, fixed = state.fixedKinds || [];
    var own = {}, dirOf = {}, order = [], moved = {}, out = [], i, unitN = 0;
    for (i = 0; i < idxs.length; i++) own[idxs[i]] = true;
    for (i = 0; i < idxs.length; i++) {
      var ac = topo.across[idxs[i]];
      for (var k = 0; k < ac.length; k++) {
        var w = ac[k];
        if (w < 0 || !kind[w] || own[w] || fixed.indexOf(kind[w]) >= 0) continue;
        var u = wordUnit(state, w)[0];
        if (dirOf[u] === undefined) { dirOf[u] = k; order.push(u); } else if (dirOf[u] !== k) dirOf[u] = -1;
      }
    }
    order.sort(function (a, b) { return a - b; });
    order.forEach(function (u0) {
      var dd = dirOf[u0];
      if (dd < 0 || moved[u0]) return;
      var unit = wordUnit(state, u0), pos = unit.slice();
      // 整块往前一格一格走，前方都是空格（或者是自己这一块）才能走
      for (;;) {
        var next = pos.map(function (c) { return stepFrom(topo, c, dd); });
        if (next.some(function (c, j) { return c < 0 || (board[c] !== EMPTY && pos.indexOf(c) < 0); })) break;
        pos = next;
      }
      if (pos[0] === unit[0]) return;
      unit.forEach(function (c, j) { out.push({ from: c, to: pos[j], kind: kind[c], owner: state.wordOwner[c], unit: unitN }); });
      unitN++;
      moveUnit(state, unit, pos);
      moved[wordUnit(state, pos[0])[0]] = true;
    });
    return out;
  }
  function moveUnit(state, from, to) {
    var kinds = [], owners = [], links = [], i, j;
    for (i = 0; i < from.length; i++) {
      kinds.push(state.wordKind[from[i]]); owners.push(state.wordOwner[from[i]]);
      var l = state.wordLink ? state.wordLink[from[i]] : -1;
      links.push(l < 0 ? -1 : from.indexOf(l));
    }
    for (i = 0; i < from.length; i++) {
      state.wordKind[from[i]] = 0; state.wordOwner[from[i]] = -1; state.board[from[i]] = EMPTY;
      if (state.wordLink) state.wordLink[from[i]] = -1;
    }
    for (i = 0; i < to.length; i++) {
      state.wordKind[to[i]] = kinds[i]; state.wordOwner[to[i]] = owners[i]; state.board[to[i]] = BLOCKED;
      if (state.wordLink) state.wordLink[to[i]] = links[i] < 0 ? -1 : to[links[i]];
    }
  }
  function undoPushes(state, pushes) {
    var i = pushes.length - 1;
    while (i >= 0) {
      var u = pushes[i].unit, from = [], to = [];
      while (i >= 0 && pushes[i].unit === u) { from.unshift(pushes[i].to); to.unshift(pushes[i].from); i--; }
      moveUnit(state, from, to);
    }
  }

  // 第 k 块棋子刚放下：结算它碰到的对手棋子，返回 [{ piece, from, to, by }]
  // 外圈过半才吃；吃子的一方 STRONG 或被吃的一方 WEAK 时一半就够，SAFE 时吃不掉
  // SINK：被吃的棋子和刚放下的那块一起沉没，记作 { piece, from, to: -1, sink: true }
  function spread(state, k) {
    var changes = [], sinks = [], p = state.pieces[k].owner, laws = state.laws || [];
    touchingPieces(state, k).forEach(function (q) {
      var Q = state.pieces[q];
      if (Q.owner === p || Q.owner < 0 || lawHas(laws, Q.owner, SAFE) || shielded(state, q)) return;
      var r = rimShare(state, q, p), easy = lawHas(laws, Q.owner, WEAK) || lawHas(laws, p, STRONG);
      if (easy ? r.mine * 2 >= r.total : r.mine * 2 > r.total) {
        if (lawHas(laws, Q.owner, SINK)) { sinks.push(q); return; }
        changes.push({ piece: q, from: Q.owner, to: p, by: k });
        recolor(state, q, p);
      }
    });
    if (sinks.length) {
      sinks.forEach(function (q) { changes.push({ piece: q, from: state.pieces[q].owner, to: -1, by: k, sink: true }); sinkPiece(state, q); });
      changes.push({ piece: k, from: p, to: -1, by: k, sink: true });
      sinkPiece(state, k);
    }
    return changes;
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

  // 试放一块棋子会吃掉哪些棋子（局面不变）：返回 [{ piece, from, to, size }]
  // inspect(state)：还原之前看一眼落子后的局面（电脑用来数句子）
  function previewSpread(state, p, cells, inspect) {
    var k = state.pieces.length, i, laws0 = state.laws;
    state.pieces.push({ owner: p, player: p, piece: -1, size: cells.length, cells: cells });
    for (i = 0; i < cells.length; i++) { state.board[cells[i]] = p; state.pieceAt[cells[i]] = k; }
    var pushes = state.wordKind ? pushWords(state, cells) : [];
    if (state.blockMode === 'words') state.laws = infectLaws(state);
    var g = state.blockMode === 'gadgets' ? fireGadgets(state, p, pushes, k) : { changes: [], fired: [] };
    var changes = spread(state, k);
    if (inspect) inspect(state, pushes, g.fired);
    for (i = changes.length - 1; i >= 0; i--) {
      if (changes[i].sink) unsinkPiece(state, changes[i].piece, changes[i].from);
      else recolor(state, changes[i].piece, changes[i].from);
    }
    undoGadgets(state, g);
    if (pushes.length) undoPushes(state, pushes);
    state.laws = laws0;
    var all = g.changes.concat(changes);
    var out = all.map(function (c) { return { piece: c.piece, from: c.from, to: c.to, size: state.pieces[c.piece].size, sink: !!c.sink, cause: c.cause }; });
    out.fired = g.fired;
    for (i = 0; i < cells.length; i++) { state.board[cells[i]] = EMPTY; state.pieceAt[cells[i]] = -1; }
    state.pieces.pop();
    return out;
  }

  // 侵占模式的得分：棋盘上属于自己的格子数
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
    var key = m.shape + ':' + size + (m.shape === 'cube' || m.shape === 'prism' ? ':' + h : '');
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
  // opts.seed：侵占模式每局随机摆字的种子（不给就用固定的经典摆法）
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
        p.starts = seat.start ? [seat.start.slice()]
          : topo.orderStarts ? [topo.orderStarts[order % topo.orderStarts.length].slice()]
          : topo.seatStarts ? [topo.seatStarts[e.seat].slice()]
          : topo.starts.map(function (s) { return s.slice(); });
        return p;
      })
    };
    if (height) cfg.height = height;
    if (m.infect && opts && Number.isInteger(opts.seed) && opts.seed > 0) cfg.seed = opts.seed;
    return cfg;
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
      state.wordLink = new Int16Array(topo.n).fill(-1);   // 连在一起的方块互相指着对方（现在没用到）
      state.blockMode = MODES[mode].blocks || null;
      if (Number.isInteger(config.seed)) state.seed = config.seed;
      state.laws = [];
      state.bonus = [];
      state.returnTo = null;
      var blocks = state.blockMode === 'gadgets' ? rotateLayout(Array.isArray(config.layout) ? config.layout : gadgetLayout(config.seed))
        : state.blockMode === 'words' ? wordLayout(state, config) : [];
      blocks.forEach(function (w) {
        var i = w.i != null ? w.i : w.y * topo.cols + w.x;
        if (i < 0 || i >= topo.n || !topo.valid[i] || board[i] !== EMPTY) return;
        if (w.owner >= state.players.length) return;      // 少于满员：没人用的颜色不摆
        board[i] = BLOCKED; state.wordKind[i] = w.kind; state.wordOwner[i] = w.owner;
      });
      if (state.blockMode === 'words') { state.fixedKinds = [IS]; state.laws = infectLaws(state); }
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

  // 角点：玩家 p 下一块棋子必须覆盖其中之一
  function anchorMask(board, topo, p, player, forb) {
    var n = topo.n;
    var mark = new Uint8Array(n);
    var list = [];
    var i;
    if (player.placed === 0) {
      for (i = 0; i < player.startIdx.length; i++) {
        var s = player.startIdx[i];
        if (board[s] === EMPTY && !mark[s]) {
          mark[s] = 1;
          list.push(s);
        }
      }
      return { mark: mark, list: list };
    }
    for (i = 0; i < n; i++) {
      if (forb[i]) continue;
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
    if (player.placed === 0) {
      for (i = 0; i < idx.length; i++) if (player.startIdx.indexOf(idx[i]) >= 0) return null;
      return 'start';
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
    var n = state.players.length;
    if (state.players.every(function (pl) { return pl.done; })) {
      state.over = true;
      state.events.push({ type: 'over', at: state.actions.length });
      return;
    }
    // 侵占 MORE：马上多走一回合（之后轮回到原来的下一位）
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
      state.actions.push({ type: 'resign', player: p });
      state.events.push({ type: 'resign', player: p, at: state.actions.length });
      advance(state);
      return null;
    }
    var reason = checkPlacement(state, p, action.piece, action.orient, action.x, action.y, action.z);
    if (reason) return reason;
    var cells = placementCells(state, action.piece, action.orient, action.x, action.y, action.z);
    for (var i = 0; i < cells.length; i++) state.board[cellIndex(state.topo, cells[i])] = p;
    player.remaining[action.piece] = false;
    player.remainingSquares -= state.set.pieces[action.piece].size;
    player.placed++;
    player.lastPiece = action.piece;
    var record = { type: 'place', player: p, piece: action.piece, orient: action.orient, x: action.x, y: action.y };
    if (state.topo.dims === 3) record.z = action.z;
    state.actions.push(record);
    state.lastMove = { player: p, piece: action.piece, cells: cells };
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
      var changes = spread(state, k);
      if (changes.length) state.events.push({ type: 'infect', player: p, changes: changes, at: state.actions.length });
      if (changes.length && state.blockMode === 'words') updateLaws(state, p);     // 吃子换了贴着 IS 的棋子的颜色
      if (g.changes.length || changes.length) state.lastMove.changes = g.changes.concat(changes);
      // MORE：每回合多下一块（多下的那一块之后不再续）
      if (!state.extra && lawHas(state.laws, p, MORE)) state.bonus.push(p);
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
    _spread: spread,
    _fireGadgets: fireGadgets,
    rimShare: rimShare,
    infectLaws: infectLaws,
    previewSpread: previewSpread,
    _forbiddenMask: forbiddenMask,
    _anchorMask: anchorMask,
    WORD: { NOUN: NOUN, IS: IS, MORE: MORE, STRONG: STRONG, WEAK: WEAK, SAFE: SAFE, SINK: SINK, BOMB: BOMB, PAINT: PAINT, SHIELD: SHIELD, STAR: STAR },
    WORD_EFFECTS: WORD_EFFECTS,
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
