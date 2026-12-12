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

  /* ---------- 机关阵：定时机关 ---------- */

  // 点着的机关对 p 值多少（按格子折算）。p 落子之后，引信不到人数的机关会在 p 下一手之前生效（别人可能抢走、推走，打个折）；
  // 引信还够 p 再走一手的，p 还能补救或者加码，再打折。炸掉的棋子回到手上还能重新下，所以只算一部分；
  // 染走的棋子一进一出，算得重；星星直接是分；护盾按护住的格子算一点
  var THREAT_W = { soon: 0.7, later: 0.35, lose: 0.85, paint: 1.5, guard: 0.15 };
  function bombValue(state, p, lead, myT) {
    var n = state.players.length, v = 0, W = Engine.WORD;
    Engine.bombThreats(state).forEach(function (t) {
      var soon = t.fuse < n, w = soon ? THREAT_W.soon : THREAT_W.later, q;
      var mul = t.kind === W.PAINT ? THREAT_W.paint : 1;
      if (t.owner === p) {
        for (q in t.victims) v += w * mul * t.victims[q] * (lead[q] > myT ? 1.0 : 0.6);
        v += w * t.stars + w * THREAT_W.guard * t.guard;
      } else {
        if (t.victims[p]) v -= w * THREAT_W.lose * mul * t.victims[p];
        if (t.stars && t.owner >= 0 && lead[t.owner] >= myT) v -= w * 0.3 * t.stars;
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
    // 空岛床战：困难电脑的估值挑出前几步（带东西），每步往后用普通电脑的下法推演几手，看推演完的局面
    if (state.sky) {
      this.ranked = skyChoose(state, 'expert', this.rng, true).slice(0, SKY_EXPERT.width);
      this.totals = this.ranked.map(function () { return 0; });
      this.seq = []; this.i = 0; this.r = 0;
      this.sky = true;
      if (this.ranked.length < 2) this.i = this.ranked.length;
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
    if (this.sky) {
      this.totals[this.i] += skyRollout(this.state, this.p, this.ranked[this.i].move, this.rng);
      if (++this.r >= SKY_EXPERT.runs) { this.r = 0; this.i++; }
      return;
    }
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
      r.value = self.ranked.length < 2 ? c.score : self.sky ? self.totals[i] / SKY_EXPERT.runs + c.score * SKY_EXPERT.keep : self.totals[i] / o.runs + c.score * o.keep;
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
  /* ---------- 空岛床战：角接铺路、从床发射东西、方块上放东西 ---------- */

  var IT = Engine.ITEM, LAND = Engine.LAND, SKY = Engine.SKY;

  // 每格的八邻（缓存在棋盘拓扑上）
  function nb8(topo) {
    if (!topo._nb8) topo._nb8 = topo.edges.map(function (e, i) { return e.concat(topo.corners[i]); });
    return topo._nb8;
  }
  // 多源广搜（八邻，什么格子都能走）：每格到 sources 的步数
  function skyField(state, sources) {
    var topo = state.topo, nb = nb8(topo), d = new Int16Array(topo.n).fill(9999), q = [];
    sources.forEach(function (c) { if (d[c]) { d[c] = 0; q.push(c); } });
    for (var h = 0; h < q.length; h++) {
      var c = q[h], e = nb[c], dc = d[c] + 1;
      for (var k = 0; k < e.length; k++) if (d[e[k]] > dc) { d[e[k]] = dc; q.push(e[k]); }
    }
    return d;
  }

  // 🤝 2v2：a、b 是不是对手（不分队时别人都是对手）
  function foe(state, a, b) { return Engine.skyFoe(state, a, b); }
  // 队友（没分队时 -1）
  function mateOf(state, p) {
    if (!state.teams) return -1;
    for (var q = 0; q < state.players.length; q++) if (q !== p && state.teams[q] === state.teams[p]) return q;
    return -1;
  }
  var METEOR_DANGER = 0.8;
  // 这一手的背景：没占的资源格、敌人在哪、哪里会被炸 / 被射、床边一圈
  function skyContext(state, p) {
    var pl = state.players[p], topo = state.topo, n = topo.n, board = state.board, sky = state.sky, i;
    var res = [], ems = [], foes = [], danger = new Float32Array(n), tur = new Uint8Array(n), ring = new Uint8Array(n), lane = new Uint8Array(n);
    for (i = 0; i < n; i++) {
      var v = board[i];
      if ((sky.land[i] === LAND.DIA || sky.land[i] === LAND.EM) && v !== p && v !== Engine.BLOCKED) res.push(i);
      if (sky.land[i] === LAND.EM && v !== p && v !== Engine.BLOCKED) ems.push(i);
      if (v >= 0 && foe(state, v, p)) foes.push(i);
      if (sky.fuse[i] > 0 && foe(state, sky.owner[i], p)) {
        var w = sky.fuse[i] <= 1 ? 1 : 0.7;
        Engine.skyArea(state, i, 1).forEach(function (x) { danger[x] = Math.max(danger[x], w); });
      }
      if (sky.item[i] === IT.TURRET && v >= 0 && foe(state, v, p)) Engine.skyArea(state, i, Engine.turretRange(state, i)).forEach(function (x) { tur[x]++; });
    }
    // ☄️ 标好的陨石落点：下回合开始时 3×3 都会被砸掉（基地岛除外），别往那里放东西
    (sky.meteors || []).forEach(function (m) { Engine.skyArea(state, m, 1).forEach(function (x) { if (sky.home[x] < 0) danger[x] = Math.max(danger[x], METEOR_DANGER); }); });
    state.players.forEach(function (q, qi) { if (foe(state, qi, p) && q.bed) q.bedCells.forEach(function (b) { foes.push(b); }); });
    if (pl.bed) pl.bedCells.forEach(function (b) { Engine.skyArea(state, b, 1).forEach(function (x) { if (board[x] === Engine.EMPTY) ring[x] = 1; }); });
    // 发射线：从自己的床出发、一直往前能碰到敌方床的那几条直线（铺满路，TNT 就能滑过去）
    Engine.skyLaunches(state, p).concat(Engine.skyLaunches(state, p, IT.TNT)).forEach(function (L) {
      var line = [], c = L.at;
      while ((c = Engine.skyStep(topo, c, L.dir)) >= 0) {
        if (state.players.some(function (q, qi) { return foe(state, qi, p) && q.bed && q.bedCells.indexOf(c) >= 0; })) { line.forEach(function (x) { lane[x] = 1; }); break; }
        line.push(c);
      }
    });
    // 敌人现在的 TNT 能不能落到我床边：落得到的那条线上自己的方块（换成黑曜石就能挡住）、落点（炮塔打得到就能拦下）
    var guard = new Uint8Array(n), threatened = false, lands = [];
    if (pl.bed) state.players.forEach(function (q, qi) {
      if (!foe(state, qi, p) || !q.bed) return;
      Engine.skyLaunches(state, qi, IT.TNT).forEach(function (L) {
        var f = Engine.skyFlight(state, qi, IT.TNT, L.at, L.dir);
        if (!f) return;
        var near = Engine.skyBedVictims(state, qi, f.land).indexOf(p) >= 0;
        if (!near) return;
        threatened = true;
        lands.push(f.land);
        f.path.forEach(function (x) { if (board[x] === p && !sky.obs[x]) guard[x] = 1; });
      });
      // 弹性 TNT 绕得过黑曜石，只能靠炮塔拦：落点也记上
      if (Engine.canPay(q, Engine.skyCost(state, IT.ELASTIC)) || q.emInc > 0) Engine.skyLaunches(state, qi, IT.ELASTIC).forEach(function (L) {
        var f = Engine.skyFlight(state, qi, IT.ELASTIC, L.at, L.dir);
        if (f && Engine.skyBedVictims(state, qi, f.land).indexOf(p) >= 0) { threatened = true; lands.push(f.land); }
      });
    });
    // 已经落在地上、会炸到我床的敌方 TNT
    var incoming = false;
    if (pl.bed) for (i = 0; i < n; i++) if (sky.fuse[i] > 0 && foe(state, sky.owner[i], p) && Engine.skyBedVictims(state, sky.owner[i], i).indexOf(p) >= 0) incoming = true;
    return {
      p: p, phase: sky.round / sky.rounds, guard: guard, threatened: threatened, lands: lands, incoming: incoming,
      dRes: res.length ? skyField(state, res) : null,
      dEm: ems.length ? skyField(state, ems) : null,
      dFoe: foes.length ? skyField(state, foes) : null,
      danger: danger, tur: tur, ring: ring, lane: lane
    };
  }

  // 落子的快速估值：棋子大小、盖住资源格、往资源 / 敌人那边走、留出的角、床边补位，避开要爆炸 / 被射的地方
  function skyQuick(state, p, cells, ctx) {
    var topo = state.topo, board = state.board, land = state.sky.land, v = 1.0 * cells.length, minR = 9999, minF = 9999, minE = 9999, k;
    var inPiece = {}, seen = {}, mob = 0;
    cells.forEach(function (c) { inPiece[c] = 1; });
    cells.forEach(function (c) {
      if (land[c] === LAND.DIA) v += 5;
      else if (land[c] === LAND.EM) v += 7;
      else if (land[c]) v += 0.15;
      v -= 1.4 * ctx.danger[c] + 0.6 * ctx.tur[c];
      if (ctx.ring[c]) v += ctx.guard[c] || ctx.lane[c] ? 2.5 : 0.9;
      if (ctx.lane[c]) v += 0.15 + 1.2 * ctx.phase;
      if (ctx.dRes && ctx.dRes[c] < minR) minR = ctx.dRes[c];
      if (ctx.dEm && ctx.dEm[c] < minE) minE = ctx.dEm[c];
      if (ctx.dFoe && ctx.dFoe[c] < minF) minF = ctx.dFoe[c];
      var cs = topo.corners[c];
      for (k = 0; k < cs.length; k++) {
        var a = cs[k];
        if (seen[a] || inPiece[a] || board[a] !== Engine.EMPTY) continue;
        seen[a] = 1;
        var e = topo.edges[a], bad = false;
        for (var j = 0; j < e.length && !bad; j++) bad = board[e[j]] === p || inPiece[e[j]];
        if (!bad) mob++;
      }
    });
    if (minR < 9999) v -= 0.35 * Math.min(minR, 30);
    if (minE < 9999) v -= EM_PULL * Math.min(minE, 30);
    if (minF < 9999) v -= (0.06 + 0.16 * ctx.phase) * Math.min(minF, 40);
    v += crateValue(state, cells) + coreValue(state, p, cells);
    return v + 0.22 * Math.min(mob, 14);
  }
  // 💠 能量核心：落进核心区的每格加一点；这一步把核心抢到手（或者保住被追平的核心）再加；离得不远就往那边靠一点
  var CORE_W = { cell: 0.2, take: 1, pull: 0.03, far: 16, util: 1.5 };
  function coreValue(state, p, cells) {
    var core = state.sky.core;
    if (!core || !core.length) return 0;
    var inZone = 0, cols = state.topo.cols, d = 9999, i;
    var x0 = core[0] % cols, y0 = (core[0] - x0) / cols, x1 = core[core.length - 1] % cols, y1 = (core[core.length - 1] - x1) / cols;
    for (i = 0; i < cells.length; i++) {
      var x = cells[i] % cols, y = (cells[i] - x) / cols;
      var dx = x < x0 ? x0 - x : x > x1 ? x - x1 : 0, dy = y < y0 ? y0 - y : y > y1 ? y - y1 : 0, k = Math.max(dx, dy);
      if (!k) inZone++;
      if (k < d) d = k;
    }
    if (!inZone) return d <= CORE_W.far ? -CORE_W.pull * d : 0;
    var cnt = Engine.skyCoreCount(state), other = 0;
    if (state.teams) {
      // 2v2：按队伍合计
      var tc = [0, 0];
      cnt.forEach(function (k, q) { tc[state.teams[q]] += k; });
      cnt = cnt.slice(); cnt[p] = tc[state.teams[p]]; other = tc[1 - state.teams[p]];
    } else cnt.forEach(function (k, q) { if (q !== p && k > other) other = k; });
    var v = CORE_W.cell * inZone;
    if (cnt[p] <= other && cnt[p] + inZone > other) v += CORE_W.take;
    return v;
  }
  // 📦 空投补给：碰到就拿钱；没碰到就往那边靠一点（自对弈调的）
  var CRATE_W = { take: 4.5, pull: 0.3, far: 22, util: 0.3 };
  function crateValue(state, cells) {
    var c = state.sky.crate;
    if (!(c >= 0)) return 0;
    var e = state.topo.edges[c], cols = state.topo.cols, d = 9999;
    for (var i = 0; i < cells.length; i++) {
      if (cells[i] === c || e.indexOf(cells[i]) >= 0) return CRATE_W.take;
      var x = cells[i] % cols, y = (cells[i] - x) / cols, cx = c % cols, cy = (c - cx) / cols;
      d = Math.min(d, Math.max(Math.abs(x - cx), Math.abs(y - cy)));
    }
    return d <= CRATE_W.far ? -CRATE_W.pull * d : 0;
  }

  // 🛡️ 护床罩：打碎别人的罩子值多少（pop）；敌人的 TNT 已经落在床边（incoming）、敌人打得到床边（threat）时自己买罩子值多少；
  //   罩着时局面估值加多少（util）
  var SHIELD_W = { pop: 5, incoming: 11, incomingLast: 20, threat: 0, threatLast: 2, util: 4 };
  // 往 💚 格那边走的力度（自对弈调的：再大就都去抢绿宝石、不修通往敌床的路了）
  var EM_PULL = 0.04;
  // 东西的价钱折算成分
  var COST_W = { c: 0.45, d: 1.1, e: 1.0 };
  function costOf(k, state) {
    var c = Engine.skyCost(state, k);
    return (c.c || 0) * COST_W.c + (c.d || 0) * COST_W.d + (c.e || 0) * COST_W.e;
  }
  // 在 c 爆炸（3×3；床在 5×5 里就算）对 p 值多少：敌方方块、炮塔、资源格、敌方 TNT，最值钱的是床
  function boomValue(state, p, c) {
    var board = state.board, sky = state.sky, v = 0, area = Engine.skyArea(state, c, 1);
    area.forEach(function (x) {
      if (sky.fuse[x] > 0 && x !== c && foe(state, sky.owner[x], p)) v += 1.5;
      var o = board[x];
      if (o < 0 || !foe(state, o, p)) return;
      if (sky.obs[x] > 1) { v += 0.4; return; }
      v += 1 + (sky.item[x] === IT.TURRET ? 3 : 0) + (sky.land[x] === LAND.DIA || sky.land[x] === LAND.EM ? 2 : 0);
    });
    // 罩着 🛡️ 的床：这一下只是把罩子打碎
    Engine.skyBedVictims(state, p, c).forEach(function (qi) { var q = state.players[qi]; v += q.shield > 0 ? SHIELD_W.pop : q.bedHp <= 1 ? 40 : 16; });
    return v;
  }
  // 在 c 染色（3×3）对 p 值多少：敌方方块一进一出，资源格、炮塔另算
  function paintValue(state, p, c) {
    var board = state.board, sky = state.sky, v = 0;
    Engine.skyArea(state, c, 1).forEach(function (x) {
      var o = board[x];
      if (o < 0 || !foe(state, o, p) || sky.obs[x]) return;
      v += 2 + (sky.land[x] === LAND.DIA || sky.land[x] === LAND.EM ? 3 : 0) + (sky.item[x] === IT.TURRET ? 3 : 0);
    });
    return v;
  }
  // 炮塔 x 打不打得到 c（升过级的射程大一格）
  var MAX_RANGE = SKY.TURRET_RANGE + SKY.UPGRADE_RANGE;
  function inRange(state, x, c) {
    var cols = state.topo.cols;
    return Math.max(Math.abs(x % cols - c % cols), Math.abs((x - x % cols) / cols - (c - c % cols) / cols)) <= Engine.turretRange(state, x);
  }
  // TNT 落在 c，能不能撑到爆炸：射程里有没在装填的敌方炮塔就多半会被打掉（装填中的下回合不开炮，正好趁这个空当）
  function tntSurvive(state, p, c) {
    var sky = state.sky, board = state.board, shot = false;
    Engine.skyArea(state, c, MAX_RANGE).forEach(function (x) { if (sky.item[x] === IT.TURRET && board[x] >= 0 && foe(state, board[x], p) && sky.ammo[x] > 0 && !(sky.cool[x] > 0) && inRange(state, x, c)) shot = true; });
    return shot ? 0.15 : 1;
  }
  // 火球打中 c 对 p 值多少：拆掉会炸到自己（尤其是床）的 TNT、打掉炮塔、资源格上的方块、黑曜石掉一层
  function fireValue(state, p, c) {
    if (c < 0) return 0;
    var board = state.board, sky = state.sky, pl = state.players[p], v = 0, o = board[c];
    if (sky.fuse[c] > 0 && foe(state, sky.owner[c], p)) {
      // 打中敌方 TNT 只是晚一回合爆炸：自己有炮塔够得着（多一回合就能射掉）才值钱
      if (sky.fuse[c] > (sky.elas[c] ? Engine.SKY.ELASTIC_FUSE : Engine.SKY.FUSE)) return 0;
      Engine.skyArea(state, c, 1).forEach(function (x) { if (board[x] === p && sky.obs[x] <= 1) v += 0.7; });
      if (Engine.skyBedVictims(state, sky.owner[c], c).indexOf(p) >= 0) v += pl.bedHp <= 1 ? 30 : 12;
      var cover = Engine.skyArea(state, c, MAX_RANGE).some(function (x) { return board[x] === p && sky.item[x] === IT.TURRET && inRange(state, x, c); });
      return v * (cover ? 0.85 : 0.2);
    }
    if (o < 0 || !foe(state, o, p)) return 0;
    var nearBed = state.players.some(function (q, qi) { return foe(state, qi, p) && q.bed && q.bedCells.some(function (b) { return Engine.skyArea(state, b, 2).indexOf(c) >= 0; }); });
    if (sky.obs[c] > 1) return nearBed ? 1.9 : 0.6;
    v = 1 + (sky.item[c] === IT.TURRET ? 3.2 : 0) + (sky.land[c] === LAND.DIA || sky.land[c] === LAND.EM ? 1.6 : 0) + (sky.obs[c] ? 1 : 0) + (nearBed ? 0.4 : 0);
    return v;
  }
  // 搭桥蛋铺出 f.lay 对 p 值多少：每格一点（多一格方块、多几个角好接棋子），盖住资源格多给，离敌方的床近了也多给
  var EGG_W = { cell: 0.3, res: 2.4, road: 0.3 };
  function eggValue(state, p, f) {
    var sky = state.sky, cols = state.topo.cols, v = 0;
    f.lay.forEach(function (x) { v += EGG_W.cell + (sky.land[x] === LAND.DIA || sky.land[x] === LAND.EM ? EGG_W.res : 0); });
    var dist = function (c) {
      var d = 99, x = c % cols, y = (c - x) / cols;
      state.players.forEach(function (q, qi) {
        if (!foe(state, qi, p) || !q.bed) return;
        q.bedCells.forEach(function (b) { var bx = b % cols; d = Math.min(d, Math.max(Math.abs(bx - x), Math.abs((b - bx) / cols - y))); });
      });
      return d;
    };
    return v + EGG_W.road * Math.max(0, dist(f.at) - dist(f.land));
  }
  // 从床发射的最好一件（新棋子 cells 算作已经放下）：{ item, value }（value 已扣掉价钱）
  function skyLaunchItem(state, p, cells, rng) {
    var pl = state.players[p], board = state.board, best = { item: null, value: 0 };
    if (!pl.bed) return best;
    var put = cells.filter(function (c) { return board[c] === Engine.EMPTY; });
    put.forEach(function (c) { board[c] = p; });
    // TNT 从炮塔打，别的从床 / 基地岛扔：两组发射点都试（skyFlight 会挡掉发射点不对的）
    Engine.skyLaunches(state, p).concat(Engine.skyLaunches(state, p, IT.TNT)).forEach(function (L) {
      [IT.ELASTIC, IT.TNT, IT.PAINT, IT.FIRE, IT.EGG].forEach(function (k) {
        if (!Engine.canPay(pl, Engine.skyCost(state, k))) return;
        var f = Engine.skyFlight(state, p, k, L.at, L.dir);
        if (!f) return;
        // TNT 引信 2 回合、弹性 TNT 1 回合：中间都可能被炮塔打掉（弹性 TNT 少等一轮，折得少一点）
        var raw = k === IT.EGG ? eggValue(state, p, f) : k === IT.FIRE ? fireValue(state, p, f.hit) : k === IT.PAINT ? paintValue(state, p, f.land) : boomValue(state, p, f.land) * (k === IT.TNT ? 0.75 : 0.9) * tntSurvive(state, p, f.land);
        if (raw < 1.5) return;
        var v = raw - costOf(k, state) + (rng ? rng() * 0.05 : 0);     // 同样好的几个发射：随机挑，免得总挑编号小（偏某个方位）的那个
        if (v > best.value) best = { item: { k: k, at: L.at, dir: L.dir }, value: v };
      });
    });
    put.forEach(function (c) { board[c] = Engine.EMPTY; });
    return best;
  }
  // 放在方块上的最好一件（黑曜石 / 炮塔，按现在的局面算一次）：{ item, value }
  function skyStaticItem(state, p, ctx, rng) {
    var pl = state.players[p], board = state.board, sky = state.sky, n = state.topo.n, best = { item: null, value: 0 }, i;
    var canObs = Engine.canPay(pl, Engine.skyCost(state, IT.OBSIDIAN)), canTur = Engine.canPay(pl, Engine.skyCost(state, IT.TURRET)) && Engine.turretsOf(state, p) < SKY.TURRET_MAX;
    if (pl.bed && !(pl.shield > 0) && Engine.canPay(pl, Engine.skyCost(state, IT.SHIELD))) {
      var last = pl.bedHp <= 1;
      var sv = ctx.incoming ? (last ? SHIELD_W.incomingLast : SHIELD_W.incoming) : ctx.threatened ? (last ? SHIELD_W.threatLast : SHIELD_W.threat) * (0.5 + ctx.phase) : 0;
      sv -= costOf(IT.SHIELD, state);
      if (sv > best.value) best = { item: { k: IT.SHIELD, at: pl.bedCells[0] }, value: sv };
    }
    var canUp = Engine.canPay(pl, Engine.skyCost(state, IT.UPGRADE));
    if (!canObs && !canTur && !canUp) return best;
    var bedD = pl.bed ? skyField(state, pl.bedCells) : null, threat = 0.35 + 0.65 * ctx.phase;
    for (i = 0; i < n; i++) {
      if (board[i] !== p) continue;
      if (canObs && !sky.obs[i] && sky.home[i] === p) {
        var v = 0;
        if (ctx.guard[i]) v += 9;
        else if (ctx.lane[i] && bedD && bedD[i] <= 1) v += 3.5;
        else if (bedD && bedD[i] <= 1) v += 1.6; else if (bedD && bedD[i] <= 2) v += 0.8;
        if (sky.land[i] === LAND.DIA || sky.land[i] === LAND.EM) v += 1.5;
        if (sky.item[i] === IT.TURRET) v += 1.2;
        v = v * threat + 2.2 * ctx.danger[i] - costOf(IT.OBSIDIAN, state) + (rng ? rng() * 0.05 : 0);   // 同分随机挑，不偏方位
        if (v > best.value) best = { item: { k: IT.OBSIDIAN, at: i }, value: v };
      }
      if (canTur && !sky.item[i]) {
        var cnt = 0;
        Engine.skyArea(state, i, SKY.TURRET_RANGE).forEach(function (x) { if (board[x] >= 0 && foe(state, board[x], p)) cnt++; });
        if (cnt < 2 && !ctx.lands.length && !pl.bed) continue;
        var cover = ctx.lands.some(function (l) { return Engine.skyArea(state, l, SKY.TURRET_RANGE).indexOf(i) >= 0; });
        var tv = Math.min(cnt, SKY.TURRET_AMMO) * 0.95 + (bedD && bedD[i] <= 6 ? 1 : 0) + (cover ? 8 : 0) - 1.4 * ctx.danger[i] - costOf(IT.TURRET, state) + (rng ? rng() * 0.05 : 0);
        tv += TURRET_PAD * padValue(state, p, i);
        if (tv > best.value) best = { item: { k: IT.TURRET, at: i }, value: tv };
      }
      if (canUp && sky.item[i] === IT.TURRET && !(sky.lv[i] >= 2)) {
        // ⬆️ 升级：射程大一圈能多打几格敌方方块、炮弹补满；守着床（敌人会往床边打 TNT）时更值
        var c1 = 0, c2 = 0, cols = state.topo.cols;
        Engine.skyArea(state, i, MAX_RANGE).forEach(function (x) {
          if (!(board[x] >= 0 && foe(state, board[x], p)) && !(sky.fuse[x] > 0 && foe(state, sky.owner[x], p))) return;
          c2++;
          if (Math.max(Math.abs(x % cols - i % cols), Math.abs((x - x % cols) / cols - (i - i % cols) / cols)) <= SKY.TURRET_RANGE) c1++;
        });
        var uv = UPGRADE_W.shot * (Math.min(c2, SKY.TURRET_AMMO + SKY.UPGRADE_AMMO) - Math.min(c1, sky.ammo[i])) +
          (bedD && bedD[i] <= 4 ? UPGRADE_W.guard * (0.5 + ctx.phase) : 0) - costOf(IT.UPGRADE, state) + (rng ? rng() * 0.05 : 0);
        var pad0 = padValue(state, p, i), lv0 = sky.lv[i];
        sky.lv[i] = 2;
        uv += UPGRADE_W.pad * Math.max(0, padValue(state, p, i) - pad0);
        sky.lv[i] = lv0;
        if (uv > best.value) best = { item: { k: IT.UPGRADE, at: i }, value: uv };
      }
    }
    return best;
  }

  // ⬆️ 炮塔升级：多打到一个目标值多少（shot），炮塔守着床时另加（guard，越到后面越值）
  var UPGRADE_W = { shot: 0.95, guard: 1, pad: 0.5 };
  // 炮塔也是 TNT 的发射台：假如在 i 有一座炮塔，从这里八个方向打 TNT，最好的一发值多少
  var TURRET_PAD = 0.25;
  function padValue(state, p, i) {
    var sky = state.sky, had = sky.item[i], best = 0;
    if (!state.players[p].bed) return 0;
    sky.item[i] = IT.TURRET;
    for (var d = 0; d < 8; d++) {
      var f = Engine.skyFlight(state, p, IT.TNT, i, d);
      if (f) best = Math.max(best, boomValue(state, p, f.land));
    }
    sky.item[i] = had;
    return best;
  }

  // 局面估值：方块、床、拆床、收入和存货，减去要挨炸的
  function skyUtility(state, q) {
    var pl = state.players[q];
    if (pl.out) return -60 + pl.kills * 15;
    var inc = Engine.skyIncome(state, q), board = state.board, sky = state.sky, u = 0, n = state.topo.n, i;
    u += Engine.blocksOf(state, q) + pl.kills * 15 + (pl.bed ? 22 + 7 * pl.bedHp + (pl.shield > 0 ? SHIELD_W.util : 0) : 0);
    u += 3.5 * (inc.d + inc.e) + 0.2 * pl.coins + 0.5 * pl.dia + 0.6 * pl.em;
    for (i = 0; i < n; i++) {
      if (!(sky.fuse[i] > 0) || !foe(state, sky.owner[i], q)) continue;
      Engine.skyArea(state, i, 1).forEach(function (x) { if (board[x] === q && sky.obs[x] <= 1) u -= 0.6; });
      if (pl.bed && Engine.skyBedVictims(state, sky.owner[i], i).indexOf(q) >= 0) u -= pl.shield > 0 ? 2 : 12;
    }
    u -= CRATE_W.util * crateDist(state, q);
    if (Engine.skyCoreOwner(state) === q) u += CORE_W.util;
    return u;
  }
  // 这家离 📦 最近的方块有几格（没箱子、太远都按 CRATE_W.far 算，免得往天边拽）
  function crateDist(state, q) {
    var c = state.sky.crate, board = state.board, cols = state.topo.cols;
    if (!(c >= 0)) return 0;
    var cx = c % cols, cy = (c - cx) / cols, d = CRATE_W.far;
    for (var i = 0; i < board.length; i++) {
      if (board[i] !== q) continue;
      var x = i % cols, y = (i - x) / cols, k = Math.max(Math.abs(x - cx), Math.abs(y - cy));
      if (k < d) d = k;
    }
    return d - CRATE_W.far;
  }
  // 2v2 时队友的局面也算进自己这边（TEAM_W 倍）
  var TEAM_W = 0.8;
  function skyEval(state, p) {
    var mine = skyUtility(state, p), max = -Infinity, sum = 0, cnt = 0, mate = mateOf(state, p);
    if (mate >= 0) mine += TEAM_W * skyUtility(state, mate);
    state.players.forEach(function (pl, q) {
      if (!foe(state, q, p)) return;
      var u = skyUtility(state, q);
      sum += u; cnt++;
      if (u > max) max = u;
    });
    return cnt ? mine - 0.6 * max - 0.4 * sum / cnt : mine;
  }

  var SKY_TOP = { normal: 6, hard: 12, expert: 20 };
  // 大师推演：前 width 步各推演 runs 次，每次往后走 plies 手（每家都按普通电脑下），看完的局面；再加上 keep 倍的困难估值
  // 自对弈（2 人局）：width 6 / runs 2 / rounds 2 / keep 0 赢普通 58%，width 10 / runs 4 / rounds 1 / keep 0.3 赢 58%，这组 75%
  var SKY_EXPERT = { width: 8, runs: 3, rounds: 2, rounds4: 1, keep: 0.5 };
  // 困难电脑：也推演，但只看前 width 步、每步一次（快，不用分步）。自对弈对普通电脑：5/1/1 赢 56%，6/2/1 赢 58%，这组 62%
  var SKY_HARD_SEARCH = { width: 5, runs: 1, rounds: 2, rounds4: 1, keep: 0.5 };
  function skyHard(state, rng) {
    var ranked = skyChoose(state, 'hard', rng, true), p = state.current;
    if (ranked.length < 2) return ranked.length ? ranked[0].move : null;
    var best = null, bestV = -Infinity, cfg = SKY_HARD_SEARCH;
    ranked.slice(0, cfg.width).forEach(function (c) {
      var v = 0;
      for (var r = 0; r < cfg.runs; r++) v += skyRollout(state, p, c.move, rng, cfg);
      v = v / cfg.runs + cfg.keep * c.score;
      if (v > bestV) { bestV = v; best = c.move; }
    });
    return best;
  }
  function skyRollout(state, p, move, rng, cfg) {
    cfg = cfg || SKY_EXPERT;
    var s = Engine.cloneState(state), n = s.players.length;
    if (Engine.applyAction(s, Object.assign({ type: 'place' }, move))) return -1e6;
    // 推到自己再轮到 rounds 次为止（中间每家按普通电脑下；自己的回合也照这样下）
    var rounds = n > 2 ? cfg.rounds4 : cfg.rounds;      // 人多时一手就要等很久，少推一轮
    for (var back = 0, k = 0; !s.over && k < 4 * n * rounds; k++) {
      if (s.current === p && ++back >= rounds) break;
      var m = skyChoose(s, 'normal', rng);
      if (Engine.applyAction(s, m ? Object.assign({ type: 'place' }, m) : { type: 'resign' })) break;
    }
    return skyEval(s, p);
  }
  // 困难电脑：走一步后的局面估值（ev 倍）加上这步的快估值（q 倍）。试过 ev 0 / 0.3、q 1，对普通电脑都还是五五开
  var SKY_HARD = { ev: 1, q: 0.5 };
  // all 为真时返回困难电脑排好的全部候选 [{ move, score }]（大师拿去推演）
  function skyChoose(state, level, rng, all) {
    var p = state.current, moves = Engine.legalMoves(state, p);
    if (!moves.length) return all ? [] : null;
    var ctx = skyContext(state, p);
    var withItem = function (m, it) { return it ? Object.assign({}, m, { item: it }) : Object.assign({}, m); };
    if (level === 'easy') {
      var m0 = moves[Math.floor(rng() * moves.length)];
      if (rng() < 0.4) {
        var a = skyLaunchItem(state, p, moveIndices(state, m0), rng), b = skyStaticItem(state, p, ctx, rng);
        return withItem(m0, (a.value >= b.value ? a : b).item);
      }
      return withItem(m0, null);
    }
    var scored = moves.map(function (m) {
      var cells = moveIndices(state, m);
      return { m: m, cells: cells, q: skyQuick(state, p, cells, ctx) + rng() * (level === 'normal' ? 1.2 : 0.2) };
    });
    scored.sort(function (x, y) { return y.q - x.q; });
    var top = scored.slice(0, SKY_TOP[level] || 12);
    var st = skyStaticItem(state, p, ctx, rng);
    top.forEach(function (c) {
      var li = skyLaunchItem(state, p, c.cells, rng);
      var bi = li.value >= st.value ? li : st;
      c.item = bi.item;
      c.q2 = c.q + bi.value;
    });
    if (level === 'normal') {
      top.sort(function (x, y) { return y.q2 - x.q2; });
      return withItem(top[0].m, top[0].item);
    }
    // 困难、大师：每个候选（带 / 不带东西）真走一步（对手的回合开始也结算了），看局面
    var ranked = [];
    top.forEach(function (c) {
      (c.item ? [c.item, null] : [null]).forEach(function (it) {
        var s = Engine.cloneState(state);
        var act = { type: 'place', piece: c.m.piece, orient: c.m.orient, x: c.m.x, y: c.m.y };
        if (it) act.item = it;
        if (Engine.applyAction(s, act)) return;
        var v = SKY_HARD.ev * skyEval(s, p) + SKY_HARD.q * c.q + (it ? c.q2 - c.q : 0) + rng() * 0.3;
        ranked.push({ move: withItem(c.m, it), score: v });
      });
    });
    if (!ranked.length) return withItem(top[0].m, null);
    ranked.sort(function (x, y) { return y.score - x.score; });
    return all ? ranked : ranked[0].move;
  }

  function chooseMove(state, level, opts) {
    opts = opts || {};
    var rng = opts.rng || Math.random;
    var p = state.current;
    if (state.sky) return level === 'expert' ? chooseExpert(state, p, null, rng, opts) : level === 'hard' ? skyHard(state, rng) : skyChoose(state, level, rng);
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
    SKY_EXPERT: SKY_EXPERT,
    SKY_HARD_SEARCH: SKY_HARD_SEARCH,
    CORE_W: CORE_W,
    chooseMove: chooseMove,
    rankMoves: rankMoves,
    ExpertSearch: ExpertSearch,
    _infectPlan: infectPlan,
    // 暴露给调参脚本
    _weights: { NORMAL_W: NORMAL_W, HARD_QUICK_W: HARD_QUICK_W, HARD_DEEP_W: HARD_DEEP_W }
  };
});
