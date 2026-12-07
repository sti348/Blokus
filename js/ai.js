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
  /* ---------- 空岛床战：三资源运营、团队升级、8 向搭桥与火球、黑曜石防线、超级炸弹与虚空风暴生存 ---------- */

  // 从 sources 出发的距离：空格或己方 1；墙/火药桶 3；黑曜石 5；敌棋（脆化 2，稳固 4）；床、坛子过不去
  function siegeDist(state, sources, p) {
    var topo = state.topo, board = state.board, kind = state.wordKind, sg = state.siege, n = topo.n, W = Engine.WORD;
    var d = new Int16Array(n).fill(9999), buckets = [[]], i;
    var cost = function (c) {
      var v = board[c];
      if (v === EMPTY || v === p) return 1;
      if (v === Engine.BLOCKED) return kind[c] === W.STONE || kind[c] === W.KEG ? 3 : kind[c] === W.OBSIDIAN ? 5 : -1;
      var pid = sg.pieceAt[c];
      return pid >= 0 && Engine.isFragilePiece(state, pid, p) ? 2 : 4;
    };
    sources.forEach(function (s) { if (d[s] > 0) { d[s] = 0; buckets[0].push(s); } });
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
  function liveEnemies(state, p) {
    var out = [];
    state.players.forEach(function (q, i) { if (i !== p && !q.done) out.push(i); });
    return out;
  }
  function enemyTargets(state, p) {
    var rings = [], bedless = [];
    liveEnemies(state, p).forEach(function (q) {
      var pl = state.players[q];
      if (pl.coreAlive) rings = rings.concat(pl.coreRing);
    });
    if (!rings.length || state.siege.suddenTriggered) {
      for (var i = 0; i < state.topo.n; i++) {
        var v = state.board[i];
        if (v >= 0 && v !== p && !state.players[v].done && !state.players[v].coreAlive) bedless.push(i);
      }
    }
    return { rings: rings, bedless: bedless };
  }
  function bedExposure(state, p) {
    var me = state.players[p], ring = {}, open = 0, n = 0;
    if (!me.coreAlive) return 0;
    me.coreRing.forEach(function (r) { if (state.board[r] === EMPTY) { ring[r] = 1; open++; } });
    if (!open) return 0;
    liveEnemies(state, p).forEach(function (q) {
      if (Engine.legalMoves(state, q).some(function (m) { return moveIndices(state, m).some(function (c) { return ring[c]; }); })) n++;
    });
    return n;
  }

  var SKY_K = { easy: 4, normal: 6, hard: 10, expert: 14 };

  // 评估推演后的局面价值
  function siegeEval(s, p, level, dGen, dBed) {
    var sg = s.siege, me = s.players[p], topo = s.topo, c = topo.cols, W = Engine.WORD;
    if (sg.out[p]) return -5000;
    var enemies = liveEnemies(s, p);
    if (!enemies.length) return 9000;
    var v = (me.coreAlive ? 320 : 0) + (me.trap ? 36 : 0) + (me.forge ? 65 : 0) + (me.sharp ? 72 : 0) + (me.demo ? 82 : 0);
    v += 280 * sg.kills[p] + 240 * (s.players.length - 1 - enemies.length);
    v += 2.0 * me.gold + 18 * me.dia + 26 * me.em;
    sg.gens.forEach(function (g) {
      if (g.alive === false) return;
      var h = Engine.genHolder(s, g);
      if (h === p) v += g.kind === 'emerald' ? 95 : 42;
      else if (h >= 0) v -= g.kind === 'emerald' ? 35 : 12;
    });
    var mid = (c - 1) / 2;
    sg.pieces.forEach(function (rec) {
      if (!rec.alive) return;
      if (rec.owner === p) {
        var onNat = rec.cells.some(function (ci) { return sg.island[ci] === 1; });
        var onBrg = rec.cells.some(function (ci) { return sg.island[ci] === 2; });
        v += onNat ? 2.5 * rec.cells.length : onBrg ? 1.8 * rec.cells.length : 0.4 * rec.cells.length - 2.2;
        if (sg.suddenTriggered) {
          var avgD = rec.cells.reduce(function (a, ci) { return a + Math.hypot(ci % c - mid, Math.floor(ci / c) - mid); }, 0) / rec.cells.length;
          v -= avgD * 1.6;
        }
      } else if (!s.players[rec.owner].done) {
        v -= s.players[rec.owner].coreAlive ? 0.8 * rec.cells.length : 2.8 * rec.cells.length;
      }
    });
    enemies.forEach(function (q) {
      v -= (s.players[q].coreAlive ? 28 : 0) + (s.players[q].trap ? 10 : 0);
    });
    if (me.coreAlive) {
      var wCnt = 0;
      me.coreRing.forEach(function (r) {
        if (s.board[r] === Engine.BLOCKED && s.wordKind[r] === W.OBSIDIAN) { wCnt++; v += 24; }
        else if (s.board[r] === Engine.BLOCKED && s.wordKind[r] === W.STONE) { wCnt++; if (wCnt <= 3) v += 8; }
      });
      if (level === 'hard' || level === 'expert') v -= (me.trap ? 55 : 165) * bedExposure(s, p);
    }
    if (dGen) {
      var mg = 9999;
      for (var i = 0; i < topo.n; i++) if (s.board[i] === p && dGen[i] < mg) mg = dGen[i];
      v -= 3.5 * Math.min(mg, 40);
    }
    if (dBed) {
      var mb = 9999;
      for (var j = 0; j < topo.n; j++) if (s.board[j] === p && dBed[j] < mb) mb = dBed[j];
      v -= 4.1 * Math.min(mb, 45);
    }
    return v;
  }

  // 生成候选购买/升级方案
  function siegePlans(state, p, level) {
    var pl = state.players[p], topo = state.topo, board = state.board, sg = state.siege;
    var W = Engine.WORD, I = Engine.ITEM, C = Engine.ITEM_COST, c = topo.cols;
    var plans = [{ item: null }];
    if (level === 'easy' && Math.random() < 0.45) return plans;
    var enemies = liveEnemies(state, p);
    var mine = function (i) { return board[i] === p || (state.wordKind[i] === W.CORE && state.wordOwner[i] === p); };
    var mid = (c - 1) / 2;

    var threat = 999;
    if (pl.coreAlive) {
      var bx = pl.core[0] % c, by = Math.floor(pl.core[0] / c);
      for (var ti = 0; ti < topo.n; ti++) if (board[ti] >= 0 && board[ti] !== p) {
        var dd = Math.abs(ti % c - bx) + Math.abs(Math.floor(ti / c) - by);
        if (dd < threat) threat = dd;
      }
    }

    // 1. 💎 团队升级
    if (pl.dia >= C[I.FORGE].c && !pl.forge && pl.coreAlive) plans.push({ item: { k: I.FORGE } });
    if (pl.dia >= C[I.DEMO].c && !pl.demo) plans.push({ item: { k: I.DEMO } });
    if (pl.dia >= C[I.SHARP].c && !pl.sharp) plans.push({ item: { k: I.SHARP } });
    if (pl.dia >= C[I.TRAP].c && !pl.trap && pl.coreAlive && threat <= 18) plans.push({ item: { k: I.TRAP } });

    // 2. 💚 绿宝石神装：末影珍珠 / 黑曜石 / 超级炸弹
    if (pl.em >= C[I.PEARL].c && pl.placed > 0 && level !== 'easy') plans.push({ item: { k: I.PEARL } });
    if (pl.em >= C[I.OBSIDIAN].c && pl.coreAlive) {
      var openO = pl.coreRing.filter(function (r) { return board[r] === EMPTY; });
      var obsCnt = pl.coreRing.filter(function (r) { return board[r] === Engine.BLOCKED && state.wordKind[r] === W.OBSIDIAN; }).length;
      if (openO.length && obsCnt < 2 && (threat <= 16 || pl.em >= 3)) {
        openO.sort(function (a, b) { return Math.hypot(a % c - mid, Math.floor(a / c) - mid) - Math.hypot(b % c - mid, Math.floor(b / c) - mid); });
        plans.push({ item: { k: I.OBSIDIAN, at: openO[0] } });
      }
    }
    if (pl.em >= C[I.MEGATNT].c) {
      var mShape = pl.demo ? 'mega5' : 'box', R = Engine.SIEGE.MEGA_THROW;
      var bestT = null, bv = 0, tried = new Uint8Array(topo.n);
      for (var o = 0; o < topo.n; o++) {
        if (!mine(o)) continue;
        var ox = o % c, oy = (o - ox) / c;
        for (var dy = -R; dy <= R; dy++) for (var dx = -R; dx <= R; dx++) {
          var tx = ox + dx, ty = oy + dy;
          if (tx < 0 || ty < 0 || tx >= c || ty >= topo.rows) continue;
          var idx = ty * c + tx;
          if (tried[idx]) continue;
          tried[idx] = 1;
          if (state.wordKind[idx] === W.CORE && state.wordOwner[idx] === p) continue;
          var val = 0;
          Engine.blastArea(state, idx, mShape).forEach(function (bi) {
            var v = board[bi], wk = state.wordKind[bi];
            if (v >= 0 && v !== p) val += state.players[v].coreAlive ? 6 : 14;
            else if (v === Engine.BLOCKED && wk === W.CORE && state.wordOwner[bi] !== p) val += 110;
            else if (v === Engine.BLOCKED && wk === W.OBSIDIAN && state.wordOwner[bi] !== p) val += 22;
            else if (v === Engine.BLOCKED && wk === W.STONE && state.wordOwner[bi] !== p) val += 10;
          });
          if (val > bv) { bv = val; bestT = idx; }
        }
      }
      if (bestT != null && bv >= 18) plans.push({ item: { k: I.MEGATNT, at: bestT } });
    }

    // 3. 🪙 金币商店：石墙 / 8 向搭桥蛋 / 8 向火球
    if (pl.gold >= C[I.WALL].c && pl.coreAlive) {
      var openW = pl.coreRing.filter(function (r) { return board[r] === EMPTY; });
      var wCnt = pl.coreRing.filter(function (r) { return board[r] === Engine.BLOCKED && (state.wordKind[r] === W.STONE || state.wordKind[r] === W.OBSIDIAN); }).length;
      if (openW.length && wCnt < 3 && threat <= 15) {
        openW.sort(function (a, b) { return Math.hypot(a % c - mid, Math.floor(a / c) - mid) - Math.hypot(b % c - mid, Math.floor(b / c) - mid); });
        plans.push({ item: { k: I.WALL, at: openW[0] } });
      }
    }
    if (pl.gold >= C[I.BRIDGE].c && pl.placed > 0) {
      var goals = [];
      sg.gens.forEach(function (g) { if (g.alive !== false && Engine.genHolder(state, g) !== p) goals.push({ cell: g.cells[0], w: g.kind === 'emerald' ? 3.0 : 1.7 }); });
      enemies.forEach(function (q) { if (state.players[q].coreAlive) goals.push({ cell: state.players[q].core[0], w: 2.2 }); });
      var eggs = [];
      for (var b = 0; b < topo.n; b++) {
        if (board[b] !== EMPTY || sg.island[b] > 0) continue;
        var ray = Engine.bridgeRay(state, p, b);
        if (ray.length < 2) continue;
        var s0 = ray[0], s1 = ray[ray.length - 1], bg = 0;
        goals.forEach(function (g) {
          var d0 = Math.hypot(s0 % c - g.cell % c, Math.floor(s0 / c) - Math.floor(g.cell / c));
          var d1 = Math.hypot(s1 % c - g.cell % c, Math.floor(s1 / c) - Math.floor(g.cell / c));
          var gain = (d0 - d1) * g.w + ray.length * 0.35;
          if (gain > bg) bg = gain;
        });
        if (bg >= 2.2) eggs.push({ val: bg, item: { k: I.BRIDGE, at: b } });
      }
      eggs.sort(function (a, b) { return b.val - a.val; });
      eggs.slice(0, level === 'normal' ? 2 : 3).forEach(function (e) { plans.push({ item: e.item }); });
    }
    if (pl.gold >= C[I.FIREBALL].c && pl.placed > 0) {
      var fShape = pl.demo ? 'box' : 'cross', shots = [];
      for (var f = 0; f < topo.n; f++) {
        if (board[f] !== EMPTY) continue;
        var fray = Engine.fireballRay(state, p, f);
        if (!fray) continue;
        var fval = 0;
        Engine.blastArea(state, fray.impact, fShape).forEach(function (bi) {
          var v = board[bi], wk = state.wordKind[bi];
          if (v >= 0 && v !== p) fval += state.players[v].coreAlive ? 6 : 14;
          else if (v === Engine.BLOCKED && wk === W.CORE && state.wordOwner[bi] !== p) fval += 85;
          else if (v === Engine.BLOCKED && (wk === W.STONE || wk === W.OBSIDIAN) && state.wordOwner[bi] !== p) fval += 14;
          else if (v === Engine.BLOCKED && wk === W.KEG) fval += 16;
          if (sg.island[bi] === 2 && v >= 0 && v !== p) fval += 8;
        });
        if (fval >= 9) shots.push({ val: fval, item: { k: I.FIREBALL, at: f } });
      }
      shots.sort(function (a, b) { return b.val - a.val; });
      shots.slice(0, level === 'normal' ? 2 : 3).forEach(function (sh) { plans.push({ item: sh.item }); });
    }
    return plans;
  }

  // 快速筛候选落子
  function siegeQuick(state, p, moves, level, rng, dGen, dBed, curGen, curBed, rings) {
    var topo = state.topo, sg = state.siege, W = Engine.WORD;
    var noise = level === 'easy' ? 7 : level === 'normal' ? 1.8 : 0.4;
    return moves.map(function (m) {
      var cells = moveIndices(state, m), v = cells.length * 1.0 + rng() * noise;
      var mg = 9999, mb = 9999, brk = false, hot = false;
      cells.forEach(function (ci) {
        if (rings[ci]) brk = true;
        if (dGen && dGen[ci] < mg) mg = dGen[ci];
        if (dBed && dBed[ci] < mb) mb = dBed[ci];
        if (sg.island[ci] > 0) v += 1.2;
        topo.edges[ci].forEach(function (e) {
          var ev = state.board[e];
          if (ev >= 0 && ev !== p) {
            var ep = sg.pieceAt[e];
            if (ep >= 0 && Engine.isFragilePiece(state, ep, p)) { v += 22; hot = true; }
          } else if (ev === Engine.BLOCKED && state.wordKind[e] === W.KEG) { v += 14; hot = true; }
        });
      });
      if (brk) v += 500;
      if (dGen) v += 4.8 * Math.max(0, Math.min(curGen, 40) - Math.min(mg, 40));
      if (dBed) v += 5.2 * Math.max(0, Math.min(curBed, 45) - Math.min(mb, 45));
      return { move: m, v: v, brk: brk, hot: hot };
    });
  }

  function siegeChoose(state, level, rng) {
    var p = state.current, sg = state.siege, topo = state.topo, board = state.board;
    if (level === 'llm') level = 'expert';
    var K = SKY_K[level] || 6;
    var ownDias = Engine.diamondCount(state, p);
    var goalCells = [], rings = {};
    sg.gens.forEach(function (g) {
      if (g.alive === false || Engine.genHolder(state, g) === p) return;
      if (g.kind === 'emerald') g.cells.forEach(function (gc) { goalCells.push(gc); });
      else if (ownDias === 0 && sg.round <= 12) g.cells.forEach(function (gc) { goalCells.push(gc); });
    });
    var tg = enemyTargets(state, p);
    tg.rings.forEach(function (r) { rings[r] = 1; });
    var bedGoal = tg.rings.length ? tg.rings : tg.bedless;
    var dGen = goalCells.length ? siegeDist(state, goalCells, p) : null;
    var dBed = bedGoal.length ? siegeDist(state, bedGoal, p) : null;
    var curGen = 9999, curBed = 9999;
    for (var i = 0; i < topo.n; i++) if (board[i] === p) {
      if (dGen && dGen[i] < curGen) curGen = dGen[i];
      if (dBed && dBed[i] < curBed) curBed = dBed[i];
    }

    var plans = siegePlans(state, p, level);
    var cands = [];
    plans.forEach(function (plan) {
      Engine.withItem(state, plan.item, function (s, bad) {
        if (bad) return;
        var moves = Engine.legalMoves(s, p);
        if (!moves.length) return;
        var q = siegeQuick(s, p, moves, level, rng, dGen, dBed, curGen, curBed, rings);
        q.sort(function (a, b) { return b.v - a.v; });
        var pick = q.slice(0, plan.item ? Math.max(3, K >> 1) : K);
        q.forEach(function (x) { if (pick.length < K * 2 && pick.indexOf(x) < 0 && (x.brk || (x.hot && !plan.item))) pick.push(x); });
        pick.forEach(function (x) { cands.push({ move: x.move, item: plan.item, quick: x.v }); });
      });
    });
    if (!cands.length) return null;
    if (level === 'easy') {
      cands.sort(function (a, b) { return b.quick - a.quick; });
      var top = cands.slice(0, Math.max(1, Math.ceil(cands.length * 0.4)));
      var e = top[Math.floor(rng() * top.length)];
      return Object.assign({}, e.move, e.item ? { item: e.item } : {});
    }
    var best = null, bv = -Infinity;
    cands.forEach(function (cd) {
      var s = Engine.cloneState(state);
      var act = { type: 'place', piece: cd.move.piece, orient: cd.move.orient, x: cd.move.x, y: cd.move.y };
      if (cd.item) act.item = cd.item;
      if (Engine.applyAction(s, act)) return;
      var v = siegeEval(s, p, level, dGen, dBed) + 0.02 * cd.quick + rng() * (level === 'normal' ? 2.0 : 0.4);
      if (v > bv) { bv = v; best = cd; }
    });
    if (!best) return null;
    return Object.assign({}, best.move, best.item ? { item: best.item } : {});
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
