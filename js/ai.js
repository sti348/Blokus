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
    var scored = moves.map(function (m) {
      return { move: m, quick: quickScore(state, p, m, ctx, HARD_QUICK_W) };
    });
    scored.sort(function (a, b) { return b.quick - a.quick; });
    var limit = (opts && opts.candidates) || (state.topo.kind === 'tri' ? 20 : 28);
    var top = scored.slice(0, limit);
    var best = null, bestScore = -Infinity;
    for (var i = 0; i < top.length; i++) {
      var s = deepScore(state, p, top[i].move, HARD_DEEP_W) + top[i].quick * 0.05 + rng() * 0.05;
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

  /* ---------- 侵占：碰到更小的对手棋子就染成自己的颜色 ---------- */

  // 试放一步，返回颜色变化（不改变局面）：{ gain（自己多出的格子，不算棋子本身）, lost（自己变灰的格子）, opp（对手少掉的格子）, grey（这块自己变灰） }
  // 句子对 p 值多少（按格子折算）：自己 STRONG / 对手 WEAK 是好事，反过来是坏事
  var LAW_VALUE = { self: {}, opp: {} };
  (function () {
    var K = Engine.WORD;
    LAW_VALUE.self[K.STRONG] = 4; LAW_VALUE.opp[K.STRONG] = -2;
    LAW_VALUE.self[K.WEAK] = -8; LAW_VALUE.opp[K.WEAK] = 4;
    // WIN 终局才算分：握着它值奖杯的八成，别人握着要去抢
    LAW_VALUE.self[K.WIN] = Engine.WIN_BONUS * 0.8; LAW_VALUE.opp[K.WIN] = -Engine.WIN_BONUS * 0.4;
    LAW_VALUE.self[K.SINK] = -10; LAW_VALUE.opp[K.SINK] = 1;   // 自己 SINK：碰谁都同归于尽，自对弈里胜率只有 4–7%（吞到别人的 SINK 句子等于吞了毒药）
  })();
  function lawsValue(state, p, laws) {
    var seen = {}, v = 0;
    laws.forEach(function (l) {
      var key = l.target + ':' + l.prop;
      if (seen[key]) return;
      seen[key] = true;
      if (l.target === p) v += LAW_VALUE.self[l.prop] || 0;
      else if (l.target >= 0 && !state.players[l.target].done) v += LAW_VALUE.opp[l.prop] || 0;
    });
    return v;
  }

  // 「再放一个字就成句」的空位对 p 的价值：自己能补上的好句子算一半，对手能往自己身上补 WEAK 的算风险
  // 空位只是可能，按一半算（自对弈：按全额算时电脑忙着摆句子，困难对三个普通的胜率从 45% 掉到 29%）
  var SLOT_W = 0.5;
  function lawSlots(state, p) {
    var K = Engine.WORD, kind = state.wordKind, owner = state.wordOwner, board = state.board;
    var cols = state.topo.cols, rows = state.topo.rows, n = state.players.length, v = 0;
    function free(i) { return i >= 0 && board[i] === EMPTY; }
    function at(x, y) { return x >= 0 && y >= 0 && x < cols && y < rows ? y * cols + x : -1; }
    var oppWeak = false, oppNoun = false, iStrong = holdsWord(state, p, K.STRONG), iNoun = holdsWord(state, p, K.NOUN);
    var winV = Engine.WIN_BONUS * 0.5;
    for (var o = 0; o < n; o++) {
      if (o === p) continue;
      if (holdsWord(state, o, K.WEAK)) oppWeak = true;
      if (holdsWord(state, o, K.NOUN)) oppNoun = true;
    }
    for (var i = 0; i < kind.length; i++) {
      if (kind[i] !== K.IS) continue;
      var x = i % cols, y = (i - x) / cols;
      for (var d = 0; d < 4; d++) {
        var dx = Engine.READ_DIRS[d][0], dy = Engine.READ_DIRS[d][1];
        var a = at(x - dx, y - dy), c = at(x + dx, y + dy);
        if (a < 0 || c < 0) continue;
        var c2 = at(x + 2 * dx, y + 2 * dy);
        if (kind[a] === K.NOUN && free(c)) {
          if (owner[a] === p) {
            if (iStrong) v += 4;
            if (oppWeak) v -= 4;
          } else if (owner[a] >= 0 && holdsWord(state, p, K.WEAK)) v += 1.5;
        } else if (free(a) && Engine.INFECT_PROPS.indexOf(kind[c]) >= 0) {
          if (kind[c] === K.STRONG) { if (iNoun) v += 3; if (oppNoun) v -= 1.5; }
          if (kind[c] === K.WIN) { if (iNoun) v += winV; if (oppNoun) v -= winV * 0.5; }
        }
      }
    }
    // 组合棋子：颜色旁边连着两个空格，对手拿着「IS WEAK」就能一步补上；两个空格挨着 STRONG，拿着「颜色 IS」就能一步给自己成句
    var iIW = holdsPair(state, p, K.IS, K.WEAK, false), iNI = holdsPair(state, p, K.NOUN, K.IS, true), oIW = false, oNI = false;
    for (o = 0; o < n; o++) if (o !== p) { if (holdsPair(state, o, K.IS, K.WEAK, false)) oIW = true; if (holdsPair(state, o, K.NOUN, K.IS, true)) oNI = true; }
    for (i = 0; i < kind.length; i++) {
      var k = kind[i];
      if (k !== K.NOUN && k !== K.STRONG && k !== K.WIN) continue;
      var x0 = i % cols, y0 = (i - x0) / cols;
      for (d = 0; d < 4; d++) {
        var b1 = at(x0 + Engine.READ_DIRS[d][0], y0 + Engine.READ_DIRS[d][1]), b2 = at(x0 + 2 * Engine.READ_DIRS[d][0], y0 + 2 * Engine.READ_DIRS[d][1]);
        if (!free(b1) || !free(b2)) continue;
        if (k === K.NOUN && owner[i] === p && oIW) v -= 1.5;
        if (k === K.NOUN && owner[i] >= 0 && owner[i] !== p && iIW) v += 1;
        if (k === K.STRONG) { if (iNI) v += 1.5; if (oNI) v -= 0.8; }
        if (k === K.WIN) { if (iNI) v += winV * 0.5; if (oNI) v -= winV * 0.3; }
      }
    }
    return v;
  }

  function trySpread(state, p, m, cells) {
    var r = { gain: 0, lost: 0, opp: 0, fed: 0, grey: false, oppBy: {}, laws: 0 };
    var laws = state.laws ? [] : null;
    var words = state.laws ? Engine.wordCellsOf(state, m.piece, m.orient, m.x, m.y) : null;
    var slots1 = 0;
    var changes = Engine.previewSpread(state, p, cells, words, laws, laws ? function (s1) {
      s1.players[p].remaining[m.piece] = false;
      slots1 = lawSlots(s1, p);
      s1.players[p].remaining[m.piece] = true;
    } : null);
    if (laws) r.laws = lawsValue(state, p, laws) - lawsValue(state, p, state.laws) + SLOT_W * (slots1 - (state._slots0 || 0));
    changes.forEach(function (c) {
      var sz = c.size;
      if (c.piece < 0) { r.grey = true; r.lost += sz; if (c.to >= 0) r.fed += sz; return; }
      if (c.from === p) { r.lost += sz; if (c.to >= 0) r.fed += sz; return; }
      if (c.from >= 0) { r.opp += sz; r.oppBy[c.from] = (r.oppBy[c.from] || 0) + sz; }
      if (c.to === p) r.gain += sz;
    });
    return r;
  }

  // 对手 o 手里最大的棋子有几格
  function biggestLeft(state, o) {
    var pl = state.players[o], best = 0;
    if (!pl || pl.done || pl.resigned) return 0;
    for (var pi = 0; pi < pl.remaining.length; pi++) if (pl.remaining[pi]) best = Math.max(best, state.set.pieces[pi].size);
    return best;
  }

  /**
   * 侵占模式下先看颜色传导：每步算「吞掉的格子 + 对手少掉的格子 − 自己变灰的格子 − 下一轮被更大的棋子吞掉的风险」，
   * 明显有利的直接在这些里选，明显吃亏的不下。返回缩小后的 { moves }；不是侵占模式返回 null
   */
  function infectPlan(state, p, moves, level, rng) {
    if (!state.pieceAt || !moves.length || level === 'easy') return null;
    var n = state.players.length, topo = state.topo;
    // 对手现在的角点：新棋子旁边的空格要是对手够得着、他手里又有更大的棋子，就有被吞的风险
    var opp = [];
    for (var o = 0; o < n; o++) {
      if (o === p || state.players[o].done) continue;
      var forb = Engine._forbiddenMask(state.board, topo, o);
      opp.push({ o: o, big: biggestLeft(state, o), mark: Engine._anchorMask(state.board, topo, o, state.players[o], forb).mark });
    }
    var lead = [];
    for (o = 0; o < n; o++) lead[o] = Engine.territory(state, o);
    state._slots0 = state.laws ? lawSlots(state, p) : 0;
    var myT = lead[p], scored = [];
    for (var i = 0; i < moves.length; i++) {
      var m = moves[i], cells = moveIndices(state, m);
      var r = trySpread(state, p, m, cells);
      // 打压领先的对手更值
      var hurt = 0;
      for (var q in r.oppBy) hurt += r.oppBy[q] * (lead[q] > myT ? 0.7 : 0.4);
      // 同归于尽：四人局里两败俱伤等于便宜了另外两家，自己变灰的格子按 1.6 倍扣
      var bonus = r.gain * 1.0 + hurt - r.lost * 1.6 - r.fed * 0.4 + r.laws;
      if (!r.grey) {
        var risk = 0;
        for (var a = 0; a < opp.length && !risk; a++) {
          if (opp[a].big <= cells.length) continue;
          for (var c = 0; c < cells.length && !risk; c++) {
            var e = topo.edges[cells[c]];
            for (var j = 0; j < e.length; j++) if (state.board[e[j]] === EMPTY && opp[a].mark[e[j]] && cells.indexOf(e[j]) < 0) { risk = cells.length * 0.6; break; }
          }
        }
        bonus -= risk;
      }
      scored.push({ m: m, bonus: bonus });
    }
    var best = scored.reduce(function (x, y) { return y.bonus > x.bonus ? y : x; });
    if (best.bonus >= 3 && (level !== 'normal' || rng() < 0.7)) {
      return { moves: scored.filter(function (s) { return s.bonus >= best.bonus - 1; }).map(function (s) { return s.m; }) };
    }
    var ok = scored.filter(function (s) { return s.bonus > -2; }).map(function (s) { return s.m; });
    return { moves: ok.length ? ok : moves };
  }

  /* ---------- 大师：候选走法各推演几轮 ---------- */

  // 推演里每人按贪心选法走（noise > 0 时加一点随机，用于多次推演）
  function greedyMove(state, o, rng, w, noise) {
    var moves = Engine.legalMoves(state, o);
    if (!moves.length) return null;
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
    this.ranked = plan && plan.move ? rankMoves(state, 1, [plan.move]) : rankMoves(state, o.width, plan && plan.moves);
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
