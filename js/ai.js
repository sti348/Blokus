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

  /* ---------- 侵占：外圈过半被包住的对手棋子归你 ---------- */

  /**
   * 侵占模式下先看包围：每步算「吃到的格子 + 对手少掉的格子 − 下一轮被对手包住的风险」，
   * 明显有利的只在这些里选，明显吃亏的不下。返回缩小后的 { moves }；不是侵占模式返回 null
   */
  // 句子对 p 值多少（按格子折算，乘上还剩多少局）：自己 SAFE / STRONG / MORE、对手 WEAK 是好事
  var LAW_V = {};
  function lawsValue(state, p, laws) {
    var K = Engine.WORD, seen = {}, v = 0, left = state.players[p].remaining.filter(Boolean).length / state.players[p].remaining.length;
    if (!LAW_V[K.SAFE]) { LAW_V[K.MORE] = 24; LAW_V[K.SAFE] = 9; LAW_V[K.WEAK] = 9; LAW_V[K.STRONG] = 9; LAW_V[K.SINK] = 7; }
    function one(target, kind) {
      var mine = target === p, good = (kind !== K.WEAK) === mine;
      return (good ? 1 : -1) * LAW_V[kind] * left * (mine ? 1 : 0.5);
    }
    laws.forEach(function (l) {
      var key = l.target + ':' + l.kind;
      if (seen[key] || l.target < 0 || state.players[l.target].done) return;
      seen[key] = true;
      v += one(l.target, l.kind);
    });
    return v + POT_W * lawPotential(state, p, left);
  }
  // 推字：一步就能成的句子（瞄准）。某个 IS 周围的空位：沿一条直线滑过来、刚好停在这个空位上的字
  // （空位后面得有东西挡住；往 IS 滑的那条线由 IS 自己挡）——效果字贴上去，IS 旁边的每个颜色都多一句；
  // 颜色贴上去，就拿到 IS 旁边的每个效果
  function wordShots(state, p, left) {
    var K = Engine.WORD, kind = state.wordKind, owner = state.wordOwner, board = state.board, topo = state.topo, best = {}, v = 0;
    var effect = function (k) { return !!LAW_V[k]; };
    var step = function (c, d) { var a = topo.across[c]; return a ? a[d] : -1; };
    var look = function (c, d) { for (;;) { c = step(c, d); if (c < 0) return -1; if (board[c] !== Engine.EMPTY) return c; } };
    for (var b = 0; b < kind.length; b++) {
      if (kind[b] !== K.IS) continue;
      var around = topo.across[b], nouns = [], effs = [];
      around.forEach(function (c) { if (c < 0) return; if (kind[c] === K.NOUN) nouns.push(owner[c]); else if (board[c] >= 0) nouns.push(board[c]); else if (effect(kind[c])) effs.push(kind[c]); });
      if (!nouns.length && !effs.length) continue;
      around.forEach(function (c) {
        if (c < 0 || board[c] !== Engine.EMPTY) return;
        var len = topo.across[c].length, half = len / 2;
        for (var d = 0; d < len; d++) {
          var stop = step(c, d);
          if (stop < 0 || board[stop] === Engine.EMPTY) continue;
          var e = look(c, (d + half) % len);
          if (e < 0) continue;
          if (effect(kind[e])) nouns.forEach(function (q) { if (q >= 0) best[q + ':' + kind[e]] = 1; });
          else if (kind[e] === K.NOUN && owner[e] >= 0) effs.forEach(function (k) { best[owner[e] + ':' + k] = 1; });
        }
      });
    }
    Object.keys(best).forEach(function (key) {
      var q = +key.split(':')[0], k = +key.split(':')[1], mine = q === p, good = (k !== K.WEAK) === mine;
      if (state.players[q].done || (state.laws || []).some(function (l) { return l.target === q && l.kind === k; })) return;
      v += (good ? 1 : -1) * LAW_V[k] * left * (mine ? 1 : 0.5);
    });
    return v;
  }
  // 侵占的机关没有句子
  var POT_W = 0.5;
  function lawPotential(state, p, left) {
    return state.blockMode === 'words' && typeof wordShots === 'function' ? wordShots(state, p, left) : 0;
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
    for (o = 0; o < n; o++) lead[o] = Engine.infectScore(state, o);
    var myT = lead[p], scored = [], law0 = state.laws ? lawsValue(state, p, state.laws) : 0;
    var gadgets = state.blockMode === 'gadgets', K = Engine.WORD;
    var weakMe = (state.laws || []).some(function (l) { return l.target === p && l.kind === Engine.WORD.WEAK; });
    var safeMe = (state.laws || []).some(function (l) { return l.target === p && l.kind === Engine.WORD.SAFE; });
    for (var i = 0; i < moves.length; i++) {
      var m = moves[i], cells = moveIndices(state, m), k;
      var gain = 0, hurt = 0, law1 = law0;
      // 落子之后每家的得分（格子 + 星星）：吃子、颜料、炸弹、星星换手都在里面
      Engine.previewSpread(state, p, cells, function (s1) {
        if (state.laws && state.blockMode === 'words') law1 = lawsValue(s1, p, Engine.infectLaws(s1));
        for (var q = 0; q < n; q++) {
          var d = Engine.infectScore(s1, q) - lead[q];
          if (q === p) gain = d - cells.length;          // 扣掉这块棋子本身（大小已经在别处算了）
          else if (d < 0) hurt -= d * (lead[q] > myT ? 0.7 : 0.4);    // 打压领先的对手更值
        }
      });
      // 风险：新棋子的外圈里，某个对手已占的格子 + 他下一步最多能补的格子（够得着的空格，最多 4 格）过半
      var risk = 0, own = {}, rim = [], seen = {}, guarded = false;
      for (k = 0; k < cells.length; k++) own[cells[k]] = true;
      for (k = 0; k < cells.length; k++) {
        var e = topo.edges[cells[k]];
        for (var j = 0; j < e.length; j++) {
          if (gadgets && state.wordKind[e[j]] === K.SHIELD) guarded = true;      // 贴着护盾：吃不掉
          if (!own[e[j]] && !seen[e[j]]) { seen[e[j]] = true; rim.push(e[j]); }
        }
      }
      for (var a = 0; a < opp.length && !risk; a++) {
        var has = 0, reach = 0;
        for (k = 0; k < rim.length; k++) {
          if (board[rim[k]] === opp[a].o) has++;
          else if (board[rim[k]] === EMPTY && opp[a].mark[rim[k]]) reach++;
        }
        var half = weakMe || (state.laws || []).some(function (l) { return l.target === opp[a].o && l.kind === Engine.WORD.STRONG; });
        if (!safeMe && !guarded && ((has + Math.min(reach, 4)) * 2 > rim.length || (half && (has + Math.min(reach, 4)) * 2 >= rim.length)) && has > 0) risk = cells.length * 0.6;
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
    var plan = infectPlan(state, this.p, all, 'expert', this.rng);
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
  var CANDIDATES_EXPERT_GADGETS = 60;     // 自对弈（各 144 局）：困难对三个普通 41%，这样的大师 43%；原来的推演大师只有 33%
  function chooseMove(state, level, opts) {
    opts = opts || {};
    var rng = opts.rng || Math.random;
    var p = state.current;
    var moves = Engine.legalMoves(state, p);
    if (!moves.length) return null;
    if (moves.length === 1) return moves[0];
    var plan = infectPlan(state, p, moves, level, rng);
    if (plan) {
      if (plan.move) return plan.move;
      if (plan.bonus) opts = Object.assign({}, opts, { bonus: plan.bonus, bonusW: INFECT_W });
      // 侵占的估值筛过走法时，大师也只在这些走法里比较
      if (plan.moves.length < moves.length && level === 'expert') return chooseHard(state, p, plan.moves, rng, opts);
      moves = plan.moves;
      if (moves.length === 1) return moves[0];
    }
    if (level === 'easy') return chooseEasy(state, p, moves, rng);
    if (level === 'normal') return chooseNormal(state, p, moves, rng);
    // 侵占的机关：推演看不到炸弹、颜料和星星，大师改用困难的估值、多比较一些候选
    if (level === 'expert' && state.blockMode === 'gadgets') return chooseHard(state, p, moves, rng, Object.assign({}, opts, { candidates: CANDIDATES_EXPERT_GADGETS }));
    if (level === 'expert') return chooseExpert(state, p, moves, rng, opts);
    return chooseHard(state, p, moves, rng, opts);
  }

  return {
    LEVELS: LEVELS,
    chooseMove: chooseMove,
    rankMoves: rankMoves,
    ExpertSearch: ExpertSearch,
    _infectPlan: infectPlan,
    // 暴露给调参脚本
    _weights: { NORMAL_W: NORMAL_W, HARD_QUICK_W: HARD_QUICK_W, HARD_DEEP_W: HARD_DEEP_W }
  };
});
