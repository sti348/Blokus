/*
 * 空岛床战的对局数据：从一局的事件里数出每个人拆了几张床、打了几次床、炸掉几格、
 * 拦下几颗 TNT、用了几件道具，评出 MVP 和几个小奖项，给结算画面用。
 * 只读局面，不改任何东西。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./engine.js'));
  else root.BlokusSkyStats = factory(root.BlokusEngine);
})(typeof self !== 'undefined' ? self : this, function (Engine) {
  'use strict';

  // MVP 的分：拆床最重，其次是打床、拦 TNT、炸格子；活到最后加一点
  var MVP_W = { beds: 12, hits: 4, stops: 2, blocks: 1, painted: 0.5, alive: 5 };

  function skyStats(state) {
    if (!state || !state.sky) return null;
    var n = state.players.length, out = [];
    for (var i = 0; i < n; i++) {
      var pl = state.players[i];
      out.push({ player: i, crates: 0, beds: 0, hits: 0, blocks: 0, stops: 0, painted: 0, items: 0, used: {}, taken: 0, lost: 0,
        bed: !!pl.bed, hp: pl.bed ? pl.bedHp || 0 : 0, alive: !pl.out });
    }
    var sum = { booms: 0, beds: 0, crates: 0, rounds: Math.min(state.sky.round, state.sky.rounds) };
    var enemy = function (by, q) { return by >= 0 && by < n && q >= 0 && q < n && q !== by; };
    // 炸掉/打掉一格别人的方块（还剩几层的黑曜石不算）
    function knock(by, h) {
      if (h.tnt) { if (enemy(by, h.owner)) out[by].stops++; return; }
      if (h.obs != null) return;
      if (enemy(by, h.owner)) { out[by].blocks++; out[h.owner].lost++; }
    }
    state.events.forEach(function (ev) {
      var p = ev.player;
      if (ev.type === 'launch' || ev.type === 'item') {
        if (p >= 0 && p < n) { out[p].items++; out[p].used[ev.item] = (out[p].used[ev.item] || 0) + 1; }
      } else if (ev.type === 'boom') {
        sum.booms++;
        (ev.hits || []).forEach(function (h) { knock(p, h); });
      } else if (ev.type === 'shot') {
        knock(p, { owner: ev.owner, tnt: ev.tnt, obs: ev.obs });
      } else if (ev.type === 'fire') {
        if (ev.cell >= 0) knock(p, { owner: ev.owner, tnt: ev.tnt, obs: ev.obs });
      } else if (ev.type === 'loot') {
        sum.crates++;
        if (p >= 0 && p < n) out[p].crates++;
      } else if (ev.type === 'paint') {
        if (p >= 0 && p < n) out[p].painted += (ev.cells || []).length;
      } else if (ev.type === 'shield') {
        // 护床罩挡下一次炸床，算罩子主人的一次拦截
        if (enemy(p, ev.victim)) out[ev.victim].stops++;
      } else if (ev.type === 'bedhit') {
        if (enemy(p, ev.victim)) out[p].hits++;
        if (ev.victim >= 0 && ev.victim < n) out[ev.victim].taken++;
      } else if (ev.type === 'bed') {
        sum.beds++;
        if (enemy(p, ev.victim)) { out[p].beds++; out[p].hits++; }
        if (ev.victim >= 0 && ev.victim < n) out[ev.victim].taken++;
      }
    });
    // 名次：同分时名次靠前的人拿奖
    var rank = {};
    Engine.standings(state).forEach(function (r) { rank[r.index] = r.rank; });
    out.forEach(function (s) {
      s.rank = rank[s.player] || n;
      s.mvp = s.beds * MVP_W.beds + s.hits * MVP_W.hits + s.stops * MVP_W.stops + s.blocks * MVP_W.blocks +
        s.painted * MVP_W.painted + (s.alive ? MVP_W.alive : 0);
    });
    function best(key, ok) {
      var top = null;
      out.forEach(function (s) {
        if (ok && !ok(s)) return;
        if (!(s[key] > 0)) return;
        if (!top || s[key] > top[key] || (s[key] === top[key] && s.rank < top.rank)) top = s;
      });
      return top;
    }
    var mvp = best('mvp');
    var awards = [];
    function award(id, key, ok) {
      var s = best(key, ok);
      if (s) awards.push({ id: id, player: s.player, value: s[key] });
    }
    award('beds', 'beds');
    award('blocks', 'blocks');
    award('stops', 'stops');
    award('items', 'items');
    // 铁床：床撑到最后、血最多的
    award('iron', 'hp', function (s) { return s.bed; });
    return { players: out, mvp: mvp ? mvp.player : -1, awards: awards, sum: sum };
  }

  return { skyStats: skyStats, MVP_W: MVP_W };
});
