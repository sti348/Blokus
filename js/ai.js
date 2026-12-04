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
      // 机关阵、推字：把吃子 / 被吃的估值也算进来（推演本身只看地盘和机动性）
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

  /* ---------- 机关阵、推字：落子之后棋盘会变 ---------- */

  // 句子对 p 值多少（按格子折算，乘上还剩多少局）：自己 MORE / RICH / TELE / SAFE、对手 WEAK 是好事
  var LAW_V = {};
  function lawsValue(state, p, laws) {
    var K = Engine.WORD, seen = {}, v = 0, left = state.players[p].remaining.filter(Boolean).length / state.players[p].remaining.length;
    if (!LAW_V[K.SAFE]) { LAW_V[K.MORE] = 24; LAW_V[K.RICH] = 18; LAW_V[K.TELE] = 10; LAW_V[K.SAFE] = 4; LAW_V[K.WEAK] = 9; }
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
  // 机关阵的机关没有句子
  var POT_W = 0.5;
  function lawPotential(state, p, left) {
    return state.blockMode === 'words' && typeof wordShots === 'function' ? wordShots(state, p, left) : 0;
  }

  function infectPlan(state, p, moves, level, rng) {
    if (!state.pieceAt || !moves.length || level === 'easy') return null;
    var n = state.players.length, topo = state.topo, board = state.board;
    // 对手现在的角点：自己 WEAK 时，新棋子旁边的空格要是对手够得着，下一步就可能被他抢走
    var weakMe = (state.laws || []).some(function (l) { return l.target === p && l.kind === Engine.WORD.WEAK; });
    var safeMe = (state.laws || []).some(function (l) { return l.target === p && l.kind === Engine.WORD.SAFE; });
    var opp = [];
    for (var o = 0; o < n; o++) {
      if (o === p || state.players[o].done || !weakMe || safeMe) continue;
      var forb = Engine._forbiddenMask(board, topo, o);
      opp.push({ o: o, mark: Engine._anchorMask(board, topo, o, state.players[o], forb).mark });
    }
    var lead = [];
    for (o = 0; o < n; o++) lead[o] = Engine.infectScore(state, o);
    var myT = lead[p], scored = [], law0 = state.laws ? lawsValue(state, p, state.laws) : 0;
    for (var i = 0; i < moves.length; i++) {
      var m = moves[i], cells = moveIndices(state, m), k;
      var gain = 0, hurt = 0, law1 = law0;
      // 落子之后每家的得分（格子 + 星星）：颜料、炸弹、WEAK 抢子、星星换手都在里面
      Engine.previewSpread(state, p, cells, function (s1) {
        if (state.laws && state.blockMode === 'words') law1 = lawsValue(s1, p, Engine.infectLaws(s1));
        for (var q = 0; q < n; q++) {
          var d = Engine.infectScore(s1, q) - lead[q];
          if (q === p) gain = d - cells.length;          // 扣掉这块棋子本身（大小已经在别处算了）
          else if (d < 0) hurt -= d * (lead[q] > myT ? 0.7 : 0.4);    // 打压领先的对手更值
        }
      });
      // 风险（推字）：自己 WEAK、又没有 SAFE 时，新棋子边上对手够得着的空格，下一步就可能被他贴上抢走
      var risk = 0;
      if (weakMe && !safeMe) {
        var own = {};
        for (k = 0; k < cells.length; k++) own[cells[k]] = true;
        for (k = 0; k < cells.length && !risk; k++) {
          var e = topo.edges[cells[k]];
          for (var j = 0; j < e.length && !risk; j++) {
            if (own[e[j]] || board[e[j]] !== EMPTY) continue;
            for (var a = 0; a < opp.length; a++) if (opp[a].mark[e[j]]) { risk = cells.length * 0.6; break; }
          }
        }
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
    // 据点战：推演不懂据点和物资，直接用困难以上的估值
    if (state.siege) {
      var sm = siegeChoose(state, 'expert', this.rng);
      this.ranked = sm ? [{ move: sm, score: 0 }] : [];
      this.totals = this.ranked.map(function () { return 0; });
      this.seq = []; this.i = this.ranked.length; this.r = 0;
      return;
    }
    var all = Engine.legalMoves(state, this.p);
    var plan = infectPlan(state, this.p, all, 'expert', this.rng);
    if (plan && plan.bonus) {
      // 机关阵、推字：推演不模拟吃子——先给所有走法打分、加上吃子 / 被吃的估值，再挑前几步去推演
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
  // 机关阵、推字：吃子估值在推演里的权重（自对弈：0.5–1 时困难和普通差不多，3 时困难对三个普通胜率 44%）
  var INFECT_W = 3;
  var CANDIDATES_EXPERT_GADGETS = 60;     // 自对弈（各 144 局）：困难对三个普通 41%，这样的大师 43%；原来的推演大师只有 33%
  /* ---------- 据点战：往别人的据点修路，守住自己的据点；先挑物资，再挑落子 ---------- */

  // 从 sources 出发的距离：空格走一步算 1，别人的棋子、石块要先炸开，算 SIEGE_DIG；据点、钻石过不去
  var SIEGE_DIG = 5;
  function siegeDist(state, sources, p) {
    var topo = state.topo, board = state.board, kind = state.wordKind, n = topo.n;
    var d = new Int16Array(n).fill(9999), buckets = [[]], i;
    var cost = function (c) {
      if (!topo.valid[c]) return -1;
      var v = board[c];
      if (v === EMPTY || v === p) return 1;
      if (v === Engine.BLOCKED) return kind[c] === Engine.WORD.STONE ? SIEGE_DIG : -1;
      return SIEGE_DIG;
    };
    sources.forEach(function (s) { d[s] = 0; buckets[0].push(s); });
    for (var b = 0; b < buckets.length; b++) {
      var list = buckets[b] || [];
      for (i = 0; i < list.length; i++) {
        var c = list[i];
        if (d[c] !== b) continue;
        var e = topo.edges[c];
        for (var k = 0; k < e.length; k++) {
          var w = cost(e[k]);
          if (w < 0 || d[e[k]] <= b + w) continue;
          d[e[k]] = b + w;
          (buckets[b + w] || (buckets[b + w] = [])).push(e[k]);
        }
      }
    }
    return d;
  }
  function siegeEnemies(state, p) {
    return state.players.filter(function (q, i) { return i !== p && q.coreAlive && !q.done; });
  }
  // 对手 e 下一步能不能占领 p 的据点：p 的据点四周有空格，离 e 的角点（沿空格）不超过 4 步
  function siegeThreat(state, p) {
    var me = state.players[p], board = state.board, topo = state.topo;
    if (!me.coreAlive) return { open: [], danger: false };
    var open = me.coreRing.filter(function (r) { return board[r] === EMPTY; });
    if (!open.length) return { open: open, danger: false, near: [] };
    var d = siegeDist(state, open, -9);
    var danger = false, near = [];
    siegeEnemies(state, p).forEach(function (q) {
      var forb = Engine._forbiddenMask(board, topo, q.index);
      var an = Engine._anchorMask(board, topo, q.index, q, forb).list;
      an.forEach(function (a) { if (d[a] <= 4) { danger = true; near.push(a); } });
    });
    return { open: open, danger: danger, near: near, dist: d };
  }

  // 困难、大师：落子后，有几个对手下一步真能碰到我的据点圈（耐久只剩 1 时就是被占领）；
  // 再加上我下一步能不能碰到别人的据点圈（进攻的威胁）
  function siegeExposure(state, p) {
    var me = state.players[p], ring = {}, open = 0, pen = 0;
    if (!me.coreAlive) return 0;
    me.coreRing.forEach(function (r) { if (state.board[r] === EMPTY) { ring[r] = 1; open++; } });
    if (open) siegeEnemies(state, p).forEach(function (q) {
      var qi = state.players.indexOf(q);
      var hit = Engine.legalMoves(state, qi).some(function (m) { return moveIndices(state, m).some(function (c) { return ring[c]; }); });
      if (hit) pen += me.coreHp <= 1 ? 400 : 70;
    });
    var rings = {};
    siegeEnemies(state, p).forEach(function (q) { q.coreRing.forEach(function (r) { rings[r] = 1; }); });
    var threat = Engine.legalMoves(state, p).some(function (m) { return moveIndices(state, m).some(function (c) { return rings[c]; }); });
    if (threat) pen -= 10;
    return pen;
  }

  function siegeItemPlans(state, p, level) {
    var pl = state.players[p], topo = state.topo, board = state.board, K = Engine.ITEM, plans = [null];
    if (!pl.items.length || level === 'easy' && Math.random() < 0.5) return plans;
    var has = function (kind) { return pl.items.indexOf(kind); };
    var threat = siegeThreat(state, p);
    var enemyCells = [], mineCells = [];
    for (var i = 0; i < topo.n; i++) { if (board[i] >= 0 && board[i] !== p) enemyCells.push(i); else if (board[i] === p) mineCells.push(i); }
    var myRing = pl.coreRing || [];
    var dCore = siegeDist(state, myRing, p);
    // 炸弹的目标：炸到的对手棋子越多、离自己的据点越近越好；离对手据点越近也好（拆墙）
    var bombAt = function (kind) {
      var k = has(kind);
      if (k < 0) return;
      var rings = [];
      siegeEnemies(state, p).forEach(function (q) { rings = rings.concat(q.coreRing); });
      var best = null, bv = 0;
      var targets = {};
      enemyCells.forEach(function (c) { targets[c] = 1; topo.edges[c].forEach(function (e) { targets[e] = 1; }); });
      rings.forEach(function (r) { if (board[r] !== EMPTY) targets[r] = 1; });
      Object.keys(targets).forEach(function (key) {
        var at = +key, it = { k: k, at: at };
        if (Engine.itemCheck(state, p, it)) return;
        var v = 0;
        Engine.blastCells(state, kind, at).forEach(function (c) {
          var o = board[c];
          var hit = (o >= 0 && o !== p) || (o === Engine.BLOCKED && state.wordKind[c] === Engine.WORD.STONE);
          if (!hit) return;
          v += 1;
          if (o >= 0 && dCore[c] <= 6) v += threat.danger ? 4 : 1.5;
          if (rings.indexOf(c) >= 0) v += 3;
        });
        if (v > bv) { bv = v; best = it; }
      });
      if (best && bv >= (kind === K.NUKE ? 4 : 3)) plans.push(best);
    };
    if ((threat.danger || (threat.open && threat.open.length && level !== 'easy')) && has(K.WALL) >= 0) {
      threat.open.forEach(function (r) { var it = { k: has(K.WALL), at: r }; if (!Engine.itemCheck(state, p, it)) plans.push(it); });
    }
    bombAt(K.MISSILE);
    bombAt(K.NUKE);
    if (has(K.TURRET) >= 0 && enemyCells.length) {
      var bestT = null, bd = 99;
      mineCells.forEach(function (c) {
        var it = { k: has(K.TURRET), at: c };
        if (Engine.itemCheck(state, p, it)) return;
        var d = 99;
        enemyCells.forEach(function (e) { var dd = Math.max(Math.abs(e % topo.cols - c % topo.cols), Math.abs(Math.floor(e / topo.cols) - Math.floor(c / topo.cols))); if (dd < d) d = dd; });
        if (d < bd) { bd = d; bestT = it; }
      });
      if (bestT && bd <= 5) plans.push(bestT);
    }
    if (has(K.PEARL) >= 0) plans.push({ k: has(K.PEARL) });
    // 物资满了：没别的事也砌墙
    if (pl.items.length >= Engine.SIEGE.ITEM_MAX && has(K.WALL) >= 0 && !threat.danger) {
      var r0 = threat.open && threat.open[0];
      if (r0 != null) plans.push({ k: has(K.WALL), at: r0 });
    }
    return plans;
  }

  function siegeChoose(state, level, rng) {
    var p = state.current, pl = state.players[p], topo = state.topo;
    var plans = siegeItemPlans(state, p, level);
    var best = null, bestV = -Infinity;
    plans.forEach(function (item) {
      Engine.withItem(state, item, function (s, bad) {
        if (bad) return;
        var r = siegeBestMove(s, p, level, rng);
        if (!r) return;
        var v = r.v + (item ? 2 : 0);   // 物资用了才有用：同样好时倾向于用掉
        if (v > bestV) { bestV = v; best = r.move; if (item) best.item = item; }
      });
    });
    return best;
  }

  function siegeBestMove(state, p, level, rng) {
    var moves = Engine.legalMoves(state, p);
    if (!moves.length) return null;
    var topo = state.topo, board = state.board, pl = state.players[p];
    var enemies = siegeEnemies(state, p), rings = {}, ringList = [];
    enemies.forEach(function (q) { q.coreRing.forEach(function (r) { rings[r] = q.index; ringList.push(r); }); });
    var dE = siegeDist(state, ringList, p);
    var myRing = pl.coreRing || [], inMyRing = {};
    myRing.forEach(function (r) { inMyRing[r] = 1; });
    var dM = siegeDist(state, myRing, p);
    var threatD = 9999;
    for (var i = 0; i < topo.n; i++) if (board[i] >= 0 && board[i] !== p && dM[i] < threatD) threatD = dM[i];
    var cur = 9999;
    for (i = 0; i < topo.n; i++) if (board[i] === p && dE[i] < cur) cur = dE[i];
    var zone = {};
    state.siege.zone.forEach(function (z) { zone[z] = 1; });
    var noise = level === 'easy' ? 6 : level === 'normal' ? 1.5 : 0.3;
    var scored = moves.map(function (m) {
      var cells = moveIndices(state, m), v = 0, minE = 9999, cap = null, gem = 0;
      cells.forEach(function (c) {
        if (rings[c] != null) cap = rings[c];
        if (dE[c] < minE) minE = dE[c];
        if (zone[c]) v += 1.5;
        topo.edges[c].forEach(function (e) { if (state.wordKind[e] === Engine.WORD.GEM) gem++; });
        // 防守：对手越近，越要把据点四周堵上（自己的棋子可以贴着据点放）
        if (threatD <= 16) {
          if (inMyRing[c]) v += threatD <= 6 ? 14 : 7;
          else if (dM[c] <= 2 && dM[c] < threatD) v += 2;
        }
      });
      if (cap) { var victim = state.players[cap]; v += victim && victim.coreHp <= 1 ? 1000 : 60; }
      v += 5 * Math.max(0, Math.min(cur, 40) - Math.min(minE, 40)) - 0.8 * Math.min(minE, 40);
      v += 1.2 * cells.length + 8 * gem + rng() * noise;
      return { move: m, v: v, cap: cap != null };
    });
    scored.sort(function (a, b) { return b.v - a.v; });
    if (level === 'easy') {
      var top = scored.slice(0, Math.max(1, Math.ceil(scored.length * 0.3)));
      return top[Math.floor(rng() * top.length)];
    }
    // 普通看前 3 步、困难和大师看前 8 步：落子后对手下一步能不能占领我的据点
    // 普通：看前 3 步，粗略判断落子后对手会不会逼近据点；
    // 困难、大师：看前 16 步，逐个推演对手下一步能不能真的碰到我的据点圈，以及我下一步能不能碰到别人的
    var look = level === 'normal' ? 3 : 16;
    for (var k = 0; k < Math.min(look, scored.length); k++) {
      var c = scored[k];
      if (c.cap) continue;
      if (level === 'normal') {
        if (withMove(state, p, c.move, function () { return siegeThreat(state, p).danger; })) c.v -= 60;
      } else {
        c.v -= withMove(state, p, c.move, function () { return siegeExposure(state, p); });
      }
    }
    var head = scored.slice(0, look);
    head.sort(function (a, b) { return b.v - a.v; });
    return head[0];
  }

  function chooseMove(state, level, opts) {
    opts = opts || {};
    var rng = opts.rng || Math.random;
    var p = state.current;
    if (state.siege) return siegeChoose(state, level, rng);
    var moves = Engine.legalMoves(state, p);
    if (!moves.length) return null;
    if (moves.length === 1) return moves[0];
    var plan = infectPlan(state, p, moves, level, rng);
    if (plan) {
      if (plan.move) return plan.move;
      if (plan.bonus) opts = Object.assign({}, opts, { bonus: plan.bonus, bonusW: INFECT_W });
      // 机关阵、推字的估值筛过走法时，大师也只在这些走法里比较
      if (plan.moves.length < moves.length && level === 'expert') return chooseHard(state, p, plan.moves, rng, opts);
      moves = plan.moves;
      if (moves.length === 1) return moves[0];
    }
    if (level === 'easy') return chooseEasy(state, p, moves, rng);
    if (level === 'normal') return chooseNormal(state, p, moves, rng);
    // 机关阵的机关：推演看不到炸弹、颜料和星星，大师改用困难的估值、多比较一些候选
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
