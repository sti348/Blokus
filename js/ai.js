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
      // 机关阵：把炸掉 / 被炸的估值也算进来（推演本身只看地盘和机动性）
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

  /* ---------- 机关阵：定时炸弹 ---------- */

  // 点着的炸弹对 p 值多少（按格子折算）。p 落子之后，引信不到人数的炸弹会在 p 下一手之前炸（别人可能抢走、推走，打个折）；
  // 引信还够 p 再走一手的，p 还能补救或者加码，再打折。炸掉的棋子回到手上还能重新下，所以只算一部分
  var THREAT_W = { soon: 0.7, later: 0.35, lose: 0.85 };
  function bombValue(state, p, lead, myT) {
    var n = state.players.length, v = 0;
    Engine.bombThreats(state).forEach(function (t) {
      var soon = t.fuse < n, w = soon ? THREAT_W.soon : THREAT_W.later;
      if (t.owner === p) {
        for (var q in t.victims) v += w * t.victims[q] * (lead[q] > myT ? 1.0 : 0.6);
      } else if (t.victims[p]) {
        v -= w * THREAT_W.lose * t.victims[p];
      }
    });
    return v;
  }

  function infectPlan(state, p, moves, level, rng) {
    if (!state.pieceAt || !moves.length || level === 'easy') return null;
    var n = state.players.length;
    var lead = [];
    for (var o = 0; o < n; o++) lead[o] = Engine.infectScore(state, o);
    var myT = lead[p], scored = [];
    for (var i = 0; i < moves.length; i++) {
      var m = moves[i], cells = moveIndices(state, m);
      var gain = 0, hurt = 0, threat = 0;
      // 落子之后每家的格子数（这一手就炸了的都在里面），再加上还没炸的炸弹的威胁
      Engine.previewSpread(state, p, cells, function (s1) {
        for (var q = 0; q < n; q++) {
          var d = Engine.infectScore(s1, q) - lead[q];
          if (q === p) gain = d - cells.length;          // 扣掉这块棋子本身（大小已经在别处算了）
          else if (d < 0) hurt -= d * (lead[q] > myT ? 0.7 : 0.4);    // 打压领先的对手更值
        }
        threat = bombValue(s1, p, lead, myT);
      });
      scored.push({ m: m, bonus: gain + hurt + threat });
    }
    var bonusMap = new Map();
    scored.forEach(function (x) { bonusMap.set(x.m, x.bonus); });
    var best = scored.reduce(function (x, y) { return y.bonus > x.bonus ? y : x; });
    // 困难及以上：不筛走法，把估值交给推演一起算
    if (level === 'hard' || level === 'expert') return { moves: moves, bonus: bonusMap, best: best.bonus };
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
    // 空岛床战：推演不懂道具，直接用大师的一步推演
    if (state.sky) {
      var sm = skyChoose(state, 'expert', this.rng);
      this.ranked = sm ? [{ move: sm, score: 0 }] : [];
      this.totals = this.ranked.map(function () { return 0; });
      this.seq = []; this.i = this.ranked.length; this.r = 0;
      return;
    }
    var all = Engine.legalMoves(state, this.p);
    var plan = infectPlan(state, this.p, all, 'expert', this.rng);
    if (plan && plan.bonus) {
      // 机关阵：推演不模拟炸弹——先给所有走法打分、加上炸掉 / 被炸的估值，再挑前几步去推演
      var byKey = {};
      all.forEach(function (m) { byKey[m.piece + ':' + m.orient + ':' + m.x + ':' + m.y] = plan.bonus.get(m) || 0; });
      this.ranked = rankMoves(state, all.length, all);
      this.ranked.forEach(function (c) { c.score += INFECT_W * (byKey[c.move.piece + ':' + c.move.orient + ':' + c.move.x + ':' + c.move.y] || 0); });
      this.ranked.sort(function (a, b) { return b.score - a.score; });
      this.ranked = this.ranked.slice(0, o.width);
      // 推演不模拟炸弹，只当参考：更看重上面这个估值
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
  // 机关阵：炸弹估值在推演里的权重
  var INFECT_W = 3;
  var CANDIDATES_EXPERT_BOMBS = 60;
  /* ---------- 空岛床战：下层铺路、上层放东西 ---------- */

  var IT = Engine.ITEM, LAND = Engine.LAND, SKY = Engine.SKY;

  // 从 sources 出发的步数（4 邻）：空格（虚空、陆地）和自己的方块能走，别的东西挡路
  function skyDist(state, p, sources) {
    var topo = state.topo, board = state.board, n = topo.n, d = new Int16Array(n).fill(9999), q = [];
    sources.forEach(function (c) { if (d[c] > 0) { d[c] = 0; q.push(c); } });
    for (var h = 0; h < q.length; h++) {
      var c = q[h], e = topo.edges[c];
      for (var k = 0; k < e.length; k++) {
        var x = e[k];
        if (d[x] <= d[c] + 1) continue;
        if (board[x] !== EMPTY && board[x] !== p) continue;
        d[x] = d[c] + 1;
        q.push(x);
      }
    }
    return d;
  }
  // 床四周（切比雪夫 ≤ r）的格子
  function bedBox(state, pl, r) {
    var seen = {}, out = [];
    pl.bedCells.forEach(function (b) {
      Engine.skyArea(state, b, r).forEach(function (i) { if (!seen[i] && pl.bedCells.indexOf(i) < 0) { seen[i] = 1; out.push(i); } });
    });
    return out;
  }
  function chebOf(cols, a, b) {
    var ax = a % cols, ay = (a - ax) / cols, bx = b % cols, by = (b - bx) / cols;
    return Math.max(Math.abs(ax - bx), Math.abs(ay - by));
  }
  // 每格被几座敌方箭塔、导弹罩着
  function coverMap(state, p) {
    var n = state.topo.n, board = state.board, item = state.sky.item, tur = new Uint8Array(n), mis = new Uint8Array(n);
    for (var i = 0; i < n; i++) {
      if (board[i] < 0 || board[i] === p) continue;
      if (item[i] === IT.TURRET) Engine.skyArea(state, i, SKY.TURRET_RANGE).forEach(function (x) { tur[x]++; });
      else if (item[i] === IT.MISSILE) Engine.skyArea(state, i, SKY.MISSILE_RANGE).forEach(function (x) { mis[x]++; });
    }
    return { tur: tur, mis: mis };
  }
  // 自己的床离最近的敌方方块多远 → 威胁 0..1
  function bedThreat(state, p) {
    var pl = state.players[p], cols = state.topo.cols, board = state.board, best = 99;
    if (!pl.bed) return 0;
    for (var i = 0; i < board.length; i++) {
      if (board[i] < 0 || board[i] === p) continue;
      pl.bedCells.forEach(function (b) { var d = chebOf(cols, i, b); if (d < best) best = d; });
    }
    return Math.max(0, Math.min(1, (7 - best) / 5));
  }

  // 敌方下一手够不够得着 cell（某个能落子的格子离它曼哈顿距离 ≤ 4，一块直条就能连过去）
  function reachable(eneAnchors, cell, cols) {
    var cx = cell % cols, cy = (cell - cx) / cols;
    for (var q = 0; q < eneAnchors.length; q++) {
      var list = eneAnchors[q];
      for (var a = 0; a < list.length; a++) {
        var ax = list[a] % cols, ay = (list[a] - ax) / cols;
        if (Math.abs(ax - cx) + Math.abs(ay - cy) <= 4) return true;
      }
    }
    return false;
  }
  // 这一局面下 p 的情况（决策前算一次）
  function skyContext(state, p) {
    var pl = state.players[p], n = state.topo.n, board = state.board, land = state.sky.land, cols = state.topo.cols;
    var stage = [], ring = [], res = [];
    state.players.forEach(function (q, qi) {
      if (qi === p || q.out || !q.bed) return;
      bedBox(state, q, 2).forEach(function (i) { if (board[i] === EMPTY) stage.push(i); });
      q.bedCells.forEach(function (b) { state.topo.edges[b].forEach(function (e) { if (board[e] === EMPTY && ring.indexOf(e) < 0) ring.push(e); }); });
    });
    for (var i = 0; i < n; i++) if ((land[i] === LAND.DIA || land[i] === LAND.EM) && board[i] === EMPTY) res.push(i);
    var dStage = stage.length ? skyDist(state, p, stage) : null;
    var dRes = res.length ? skyDist(state, p, res) : null;
    var anchors = Engine.skyAnchors(state, p).list;
    var minOf = function (d) { var m = 9999; if (d) anchors.forEach(function (a) { if (d[a] < m) m = d[a]; }); return m; };
    var box = pl.bed ? bedBox(state, pl, 1) : [], boxSet = {}, ringMine = {}, urgent = {};
    box.forEach(function (i) { boxSet[i] = 1; });
    var eneAnchors = state.players.map(function (q, qi) { return qi === p || q.out ? [] : Engine.skyAnchors(state, qi).list; });
    var cover = coverMap(state, p), exposed = {}, tntNear = {};
    // 敌方的 TNT：边贴上去就能拆掉；炸得到自己床的最要紧
    for (var ti = 0; ti < n; ti++) {
      if (board[ti] < 0 || board[ti] === p || state.sky.item[ti] !== IT.TNT) continue;
      var hitsBed = pl.bed && pl.bedCells.some(function (b) { return chebOf(cols, b, ti) <= 1; });
      var hitsMine = Engine.skyArea(state, ti, 1).filter(function (x) { return board[x] === p; }).length;
      var val = hitsBed ? (pl.bedHp > 1 ? 120 : 300) : 3 + 2 * hitsMine;
      state.topo.edges[ti].forEach(function (e) { if (board[e] === EMPTY) tntNear[e] = Math.max(tntNear[e] || 0, val); });
    }
    box.forEach(function (e) {
      // 自己床边一圈的方块没加固、又在敌方箭塔射程里或者敌人够得着：会被打开缺口
      if (board[e] === p && state.sky.item[e] !== IT.FORT && (cover.tur[e] || reachable(eneAnchors, e, cols))) exposed[e] = cover.tur[e] ? 2 : 1;
      if (board[e] !== EMPTY) return;
      ringMine[e] = 1;
      if (reachable(eneAnchors, e, cols)) urgent[e] = 1;
    });
    var ringSet = {}, eneBox = {};
    state.players.forEach(function (q, qi) {
      if (qi === p || !q.bed) return;
      q.bedCells.forEach(function (b) { state.topo.edges[b].forEach(function (e) { ringSet[e] = qi + 1; }); });
      bedBox(state, q, 1).forEach(function (i) { eneBox[i] = 1; });
    });
    return {
      p: p, phase: state.sky.round / state.sky.rounds, left: state.sky.rounds - state.sky.round + 1,
      dStage: dStage, dRes: dRes, curStage: minOf(dStage), curRes: minOf(dRes),
      tntNear: tntNear, box: box, boxSet: boxSet, ringMine: ringMine, urgent: urgent, exposed: exposed, ringSet: ringSet, eneBox: eneBox, threat: bedThreat(state, p), cover: cover, cols: cols
    };
  }

  // 一步落子（不含道具）的快速估值
  function skyQuick(state, p, cells, ctx) {
    var land = state.sky.land, home = state.sky.home, v = 0.35 * cells.length, minS = 9999, minR = 9999, k, defuse = 0;
    for (k = 0; k < cells.length; k++) {
      var c = cells[k];
      if (ctx.tntNear[c] > defuse) defuse = ctx.tntNear[c];             // 拆弹
      if (ctx.eneBox[c]) v += 6;                                        // 挤进敌方床边一圈：下一步就能放 TNT
      if (ctx.dStage && ctx.dStage[c] < minS) minS = ctx.dStage[c];
      if (ctx.dRes && ctx.dRes[c] < minR) minR = ctx.dRes[c];
      if (land[c] === LAND.DIA) v += 3.5;
      else if (land[c] === LAND.EM) v += 5;
      if (ctx.urgent[c]) v += 30;                                       // 床边一圈的空位，敌方下一手就够得着（能放 TNT）
      else if (ctx.boxSet[c]) v += 3 + 6 * ctx.threat;                  // 补自己床边的防线
      else if (home[c] === p) v -= 0.25 + 0.5 * ctx.phase;              // 老在家里铺没用
      if (ctx.cover.tur[c]) v -= 0.6 * Math.min(2, ctx.cover.tur[c]);    // 会被箭塔打掉
      if (!land[c]) v -= 0.05;
    }
    v += defuse;
    var atk = 1.2 + 2.6 * ctx.phase, eco = 1.6 * (1 - ctx.phase);
    if (ctx.curStage < 9999 && minS < 9999) v += atk * Math.max(-2, Math.min(5, ctx.curStage - minS));
    if (ctx.curRes < 9999 && minR < 9999) v += eco * Math.max(-2, Math.min(4, ctx.curRes - minR));
    return v;
  }

  // 落子之后在 at 放 k 值多少（state 已经是落子后的局面）
  function skyItemValue(state, p, k, at, ctx) {
    var board = state.board, item = state.sky.item, land = state.sky.land, cols = ctx.cols, v = 0;
    var risk = 1;
    if (ctx.cover.mis[at] && k !== IT.FORT) risk *= 0.45;
    if (ctx.cover.tur[at]) risk *= 0.6;
    if (k === IT.FORT) {
      if (ctx.exposed[at]) return ctx.exposed[at] === 2 ? 30 : 14;     // 床边会被打开的缺口
      if (!ctx.boxSet[at]) return 0.1;
      return 2 + 9 * ctx.threat;
    }
    if (k === IT.MINER) {
      var per = land[at] === LAND.EM ? SKY.MINER_EM : land[at] === LAND.DIA ? SKY.MINER_DIA : 0;
      return per * Math.min(ctx.left, 10) * 0.9 * (ctx.cover.tur[at] ? 0.5 : 1);
    }
    if (k === IT.TURRET) {
      Engine.skyArea(state, at, SKY.TURRET_RANGE).forEach(function (x) {
        if (board[x] >= 0 && board[x] !== p) v += item[x] === IT.FORT ? 0 : item[x] ? 2.2 : 1.0;
      });
      v = Math.min(v, 3 * 2.2);                           // 只能打 3 次
      var nearBed = state.players[p].bed && state.players[p].bedCells.some(function (b) { return chebOf(cols, b, at) <= 4; });
      if (nearBed) v += 2 + 8 * ctx.threat;
      return v * risk;
    }
    if (k === IT.TNT) {
      var bed = 0;
      Engine.skyArea(state, at, 1).forEach(function (x) {
        if (board[x] < 0 || board[x] === p) return;
        // 敌方床边一圈的防线：炸开缺口，下一手就能挤进去放 TNT
        var breach = ctx.eneBox[x] ? (item[x] === IT.FORT ? 4 : 12) : 0;
        v += (item[x] === IT.FORT ? 0.6 : 1 + (item[x] ? 2.5 : 0)) + breach;
      });
      state.players.forEach(function (q, qi) {
        if (qi === p || !q.bed) return;
        if (q.bedCells.some(function (b) { return chebOf(cols, b, at) <= 1; })) bed += q.bedHp > 1 ? 35 : 70;
      });
      // 四周还有空格、敌人够得着：会被边贴着拆掉
      var open = state.topo.edges[at].filter(function (e) { return board[e] === EMPTY; }).length;
      if (open) risk *= open >= 2 ? 0.35 : 0.6;
      return (v + bed) * risk;
    }
    if (k === IT.MISSILE) {
      var tops = [];
      Engine.skyArea(state, at, SKY.MISSILE_RANGE).forEach(function (x) {
        if (board[x] < 0 || board[x] === p || !item[x]) return;
        tops.push(item[x] === IT.TNT ? (ctx.boxSet[x] ? 30 : 9) : item[x] === IT.TURRET ? 6 : item[x] === IT.MISSILE ? 4 : item[x] === IT.MINER ? 2.5 : 0);
      });
      tops.sort(function (a, b) { return b - a; });
      return (tops[0] || 0) * (ctx.cover.mis[at] ? 0.6 : 1);
    }
    return 0;
  }
  var SKY_COIN_W = 0.9;
  // 这一步配哪件东西最好：{ item, value }（不值得就 item = null）
  function skyBestItem(state, p, cells, ctx) {
    var pl = state.players[p], board = state.board, item = state.sky.item, n = state.topo.n, i;
    for (i = 0; i < cells.length; i++) board[cells[i]] = p;
    var best = null, bestV = 0;
    try {
      var own = [];
      for (i = 0; i < n; i++) if (board[i] === p && !item[i]) own.push(i);
      Object.keys(Engine.ITEM_COST).forEach(function (ks) {
        var k = +ks, cost = Engine.ITEM_COST[k];
        if (pl.coins < cost) return;
        own.forEach(function (at) {
          if (k === IT.MINER && state.sky.land[at] !== LAND.DIA && state.sky.land[at] !== LAND.EM) return;
          var v = skyItemValue(state, p, k, at, ctx) - SKY_COIN_W * cost;
          if (v > bestV) { bestV = v; best = { k: k, at: at }; }
        });
      });
    } finally {
      for (i = 0; i < cells.length; i++) board[cells[i]] = EMPTY;
    }
    return { item: best, value: bestV };
  }

  // 局面对 q 的价值（推演一步之后比较用）：只看床、出局、拆床和威胁，经营交给快速估值
  function skyUtility(state, q, anchors) {
    var pl = state.players[q], cols = state.topo.cols, board = state.board, item = state.sky.item, i;
    if (pl.out) return -400;
    var v = 200 + (pl.bed ? 160 + 100 * pl.bedHp : 0) + 40 * pl.kills + 0.5 * Engine.blocksOf(state, q);
    if (!pl.bed) return v;
    var danger = 0, box = bedBox(state, pl, 1), boxSet = {};
    box.forEach(function (x) { boxSet[x] = 1; });
    // 敌方 TNT：炸得到床（自己的导弹、箭塔在它爆炸前打得掉就好得多），或者把床边一圈炸开
    for (i = 0; i < board.length; i++) {
      if (board[i] < 0 || board[i] === q || item[i] !== IT.TNT) continue;
      var area = Engine.skyArea(state, i, 1);
      if (pl.bedCells.some(function (b) { return area.indexOf(b) >= 0; })) danger = Math.max(danger, (killable(state, q, i) ? 0.2 : 1) * (pl.bedHp > 1 ? 110 : 240));
      else if (area.some(function (x) { return boxSet[x] && board[x] === q && item[x] !== IT.FORT; })) danger = Math.max(danger, 70);
    }
    // 床边一圈的空位，敌方下一手够得着（挤进来就能放 TNT）
    var others = anchors.filter(function (a) { return a.q !== q; }).map(function (a) { return a.list; });
    if (box.some(function (r) { return board[r] === EMPTY && reachable(others, r, cols); })) danger = Math.max(danger, 90);
    return v - danger;
  }
  // q 的导弹、箭塔下回合开始会不会先把 cell 上的东西打掉
  function killable(state, q, cell) {
    var board = state.board, item = state.sky.item;
    for (var i = 0; i < board.length; i++) {
      if (board[i] !== q) continue;
      if (item[i] === IT.MISSILE && Engine.missileTarget(state, q, i) === cell) return true;
      if (item[i] === IT.TURRET && Engine.turretTarget(state, q, i) === cell) return true;
    }
    return false;
  }
  function skyEval(state, p) {
    var anchors = state.players.map(function (pl, q) { return pl.out ? { q: q, list: [] } : { q: q, list: Engine.skyAnchors(state, q).list }; });
    var mine = skyUtility(state, p, anchors), sum = 0, cnt = 0, max = -Infinity;
    state.players.forEach(function (pl, q) {
      if (q === p) return;
      var u = skyUtility(state, q, anchors);
      sum += u; cnt++;
      if (u > max) max = u;
    });
    return mine - (cnt ? 0.55 * sum / cnt + 0.45 * max : 0);
  }

  var SKY_TOP = { normal: 1, hard: 14, expert: 26 };
  function skyChoose(state, level, rng) {
    var p = state.current, moves = Engine.legalMoves(state, p);
    if (!moves.length) return null;
    var ctx = skyContext(state, p), pl = state.players[p];
    if (level === 'easy') {
      var m0 = moves[Math.floor(rng() * moves.length)];
      if (rng() < 0.3) {
        var it0 = skyBestItem(state, p, moveIndices(state, m0), ctx).item;
        if (it0) m0 = Object.assign({}, m0, { item: it0 });
      }
      return m0;
    }
    var scored = moves.map(function (m) {
      var cells = moveIndices(state, m);
      return { m: m, cells: cells, q: skyQuick(state, p, cells, ctx) + rng() * (level === 'normal' ? 1.5 : 0.2) };
    });
    scored.sort(function (a, b) { return b.q - a.q; });
    var top = scored.slice(0, SKY_TOP[level] || 14);
    top.forEach(function (c) {
      var bi = pl.coins > 0 ? skyBestItem(state, p, c.cells, ctx) : { item: null, value: 0 };
      c.item = bi.item;
      c.q2 = c.q + bi.value;
    });
    if (level === 'normal') {
      top.sort(function (a, b) { return b.q2 - a.q2; });
      return Object.assign({}, top[0].m, top[0].item ? { item: top[0].item } : {});
    }
    // 困难、大师：每个候选（带 / 不带道具）真走一步，看推演后的局面
    var best = null, bestV = -Infinity;
    top.forEach(function (c) {
      var opts = c.item ? [c.item, null] : [null];
      opts.forEach(function (it) {
        var s = Engine.cloneState(state);
        var act = { type: 'place', piece: c.m.piece, orient: c.m.orient, x: c.m.x, y: c.m.y };
        if (it) act.item = it;
        if (Engine.applyAction(s, act)) return;
        var v = skyEval(s, p) + c.q + (it ? c.q2 - c.q : 0) + rng() * 0.3;
        if (v > bestV) { bestV = v; best = { m: c.m, item: it }; }
      });
    });
    if (!best) return Object.assign({}, top[0].m);
    return Object.assign({}, best.m, best.item ? { item: best.item } : {});
  }

  function chooseMove(state, level, opts) {
    opts = opts || {};
    var rng = opts.rng || Math.random;
    var p = state.current;
    if (state.sky) return skyChoose(state, level, rng);
    var moves = Engine.legalMoves(state, p);
    if (!moves.length) return null;
    if (moves.length === 1) return moves[0];
    var plan = infectPlan(state, p, moves, level, rng);
    if (plan) {
      if (plan.move) return plan.move;
      if (plan.bonus) opts = Object.assign({}, opts, { bonus: plan.bonus, bonusW: INFECT_W });
      // 机关阵的估值筛过走法时，大师也只在这些走法里比较
      if (plan.moves.length < moves.length && level === 'expert') return chooseHard(state, p, plan.moves, rng, opts);
      moves = plan.moves;
      if (moves.length === 1) return moves[0];
    }
    if (level === 'easy') return chooseEasy(state, p, moves, rng);
    if (level === 'normal') return chooseNormal(state, p, moves, rng);
    // 机关阵：推演看不到炸弹，大师改用困难的估值、多比较一些候选
    if (level === 'expert' && state.blockMode === 'bombs') return chooseHard(state, p, moves, rng, Object.assign({}, opts, { candidates: CANDIDATES_EXPERT_BOMBS }));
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
