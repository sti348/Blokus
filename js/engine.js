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
    // 侵占：标准棋盘和落子规则；放下的棋子把外圈过半被你包住的对手棋子变成你的。按棋盘上占的格子数排名
    infect: {
      name: '侵占',
      shape: 'square',
      size: 20,
      infect: true,
      seats: [
        { color: 'blue', label: '蓝', start: [0, 0] },
        { color: 'yellow', label: '黄', start: [19, 0] },
        { color: 'red', label: '红', start: [19, 19] },
        { color: 'green', label: '绿', start: [0, 19] }
      ]
    },
    // 成句：标准棋盘，每块棋子都印着一个字；字借棋盘上中立的 IS 连成「颜色 IS 效果」就生效一次。
    // 没有靠句子直接获胜的字，胜负仍按剩下的格子数
    words: {
      name: '成句',
      shape: 'square',
      size: 20,
      words: true,
      seats: [
        { color: 'blue', label: '蓝', start: [0, 0] },
        { color: 'yellow', label: '黄', start: [19, 0] },
        { color: 'red', label: '红', start: [19, 19] },
        { color: 'green', label: '绿', start: [0, 19] }
      ]
    }
  };

  /* ================= 成句：印着字的棋子 ================= */

  // 字：颜色（名词）、IS、NOT，以及效果 STOP / MORE / FREE（没有 WIN：句子只改变节奏，胜负仍按格子数）。
  // 玩家手里没有 IS（自己的 IS 不能边贴自己的颜色，只会送给对手）：IS 只有棋盘上那 8 个中立的
  var NOUN = 1, IS = 2, NOT = 4, STOP = 5, MORE = 6, FREE = 7, STRONG = 8, WEAK = 9, SAFE = 10, TELE = 11;
  var EFFECTS = [STOP, MORE, FREE];
  // 每块棋子每一格印的字，和 js/pieces.js 里 cells 的顺序对应：
  //   N 自己的颜色  I IS  S STOP  M MORE  F FREE  T NOT  . 不印字
  // 有的棋子每格都有字，有的只有一两格。同一块棋子里不能自带一句完整的话（见 checkLayout）。
  // 「颜色 IS」连在一起的棋子：把 IS 那头对准场上任何人的效果字，一步就给自己成句；
  // 「IS STOP」连在一起的棋子：把 IS 那头对准对手的颜色，一步就让他停一回合
  var WORD_LETTERS = { N: NOUN, I: IS, S: STOP, M: MORE, F: FREE, T: NOT, '.': 0 };
  // 自对弈调出来的排布：效果字用过就失效，所以每种效果字的个数大致就是它一局能触发的次数
  // （MORE 两个：多了会人人连走、先手占便宜；FREE 四个；STOP 十个，三块「IS STOP」组合；NOT 五个）
  var WORD_LAYOUT = {
    I1: 'N', I2: 'NI', I3: 'STF', V3: '.N.', I4: 'IS..', L4: '.S..', T4: '.F..', S4: 'N..I', O4: 'M...',
    F5: 'FSTTS', I5: 'T...T', L5: 'IS...', N5: 'IS...', P5: '....N', T5: '....F', U5: 'NN...', V5: 'S...S',
    W5: '..N..', X5: 'M....', Y5: '.I..N', Z5: '..S..'
  };
  var WORD_ARRAYS = {};
  Object.keys(WORD_LAYOUT).forEach(function (id) { WORD_ARRAYS[id] = WORD_LAYOUT[id].split('').map(function (ch) { return WORD_LETTERS[ch]; }); });
  var WORD_SET = Pieces.wordSet(WORD_ARRAYS);

  // 侵占（推字）：棋盘上开局摆着中立的字，放下的棋子把贴着它的字推开一格。
  // 字沿上下左右连成「颜色 IS 效果」就成立，推散就失效：
  //   SAFE 这个颜色的棋子不会被吃；WEAK 外圈被包一半就会被吃；MORE 每回合下两块；TELE 不用角接
  var INFECT_EFFECTS = [SAFE, WEAK, MORE, TELE];
  // 蓝色（左上）那一片的字，[x, y, 字]；其余三片绕中心转 90° 得到（名词换成那个座位的颜色）
  // 蓝色（左上）那一片：[x, y, 字]；旗写成 [x, y, NOUN, dx, dy]（名词在 (x, y)，IS 在旁边 (x+dx, y+dy)）。
  // 自对弈比较了十几种摆法（见 README）：
  //   SAFE 在自己旗口那一行，开局几步就能推进去；WEAK 在下一家旗口那一列，可以推给他；
  //   MORE 和 TELE 挨在中央附近，要先把旗推过去，两个只能挑一个
  var PUSH_LAYOUTS = {
    classic: [[4, 5, NOUN, 1, 0], [8, 5, SAFE], [5, 9, WEAK], [8, 8, MORE], [7, 7, TELE]]
  };
  var PUSH_LAYOUT = 'classic';
  function pushLayout(name) {
    var L = Array.isArray(name) ? name : PUSH_LAYOUTS[name || PUSH_LAYOUT] || PUSH_LAYOUTS[PUSH_LAYOUT], out = [];
    for (var r = 0; r < 4; r++) {
      L.forEach(function (w) {
        var rot = function (x, y) { for (var t = 0; t < r; t++) { var nx = 19 - y; y = x; x = nx; } return [x, y]; };
        var a = rot(w[0], w[1]);
        if (w.length > 3) {
          // 旗：名词在 (x, y)，IS 在 (x+dx, y+dy)，两格连在一起
          var b = rot(w[0] + w[3], w[1] + w[4]);
          out.push({ x: a[0], y: a[1], kind: NOUN, owner: r, link: [b[0] - a[0], b[1] - a[1]] });
          out.push({ x: b[0], y: b[1], kind: IS, owner: -1, ownerOf: r });
        } else out.push({ x: a[0], y: a[1], kind: w[2], owner: w[2] === NOUN ? r : -1 });
      });
    }
    return out;
  }
  var WORD_TILE = {};       // 旧版字块（已去掉），保留空表给界面判断

  // 每块棋子印了哪些字（按棋子下标）
  var PIECE_WORDS = WORD_SET.pieces.map(function (pc) { return (WORD_ARRAYS[pc.id] || []).filter(Boolean); });
  // 同一块棋子里不能自带「颜色 IS 效果 / NOT」，否则一放下就自己成句
  (function checkLayout() {
    WORD_SET.pieces.forEach(function (pc) {
      pc.orients.forEach(function (o) {
        var at = {};
        o.cells.forEach(function (c, k) { at[c[0] + ',' + c[1]] = o.words[k]; });
        o.cells.forEach(function (c, k) {
          if (o.words[k] !== NOUN) return;
          [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(function (d) {
            var b = at[(c[0] + d[0]) + ',' + (c[1] + d[1])], e = at[(c[0] + 2 * d[0]) + ',' + (c[1] + 2 * d[1])];
            if (b === IS && (EFFECTS.indexOf(e) >= 0 || e === NOT)) throw new Error('piece ' + pc.id + ' carries a whole sentence');
          });
        });
      });
    });
  })();
  // 玩家 t 现在是否对效果 prop 免疫（immune 里存护盾到第几步为止）
  function isImmune(state, t, prop) {
    var pl = state.players[t], v = pl && pl.immune && pl.immune[prop];
    return v === true || (typeof v === 'number' && state.actions.length < v);
  }
  // STOP：跳过下一个回合，回来后下一块不用角接（试玩：只跳过不补偿时，被 STOP 的人胜率从 25% 掉到 7%，
  // 而放 STOP 几乎没有代价；补上 FREE 后回到两到三成，被围住的人也能跳出去）
  var STOP_TURNS = 1;
  // 效果字（STOP / MORE / FREE / NOT）成过一次句就用掉了；颜色和 IS 可以反复用
  // （试玩：不用掉时，场上一个 MORE 四面八方人人都能接，一局多走九回合）
  var SPEND = true;
  // 护盾「颜色 IS NOT」只管两轮（试玩：整局有效时人人在家门口先上护盾，STOP 再也打不进去）
  var SHIELD_ROUNDS = 2;
  // 开局摆好、不属于任何人的 IS（绕中心转 90° 对称，每个座位面对的局面相同）：
  // 中央 4 个是打架的地方；每人家门口 1 个，对手很晚才够得着，可以慢慢凑给自己的加成句
  // （试玩：IS 都在中间时，自己要走两步才成句，三个对手一步就能堵上，加成句一次都没凑成过）
  var NEUTRAL_IS = [[7, 9], [10, 7], [12, 10], [9, 12], [5, 5], [14, 5], [14, 14], [5, 14]];

  // 这块棋子印的字（不是成句模式返回空数组）
  function pieceWords(state, pieceIndex) {
    return state.wordKind ? PIECE_WORDS[pieceIndex] || [] : [];
  }

  // 落子后印字的格子：[{ cell, word }]
  function wordCellsOf(state, pieceIndex, orient, x, y) {
    if (!state.wordKind) return [];
    var o = state.set.pieces[pieceIndex].orients[orient], out = [];
    if (!o.words) return out;
    for (var k = 0; k < o.words.length; k++) {
      if (o.words[k]) out.push({ cell: (y + o.flat[k * 2 + 1]) * state.topo.cols + x + o.flat[k * 2], word: o.words[k] });
    }
    return out;
  }

  // 把一步棋上的字写到试算用（或真实）的字表里，返回经过这些新字的句子（同一句只算一次）
  function sentencesOfMove(state, words, p) {
    words.forEach(function (w) { state.wordKind[w.cell] = w.word; state.wordOwner[w.cell] = p; });
    // 同一句只算一次；同一个效果字一步里也只能用一次
    var seen = {}, out = [];
    words.forEach(function (w) {
      sentencesWith(state, w.cell).forEach(function (s) {
        var key = s.cells.join(','), eff = 'e' + s.cells[2];
        if (!seen[key] && !(SPEND && seen[eff])) { seen[key] = seen[eff] = true; out.push(s); }
      });
    });
    return out;
  }

  // 读句子的四个方向：四个座位在棋盘四角，只按从左往右、从上往下读会偏向某些座位，所以四个方向都算
  var READ_DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];

  /**
   * 经过 cell 的句子：「名词 IS 效果」或「名词 IS NOT」（对 STOP 免疫），沿上下左右任一方向连续排列。
   * 返回 [{ target（名词那个颜色的玩家）, prop, not, cells }]；kind / owner 可以传入试算用的数组
   */
  function sentencesWith(state, cell, kind, owner) {
    kind = kind || state.wordKind;
    owner = owner || state.wordOwner;
    var cols = state.topo.cols, rows = state.topo.rows, out = [];
    var x0 = cell % cols, y0 = (cell - x0) / cols;
    READ_DIRS.forEach(function (d) {
      for (var back = 0; back < 3; back++) {
        var sx = x0 - d[0] * back, sy = y0 - d[1] * back;
        if (sx < 0 || sy < 0 || sx >= cols || sy >= rows) break;
        var at = function (k) {
          var x = sx + d[0] * k, y = sy + d[1] * k;
          return x >= 0 && y >= 0 && x < cols && y < rows ? y * cols + x : -1;
        };
        var a = at(0), b = at(1), c = at(2), e = at(3);
        if (back > 2 || a < 0 || b < 0 || c < 0 || kind[a] !== NOUN || kind[b] !== IS) continue;
        if (state.wordSpent && state.wordSpent[c]) continue;
        if (EFFECTS.indexOf(kind[c]) >= 0) out.push({ target: owner[a], prop: kind[c], not: false, cells: [a, b, c] });
        // 「颜色 IS NOT」：护盾，本局不再被 STOP（也把自己句子的空位占住）
        else if (kind[c] === NOT) out.push({ target: owner[a], prop: STOP, not: true, cells: [a, b, c] });
      }
    });
    return out;
  }

  /**
   * 句子成立的那一刻生效一次（字不会移动，所以经过新放的字的句子一定是新句子）。
   * 先处理 NOT（护盾），再处理效果。STOP：跳过下一个回合、回来后下一块不用角接；
   * MORE：马上多走一回合；FREE：下一块棋子不用角接（已经被卡住的玩家因此重新获得机会）
   */
  function fireSentences(state, by, list) {
    list.sort(function (a, b) { return (b.not ? 1 : 0) - (a.not ? 1 : 0); });
    list.forEach(function (s) {
      var pl = state.players[s.target];
      if (SPEND && state.wordSpent && s.cells.length === 3) state.wordSpent[s.cells[2]] = 1;
      var ev = { type: 'rule', player: by, target: s.target, prop: s.prop, not: s.not, cells: s.cells, at: state.actions.length };
      if (!pl) return;
      if (s.not) {
        pl.immune[s.prop] = state.actions.length + SHIELD_ROUNDS * state.players.length;
        if (s.prop === STOP) pl.skip = 0;
        if (s.prop === FREE) pl.free = 0;
      } else if (isImmune(state, s.target, s.prop) || pl.resigned) {
        ev.shielded = true;
        } else if (s.prop === STOP) {
        pl.skip += STOP_TURNS;
        pl.free = 1;
      } else if (s.prop === MORE) {
        if (!pl.done) state.bonus.push(s.target);
      } else if (s.prop === FREE) {
        pl.free = 1;
        pl.done = false;
      }
      state.events.push(ev);
    });
  }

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

  // 棋盘上成立的句子：「颜色 IS 效果」沿上下左右任一方向连着 → [{ target, kind, cells: [名词, IS, 效果] }]
  function infectLaws(state) {
    var out = [], kind = state.wordKind, topo = state.topo, cols = topo.cols, rows = topo.rows;
    if (!kind) return out;
    for (var a = 0; a < kind.length; a++) {
      if (kind[a] !== NOUN) continue;
      var x = a % cols, y = (a - x) / cols;
      for (var d = 0; d < 4; d++) {
        var dx = READ_DIRS[d][0], dy = READ_DIRS[d][1], x2 = x + 2 * dx, y2 = y + 2 * dy;
        if (x2 < 0 || y2 < 0 || x2 >= cols || y2 >= rows) continue;
        var b = a + dy * cols + dx, c = a + 2 * (dy * cols + dx);
        if (kind[b] === IS && INFECT_EFFECTS.indexOf(kind[c]) >= 0) out.push({ target: state.wordOwner[a], kind: kind[c], cells: [a, b, c] });
      }
    }
    return out;
  }
  function lawHas(laws, p, kind) {
    for (var i = 0; i < laws.length; i++) if (laws[i].target === p && laws[i].kind === kind) return true;
    return false;
  }

  // 刚放下的格子把贴着的字推开：只从一面被推的字才动（被两面夹住的不动），
  // 沿直线滑到底，碰到棋子、字或棋盘边才停。
  // 连在一起的字（旗：「颜色 IS」）整块一起动。返回 [{ from, to, kind, owner, unit }]（按发生顺序）
  function wordUnit(state, w) {
    var l = state.wordLink ? state.wordLink[w] : -1;
    return l >= 0 ? (w < l ? [w, l] : [l, w]) : [w];
  }
  function pushWords(state, idxs) {
    var topo = state.topo, cols = topo.cols, rows = topo.rows, kind = state.wordKind, board = state.board;
    var own = {}, dirOf = {}, order = [], moved = {}, out = [], i, d, unitN = 0;
    for (i = 0; i < idxs.length; i++) own[idxs[i]] = true;
    for (i = 0; i < idxs.length; i++) {
      var cx = idxs[i] % cols, cy = (idxs[i] - cx) / cols;
      for (d = 0; d < 4; d++) {
        var dx = READ_DIRS[d][0], dy = READ_DIRS[d][1], wx = cx + dx, wy = cy + dy;
        if (wx < 0 || wy < 0 || wx >= cols || wy >= rows) continue;
        var w = wy * cols + wx;
        if (!kind[w] || own[w]) continue;
        var u = wordUnit(state, w)[0];
        if (dirOf[u] === undefined) { dirOf[u] = d; order.push(u); } else if (dirOf[u] !== d) dirOf[u] = -1;
      }
    }
    order.sort(function (a, b) { return a - b; });
    order.forEach(function (u0) {
      var dd = dirOf[u0];
      if (dd < 0 || moved[u0]) return;
      var unit = wordUnit(state, u0), dx = READ_DIRS[dd][0], dy = READ_DIRS[dd][1], step = dy * cols + dx, n = 0;
      var inUnit = {};
      unit.forEach(function (c) { inUnit[c] = true; });
      // 整块往前走 n+1 格行不行
      var can = function (k) {
        for (var j = 0; j < unit.length; j++) {
          var x = unit[j] % cols + dx * k, y = (unit[j] - unit[j] % cols) / cols + dy * k;
          if (x < 0 || y < 0 || x >= cols || y >= rows) return false;
          var c = y * cols + x;
          if (board[c] !== EMPTY && !inUnit[c]) return false;
        }
        return true;
      };
      while (can(n + 1)) n++;
      if (!n) return;
      var to = unit.map(function (c) { return c + step * n; });
      unit.forEach(function (c, j) { out.push({ from: c, to: to[j], kind: kind[c], owner: state.wordOwner[c], unit: unitN }); });
      unitN++;
      moveUnit(state, unit, to);
      moved[wordUnit(state, to[0])[0]] = true;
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
  // 句子决定的、每个玩家此刻的状态：TELE 不用角接
  function applyLawFlags(state) {
    state.players.forEach(function (pl, q) { pl.free = lawHas(state.laws, q, TELE) ? 1 : 0; });
  }

  // 第 k 块棋子刚放下：结算它碰到的对手棋子，返回 [{ piece, from, to, by }]
  // 外圈过半才吃；被吃的一方 WEAK 时一半就够，SAFE 时吃不掉
  function spread(state, k) {
    var changes = [], p = state.pieces[k].owner, laws = state.laws || [];
    touchingPieces(state, k).forEach(function (q) {
      var Q = state.pieces[q];
      if (Q.owner === p || lawHas(laws, Q.owner, SAFE)) return;
      var r = rimShare(state, q, p), easy = lawHas(laws, Q.owner, WEAK);
      if (easy ? r.mine * 2 >= r.total : r.mine * 2 > r.total) {
        changes.push({ piece: q, from: Q.owner, to: p, by: k });
        recolor(state, q, p);
      }
    });
    return changes;
  }

  // 试放一块棋子会吃掉哪些棋子（局面不变）：返回 [{ piece, from, to, size }]
  // inspect(state)：还原之前看一眼落子后的局面（电脑用来数句子）
  function previewSpread(state, p, cells, inspect) {
    var k = state.pieces.length, i, laws0 = state.laws;
    state.pieces.push({ owner: p, player: p, piece: -1, size: cells.length, cells: cells });
    for (i = 0; i < cells.length; i++) { state.board[cells[i]] = p; state.pieceAt[cells[i]] = k; }
    var pushes = state.wordKind ? pushWords(state, cells) : [];
    if (pushes.length) state.laws = infectLaws(state);
    var changes = spread(state, k);
    if (inspect) inspect(state, pushes);
    for (i = changes.length - 1; i >= 0; i--) recolor(state, changes[i].piece, changes[i].from);
    if (pushes.length) { undoPushes(state, pushes); state.laws = laws0; }
    for (i = 0; i < cells.length; i++) { state.board[cells[i]] = EMPTY; state.pieceAt[cells[i]] = -1; }
    state.pieces.pop();
    return changes.map(function (c) { return { piece: c.piece, from: c.from, to: c.to, size: state.pieces[c.piece].size }; });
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

  function setFor(mode) { return mode === 'words' ? WORD_SET : SETS[(isMode(mode) ? MODES[mode] : MODES.classic).shape]; }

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
  function buildConfig(mode, entries) {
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
      state.wordKind = new Int8Array(topo.n);             // 棋盘上的字
      state.wordOwner = new Int8Array(topo.n).fill(-1);   // 颜色名词是谁的颜色
      state.wordLink = new Int16Array(topo.n).fill(-1);   // 旗「颜色 IS」两格互相指着对方
      state.laws = [];
      state.bonus = [];
      state.returnTo = null;
      pushLayout(config.layout).forEach(function (w) {
        if (w.x >= topo.cols || w.y >= topo.rows) return;
        var i = w.y * topo.cols + w.x;
        if (w.owner >= state.players.length || (w.kind === IS && w.ownerOf >= state.players.length)) return;      // 少于四人：没人用的颜色不摆
        board[i] = BLOCKED; state.wordKind[i] = w.kind; state.wordOwner[i] = w.owner;
        if (w.link) { var j = (w.y + w.link[1]) * topo.cols + w.x + w.link[0]; state.wordLink[i] = j; state.wordLink[j] = i; }
      });
      state.laws = infectLaws(state);
      applyLawFlags(state);
    }
    if (MODES[mode].words) {
      state.wordKind = new Int8Array(topo.n);
      state.wordOwner = new Int8Array(topo.n).fill(-1);
      state.wordSpent = new Uint8Array(topo.n);   // 用过的效果字（成过一次句就失效）
      state.winners = null;
      state.bonus = [];         // MORE：马上要多走一回合的玩家
      state.returnTo = null;    // 多走的回合结束后，轮回到谁
      NEUTRAL_IS.forEach(function (c) {
        var i = c[1] * topo.cols + c[0];
        board[i] = BLOCKED;     // 谁都不能压在上面
        state.wordKind[i] = IS;
        state.wordOwner[i] = -1;
      });
      state.players.forEach(function (pl) {
        pl.skip = 0;            // STOP：还要跳过几个回合
        pl.free = 0;            // FREE：下一块棋子不用角接
        pl.immune = {};         // NOT：对哪些效果免疫
      });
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
    // 成句 FREE：这一块不用角接，任何不禁止的空格都行
    if (player.free > 0) {
      for (i = 0; i < n; i++) if (!forb[i]) { mark[i] = 1; list.push(i); }
      return { mark: mark, list: list };
    }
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
  // withWords：侵占模式里也列出字块的放法（默认不列：字块哪里都能放，会淹没棋子的走法）
  function forEachMove(state, p, visit, pieceFilter, withWords) {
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

  function legalMoves(state, p, pieceFilter, withWords) {
    var moves = [];
    forEachMove(state, p, function (piece, orient, x, y, z) {
      var m = { piece: piece, orient: orient, x: x, y: y };
      if (z !== undefined) m.z = z;
      moves.push(m);
    }, pieceFilter, withWords);
    return moves;
  }

  function hasAnyMove(state, p) {
    var found = false;
    forEachMove(state, p, function () { found = true; return true; });
    return found;
  }

  // 每块剩余棋子当前可落子的数量
  function movesPerPiece(state, p, withWords) {
    var counts = new Array(state.set.count).fill(0);
    forEachMove(state, p, function (piece) { counts[piece]++; }, null, withWords);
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
    if (player.free > 0) return null;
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
    state.players.forEach(function (pl) { limit += (pl.skip || 0) * n; });
    for (var tries = 0; tries < limit; tries++) {
      var pl = state.players[state.current];
      if (!pl.done) {
        // 成句 STOP：这一回合跳过
        if (pl.skip > 0) {
          pl.skip--;
          state.events.push({ type: 'skip', player: state.current, at: state.actions.length });
        } else {
          if (hasAnyMove(state, state.current)) return;
          pl.done = true;
          state.events.push({ type: 'blocked', player: state.current, at: state.actions.length });
        }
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
    // 成句 MORE：马上多走一回合（之后轮回到原来的下一位）
    while (state.bonus && state.bonus.length) {
      var t = state.bonus.shift(), bp = state.players[t];
      if (!bp.done && !(bp.skip > 0) && hasAnyMove(state, t)) {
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
        updateLaws(state, p);
      }
      var changes = spread(state, k);
      if (changes.length) {
        state.lastMove.changes = changes;
        state.events.push({ type: 'infect', player: p, changes: changes, at: state.actions.length });
      }
      // MORE：每回合多下一块（多下的那一块之后不再续）
      if (!state.extra && lawHas(state.laws, p, MORE)) state.bonus.push(p);
    }
    if (state.wordSpent) {
      if (player.free > 0) player.free--;        // FREE 用在了这一块上
      var said = sentencesOfMove(state, wordCellsOf(state, action.piece, action.orient, action.x, action.y), p);
      if (said.length) {
        state.lastMove.rules = said;
        fireSentences(state, p, said);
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
    applyLawFlags(state);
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
        score: state.pieceAt ? territory(state, pl.index) : scoreOf(pl),
        territory: state.pieceAt ? territory(state, pl.index) : null,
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
    rimShare: rimShare,
    infectLaws: infectLaws,
    WORD_TILE: WORD_TILE,
    previewSpread: previewSpread,
    _forbiddenMask: forbiddenMask,
    _anchorMask: anchorMask,
    WORD: { NOUN: NOUN, IS: IS, NOT: NOT, STOP: STOP, MORE: MORE, FREE: FREE, STRONG: STRONG, WEAK: WEAK, SAFE: SAFE, TELE: TELE },
    INFECT_EFFECTS: INFECT_EFFECTS,
    PUSH_LAYOUTS: PUSH_LAYOUTS,
    pushWords: pushWords,
    _applyLawFlags: applyLawFlags,
    WORD_EFFECTS: EFFECTS,
    WORD_LAYOUT: WORD_LAYOUT,
    WORD_SET: WORD_SET,
    STOP_TURNS: STOP_TURNS,
    NEUTRAL_IS: NEUTRAL_IS,
    READ_DIRS: READ_DIRS,
    pieceWords: pieceWords,
    wordCellsOf: wordCellsOf,
    sentencesOfMove: sentencesOfMove,
    sentencesWith: sentencesWith, isImmune: isImmune, SHIELD_ROUNDS: SHIELD_ROUNDS,
    _fireSentences: fireSentences,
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
