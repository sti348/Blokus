/*
 * 角斗士棋电脑玩家（方格、三角格通用）。
 *   easy   —— 随机落子，偏好大块棋子
 *   normal —— 贪心：棋子大小、新增角点、封堵对手角点、向中心扩张
 *   hard   —— 先用贪心筛选候选，再比较落子后双方的可行步数（机动性）
 *   expert —— 大师：在困难电脑的候选里，各往后推演两轮再比较
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./engine.js'));
  else root.BlokusAI = factory(root.BlokusEngine);
})(typeof self !== 'undefined' ? self : this, function (Engine) {
  'use strict';

  var EMPTY = Engine.EMPTY;

  var LEVELS = {
    easy: { label: '简单' },
    normal: { label: '普通' },
    hard: { label: '困难' },
    expert: { label: '大师' }
  };

  function isAnchorAfter(board, topo, p, i) {
    if (board[i] !== EMPTY) return false;
    var e = topo.edges[i], k;
    for (k = 0; k < e.length; k++) if (board[e[k]] === p) return false;
    var c = topo.corners[i];
    for (k = 0; k < c.length; k++) if (board[c[k]] === p && Engine.cornerOpen(topo, board, i, k)) return true;
    return false;
  }

  // 对局进度：0 = 开局，1 = 终局
  function phaseOf(state, p) {
    return Math.min(1, state.players[p].placed / (state.set.count * 0.57));
  }

  function makeContext(state, p) {
    var topo = state.topo;
    var forb = Engine.forbiddenMask(state.board, topo, p);
    var own = Engine.anchorMask(state.board, topo, p, state.players[p], forb);
    var opp = new Uint8Array(topo.n);
    state.players.forEach(function (pl, o) {
      if (o === p || pl.done) return;
      var f = Engine.forbiddenMask(state.board, topo, o);
      var a = Engine.anchorMask(state.board, topo, o, pl, f);
      for (var i = 0; i < a.list.length; i++) opp[a.list[i]]++;
    });
    return {
      own: own.mark,
      opp: opp,
      phase: phaseOf(state, p),
      seen: new Uint32Array(topo.n),
      stamp: 0
    };
  }

  function moveIndices(state, move) {
    return Engine.placementIndices(state, move.piece, move.orient, move.x, move.y, move.z);
  }

  // 快速估值：只看棋子附近（边相邻 + 角相邻）的局部变化
  function quickScore(state, p, move, ctx, w) {
    var q = quickParts(state, p, move, ctx);
    var early = 1 - ctx.phase;
    return w.size * q.size * (1 + early) +
      w.anchors * q.anchors +
      w.block * q.blocked -
      w.center * early * q.centerDist;
  }

  // size：格数；anchors：己方角点净增；blocked：占掉的对手角点；centerDist：离中心最近的距离
  function quickParts(state, p, move, ctx) {
    var board = state.board, topo = state.topo;
    var cells = moveIndices(state, move);
    var n = cells.length;
    var blocked = 0, centerDist = Infinity;
    var region = [];
    var stamp = ++ctx.stamp;
    function add(j) {
      if (ctx.seen[j] !== stamp) {
        ctx.seen[j] = stamp;
        region.push(j);
      }
    }
    var i, k;
    for (i = 0; i < n; i++) {
      var c = cells[i];
      blocked += ctx.opp[c];
      if (topo.centerDist[c] < centerDist) centerDist = topo.centerDist[c];
      add(c);
      var e = topo.edges[c], co = topo.corners[c];
      for (k = 0; k < e.length; k++) add(e[k]);
      for (k = 0; k < co.length; k++) add(co[k]);
    }
    var before = 0;
    for (i = 0; i < region.length; i++) before += ctx.own[region[i]];
    for (i = 0; i < n; i++) board[cells[i]] = p;
    var after = 0;
    for (i = 0; i < region.length; i++) if (isAnchorAfter(board, topo, p, region[i])) after++;
    for (i = 0; i < n; i++) board[cells[i]] = EMPTY;
    return { size: n, anchors: after - before, blocked: blocked, centerDist: centerDist };
  }

  // 对某玩家统计：可行步数，以及“仍有位置可放”的棋子格数
  function mobility(state, o) {
    var pieces = state.set.pieces;
    var count = 0;
    var placeable = new Uint8Array(pieces.length);
    Engine.forEachMove(state, o, function (piece) {
      count++;
      placeable[piece] = 1;
    });
    var squares = 0;
    for (var i = 0; i < placeable.length; i++) if (placeable[i]) squares += pieces[i].size;
    return { count: count, squares: squares };
  }

  function withMove(state, p, move, fn) {
    var board = state.board, pl = state.players[p];
    var cells = moveIndices(state, move);
    var k;
    for (k = 0; k < cells.length; k++) board[cells[k]] = p;
    pl.remaining[move.piece] = false;
    pl.placed++;
    try {
      return fn();
    } finally {
      pl.placed--;
      pl.remaining[move.piece] = true;
      for (k = 0; k < cells.length; k++) board[cells[k]] = EMPTY;
    }
  }

  // 落子后双方的机动性
  function deepParts(state, p, move) {
    return withMove(state, p, move, function () {
      var mine = mobility(state, p);
      var oppLog = 0, oppMoves = 0, oppSquares = 0, opponents = 0;
      state.players.forEach(function (pl, o) {
        if (o === p || pl.done) return;
        var m = mobility(state, o);
        oppLog += Math.log(1 + m.count);
        oppMoves += m.count;
        oppSquares += m.squares;
        opponents++;
      });
      return { mine: mine, oppLog: oppLog, oppMoves: oppMoves, oppSquares: oppSquares, opponents: opponents };
    });
  }

  function deepScore(state, p, move, w, d) {
    var size = state.set.pieces[move.piece].size;
    d = d || deepParts(state, p, move);
    // 对手越少，压制单个对手的收益越大（双人对局是零和的）
    var press = d.opponents ? 3 / d.opponents : 0;
    return w.size * size +
      w.mob * Math.log(1 + d.mine.count) +
      w.reach * d.mine.squares -
      press * (w.oppMob * d.oppLog + w.oppReach * d.oppSquares);
  }

  var NORMAL_W = { size: 3, anchors: 1.2, block: 1.0, center: 0.35 };
  var HARD_QUICK_W = { size: 3, anchors: 1.4, block: 1.2, center: 0.4 };
  var HARD_DEEP_W = { size: 3.4, mob: 3.5, reach: 0.9, oppMob: 1.2, oppReach: 0.25 };

  function pickWeighted(items, weights, rng) {
    var total = 0;
    for (var i = 0; i < weights.length; i++) total += weights[i];
    var r = rng() * total;
    for (i = 0; i < items.length; i++) {
      r -= weights[i];
      if (r <= 0) return items[i];
    }
    return items[items.length - 1];
  }

  function chooseEasy(state, p, moves, rng) {
    var pieces = state.set.pieces;
    var weights = moves.map(function (m) { return Math.pow(pieces[m.piece].size, 2); });
    return pickWeighted(moves, weights, rng);
  }

  function chooseNormal(state, p, moves, rng) {
    var ctx = makeContext(state, p);
    var best = null, bestScore = -Infinity;
    for (var i = 0; i < moves.length; i++) {
      var s = quickScore(state, p, moves[i], ctx, NORMAL_W) + rng() * 1.5;
      if (s > bestScore) { bestScore = s; best = moves[i]; }
    }
    return best;
  }

  function chooseHard(state, p, moves, rng, opts) {
    var ctx = makeContext(state, p);
    var bonus = opts && opts.bonus, bw = (opts && opts.bonusW) || 0;
    var scored = moves.map(function (m) {
      // 侵占：把吃子 / 被吃的估值也算进来（推演本身只看地盘和机动性）
      return { move: m, quick: quickScore(state, p, m, ctx, HARD_QUICK_W) + (bonus ? bw * (bonus.get(m) || 0) : 0) };
    });
    scored.sort(function (a, b) { return b.quick - a.quick; });
    var limit = (opts && opts.candidates) || (state.topo.kind === 'tri' ? 20 : 28);
    var top = scored.slice(0, limit);
    var best = null, bestScore = -Infinity;
    for (var i = 0; i < top.length; i++) {
      var s = deepScore(state, p, top[i].move, HARD_DEEP_W) + top[i].quick * 0.05 + (bonus ? bw * (bonus.get(top[i].move) || 0) : 0) + rng() * 0.05;
      if (s > bestScore) { bestScore = s; best = top[i].move; }
    }
    return best;
  }

  /* ---------- 成句：棋子上的字连成句子 ---------- */

  // 玩家 o 手里还有没有印着这个字的棋子
  function holdsWord(state, o, word) {
    var pl = state.players[o];
    if (!pl || pl.done || pl.resigned) return false;
    for (var pi = 0; pi < pl.remaining.length; pi++) if (pl.remaining[pi] && Engine.pieceWords(state, pi).indexOf(word) >= 0) return true;
    return false;
  }

  // 每块棋子能「一步接上」的两个相邻字：open 端朝外。
  //   front：w1 在前、w2 在后，w2 后面那格在棋子外（「颜色 IS」对准场上的效果字）
  //   back：w1 前面那格在棋子外（「IS STOP」对准场上的颜色）
  var PAIRS = null, PAIRS_SET = null;
  function piecePairs(set) {
    set = set || Engine.WORD_SET;
    if (PAIRS && PAIRS_SET === set) return PAIRS;
    PAIRS_SET = set;
    PAIRS = set.pieces.map(function (pc) {
      if (!pc.orients[0].words) return {};
      var o = pc.orients[0], at = {}, out = {};
      o.cells.forEach(function (c, k) { at[c[0] + ',' + c[1]] = o.words[k]; });
      o.cells.forEach(function (c, k) {
        var w1 = o.words[k];
        if (!w1) return;
        [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(function (d) {
          var w2 = at[(c[0] + d[0]) + ',' + (c[1] + d[1])];
          if (!w2) return;
          if (!((c[0] + 2 * d[0]) + ',' + (c[1] + 2 * d[1]) in at)) out['f' + w1 + ',' + w2] = true;
          if (!((c[0] - d[0]) + ',' + (c[1] - d[1]) in at)) out['b' + w1 + ',' + w2] = true;
        });
      });
      return out;
    });
    return PAIRS;
  }
  function holdsPair(state, o, w1, w2, front) {
    var pl = state.players[o];
    if (!pl || pl.done || pl.resigned) return false;
    var pairs = piecePairs(state.set), key = (front ? 'f' : 'b') + w1 + ',' + w2;
    for (var pi = 0; pi < pl.remaining.length; pi++) if (pl.remaining[pi] && pairs[pi] && pairs[pi][key]) return true;
    return false;
  }

  /**
   * 站在玩家 p 的角度，效果 prop 落到玩家 t 身上值多少分（正 = 对 p 有利）。
   * STOP 让人跳过 1 回合（之后送一次 FREE）；MORE 多走一回合；FREE 下一块随便放
   */
  function effectValue(state, p, t, prop) {
    var K = Engine.WORD, pl = state.players[t];
    if (!pl || pl.resigned || Engine.isImmune(state, t, prop)) return 0;
    var mine = t === p;
    var opp = Math.max(1, state.players.length - 1);
    if (prop === K.STOP) {
      if (mine) return -30;
      if (pl.done) return 0;
      // 越领先的对手越值得让他停：按两人已放下的格子差加分
      var lead = (state.set.total - pl.remainingSquares) - (state.set.total - state.players[p].remainingSquares);
      return (18 + Math.max(0, Math.min(20, lead)) * 0.8) * 3 / (opp + 2);
    }
    if (prop === K.MORE) return mine ? 35 : (pl.done ? 0 : -20 * 3 / (opp + 2));
    if (prop === K.FREE) return mine ? 12 : -10 * 3 / (opp + 2);
    return 0;
  }
  // 一句话（可能是 NOT 句）对 p 的价值：NOT 句等于「以后挡掉这个效果」，按效果价值的三成算
  function sentenceValue(state, p, s) {
    var v = effectValue(state, p, s.target, s.prop);
    if (!s.not) return v;
    // 护盾只管两轮：按挡掉一次 STOP 的一成多算
    return -0.12 * v;
  }

  /**
   * 现在「再放一个字就成句」的空格：[{ cell, need（要放的字）, target, prop, not, by（谁能放） }]
   * 同色不能边贴：补的字不能和它边贴的字同一个主人
   */
  function openings(state) {
    var K = Engine.WORD, kind = state.wordKind, owner = state.wordOwner, board = state.board;
    var cols = state.topo.cols, rows = state.topo.rows, n = state.players.length, out = [];
    var EFF = Engine.WORD_EFFECTS;
    function free(i) { return i >= 0 && board[i] === EMPTY && kind[i] === 0; }
    var spent = state.wordSpent;
    function eff(i) { return i >= 0 && EFF.indexOf(kind[i]) >= 0 && !(spent && spent[i]); }
    function placers(word, not1, not2, only) {
      var list = [];
      for (var o = 0; o < n; o++) {
        if (only != null && o !== only) continue;
        if (o === not1 || o === not2) continue;
        if (holdsWord(state, o, word)) list.push(o);
      }
      return list;
    }
    function add(cell, need, target, prop, not, by, cells) {
      if (by.length) out.push({ cell: cell, cells: cells || [cell], need: need, target: target, prop: prop, not: not, by: by });
    }
    function line(a, b, c, d) {
      // 「名词 IS 效果」
      if (kind[a] === K.NOUN && kind[b] === K.IS && free(c)) {
        EFF.forEach(function (e) { add(c, e, owner[a], e, false, placers(e, owner[b], -1)); });
        add(c, K.NOT, owner[a], K.STOP, true, placers(K.NOT, owner[b], -1));   // 「颜色 IS NOT」：对 STOP 免疫
      }
      if (free(a) && kind[b] === K.IS && eff(c)) {
        for (var t = 0; t < n; t++) if (t !== owner[b]) add(a, K.NOUN, t, kind[c], false, placers(K.NOUN, -1, -1, t));
      }
      if (kind[a] === K.NOUN && free(b) && eff(c)) {
        add(b, K.IS, owner[a], kind[c], false, placers(K.IS, owner[a], owner[c]));
      }
      // 两个空格 + 效果字：拿着「颜色 IS」棋子的人一步就能给自己成句
      if (free(a) && free(b) && (eff(c) || (kind[c] === K.NOT && !(spent && spent[c])))) {
        for (var q = 0; q < n; q++) {
          if (q !== owner[c] && holdsPair(state, q, K.NOUN, K.IS, true)) {
            add(a, K.NOUN, q, kind[c] === K.NOT ? K.STOP : kind[c], kind[c] === K.NOT, [q], [a, b]);
          }
        }
      }
      // 颜色 + 两个空格：拿着「IS 效果」棋子的对手一步就能成句
      if (kind[a] === K.NOUN && free(b) && free(c)) {
        EFF.concat([K.NOT]).forEach(function (e) {
          var by = [];
          for (var q = 0; q < n; q++) if (q !== owner[a] && holdsPair(state, q, K.IS, e, false)) by.push(q);
          add(b, K.IS, owner[a], e === K.NOT ? K.STOP : e, e === K.NOT, by, [b, c]);
        });
      }

    }
    // 四个方向都读（和引擎一致）
    for (var y = 0; y < rows; y++) {
      for (var x = 0; x < cols; x++) {
        var i = y * cols + x;
        Engine.READ_DIRS.forEach(function (d) {
          var x2 = x + 2 * d[0], y2 = y + 2 * d[1], x3 = x + 3 * d[0], y3 = y + 3 * d[1];
          if (x2 < 0 || y2 < 0 || x2 >= cols || y2 >= rows) return;
          var step = d[0] + d[1] * cols;
          var far = x3 >= 0 && y3 >= 0 && x3 < cols && y3 < rows ? i + 3 * step : -1;
          line(i, i + step, i + 2 * step, far);
        });
      }
    }
    return out.filter(function (o) { return o.prop >= 0; });
  }

  // 每个空格对 p 的威胁：对手能补上、而且结果对 p 不利（取最坏的那种）
  function threatMap(state, p) {
    var map = {};
    openings(state).forEach(function (o) {
      var v = sentenceValue(state, p, o);
      var byOpp = o.by.some(function (q) {
        if (q === p) return false;
        // 补字的人自己觉得有利才会补
        var gain = sentenceValue(state, q, o);
        return gain > 0;
      });
      // 要补两格的空位：对手得拿着合适的组合棋子、还要角接得上，按三成五算，分到两格上
      var w = o.cells.length > 1 ? 0.35 : 1;
      if (byOpp && v < 0) o.cells.forEach(function (c) { map[c] = Math.max(map[c] || 0, -v * w); });
    });
    return map;
  }
  function sumMap(m) { var s = 0; for (var k in m) s += m[k]; return s; }

  // p 自己再放一个字就能成句、而且对 p 有利的空格，总价值
  function chancesFor(state, p) {
    var total = 0;
    openings(state).forEach(function (o) {
      if (o.by.indexOf(p) < 0) return;
      var v = sentenceValue(state, p, o);
      if (v > 0) total += Math.min(v, 120) * (o.cells.length > 1 ? 0.5 : 1);
    });
    return total;
  }

  /**
   * 成句模式下先看字：
   *   （普通及以上）每步算「字的效果 + 堵住对手的空格 − 新留给对手的空格」，明显有利的直接下，明显吃亏的不下
   * 返回缩小后的 { moves }；不是成句模式返回 null
   */
  function wordPlan(state, p, moves, level, rng) {
    if (!state.wordSpent || !moves.length) return null;          // 只在成句模式
    var kind = state.wordKind, owner = state.wordOwner, cols = state.topo.cols, rows = state.topo.rows;
    var threats0 = threatMap(state, p), harm0 = sumMap(threats0), chance0 = chancesFor(state, p);
    // 离已有的字（含中立 IS）两格以内的格子：新放的字只有落在这里才可能造出新句子或新空格
    var near = new Uint8Array(kind.length);
    for (var c = 0; c < kind.length; c++) {
      if (!kind[c]) continue;
      var cx = c % cols, cy = (c - cx) / cols;
      for (var dy = -2; dy <= 2; dy++) for (var dx = -2; dx <= 2; dx++) {
        if (Math.abs(dx) + Math.abs(dy) > 2) continue;
        var x = cx + dx, y = cy + dy;
        if (x >= 0 && y >= 0 && x < cols && y < rows) near[y * cols + x] = 1;
      }
    }
    var scored = [];
    for (var i = 0; i < moves.length; i++) {
      var m = moves[i];
      var cells = moveIndices(state, m), k;
      var bonus = 0, blocked = 0;
      // 堵住对手的空格
      for (k = 0; k < cells.length; k++) if (threats0[cells[k]]) blocked += threats0[cells[k]];
      bonus += blocked * 0.8;
      var words = Engine.wordCellsOf(state, m.piece, m.orient, m.x, m.y);
      var hot = false;
      for (k = 0; k < words.length; k++) if (near[words[k].cell]) hot = true;
      if (hot) {
        for (k = 0; k < cells.length; k++) state.board[cells[k]] = p;
        state.players[p].remaining[m.piece] = false;
        Engine.sentencesOfMove(state, words, p).forEach(function (s) { bonus += sentenceValue(state, p, s); });
        var harm1 = sumMap(threatMap(state, p));
        var chance1 = chancesFor(state, p);
        state.players[p].remaining[m.piece] = true;
        for (k = 0; k < cells.length; k++) state.board[cells[k]] = EMPTY;
        for (k = 0; k < words.length; k++) { kind[words[k].cell] = 0; owner[words[k].cell] = -1; }
        // 新留给对手的空格（扣掉这步顺便堵掉的）
        var given = harm1 - (harm0 - blocked);
        if (given > 0) bonus -= given * 0.5;
        // 给自己造出「再放一个字就成句」的机会（对手可能会来堵，打个折扣）
        if (chance1 > chance0) bonus += (chance1 - chance0) * 0.3;
      }
      scored.push({ m: m, bonus: bonus });
    }
    var safe = scored.map(function (s) { return s.m; });
    if (level === 'easy') return { moves: safe };
    var best = scored.reduce(function (a, b) { return b.bonus > a.bonus ? b : a; });
    if (best.bonus >= 15 && (level !== 'normal' || rng() < 0.6)) {
      var top = scored.filter(function (s) { return s.bonus >= best.bonus - 3; }).map(function (s) { return s.m; });
      return { moves: top };
    }
    var ok = scored.filter(function (s) { return s.bonus > -15; }).map(function (s) { return s.m; });
    return { moves: ok.length ? ok : safe };
  }

  /* ---------- 侵占：外圈过半被包住的对手棋子归你 ---------- */

  /**
   * 侵占模式下先看包围：每步算「吃到的格子 + 对手少掉的格子 − 下一轮被对手包住的风险」，
   * 明显有利的只在这些里选，明显吃亏的不下。返回缩小后的 { moves }；不是侵占模式返回 null
   */
  // 句子对 p 值多少（按格子折算，乘上还剩多少局）：自己 SAFE / STRONG / MORE、对手 WEAK 是好事
  var LAW_V = {};
  function lawsValue(state, p, laws) {
    var K = Engine.WORD, seen = {}, v = 0, left = state.players[p].remaining.filter(Boolean).length / 21;
    if (!LAW_V[K.MORE]) { LAW_V[K.MORE] = 24; LAW_V[K.SAFE] = 9; LAW_V[K.WEAK] = 9; LAW_V[K.STRONG] = 9; }
    laws.forEach(function (l) {
      var key = l.target + ':' + l.kind;
      if (seen[key] || l.target < 0 || state.players[l.target].done) return;
      seen[key] = true;
      var mine = l.target === p, good = (l.kind !== K.WEAK) === mine;
      v += (good ? 1 : -1) * LAW_V[l.kind] * left * (mine ? 1 : 0.5);
    });
    return v + POT_W * lawPotential(state, p, left);
  }
  // 一步就能成的句子（「瞄准」）：效果字和旗口在一条直线上、中间是空的——
  // 从后面推一下效果字（或旗），它就滑进旗口。横着从旁边滑进来时，旗口另一边得有东西挡住
  var POT_W = 0.5;
  function lawPotential(state, p, left) {
    var K = Engine.WORD, kind = state.wordKind, owner = state.wordOwner, link = state.wordLink, board = state.board;
    if (!link) return 0;
    var cols = state.topo.cols, rows = state.topo.rows, best = {}, v = 0;
    function cell(x, y) { return x < 0 || y < 0 || x >= cols || y >= rows ? -1 : y * cols + x; }
    function look(x, y, dx, dy) {     // 从 (x, y) 往 (dx, dy) 走，第一个不空的格子
      for (;;) { x += dx; y += dy; var c = cell(x, y); if (c < 0) return -1; if (board[c] !== Engine.EMPTY) return c; }
    }
    for (var a = 0; a < kind.length; a++) {
      if (kind[a] !== K.NOUN || link[a] < 0) continue;
      var q = owner[a];
      if (q < 0 || state.players[q].done) continue;
      var b = link[a], ax = a % cols, ay = (a - ax) / cols, bx = b % cols, by = (b - bx) / cols, dx = bx - ax, dy = by - ay;
      var mx = bx + dx, my = by + dy, m = cell(mx, my);
      if (m < 0 || board[m] !== Engine.EMPTY) continue;
      var shots = [look(mx - dx, my - dy, dx, dy) === m ? look(mx, my, dx, dy) : -1];
      shots[0] = look(mx, my, dx, dy);
      [[dy, dx], [-dy, -dx]].forEach(function (pd) {
        var back = cell(mx - pd[0], my - pd[1]);
        if (back >= 0 && board[back] === Engine.EMPTY) return;      // 旗口另一边没挡着，会滑过头
        shots.push(look(mx, my, pd[0], pd[1]));
      });
      shots.forEach(function (e) {
        if (e < 0 || !LAW_V[kind[e]] || link[e] >= 0) return;
        var key = q + ':' + kind[e];
        best[key] = 1;
      });
    }
    Object.keys(best).forEach(function (key) {
      var q = +key.split(':')[0], k = +key.split(':')[1], mine = q === p, good = (k !== K.WEAK) === mine;
      if ((state.laws || []).some(function (l) { return l.target === q && l.kind === k; })) return;
      v += (good ? 1 : -1) * LAW_V[k] * left * (mine ? 1 : 0.5);
    });
    return v;
  }

  function infectPlan(state, p, moves, level, rng) {
    if (!state.pieceAt || !moves.length || level === 'easy') return null;
    var n = state.players.length, topo = state.topo, board = state.board;
    // 对手现在的角点：新棋子外圈的空格要是对手够得着，下一步就可能被他包住
    var opp = [];
    for (var o = 0; o < n; o++) {
      if (o === p || state.players[o].done) continue;
      var forb = Engine._forbiddenMask(board, topo, o);
      opp.push({ o: o, mark: Engine._anchorMask(board, topo, o, state.players[o], forb).mark });
    }
    var lead = [];
    for (o = 0; o < n; o++) lead[o] = Engine.territory(state, o);
    var myT = lead[p], scored = [], law0 = state.laws ? lawsValue(state, p, state.laws) : 0;
    var weakMe = (state.laws || []).some(function (l) { return l.target === p && l.kind === Engine.WORD.WEAK; });
    var safeMe = (state.laws || []).some(function (l) { return l.target === p && l.kind === Engine.WORD.SAFE; });
    for (var i = 0; i < moves.length; i++) {
      var m = moves[i], cells = moveIndices(state, m), k;
      var gain = 0, hurt = 0, law1 = law0;
      Engine.previewSpread(state, p, cells, state.laws ? function (s1) { law1 = lawsValue(s1, p, Engine.infectLaws(s1)); } : null).forEach(function (c) {
        gain += c.size;
        hurt += c.size * (lead[c.from] > myT ? 0.7 : 0.4);    // 打压领先的对手更值
      });
      // 风险：新棋子的外圈里，某个对手已占的格子 + 他下一步最多能补的格子（够得着的空格，最多 4 格）过半
      var risk = 0, own = {}, rim = [], seen = {};
      for (k = 0; k < cells.length; k++) own[cells[k]] = true;
      for (k = 0; k < cells.length; k++) {
        var e = topo.edges[cells[k]];
        for (var j = 0; j < e.length; j++) if (!own[e[j]] && !seen[e[j]]) { seen[e[j]] = true; rim.push(e[j]); }
      }
      for (var a = 0; a < opp.length && !risk; a++) {
        var has = 0, reach = 0;
        for (k = 0; k < rim.length; k++) {
          if (board[rim[k]] === opp[a].o) has++;
          else if (board[rim[k]] === EMPTY && opp[a].mark[rim[k]]) reach++;
        }
        var half = weakMe || (state.laws || []).some(function (l) { return l.target === opp[a].o && l.kind === Engine.WORD.STRONG; });
        if (!safeMe && ((has + Math.min(reach, 4)) * 2 > rim.length || (half && (has + Math.min(reach, 4)) * 2 >= rim.length)) && has > 0) risk = cells.length * 0.6;
      }
      scored.push({ m: m, bonus: gain + hurt - risk + (law1 - law0) });
    }
    var bonusMap = new Map();
    scored.forEach(function (x) { bonusMap.set(x.m, x.bonus); });
    // 困难及以上：不筛走法，把估值交给推演一起算
    var top0 = scored.reduce(function (x, y) { return y.bonus > x.bonus ? y : x; });
    if (level === 'hard' || level === 'expert') return { moves: moves, bonus: bonusMap, best: top0.bonus };
    var best = scored.reduce(function (x, y) { return y.bonus > x.bonus ? y : x; });
    if (best.bonus >= 3 && (level !== 'normal' || rng() < 0.7)) {
      return { moves: scored.filter(function (s) { return s.bonus >= best.bonus - 1; }).map(function (s) { return s.m; }), best: best.bonus };
    }
    var ok = scored.filter(function (s) { return s.bonus > -2; }).map(function (s) { return s.m; });
    return { moves: ok.length ? ok : moves, best: best.bonus };
  }

  /* ---------- 大师：候选走法各推演几轮 ---------- */

  var GREEDY_CAP = 300;
  // 推演里每人按贪心选法走（noise > 0 时加一点随机，用于多次推演）
  function greedyMove(state, o, rng, w, noise) {
    var moves = Engine.legalMoves(state, o);
    if (!moves.length) return null;
    // 走法太多时（比如残局大片空地），推演里只抽一部分看
    if (moves.length > GREEDY_CAP) {
      var pick = [];
      for (var j = 0; j < GREEDY_CAP; j++) pick.push(moves[Math.floor(rng() * moves.length)]);
      moves = pick;
    }
    var ctx = makeContext(state, o);
    var best = null, bestScore = -Infinity;
    for (var i = 0; i < moves.length; i++) {
      var s = quickScore(state, o, moves[i], ctx, w) + rng() * (noise || 0.01);
      if (s > bestScore) { bestScore = s; best = moves[i]; }
    }
    return best;
  }

  var EXPERT_W = { size: 1.0, mob: 3.5, reach: 0.9, oppMob: 1.2, oppReach: 0.25, oppSize: 1.0 };

  // 推演结束时的局面：自己比对手多放的格子 + 双方的机动性
  function leafEval(state, p, placed, w) {
    var mine = mobility(state, p);
    var oppLog = 0, oppSquares = 0, oppPlaced = 0, opponents = 0;
    state.players.forEach(function (pl, o) {
      if (o === p) return;
      oppPlaced += placed[o] || 0;
      if (pl.done) return;
      var m = mobility(state, o);
      oppLog += Math.log(1 + m.count);
      oppSquares += m.squares;
      opponents++;
    });
    var n = state.players.length - 1;
    var press = opponents ? 3 / opponents : 0;
    return w.size * (placed[p] || 0) - w.oppSize * oppPlaced * 3 / n / Math.max(1, n) +
      w.mob * Math.log(1 + mine.count) + w.reach * mine.squares -
      press * (w.oppMob * oppLog + w.oppReach * oppSquares);
  }

  function rollout(state, p, seq, k, rng, placed, opts, stuck) {
    if (k >= seq.length) return leafEval(state, p, placed, opts.weights || EXPERT_W);
    var o = seq[k];
    var m = state.players[o].done || stuck[o] ? null : greedyMove(state, o, rng, o === p ? HARD_QUICK_W : NORMAL_W, opts.noise);
    if (!m) {
      stuck[o] = true;
      var r0 = rollout(state, p, seq, k + 1, rng, placed, opts, stuck);
      stuck[o] = false;
      return r0;
    }
    var size = state.set.pieces[m.piece].size;
    placed[o] = (placed[o] || 0) + size;
    var r = withMove(state, o, m, function () { return rollout(state, p, seq, k + 1, rng, placed, opts, stuck); });
    placed[o] -= size;
    return r;
  }

  var EXPERT_OPTS = { width: 8, rounds: 2, runs: 4, noise: 4, keep: 1 };
  var EXPERT_INFECT_KEEP = 4;     // 自对弈：1 时大师对三个普通只赢 28%，2 → 36%，4 → 42%，8 → 38%

  /**
   * 大师搜索：困难电脑先挑出 width 个候选，每个候选往后推演 rounds 轮（所有人按贪心选法、
   * 带一点随机），推演 runs 次取平均，再加上困难电脑的估值。
   * 可以用 step() 分步执行（每步一次推演），不会一次占用太久。
   * 推演会临时改动 state 再复原，分步执行时请传入局面的副本。
   */
  function ExpertSearch(state, opts) {
    var o = {};
    for (var k in EXPERT_OPTS) o[k] = EXPERT_OPTS[k];
    if (opts) for (k in opts) if (opts[k] != null) o[k] = opts[k];
    this.opts = o;
    this.state = state;
    this.p = state.current;
    this.rng = o.rng || Math.random;
    var all = Engine.legalMoves(state, this.p);
    var plan = wordPlan(state, this.p, all, 'expert', this.rng) || infectPlan(state, this.p, all, 'expert', this.rng);
    if (plan && plan.bonus) {
      // 侵占：推演不模拟吃子——先给所有走法打分、加上吃子 / 被吃的估值，再挑前几步去推演
      var byKey = {};
      all.forEach(function (m) { byKey[m.piece + ':' + m.orient + ':' + m.x + ':' + m.y] = plan.bonus.get(m) || 0; });
      this.ranked = rankMoves(state, all.length, all);
      this.ranked.forEach(function (c) { c.score += INFECT_W * (byKey[c.move.piece + ':' + c.move.orient + ':' + c.move.x + ':' + c.move.y] || 0); });
      this.ranked.sort(function (a, b) { return b.score - a.score; });
      this.ranked = this.ranked.slice(0, o.width);
      // 推演不模拟推字和吃子，只当参考：更看重上面这个估值
      if (!opts || opts.keep == null) o.keep = EXPERT_INFECT_KEEP;
    } else {
      this.ranked = plan && plan.move ? rankMoves(state, 1, [plan.move]) : rankMoves(state, o.width, plan && plan.moves);
    }
    var n = state.players.length;
    this.seq = [];
    for (var i = 1; i <= o.rounds * n - 1; i++) this.seq.push((this.p + i) % n);
    this.totals = this.ranked.map(function () { return 0; });
    this.i = 0;
    this.r = 0;
    // 只有一步可走时不用推演
    if (this.ranked.length < 2) this.i = this.ranked.length;
  }

  ExpertSearch.prototype.done = function () { return this.i >= this.ranked.length; };

  ExpertSearch.prototype.step = function () {
    if (this.done()) return;
    var self = this, state = this.state, p = this.p;
    var m = this.ranked[this.i].move;
    var placed = {};
    placed[p] = state.set.pieces[m.piece].size;
    this.totals[this.i] += withMove(state, p, m, function () {
      return rollout(state, p, self.seq, 0, self.rng, placed, self.opts, {});
    });
    if (++this.r >= this.opts.runs) {
      this.r = 0;
      this.i++;
    }
  };

  // 结果按综合估值从高到低：[{ move, value, ...rankMoves 的特征 }]
  ExpertSearch.prototype.results = function () {
    var o = this.opts, self = this;
    var out = this.ranked.map(function (c, i) {
      var r = {};
      for (var k in c) r[k] = c[k];
      r.value = self.ranked.length < 2 ? c.score : self.totals[i] / o.runs + c.score * o.keep;
      return r;
    });
    out.sort(function (a, b) { return b.value - a.value; });
    return out;
  };

  ExpertSearch.prototype.run = function () {
    while (!this.done()) this.step();
    return this.results();
  };

  function chooseExpert(state, p, moves, rng, opts) {
    var o = {};
    if (opts) for (var k in opts) o[k] = opts[k];
    o.rng = rng;
    var res = new ExpertSearch(state, o).run();
    return res.length ? res[0].move : null;
  }

  /**
   * 当前玩家最好的若干步（按困难电脑的估值从高到低），附带给人看的特征，供大模型挑选。
   * 每项：{ move, score, size, anchors, blocked, myMoves, mySquares, oppMoves }
   */
  function rankMoves(state, limit, only) {
    var p = state.current;
    var moves = only || Engine.legalMoves(state, p);
    if (!moves.length) return [];
    var ctx = makeContext(state, p);
    var early = 1 - ctx.phase;
    var w = HARD_QUICK_W;
    var scored = moves.map(function (m) {
      var q = quickParts(state, p, m, ctx);
      var quick = w.size * q.size * (1 + early) + w.anchors * q.anchors + w.block * q.blocked - w.center * early * q.centerDist;
      return { move: m, quick: quick, q: q };
    });
    scored.sort(function (a, b) { return b.quick - a.quick; });
    var top = scored.slice(0, Math.max(limit || 12, state.topo.kind === 'tri' ? 20 : 28));
    var out = top.map(function (t) {
      var d = deepParts(state, p, t.move);
      return {
        move: t.move,
        score: deepScore(state, p, t.move, HARD_DEEP_W, d) + t.quick * 0.05,
        size: t.q.size,
        anchors: t.q.anchors,
        blocked: t.q.blocked,
        myMoves: d.mine.count,
        mySquares: d.mine.squares,
        oppMoves: d.oppMoves
      };
    });
    out.sort(function (a, b) { return b.score - a.score; });
    return out.slice(0, limit || 12);
  }

  /**
   * 为当前玩家选择一步棋。无合法落子时返回 null。
   * opts.rng 可替换随机数源（用于测试）。
   */
  // 侵占：吃子估值在推演里的权重（自对弈：0.5–1 时困难和普通差不多，3 时困难对三个普通胜率 44%）
  var INFECT_W = 3;
  function chooseMove(state, level, opts) {
    opts = opts || {};
    var rng = opts.rng || Math.random;
    var p = state.current;
    var moves = Engine.legalMoves(state, p);
    if (!moves.length) return null;
    if (moves.length === 1) return moves[0];
    var plan = wordPlan(state, p, moves, level, rng) || infectPlan(state, p, moves, level, rng);
    if (plan) {
      if (plan.move) return plan.move;
      if (plan.bonus) opts = Object.assign({}, opts, { bonus: plan.bonus, bonusW: INFECT_W });
      // 字限制了可选的走法时，大师也只在这些走法里比较
      if (plan.moves.length < moves.length && level === 'expert') return chooseHard(state, p, plan.moves, rng, opts);
      moves = plan.moves;
      if (moves.length === 1) return moves[0];
    }
    if (level === 'easy') return chooseEasy(state, p, moves, rng);
    if (level === 'normal') return chooseNormal(state, p, moves, rng);
    if (level === 'expert') return chooseExpert(state, p, moves, rng, opts);
    return chooseHard(state, p, moves, rng, opts);
  }

  return {
    LEVELS: LEVELS,
    chooseMove: chooseMove,
    rankMoves: rankMoves,
    ExpertSearch: ExpertSearch,
    _wordPlan: wordPlan,
    _infectPlan: infectPlan,
    _openings: openings,
    _effectValue: effectValue,
    // 暴露给调参脚本
    _weights: { NORMAL_W: NORMAL_W, HARD_QUICK_W: HARD_QUICK_W, HARD_DEEP_W: HARD_DEEP_W }
  };
});
