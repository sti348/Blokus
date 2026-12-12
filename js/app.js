/*
 * 角斗士棋界面：开局设置、联机房间、棋盘绘制（方格 / 三角格）、人机交互、电脑回合调度、存档。
 */
// 先等游戏平台（CrazyGames SDK）初始化好再启动；不在平台上时立即启动
(function (start) {
  var P = window.BlokusPlatform;
  if (P) P.init().then(start, start);
  else start();
})(function () {
  'use strict';

  var Pieces = BlokusPieces;
  var Engine = BlokusEngine;
  var AI = BlokusAI;
  var LLM = BlokusLLM;
  var Online = BlokusOnline;
  var Net = BlokusNet;
  var Record = BlokusRecord;
  var I18n = BlokusI18n;
  var t = I18n.t;
  var EMPTY = Engine.EMPTY;

  var MODE_LIST = ['classic', 'duo', 'trigon', 'gemblo', 'cube', 'prism', 'infect', 'siege'];
  // 机关阵一张卡片、三种棋盘：方格（infect）、三角块（infect3）、宝石阵（infect6）
  var INFECT_BOARDS = ['infect', 'infect3', 'infect6'];
  var BOARD_NAME = { infect: 'classic', infect3: 'trigon', infect6: 'gemblo' };
  var VARIANT_KEY = { infect: 'variant.square', infect3: 'variant.tri', infect6: 'variant.hex' };
  var ALL_MODES = MODE_LIST.concat(['infect3', 'infect6']);
  // 模式落在哪张卡片上
  function cardOf(mode) { return INFECT_BOARDS.indexOf(mode) >= 0 ? 'infect' : mode; }
  var LEVELS = ['easy', 'normal', 'hard', 'expert', 'llm'];
  var SPEED_MS = { fast: 200, normal: 550, slow: 1100 };
  var View3D = BlokusView3D;
  var STORE_PREFS = 'blokus.prefs.v1';
  var STORE_SAVE = 'blokus.save.v1';
  var STORE_ONLINE = 'blokus.online.v1';
  var STORE_TOKENS = 'blokus.tokens.v1';
  var STORE_LLM = 'blokus.llm.v1';
  var STORE_RECORDS = 'blokus.records.v1';
  var STORE_TOURS = 'blokus.tours.v1';
  var STORE_CAREER = 'blokus.skyCareer.v1';
  var STORE_SKIN = 'blokus.skyBedSkin.v1';
  var STORE_TIPS = 'blokus.skyTips.v1';
  var STORE_DAILY = 'blokus.skyDaily.v1';
  var Platform = window.BlokusPlatform || {
    gameplay: function () {}, muted: function () { return false; }, locale: function () { return null; },
    endOfGameAd: function () { return Promise.resolve('none'); }, happytime: function () {}, loaded: function () {},
    inviteRoom: function () { return null; }, instantMultiplayer: function () { return false; }, onJoinRoom: function () {},
    updateRoom: function () {}, username: function () { return Promise.resolve(null); },
    store: function () { try { return window.localStorage; } catch (e) { return null; } },
    crazyGames: false, active: false
  };
  // 只存在这台设备上的键：大模型密钥、联机身份和房间；其余（偏好、引导、记录、未下完的局）在游戏平台上随账号同步
  // 大模型电脑（需要填自己的接口和密钥）在 CrazyGames 上不提供
  var LLM_ON = !Platform.crazyGames;
  var LEVEL_CHOICES = LLM_ON ? LEVELS : LEVELS.filter(function (lv) { return lv !== 'llm'; });
  var DEVICE_ONLY = {};
  DEVICE_ONLY[STORE_LLM] = DEVICE_ONLY[STORE_TOKENS] = DEVICE_ONLY[STORE_ONLINE] = true;
  function storeFor(key) {
    if (DEVICE_ONLY[key]) { try { return window.localStorage; } catch (e) { return null; } }
    return Platform.store();
  }
  var RECORD_LIMIT = 60;
  var REDUCED_MOTION = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var DROP_MS = REDUCED_MOTION ? 0 : 240;
  // 平面棋盘的落子动画：整块棋子放下去
  var PLACE_MS = REDUCED_MOTION ? 0 : 300;
  // 落子动画里棋子落到棋盘上的时刻（占整段的比例），之后只剩轻轻一压
  var LAND_T = 0.6;
  var ANCHOR_MS = REDUCED_MOTION ? 0 : 360;

  // 重新触发一次性的 CSS 动画
  function replayClass(el, cls) {
    if (!el || REDUCED_MOTION) return;
    el.classList.remove(cls);
    void el.offsetWidth;
    el.classList.add(cls);
  }

  function animMs(state) { return state && state.topo.dims === 3 ? DROP_MS : PLACE_MS; }
  // 机关阵：棋子落下后，被推开的炸弹再滑一会儿
  var SLIDE_MS = REDUCED_MOTION ? 0 : 380;
  // 机关阵的爆炸火光；空岛床战：放东西、拆 TNT、开火、爆炸、坠落
  var FX_MS = REDUCED_MOTION ? 0 : 650;
  var SKY_FX_MS = REDUCED_MOTION ? 0 : 950;
  function lastSinks(state) { return state && state.lastMove && state.lastMove.changes ? state.lastMove.changes.filter(function (c) { return c.sink; }) : []; }
  function animTotal(state) {
    var lm = state && state.lastMove;
    if (!lm || state.topo.dims === 3) return animMs(state);
    if (lm.sky && lm.sky.length) return animMs(state) + SKY_FX_MS;
    if (lm.booms && lm.booms.length) return animMs(state) + Math.max(FX_MS, SLIDE_MS);
    return animMs(state) + (lm.pushes || lm.lit ? SLIDE_MS : 0);
  }
  function easeOutBack(x) { var c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2); }

  function $(id) { return document.getElementById(id); }

  function load(key) {
    try { return JSON.parse(storeFor(key).getItem(key)); } catch (e) { return null; }
  }
  function save(key, value) {
    try {
      var st = storeFor(key);
      if (value === null) st.removeItem(key);
      else st.setItem(key, JSON.stringify(value));
    } catch (e) { /* 存储不可用时忽略 */ }
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }

  /* ================= 多语言 ================= */

  // 拼进 innerHTML 的译文：参数先转义（数字保留，用来选复数形式）
  function th(key, params) {
    var safe = {};
    for (var k in params) {
      if (Object.prototype.hasOwnProperty.call(params, k)) safe[k] = typeof params[k] === 'number' ? params[k] : escapeHtml(params[k]);
    }
    return t(key, safe);
  }

  function colorName(color) { return t('color.' + color); }
  function modeLabel(mode) { return mode === 'infect3' || mode === 'infect6' ? t('mode.infect') + ' · ' + t(VARIANT_KEY[mode]) : t('mode.' + mode); }
  function layoutSeed() { return 1 + Math.floor(Math.random() * 2147483646); }
  function levelLabel(level) { return t('level.' + level); }
  function joinNames(list) { return list.join(t('list.sep')); }
  function pieceName(piece) { return piece.label ? t(piece.label.key, { letter: piece.label.letter }) : piece.name; }

  // 联机与房间操作出错时给人看的说明（服务器只给错误码时按码翻译）
  function errText(err) {
    var code = err && err.code;
    if (code && I18n.has('err.' + code)) return t('err.' + code);
    if (code && /^http_\d+$/.test(code)) return t('err.http', { status: code.slice(5) });
    if (code === 'quota_exceeded' || code === 'resource_exhausted') return t('err.quota');
    if (code === 'unavailable') return t('err.sync');
    return (err && err.message) || t('err.sync');
  }

  // 座位上保存的默认名字（电脑、托管、“你”“玩家2”等，存的是中文）按当前语言显示；玩家自己起的名字原样显示
  function nameOf(pl) {
    var name = pl.name || '';
    if (pl.type === 'ai') {
      if (!name || /方电脑$/.test(name)) return t('seat.aiName', { color: colorName(pl.color) });
      var hosted = /^(.*)（托管）$/.exec(name);
      if (hosted) return t('seat.hosted', { name: hosted[1] });
    }
    if (!name || name === '玩家') return t('player.default');
    if (name === '房主') return t('lobby.host');
    if (name === '你') return t('seat.you');
    var numbered = /^玩家(\d+)$/.exec(name);
    if (numbered) return t('seat.player', { n: +numbered[1] });
    return name;
  }

  function sameCell(a, b) { return !!a && !!b && a.x === b.x && a.y === b.y && a.z === b.z; }
  function copyCell(c) { return c.z === undefined ? { x: c.x, y: c.y } : { x: c.x, z: c.z }; }

  /* ================= 主题颜色 ================= */

  var palette = { colors: {} };
  var themeVersion = 0;

  function readPalette() {
    var cs = getComputedStyle(document.documentElement);
    function get(n) { return cs.getPropertyValue(n).trim(); }
    palette = {
      frame: get('--board-frame'),
      cell: get('--board-cell'),
      groove: get('--board-groove'),
      ink: get('--ink'),
      bg: get('--bg'),
      danger: get('--danger'),
      colors: {
        blue: get('--p-blue'),
        yellow: get('--p-yellow'),
        red: get('--p-red'),
        green: get('--p-green'),
        violet: get('--p-violet'),
        orange: get('--p-orange')
      }
    };
    themeVersion++;
  }

  function onThemeChange() {
    readPalette();
    if (game.view) game.view.draw();
    if (demo.view) demo.view.draw();
  }

  // 主题只看自己的设置（默认浅色），不跟随系统或外层页面
  function applyTheme() {
    var dark = prefs.theme === 'dark';
    document.documentElement.setAttribute('data-scheme', dark ? 'dark' : 'light');
    $('theme-btn').setAttribute('aria-pressed', dark ? 'true' : 'false');
    $('opt-dark').checked = dark;
  }

  function setTheme(dark) {
    prefs.theme = dark ? 'dark' : 'light';
    savePrefs();
    applyTheme();
    onThemeChange();
  }

  /* ================= 多边形工具 ================= */

  function polyCentroid(poly) {
    var x = 0, y = 0;
    poly.forEach(function (v) { x += v[0]; y += v[1]; });
    return [x / poly.length, y / poly.length];
  }

  // 正多边形的内切圆半径（中心到各边的最短距离）
  function inradius(poly, c) {
    var r = Infinity;
    for (var k = 0; k < poly.length; k++) {
      var a = poly[k], b = poly[(k + 1) % poly.length];
      var dx = b[0] - a[0], dy = b[1] - a[1];
      var d = Math.abs(dx * (a[1] - c[1]) - dy * (a[0] - c[0])) / (Math.sqrt(dx * dx + dy * dy) || 1);
      if (d < r) r = d;
    }
    return r;
  }

  function shrink(poly, c, f) {
    return poly.map(function (v) { return [c[0] + (v[0] - c[0]) * f, c[1] + (v[1] - c[1]) * f]; });
  }

  function pathPoly(g, poly) {
    g.beginPath();
    g.moveTo(poly[0][0], poly[0][1]);
    for (var k = 1; k < poly.length; k++) g.lineTo(poly[k][0], poly[k][1]);
    g.closePath();
  }

  function pointInPoly(x, y, poly) {
    var inside = false;
    for (var i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      var xi = poly[i][0], yi = poly[i][1], xj = poly[j][0], yj = poly[j][1];
      if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  }

  /* ================= 棋盘绘制 ================= */

  // 一格塑料棋子：斜面高光 + 内凸台（方格、三角格通用）
  function makeTile(color, poly, w, h) {
    var c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    var g = c.getContext('2d');
    var cen = polyCentroid(poly);
    var r = inradius(poly, cen);
    var gap = Math.max(0.6, r * 0.1);
    var outer = shrink(poly, cen, (r - gap) / r);
    var inner = shrink(outer, cen, 0.72);
    pathPoly(g, outer);
    g.fillStyle = color;
    g.fill();
    for (var k = 0; k < outer.length; k++) {
      var a = outer[k], b = outer[(k + 1) % outer.length];
      var a2 = inner[k], b2 = inner[(k + 1) % inner.length];
      var dx = b[0] - a[0], dy = b[1] - a[1], len = Math.sqrt(dx * dx + dy * dy) || 1;
      var light = (dy / len) * -0.55 + (-dx / len) * -0.83;
      g.beginPath();
      g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); g.lineTo(b2[0], b2[1]); g.lineTo(a2[0], a2[1]);
      g.closePath();
      g.fillStyle = light > 0 ? 'rgba(255,255,255,' + (0.36 * light).toFixed(3) + ')' : 'rgba(0,0,0,' + (0.26 * -light).toFixed(3) + ')';
      g.fill();
    }
    var top = Infinity, bottom = -Infinity;
    inner.forEach(function (v) { top = Math.min(top, v[1]); bottom = Math.max(bottom, v[1]); });
    var grad = g.createLinearGradient(0, top, 0, bottom);
    grad.addColorStop(0, 'rgba(255,255,255,0.16)');
    grad.addColorStop(1, 'rgba(0,0,0,0.05)');
    pathPoly(g, inner);
    g.fillStyle = grad;
    g.fill();
    var nub = shrink(outer, cen, 0.42);
    g.lineWidth = Math.max(1, r * 0.07);
    pathPoly(g, nub);
    g.strokeStyle = 'rgba(0,0,0,0.13)';
    g.stroke();
    pathPoly(g, nub.map(function (v) { return [v[0] - g.lineWidth, v[1] - g.lineWidth]; }));
    g.strokeStyle = 'rgba(255,255,255,0.18)';
    g.stroke();
    return c;
  }

  function BoardView(canvas, getState, getOverlay) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.getState = getState;
    this.getOverlay = getOverlay;
    this.css = 0;
    this.dpr = 1;
    this.L = null;
    this.tiles = {};
    this.tilesKey = '';
    this.bgKey = '';
    this.bgCanvas = null;
  }

  BoardView.prototype.resize = function () {
    // 用排版宽度（不受入场动画的缩放影响）；还没排版时退回到屏幕上的大小
    var css = Math.max(40, Math.floor(this.canvas.clientWidth || this.canvas.getBoundingClientRect().width));
    var dpr = Math.min(3, window.devicePixelRatio || 1);
    if (css === this.css && dpr === this.dpr) return false;
    this.css = css;
    this.dpr = dpr;
    this.canvas.width = Math.round(css * dpr);
    this.canvas.height = Math.round(css * dpr);
    this.L = null;
    return true;
  };

  // 大地图的视口：一屏看几格（格子太小就少看几格）；视口可以拖出地图边 CAM_MARGIN 格
  var CAM_MARGIN = 2;
  function camCells(css, size) { return Math.min(size, clamp(Math.round(css / 27), 14, 26)); }
  function camClamp(cam, size) {
    cam.x = clamp(cam.x, -CAM_MARGIN, size - cam.n + CAM_MARGIN);
    cam.y = clamp(cam.y, -CAM_MARGIN, size - cam.n + CAM_MARGIN);
  }

  // 顶点坐标 -> 画布像素（有视口 camera = { x, y, n } 时只放大显示从 (x, y) 起的 n×n 格）
  BoardView.prototype.layout = function (topo) {
    var cam = this.camera && topo.kind === 'square' && topo.dims !== 3 ? this.camera : null, css = this.css;
    if (cam && cam.css !== css) {
      // 画布大小变了：一屏的格数跟着变，中心不动
      var n = camCells(css, topo.cols), cx = cam.x + cam.n / 2, cy = cam.y + cam.n / 2;
      cam.n = n;
      cam.x = cx - n / 2;
      cam.y = cy - n / 2;
      cam.css = css;
      camClamp(cam, topo.cols);
    }
    var ck = cam ? cam.x + ',' + cam.y + ',' + cam.n : '';
    if (this.L && this.L.topo === topo && this.L.css === css && this.L.ck === ck) return this.L;
    var b = topo.bounds;
    var pad = Math.max(6, css * 0.026);
    var wS = (b.maxVX - b.minVX) * topo.unitX, hS = (b.maxVY - b.minVY) * topo.unitY;
    var k = cam ? (css - 2 * pad) / cam.n : Math.min((css - 2 * pad) / wS, (css - 2 * pad) / hS);
    var sx = topo.unitX * k, sy = topo.unitY * k;
    var L = {
      topo: topo,
      css: css,
      ck: ck,
      pad: pad,
      k: k,
      sx: sx,
      sy: sy,
      ox: cam ? pad - (b.minVX + cam.x) * sx : (css - wS * k) / 2 - b.minVX * sx,
      oy: cam ? pad - (b.minVY + cam.y) * sy : (css - hS * k) / 2 - b.minVY * sy,
      inr: topo.kind === 'tri' ? k * 0.2887 : k * 0.5,
      box: new Float64Array(topo.n * 4),
      vis: new Uint8Array(topo.n)       // 这一格有没有露在画布里
    };
    topo.cells.forEach(function (i) {
      var x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      topo.polys[i].forEach(function (v) {
        var x = L.ox + v[0] * sx, y = L.oy + v[1] * sy;
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      });
      L.box[i * 4] = x0;
      L.box[i * 4 + 1] = y0;
      L.box[i * 4 + 2] = x1 - x0;
      L.box[i * 4 + 3] = y1 - y0;
      L.vis[i] = x1 > 0 && y1 > 0 && x0 < css && y0 < css ? 1 : 0;
    });
    this.L = L;
    return L;
  };

  function vpx(L, v) { return [L.ox + v[0] * L.sx, L.oy + v[1] * L.sy]; }
  function cellPolyPx(L, i) { return L.topo.polys[i].map(function (v) { return vpx(L, v); }); }
  function cellCenterPx(L, i) { return [L.ox + L.topo.centroids[i * 2] * L.k, L.oy + L.topo.centroids[i * 2 + 1] * L.k]; }

  BoardView.prototype.cellAt = function (clientX, clientY, state) {
    var topo = state.topo;
    if (topo.dims === 3) return View3D.pick(this, state, clientX, clientY);
    var r = this.canvas.getBoundingClientRect();
    if (clientX < r.left || clientY < r.top || clientX > r.right || clientY > r.bottom) return null;
    var L = this.layout(topo), sc = r.width ? this.css / r.width : 1;    // 画布正在缩放（入场动画）时按比例换算
    var vx = ((clientX - r.left) * sc - L.ox) / L.sx, vy = ((clientY - r.top) * sc - L.oy) / L.sy;
    if (topo.kind === 'square') {
      return { x: clamp(Math.floor(vx), 0, topo.cols - 1), y: clamp(Math.floor(vy), 0, topo.rows - 1) };
    }
    if (topo.kind === 'hex') {
      // 六边形格：找中心最近的格子
      var wx = vx * topo.unitX, wy = vy * topo.unitY, best = -1, bd = Infinity;
      for (var c = 0; c < topo.cells.length; c++) {
        var ci = topo.cells[c];
        var dx = topo.centroids[ci * 2] - wx, dy = topo.centroids[ci * 2 + 1] - wy;
        var dd = dx * dx + dy * dy;
        if (dd < bd) { bd = dd; best = ci; }
      }
      return best >= 0 && bd < 0.36 ? { x: best % topo.cols, y: Math.floor(best / topo.cols) } : null;
    }
    var y = Math.floor(vy);
    if (y < 0 || y >= topo.rows) return null;
    var fx = Math.floor(vx);
    for (var x = fx - 2; x <= fx + 1; x++) {
      if (x < 0 || x >= topo.cols) continue;
      var i = y * topo.cols + x;
      if (topo.valid[i] && pointInPoly(vx, vy, topo.polys[i])) return { x: x, y: y };
    }
    return null;
  };

  BoardView.prototype.tile = function (color, L, i) {
    var topo = L.topo;
    var key = this.css + '|' + this.dpr + '|' + themeVersion + '|' + topo.kind + topo.size;
    if (this.tilesKey !== key) {
      this.tiles = {};
      this.tilesKey = key;
    }
    var shape = topo.kind !== 'tri' ? topo.kind.charAt(0) : (((i % topo.cols) + Math.floor(i / topo.cols)) & 1) ? 'd' : 'u';
    var tk = color + shape;
    if (!this.tiles[tk]) {
      var bx = L.box[i * 4], by = L.box[i * 4 + 1], bw = L.box[i * 4 + 2], bh = L.box[i * 4 + 3];
      var dpr = this.dpr;
      var poly = cellPolyPx(L, i).map(function (v) { return [(v[0] - bx) * dpr, (v[1] - by) * dpr]; });
      this.tiles[tk] = makeTile(color, poly, Math.max(2, Math.ceil(bw * dpr)), Math.max(2, Math.ceil(bh * dpr)));
    }
    return this.tiles[tk];
  };

  BoardView.prototype.background = function (topo) {
    var key = topo.kind + topo.size + '|' + this.css + '|' + this.dpr + '|' + themeVersion;
    if (this.bgKey === key) return this.bgCanvas;
    var c = document.createElement('canvas');
    c.width = c.height = Math.round(this.css * this.dpr);
    var g = c.getContext('2d');
    g.scale(this.dpr, this.dpr);
    var L = this.layout(topo);
    var outline = topo.outline.map(function (v) { return vpx(L, v); });
    g.lineJoin = 'round';
    pathPoly(g, outline);
    g.fillStyle = palette.frame;
    g.strokeStyle = palette.frame;
    g.lineWidth = L.pad * 1.7;
    g.fill();
    g.stroke();
    pathPoly(g, outline);
    g.fillStyle = palette.groove;
    g.fill();
    g.fillStyle = palette.cell;
    var f = topo.kind === 'tri' ? 0.8 : 0.88;
    topo.cells.forEach(function (i) {
      var poly = cellPolyPx(L, i);
      pathPoly(g, shrink(poly, polyCentroid(poly), f));
      g.fill();
    });
    this.bgKey = key;
    this.bgCanvas = c;
    return c;
  };

  BoardView.prototype.drawCell = function (L, i, color, alpha, scale) {
    var g = this.ctx;
    var bx = L.box[i * 4], by = L.box[i * 4 + 1], bw = L.box[i * 4 + 2], bh = L.box[i * 4 + 3];
    if (scale && scale !== 1) {
      var c = cellCenterPx(L, i);
      bx = c[0] + (bx - c[0]) * scale;
      by = c[1] + (by - c[1]) * scale;
      bw *= scale;
      bh *= scale;
    }
    g.globalAlpha = alpha == null ? 1 : alpha;
    g.drawImage(this.tile(color, L, i), bx, by, bw, bh);
    g.globalAlpha = 1;
  };

  BoardView.prototype.outline = function (L, cells, style, width, dash) {
    var g = this.ctx, topo = L.topo;
    var set = {};
    cells.forEach(function (i) { set[i] = 1; });
    g.save();
    g.strokeStyle = style;
    g.lineWidth = width;
    g.lineCap = 'round';
    if (dash) g.setLineDash(dash);
    g.beginPath();
    cells.forEach(function (i) {
      var poly = topo.polys[i];
      if (!poly) return;
      var across = topo.across[i];
      for (var k = 0; k < poly.length; k++) {
        if (set[across[k]]) continue;
        var a = vpx(L, poly[k]), b = vpx(L, poly[(k + 1) % poly.length]);
        g.moveTo(a[0], a[1]);
        g.lineTo(b[0], b[1]);
      }
    });
    g.stroke();
    g.restore();
  };

  BoardView.prototype.draw = function (now) {
    var state = this.getState();
    if (!state || !this.css) return;
    var ov = this.getOverlay ? this.getOverlay() : {};
    now = now || performance.now();
    if (state.topo.dims === 3) {
      ov.dropMs = DROP_MS;
      ov.pulse = REDUCED_MOTION ? 1 : 0.55 + 0.45 * Math.sin(now / 220);
      View3D.draw(this, state, ov, palette, now);
      return;
    }
    var g = this.ctx, self = this, topo = state.topo;
    var L = this.layout(topo);
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    g.clearRect(0, 0, this.css, this.css);
    if (state.sky) this.drawSkyBack(L);
    else g.drawImage(this.background(topo), 0, 0, this.css, this.css);

    function colorOf(p) { return palette.colors[state.players[p].color] || palette.ink; }
    function ring(i, color, filled, alpha) {
      var c = cellCenterPx(L, i);
      g.beginPath();
      g.arc(c[0], c[1], L.inr * 0.6, 0, Math.PI * 2);
      if (filled) {
        g.globalAlpha = 0.3;
        g.fillStyle = color;
        g.fill();
      }
      g.globalAlpha = alpha;
      g.lineWidth = Math.max(1.5, L.inr * 0.2);
      g.strokeStyle = color;
      g.stroke();
      g.globalAlpha = 1;
    }

    // 起点（空岛床战：画虚空、陆地、资源格和各家的基地岛）
    var shared = state.players.some(function (pl) { return pl.startIdx.length > 1; });
    if (state.sky) {
      this.drawSkyGround(L, state, colorOf);
    } else if (shared) {
      var cp = state.players[state.current];
      var firstMove = !state.over && cp && cp.placed === 0;
      state.players[0].startIdx.forEach(function (i) {
        if (state.board[i] !== EMPTY) return;
        ring(i, firstMove ? colorOf(state.current) : palette.ink, firstMove, firstMove ? 1 : 0.4);
      });
    } else {
      state.players.forEach(function (pl, p) {
        if (pl.placed > 0) return;
        pl.startIdx.forEach(function (i) { ring(i, colorOf(p), p === state.current && !state.over, 1); });
      });
    }

    // 已落棋子
    var anim = ov.anim, animSet = null, animT = 1;
    if (anim) {
      animT = PLACE_MS ? clamp((now - anim.t0) / PLACE_MS, 0, 1) : 1;
      animSet = {};
      anim.cells.forEach(function (i) { animSet[i] = 1; });
    }
    var board = state.board;
    topo.cells.forEach(function (i) {
      var v = board[i];
      if (v < 0 || (animSet && animSet[i])) return;
      self.drawCell(L, i, colorOf(v));
    });
    // 机关阵的炸弹：炸掉的棋子（棋盘上已经空了）先照原样画着，棋子落下后缩小、变淡
    var sinks = anim ? lastSinks(state) : [];
    if (sinks.length && SLIDE_MS) {
      var sT = clamp((now - anim.t0 - PLACE_MS * LAND_T) / SLIDE_MS, 0, 1);
      if (sT < 1) sinks.forEach(function (c) {
        if (c.piece === sinks[sinks.length - 1].piece && animT < 1) return;     // 刚放下的那块：落下动画还在画
        state.pieces[c.piece].cells.forEach(function (i) { self.drawCell(L, i, colorOf(c.from), 1 - sT, 1 - 0.55 * sT); });
      });
    }
    // 机关阵：上一步被炸掉的棋子原来的位置描一圈虚线
    if (state.pieceAt && state.lastMove && state.lastMove.changes && !(anim && animT < 1)) {
      state.lastMove.changes.forEach(function (c) {
        self.outlineA(L, state.pieces[c.piece].cells, '#ff7a45', Math.max(1.5, L.inr * 0.14), [L.k * 0.14, L.k * 0.1], 0.85);
      });
    }
    // 机关阵：炸弹；空岛床战：床和方块上的东西
    if (state.wordKind) this.drawBombs(L, state, ov, anim, now, colorOf);
    if (state.sky) this.drawSky(L, state, ov, anim, now, colorOf);
    if (state.sky) this.drawCrate(L, state);
    if (state.sky && Engine.skyShowdown(state) && !state.over) this.drawShowdownEdge(now, !!ov.anim);
    // 上一步高亮
    // 上一步：用落子方自己的颜色发一圈柔光，再描一道细亮边（不再用黑框）。
    // 新棋子还在空中时，柔光留在上一块已经落定的棋子上；新棋子一落到棋盘上，柔光才移过去
    var landed = !anim || animT >= LAND_T;
    var glow = ov.lastMove;
    if (landed) {
      this.landedMove = ov.lastMove ? ov.lastMove.slice() : null;
    } else {
      glow = this.landedMove;
      // 换了一局（那些格子已经不是同一种颜色的棋子）就不画
      if (glow && !(glow.length && glow.every(function (i) { return state.board[i] >= 0 && state.board[i] === state.board[glow[0]] && !animSet[i]; }))) glow = null;
    }
    // 空岛床战：上一回合以来别人下的其他几块，用各自的颜色描一道虚边（轮回自己时一眼看到这一圈的变化）
    if (ov.recent && ov.recent.length && landed) {
      var self0 = this;
      ov.recent.forEach(function (m) {
        var keep = m.cells.filter(function (i) { return state.board[i] === m.player; });
        if (!keep.length) return;
        self0.outlineA(L, keep, colorOf(m.player), Math.max(1.5, L.inr * 0.12), [Math.max(3, L.inr * 0.35), Math.max(2, L.inr * 0.2)], 0.7);
      });
    }
    if (glow && glow.length) {
      var owner = state.board[glow[0]];
      var lc = owner >= 0 ? colorOf(owner) : palette.ink;
      var gf = anim && landed && glow === ov.lastMove ? clamp((animT - LAND_T) / 0.15, 0, 1) : 1;
      g.save();
      g.shadowColor = lc;
      g.shadowBlur = Math.max(6, L.inr * 1.1);
      g.globalAlpha = 0.9 * gf;
      this.outline(L, glow, lc, Math.max(2, L.inr * 0.2));
      g.restore();
      g.save();
      g.globalAlpha = 0.75 * gf;
      this.outline(L, glow, 'rgba(255, 255, 255, 0.9)', Math.max(1, L.inr * 0.07));
      g.restore();
    }

    // 角点提示：轮到自己时淡入并弹一下
    if (ov.anchors && ov.anchors.list.length) {
      var af = ANCHOR_MS && ov.anchors.t0 ? clamp((now - ov.anchors.t0) / ANCHOR_MS, 0, 1) : 1;
      g.fillStyle = ov.anchors.color;
      g.globalAlpha = 0.55 * af;
      var ar = L.inr * 0.28 * (0.3 + 0.7 * easeOutBack(af));
      ov.anchors.list.forEach(function (i) {
        var c = cellCenterPx(L, i);
        g.beginPath();
        g.arc(c[0], c[1], ar, 0, Math.PI * 2);
        g.fill();
      });
      g.globalAlpha = 1;
    }

    // 正在落下的棋子画在棋盘上所有标记（上一步的柔光、角点）之上，悬空时盖住下面的棋子而不是被它们的光边压住
    if (anim && animT < 1) {
      // 整块棋子“放下去”：先略微抬起（稍大、带投影），再整体落到棋盘上，轻轻一压
      var acol = colorOf(anim.player);
      var mx = 0, my = 0;
      anim.cells.forEach(function (i) { var c = cellCenterPx(L, i); mx += c[0] / anim.cells.length; my += c[1] / anim.cells.length; });
      // 下落是加速的（像真的掉下去），正好在 LAND_T 时碰到棋盘；之后轻轻一压再回弹
      var land = Math.min(1, animT / LAND_T);
      var lift = 1 - land * land;
      var press = animT > LAND_T ? 0.045 * Math.sin(Math.PI * (animT - LAND_T) / (1 - LAND_T)) : 0;
      var sc = 1 + 0.12 * lift - press;
      var dy = -L.inr * 0.9 * lift;
      g.save();
      g.translate(mx, my + dy);
      g.scale(sc, sc);
      g.translate(-mx, -my);
      if (lift > 0) {
        g.save();
        g.shadowColor = 'rgba(10, 14, 24, ' + (0.38 * lift).toFixed(3) + ')';
        g.shadowBlur = L.inr * 2.4 * lift;
        g.shadowOffsetY = L.inr * 1.6 * lift;
        anim.cells.forEach(function (i) { self.drawCell(L, i, acol); });
        g.restore();
      }
      anim.cells.forEach(function (i) { self.drawCell(L, i, acol); });
      g.restore();
    } else if (anim) {
      anim.cells.forEach(function (i) { self.drawCell(L, i, colorOf(anim.player)); });
    }

    // 提示走法
    if (ov.hint) {
      g.globalAlpha = REDUCED_MOTION ? 1 : 0.55 + 0.45 * Math.sin(now / 220);
      this.outline(L, ov.hint.cells, ov.hint.color, Math.max(2, L.inr * 0.24), [L.k * 0.25, L.k * 0.18]);
      g.globalAlpha = 1;
    }

    // 其他玩家正在尝试的位置（联机）
    if (ov.remote) {
      var rm = ov.remote;
      rm.cells.forEach(function (i) { self.drawCell(L, i, rm.color, 0.42); });
      this.outline(L, rm.cells, rm.color, Math.max(1.5, L.inr * 0.22), [L.k * 0.22, L.k * 0.14]);
    }

    // 待放置棋子
    if (ov.ghost) {
      var gh = ov.ghost;
      gh.cells.forEach(function (i) { self.drawCell(L, i, gh.color, gh.valid ? 0.72 : 0.38); });
      if (!gh.valid) {
        g.fillStyle = palette.danger;
        g.globalAlpha = 0.28;
        gh.cells.forEach(function (i) {
          pathPoly(g, cellPolyPx(L, i));
          g.fill();
        });
        g.globalAlpha = 1;
      }
      this.outline(L, gh.cells, gh.valid ? palette.ink : palette.danger, Math.max(1.5, L.inr * 0.18), gh.valid ? null : [L.k * 0.2, L.k * 0.14]);
    }

    // 空岛床战：看不到的地方有危险（别人点着的 TNT）或自己的床，在棋盘边上画一个指过去的小牌子
    if (ov.edge && ov.edge.length && this.camera) this.drawEdgeMarks(L, ov.edge, now);
  };

  BoardView.prototype.drawEdgeMarks = function (L, marks, now) {
    var g = this.ctx, W = this.css, mid = W / 2, r = Math.max(9, Math.min(15, W * 0.022)), pad = r + 4, shown = 0;
    for (var m = 0; m < marks.length && shown < 6; m++) {
      var mk = marks[m], c = cellsCenter(L, mk.cells), x = c[0], y = c[1];
      if (x >= 0 && y >= 0 && x <= W && y <= W) continue;             // 看得到，不用指
      var dx = x - mid, dy = y - mid, s = Math.min((mid - pad) / Math.max(1e-6, Math.abs(dx)), (mid - pad) / Math.max(1e-6, Math.abs(dy)));
      var ex = mid + dx * s, ey = mid + dy * s, ang = Math.atan2(dy, dx);
      var pulse = 1;
      shown++;
      g.save();
      g.globalAlpha = 0.92 * pulse;
      g.translate(ex, ey);
      g.rotate(ang);
      g.beginPath();                                                // 朝那边的小三角
      g.moveTo(r + r * 0.75, 0); g.lineTo(r * 0.55, -r * 0.6); g.lineTo(r * 0.55, r * 0.6); g.closePath();
      g.fillStyle = mk.color; g.fill();
      g.restore();
      badgeAt(g, ex, ey, mk.near ? r * 1.15 : r, mk.color, '', 0.92 * pulse);
      emojiAt(g, ex, ey, r * 1.15, mk.icon, 1);
    }
  };

  /* ---------- 棋盘上的小图标、火光、圆牌 ---------- */

  function emojiAt(g, x, y, size, text, alpha) {
    if (alpha != null && alpha <= 0) return;
    g.save();
    g.globalAlpha = alpha == null ? 1 : alpha;
    g.font = size.toFixed(1) + 'px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(text, x, y);
    g.restore();
  }
  // 飘字：粗体数字 / 文字，带深色描边，t 从 0 到 1 往上飘、先放大后变淡
  function floatText(g, x, y, size, text, color, t) {
    if (t <= 0 || t >= 1) return;
    var a = t < 0.15 ? t / 0.15 : t > 0.7 ? (1 - t) / 0.3 : 1, s = size * (t < 0.15 ? 0.7 + 2 * t : 1);
    g.save();
    g.globalAlpha = a;
    g.font = '800 ' + Math.round(s) + 'px system-ui, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.lineJoin = 'round';
    g.lineWidth = Math.max(2, s * 0.18);
    g.strokeStyle = 'rgba(20, 14, 10, 0.85)';
    var yy = y - size * 1.1 * t;
    g.strokeText(text, x, yy);
    g.fillStyle = color;
    g.fillText(text, x, yy);
    g.restore();
  }
  function fireAt(g, x, y, rad, a) {
    if (a <= 0 || rad <= 0) return;
    var grd = g.createRadialGradient(x, y, 0, x, y, rad);
    grd.addColorStop(0, 'rgba(255,244,190,' + (0.95 * a).toFixed(3) + ')');
    grd.addColorStop(0.5, 'rgba(255,125,35,' + (0.75 * a).toFixed(3) + ')');
    grd.addColorStop(1, 'rgba(255,40,15,0)');
    g.save();
    g.fillStyle = grd;
    g.beginPath(); g.arc(x, y, rad, 0, Math.PI * 2); g.fill();
    g.restore();
  }
  // 圆牌（炸弹的引信）：彩色圆底、白边、白字
  function badgeAt(g, x, y, r, fill, text, alpha) {
    if (alpha != null && alpha <= 0) return;
    g.save();
    g.globalAlpha = alpha == null ? 1 : alpha;
    g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2);
    g.fillStyle = fill; g.fill();
    g.lineWidth = Math.max(1, r * 0.22); g.strokeStyle = 'rgba(255,255,255,0.95)'; g.stroke();
    g.fillStyle = '#fff';
    g.font = '800 ' + (r * 1.35).toFixed(1) + 'px Rubik,system-ui,sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(text, x, y + r * 0.06);
    g.restore();
  }
  function cellsCenter(L, cells) {
    var x = 0, y = 0;
    cells.forEach(function (i) { var c = cellCenterPx(L, i); x += c[0] / cells.length; y += c[1] / cells.length; });
    return [x, y];
  }
  function cellW(L, i) { return L.box[i * 4 + 2]; }
  // 半透明地涂一片格子
  BoardView.prototype.tint = function (L, cells, color, alpha) {
    if (!cells.length || alpha <= 0) return;
    var g = this.ctx;
    g.save();
    g.fillStyle = color;
    g.globalAlpha = alpha;
    cells.forEach(function (i) { pathPoly(g, cellPolyPx(L, i)); g.fill(); });
    g.restore();
  };
  BoardView.prototype.outlineA = function (L, cells, color, width, dash, alpha) {
    if (!cells.length) return;
    var g = this.ctx;
    g.save();
    g.globalAlpha = alpha == null ? 1 : alpha;
    this.outline(L, cells, color, width, dash);
    g.restore();
  };

  /* ---------- 机关阵：定时机关 ---------- */

  // 四种机关：💣 炸弹、🎨 颜料、⭐ 星星、🛡️ 护盾
  function kindEmoji(k) {
    var W = Engine.WORD;
    return k === W.PAINT ? '🎨' : k === W.STAR ? '⭐' : k === W.SHIELD ? '🛡️' : '💣';
  }
  var SHIELD_COL = '#5fb4ff', STAR_COL = '#ffc93c';

  // 机关：没点着是灰的；点着后描上点火人的颜色，右下角是引信（再过几手生效），四周一圈是作用范围（星星没有范围），
  // 下一手就炸的炸弹范围涂红。挂了护盾的棋子描一圈蓝边、带个小盾。
  // 上一步：被推开的机关滑过去、新点着的亮一圈；炸弹冒火、颜料溅开、星星飘 +5、护盾发光；补出来的新机关慢慢出现
  BoardView.prototype.drawBombs = function (L, state, ov, anim, now, colorOf) {
    var g = this.ctx, self = this, W = Engine.WORD, lm = state.lastMove;
    var kind = state.wordKind, owner = state.wordOwner, fuse = state.fuse;
    var t0 = anim ? now - anim.t0 - PLACE_MS * LAND_T : Infinity;
    var slideT = anim && SLIDE_MS ? clamp(t0 / SLIDE_MS, 0, 1) : 1;
    var fx = anim && FX_MS && lm && lm.booms ? clamp(t0 / FX_MS, 0, 1) : 1;
    var slide = null, e = 1;
    if (lm && lm.pushes && slideT < 1) {
      slide = {};
      lm.pushes.forEach(function (q) { slide[q.to] = q.from; });
      e = 1 - Math.pow(1 - slideT, 3);
    }
    var off = function (i) {
      if (!slide || slide[i] == null) return [0, 0];
      var a = cellCenterPx(L, slide[i]), b = cellCenterPx(L, i);
      return [(a[0] - b[0]) * (1 - e), (a[1] - b[1]) * (1 - e)];
    };
    var spawned = {};
    if (lm && lm.booms && fx < 1) lm.booms.forEach(function (b) { b.spawns.forEach(function (s) { spawned[s] = 1; }); });
    // 护盾：棋子描蓝边，中间一个小盾
    state.pieces.forEach(function (pc) {
      if (!pc.shield || pc.owner < 0 || pc.sunk) return;
      self.outlineA(L, pc.cells, SHIELD_COL, Math.max(1.5, L.inr * 0.18), null, 0.9);
      var c = cellsCenter(L, pc.cells), w = cellW(L, pc.cells[0]);
      emojiAt(g, c[0], c[1], w * 0.42, '🛡️', 0.9);
    });
    var cells = [];
    L.topo.cells.forEach(function (i) { if (kind[i] > 0) cells.push(i); });
    // 点着的机关的作用范围
    if (!slide) cells.forEach(function (i) {
      if (!(fuse[i] > 0) || kind[i] === W.STAR) return;
      var area = Engine.bombBlast(state, i), soon = fuse[i] <= 1 && kind[i] === W.BOMB;
      var col = soon ? palette.danger : kind[i] === W.SHIELD ? SHIELD_COL : colorOf(owner[i]);
      self.tint(L, area, col, soon ? 0.22 : kind[i] === W.PAINT ? 0.14 : 0.1);
      self.outlineA(L, area, col, Math.max(1.2, L.inr * 0.12), kind[i] === W.PAINT ? [L.k * 0.06, L.k * 0.1] : [L.k * 0.16, L.k * 0.12], soon ? 0.9 : 0.6);
    });
    cells.forEach(function (i) {
      var d = off(i), a = spawned[i] ? clamp((fx - 0.45) / 0.55, 0, 1) : 1;
      if (a <= 0) return;
      g.save();
      g.translate(d[0], d[1]);
      self.drawBomb(L, i, fuse[i], owner[i], colorOf, a, kind[i]);
      g.restore();
    });
    // 这一手新点着 / 抢到的机关：亮一圈往外扩
    if (lm && lm.lit && slideT < 1) lm.lit.forEach(function (i) {
      if (!kind[i] || owner[i] < 0) return;
      var c = cellCenterPx(L, i);
      g.save();
      g.globalAlpha = 1 - slideT;
      g.strokeStyle = colorOf(owner[i]);
      g.lineWidth = Math.max(2, L.inr * 0.25);
      g.beginPath(); g.arc(c[0], c[1], L.inr * (0.7 + 1.3 * slideT), 0, Math.PI * 2); g.stroke();
      g.restore();
    });
    // 生效：炸弹的范围闪橙光、冒火；颜料把染走的棋子刷一遍；星星往上飘 +5；挂上护盾的棋子发蓝光
    if (lm && lm.booms && fx < 1) lm.booms.forEach(function (b) {
      var col = b.owner >= 0 ? colorOf(b.owner) : palette.ink;
      b.cells.forEach(function (c, qi) {
        var k = b.kinds ? b.kinds[qi] : W.BOMB, p = cellCenterPx(L, c);
        if (fx < 0.3) self.drawBomb(L, c, 1, b.owner, colorOf, 1 - fx / 0.3, k);
        if (k === W.BOMB) {
          self.tint(L, Engine.bombBlast(state, c), '#ff7a2a', 0.35 * (1 - fx));
          fireAt(g, p[0], p[1], L.k * (0.5 + 1.6 * Math.sqrt(fx)), 1 - fx);
        } else if (k === W.STAR) {
          emojiAt(g, p[0], p[1] - L.k * 1.2 * fx, cellW(L, c) * (0.6 + 0.5 * fx), '⭐', 1 - fx);
          g.save();
          g.globalAlpha = 1 - fx;
          g.fillStyle = STAR_COL;
          g.strokeStyle = palette.ink;
          g.lineWidth = Math.max(1, L.k * 0.06);
          g.font = '800 ' + Math.round(L.k * 0.7) + 'px system-ui, sans-serif';
          g.textAlign = 'center'; g.textBaseline = 'middle';
          g.strokeText('+' + Engine.STAR_POINTS, p[0], p[1] - L.k * (0.5 + 1.4 * fx));
          g.fillText('+' + Engine.STAR_POINTS, p[0], p[1] - L.k * (0.5 + 1.4 * fx));
          g.restore();
        } else {
          var ring = k === W.SHIELD ? SHIELD_COL : col;
          g.save();
          g.globalAlpha = (1 - fx) * 0.8;
          g.strokeStyle = ring;
          g.lineWidth = Math.max(2, L.inr * 0.3);
          g.beginPath(); g.arc(p[0], p[1], L.k * (0.4 + 1.5 * fx), 0, Math.PI * 2); g.stroke();
          g.restore();
        }
      });
      b.changes.forEach(function (ch) {
        if (ch.cause !== 'paint') return;
        self.tint(L, state.pieces[ch.piece].cells, col, 0.55 * (1 - fx));
      });
      (b.shields || []).forEach(function (q) {
        self.tint(L, state.pieces[q].cells, SHIELD_COL, 0.45 * (1 - fx));
      });
    });
    // 试放预览：推到哪、点着 / 抢到哪几个（新的引信）、这一手会生效什么
    var pv = ov.bombs;
    if (!pv) return;
    if (pv.pushes.length) {
      g.save();
      g.strokeStyle = palette.ink;
      g.lineWidth = Math.max(1.5, L.inr * 0.1);
      g.setLineDash([L.k * 0.16, L.k * 0.12]);
      g.globalAlpha = 0.75;
      pv.pushes.forEach(function (q) {
        var a = cellCenterPx(L, q.from), b = cellCenterPx(L, q.to);
        g.beginPath(); g.moveTo(a[0], a[1]); g.lineTo(b[0], b[1]); g.stroke();
      });
      g.restore();
      pv.pushes.forEach(function (q) { self.drawBomb(L, q.to, q.fuse, q.owner, colorOf, 0.55, q.kind); });
    }
    pv.lit.forEach(function (l) {
      if (l.kind !== W.STAR) self.outlineA(L, Engine.bombBlast(state, l.cell), pv.color, Math.max(1.5, L.inr * 0.14), [L.k * 0.14, L.k * 0.1], 0.9);
      var c = cellCenterPx(L, l.cell), w = cellW(L, l.cell);
      badgeAt(g, c[0] + w * 0.28, c[1] + w * 0.28, Math.max(5, w * 0.22), pv.color, String(l.fuse), 0.95);
    });
    pv.booms.forEach(function (b) {
      self.tint(L, b.blast, '#ff5a2a', 0.22);
      self.outline(L, b.blast, '#ff5a2a', Math.max(2, L.inr * 0.2), [L.k * 0.18, L.k * 0.12]);
    });
    pv.hits.forEach(function (h) { self.outlineA(L, h.cells, h.paint ? pv.color : palette.danger, Math.max(2, L.inr * 0.22), [L.k * 0.16, L.k * 0.1], 0.95); });
  };
  BoardView.prototype.drawBomb = function (L, i, f, o, colorOf, alpha, k) {
    var g = this.ctx, lit = f > 0 && o >= 0, c = cellCenterPx(L, i), w = cellW(L, i);
    this.drawCell(L, i, lit ? '#2b2e35' : '#6b717c', alpha);
    emojiAt(g, c[0], c[1], w * 0.56, kindEmoji(k), alpha);
    if (!lit) return;
    this.outlineA(L, [i], colorOf(o), Math.max(2, L.inr * 0.24), null, alpha);
    badgeAt(g, c[0] + w * 0.28, c[1] + w * 0.28, Math.max(5, w * 0.22), colorOf(o), String(f), alpha);
  };

  /* ---------- 空岛床战 ---------- */

  // ⚡ 决战：画面四周一圈暗红色的光（画面有动画时跟着心跳一样明暗，静止时停在中间亮度）
  // ☄️ 陨石落点的预警：3×3 淡红、红色虚线框，中间一个靶心和 ☄️，框随时间一胀一缩
  BoardView.prototype.drawMeteorWarn = function (L, state, m, a, now) {
    if (!L.vis[m] && !Engine.skyArea(state, m, 1).some(function (x) { return L.vis[x]; })) return;
    var g = this.ctx, area = Engine.skyArea(state, m, 1), c = cellCenterPx(L, m), pulse = now && !REDUCED_MOTION ? 0.5 + 0.5 * Math.sin(now / 240) : 0.5;
    this.tint(L, area, '#ff3b30', (0.1 + 0.08 * pulse) * a);
    this.outlineA(L, area, '#ff3b30', Math.max(1.8, L.inr * 0.2), [L.k * 0.22, L.k * 0.14], 0.9 * a);
    g.save();
    g.globalAlpha = 0.85 * a;
    g.strokeStyle = '#ff3b30';
    g.lineWidth = Math.max(1.5, L.k * 0.08);
    [0.55, 0.95].forEach(function (r) { g.beginPath(); g.arc(c[0], c[1], L.k * r * (1 + 0.08 * pulse), 0, Math.PI * 2); g.stroke(); });
    g.restore();
    emojiAt(g, c[0] + L.k * 0.5, c[1] - L.k * 0.55, L.k * 0.62, '☄️', a);
  };
  BoardView.prototype.drawShowdownEdge = function (now, moving) {
    var g = this.ctx, w = this.css, beat = REDUCED_MOTION || !moving ? 0.5 : 0.5 + 0.5 * Math.pow(Math.sin(now / 520), 2);
    var grd = g.createRadialGradient(w / 2, w / 2, w * 0.36, w / 2, w / 2, w * 0.74);
    grd.addColorStop(0, 'rgba(200, 40, 30, 0)');
    grd.addColorStop(1, 'rgba(200, 40, 30, ' + (0.16 + 0.14 * beat).toFixed(3) + ')');
    g.save();
    g.fillStyle = grd;
    g.fillRect(0, 0, w, w);
    g.restore();
  };

  // 大地图只画看得见的一块：底色、地图外框、每格的浅色底
  BoardView.prototype.drawSkyBack = function (L) {
    var g = this.ctx, topo = L.topo, vis = L.vis;
    g.fillStyle = palette.groove;
    g.fillRect(0, 0, L.css, L.css);
    g.save();
    g.lineJoin = 'round';
    pathPoly(g, topo.outline.map(function (v) { return vpx(L, v); }));
    g.strokeStyle = palette.frame;
    g.lineWidth = Math.max(3, L.k * 0.35);
    g.stroke();
    g.fillStyle = palette.cell;
    g.beginPath();
    topo.cells.forEach(function (i) {
      if (!vis[i]) return;
      var bx = L.box[i * 4], by = L.box[i * 4 + 1], bw = L.box[i * 4 + 2], bh = L.box[i * 4 + 3], m = bw * 0.06;
      g.rect(bx + m, by + m, bw - 2 * m, bh - 2 * m);
    });
    g.fill();
    g.restore();
  };

  // 下层：虚空（淡蓝）、陆地（草绿）、资源格（💎 / 💚）、各家的基地岛（主人颜色，床没了变淡、描虚线）
  BoardView.prototype.drawSkyGround = function (L, state, colorOf) {
    var g = this.ctx, self = this, sky = state.sky, LAND = Engine.LAND, land = [], vis = L.vis;
    var fills = [['#73b0e6', 0.16], ['#82bf5c', 0.5]];
    fills[LAND.DIA] = [SKY_TILE[LAND.DIA][0], 0.62];
    fills[LAND.EM] = [SKY_TILE[LAND.EM][0], 0.62];
    g.save();
    fills.forEach(function (f, v) {
      g.fillStyle = f[0];
      g.globalAlpha = f[1];
      g.beginPath();
      L.topo.cells.forEach(function (i) {
        if (!vis[i] || sky.land[i] !== v) return;
        if (v) land.push(i);
        var p = cellPolyPx(L, i);
        g.moveTo(p[0][0], p[0][1]);
        for (var k = 1; k < p.length; k++) g.lineTo(p[k][0], p[k][1]);
        g.closePath();
      });
      g.fill();
    });
    g.restore();
    this.drawSkyDepth(L, state);
    this.outlineA(L, land, '#4e7f34', Math.max(1.2, L.inr * 0.14), null, 0.55);
    L.topo.cells.forEach(function (i) {
      var tile = SKY_TILE[sky.land[i]];
      if (!vis[i] || !tile || state.board[i] !== EMPTY) return;
      var c = cellCenterPx(L, i);
      emojiAt(g, c[0], c[1], cellW(L, i) * 0.5, tile[1], 0.85);
    });
    state.players.forEach(function (pl, p) {
      if (!pl.homeCells) return;
      self.tint(L, pl.homeCells, colorOf(p), pl.bed ? 0.16 : 0.06);
      self.outlineA(L, pl.homeCells, colorOf(p), Math.max(1.5, L.inr * 0.16), pl.bed ? null : [L.k * 0.18, L.k * 0.14], pl.bed ? 0.85 : 0.45);
    });
  };

  // 空岛的立体感：虚空里飘几朵淡云，岛的下沿垂一截土崖，上沿一道亮草边。
  // 云和崖的样子按格子号算，固定不动，不用为它们一直重画
  function cellHash(i) {
    var h = (i + 1) * 2654435761 >>> 0;
    h ^= h >>> 15; h = Math.imul(h, 2246822519) >>> 0; h ^= h >>> 13;
    return h >>> 0;
  }
  var CLOUD_BLOBS = [[0, 0, 1], [0.95, 0.18, 0.72], [-0.9, 0.22, 0.68], [0.38, -0.48, 0.62], [-0.4, -0.38, 0.55]];
  BoardView.prototype.drawSkyDepth = function (L, state) {
    var g = this.ctx, sky = state.sky, topo = L.topo, cols = topo.cols, rows = topo.rows, vis = L.vis, box = L.box;
    var dark = prefs.theme === 'dark';
    g.save();
    g.beginPath();
    var any = false;
    topo.cells.forEach(function (i) {
      if (!vis[i] || sky.land[i]) return;
      g.rect(box[i * 4], box[i * 4 + 1], box[i * 4 + 2], box[i * 4 + 3]);
      any = true;
    });
    if (any) {
      g.clip();
      g.fillStyle = dark ? '#c9d8f0' : '#ffffff';
      topo.cells.forEach(function (i) {
        var h = cellHash(i);
        if (!vis[i] || sky.land[i] || h % 31) return;
        var c = cellCenterPx(L, i), w = cellW(L, i), size = 0.85 + (h >>> 8) % 6 / 10;
        g.globalAlpha = (dark ? 0.07 : 0.2) + (h >>> 12) % 6 / 100;
        g.beginPath();
        CLOUD_BLOBS.forEach(function (b) {
          var x = c[0] + b[0] * w * size, y = c[1] + b[1] * w * size;
          g.moveTo(x + b[2] * w * size, y);
          g.arc(x, y, b[2] * w * size, 0, Math.PI * 2);
        });
        g.fill();
      });
    }
    g.restore();
    g.save();
    topo.cells.forEach(function (i) {
      if (!vis[i] || !sky.land[i]) return;
      var x0 = box[i * 4], y0 = box[i * 4 + 1], bw = box[i * 4 + 2], bh = box[i * 4 + 3], y = Math.floor(i / cols), h = cellHash(i);
      // 下面是虚空：垂一截土崖，底边参差
      if (y + 1 < rows && !sky.land[i + cols]) {
        var top = y0 + bh, d = bh * (0.34 + (h % 5) / 40);
        var grad = g.createLinearGradient(0, top, 0, top + d);
        grad.addColorStop(0, dark ? 'rgba(96, 66, 44, 0.85)' : 'rgba(122, 84, 54, 0.78)');
        grad.addColorStop(1, 'rgba(122, 84, 54, 0)');
        g.fillStyle = grad;
        g.beginPath();
        g.moveTo(x0, top);
        g.lineTo(x0 + bw, top);
        g.lineTo(x0 + bw * (0.88 - (h >>> 4) % 4 / 50), top + d * 0.62);
        g.lineTo(x0 + bw * (0.62 + (h >>> 6) % 5 / 50), top + d * 0.82);
        g.lineTo(x0 + bw * 0.45, top + d);
        g.lineTo(x0 + bw * (0.24 - (h >>> 9) % 4 / 50), top + d * 0.7);
        g.lineTo(x0 + bw * 0.1, top + d * 0.5);
        g.closePath();
        g.fill();
      }
      // 上面是虚空：亮一道草边
      if (y > 0 && !sky.land[i - cols]) {
        g.globalAlpha = dark ? 0.45 : 0.7;
        g.fillStyle = '#c4ec93';
        g.fillRect(x0 + bw * 0.04, y0, bw * 0.92, Math.max(1, bh * 0.1));
        g.globalAlpha = 1;
      }
    });
    g.restore();
  };

  // 📦 空投补给：金色光圈 + 箱子 + 一个降落伞，角上写能拿几🪙
  BoardView.prototype.drawCrate = function (L, state) {
    var c = state.sky.crate, g = this.ctx;
    if (!(c >= 0) || !L.vis[c]) return;
    var p = cellCenterPx(L, c), w = cellW(L, c);
    g.save();
    var halo = g.createRadialGradient(p[0], p[1], w * 0.2, p[0], p[1], w * 1.25);
    halo.addColorStop(0, 'rgba(255, 206, 64, 0.55)');
    halo.addColorStop(1, 'rgba(255, 206, 64, 0)');
    g.fillStyle = halo;
    g.beginPath();
    g.arc(p[0], p[1], w * 1.25, 0, Math.PI * 2);
    g.fill();
    g.setLineDash([w * 0.16, w * 0.12]);
    g.lineWidth = Math.max(1.5, w * 0.07);
    g.strokeStyle = 'rgba(214, 150, 20, 0.9)';
    g.beginPath();
    g.arc(p[0], p[1], w * 0.62, 0, Math.PI * 2);
    g.stroke();
    g.restore();
    emojiAt(g, p[0], p[1] - w * 0.42, w * 0.42, '🪂', 0.9);
    emojiAt(g, p[0], p[1] + w * 0.06, w * 0.62, '📦', 1);
    badgeAt(g, p[0] + w * 0.34, p[1] + w * 0.34, Math.max(5, w * 0.2), '#d69614', '+' + Engine.SKY.DROP_COINS, 1);
  };

  // 床：两格，主人颜色的床框 + 暖白床单 + 🛏️，上方是耐久（❤️）
  // 🛏️ 床的样式（挑战星解锁）：床垫渐变的两头、光晕颜色、角上的小标记
  var BED_SKIN_PAINT = {
    gold: ['#fff4c2', '#e2ac2e', 'rgba(255, 200, 60, 0.75)', '✨'],
    ice: ['#f1fbff', '#8fd0f2', 'rgba(140, 210, 255, 0.7)', '❄️'],
    lava: ['#ffd98f', '#df4a22', 'rgba(255, 110, 30, 0.85)', '🔥'],
    galaxy: ['#4a3a9a', '#120c30', 'rgba(150, 120, 255, 0.8)', '🌟']
  };
  BoardView.prototype.drawBed = function (L, cells, col, hp, alpha, now, skin) {
    var g = this.ctx, self = this, a = alpha == null ? 1 : alpha;
    if (a <= 0) return;
    cells.forEach(function (i) { self.drawCell(L, i, col, a); });
    var c = cellsCenter(L, cells), p0 = cellCenterPx(L, cells[0]), p1 = cellCenterPx(L, cells[cells.length - 1]);
    var horiz = Math.abs(p1[0] - p0[0]) >= Math.abs(p1[1] - p0[1]);
    var w = cellW(L, cells[0]), bw = horiz ? w * 1.72 : w * 0.78, bh = horiz ? w * 0.78 : w * 1.72;
    g.save();
    g.globalAlpha = a;
    g.translate(c[0], c[1]);
    var sk = skin && BED_SKIN_PAINT[skin];
    if (sk) {
      var grd = g.createLinearGradient(-bw / 2, -bh / 2, bw / 2, bh / 2);
      grd.addColorStop(0, sk[0]);
      grd.addColorStop(1, sk[1]);
      g.fillStyle = grd;
      if (sk[2]) { g.shadowColor = sk[2]; g.shadowBlur = w * (0.35 + (now ? 0.15 * Math.sin(now / 420) : 0)); }
    } else g.fillStyle = '#fff6e6';
    g.beginPath();
    if (g.roundRect) g.roundRect(-bw / 2, -bh / 2, bw, bh, w * 0.2); else g.rect(-bw / 2, -bh / 2, bw, bh);
    g.fill();
    g.shadowBlur = 0;
    if (skin === 'galaxy') {
      g.fillStyle = 'rgba(255, 255, 255, 0.85)';
      for (var d = 0; d < 9; d++) {
        var tw = now ? 0.55 + 0.45 * Math.sin(now / 300 + d * 1.7) : 1;
        g.globalAlpha = a * tw;
        g.beginPath();
        g.arc(((d * 37 % 19) / 19 - 0.5) * bw * 0.86, ((d * 53 % 23) / 23 - 0.5) * bh * 0.82, w * (d % 3 ? 0.025 : 0.045), 0, Math.PI * 2);
        g.fill();
      }
      g.globalAlpha = a;
    }
    g.lineWidth = Math.max(1.5, w * 0.08);
    g.strokeStyle = col;
    g.stroke();
    g.restore();
    emojiAt(g, c[0], c[1], w * 0.64, '🛏️', a);
    if (sk && sk[3]) emojiAt(g, c[0] + bw / 2 - w * 0.12, c[1] + bh / 2 - w * 0.12, w * 0.3, sk[3], a);
    if (hp != null && hp > 0 && hp < Engine.SKY.BED_HP) this.drawBedDamage(c, bw, bh, w, a, now);
    if (hp == null) return;
    var hearts = '';
    for (var k = 0; k < Engine.SKY.BED_HP; k++) hearts += k < hp ? '❤️' : '🖤';
    emojiAt(g, c[0], c[1] - bh / 2 - w * 0.24, w * 0.38, hearts, a);
  };

  // 掉过❤️的床：床垫上两道裂缝、一层淡红，上方冒几缕烟（now 给了就慢慢往上飘）
  BoardView.prototype.drawBedDamage = function (c, bw, bh, w, a, now) {
    var g = this.ctx;
    g.save();
    g.globalAlpha = a;
    g.translate(c[0], c[1]);
    g.fillStyle = 'rgba(210, 50, 40, 0.14)';
    g.beginPath();
    if (g.roundRect) g.roundRect(-bw / 2, -bh / 2, bw, bh, w * 0.2); else g.rect(-bw / 2, -bh / 2, bw, bh);
    g.fill();
    g.strokeStyle = 'rgba(70, 35, 20, 0.85)';
    g.lineWidth = Math.max(1, w * 0.05);
    g.lineCap = 'round';
    g.lineJoin = 'round';
    [[[-0.46, -0.3], [-0.2, -0.05], [-0.28, 0.12], [-0.05, 0.42]], [[0.46, 0.22], [0.24, 0.02], [0.3, -0.16], [0.12, -0.44]]].forEach(function (line) {
      g.beginPath();
      line.forEach(function (pt, k) { var x = pt[0] * bw, y = pt[1] * bh; if (k) g.lineTo(x, y); else g.moveTo(x, y); });
      g.stroke();
    });
    var t0 = now ? now / 1400 : 0.35;
    for (var k = 0; k < 3; k++) {
      var u = (t0 + k / 3) % 1, x = (k - 1) * bw * 0.22 + Math.sin((t0 + k) * 2.3) * w * 0.08, y = -bh / 2 - u * w * 0.9;
      g.globalAlpha = a * 0.45 * (1 - u);
      g.fillStyle = '#6b6b6b';
      g.beginPath(); g.arc(x, y, w * (0.1 + 0.16 * u), 0, Math.PI * 2); g.fill();
    }
    g.restore();
  };

  // 黑曜石：方块中间压一块紫黑色的石头（边上留一圈主人的颜色）；挨过一次爆炸裂一道，两次裂两道
  BoardView.prototype.drawObsidian = function (L, i, obs, alpha) {
    var g = this.ctx, bx = L.box[i * 4], by = L.box[i * 4 + 1], w = L.box[i * 4 + 2], a = alpha == null ? 1 : alpha;
    if (a <= 0) return;
    var m = w * 0.16, s = w - 2 * m;
    g.save();
    g.globalAlpha = a;
    var grd = g.createLinearGradient(bx + m, by + m, bx + m + s, by + m + s);
    grd.addColorStop(0, '#4a3470');
    grd.addColorStop(0.55, '#20152f');
    grd.addColorStop(1, '#130c1d');
    g.fillStyle = grd;
    g.beginPath();
    if (g.roundRect) g.roundRect(bx + m, by + m, s, s, w * 0.1); else g.rect(bx + m, by + m, s, s);
    g.fill();
    g.strokeStyle = 'rgba(190,150,255,0.55)';
    g.lineWidth = Math.max(1, w * 0.045);
    g.beginPath(); g.moveTo(bx + m + s * 0.2, by + m + s * 0.32); g.lineTo(bx + m + s * 0.38, by + m + s * 0.16); g.stroke();
    g.strokeStyle = 'rgba(255,255,255,0.85)';
    g.lineWidth = Math.max(1, w * 0.05);
    g.beginPath();
    if (obs <= 2) { g.moveTo(bx + m + s * 0.55, by + m + s * 0.05); g.lineTo(bx + m + s * 0.45, by + m + s * 0.45); g.lineTo(bx + m + s * 0.68, by + m + s * 0.62); g.lineTo(bx + m + s * 0.58, by + m + s * 0.95); }
    if (obs <= 1) { g.moveTo(bx + m + s * 0.05, by + m + s * 0.62); g.lineTo(bx + m + s * 0.42, by + m + s * 0.55); g.lineTo(bx + m + s * 0.3, by + m + s * 0.92); }
    g.stroke();
    g.restore();
  };

  // 炮塔：灰色石台 + 炮管（指向现在会打的那格），下面一排小点是剩下的炮弹
  BoardView.prototype.drawTurret = function (L, i, ammo, alpha, target, cool, lv) {
    var g = this.ctx, c = cellCenterPx(L, i), w = cellW(L, i), a = alpha == null ? 1 : alpha;
    if (a <= 0) return;
    var ang = -Math.PI / 2;
    if (target != null && target >= 0) { var tc = cellCenterPx(L, target); ang = Math.atan2(tc[1] - c[1], tc[0] - c[0]); }
    g.save();
    g.globalAlpha = a;
    g.translate(c[0], c[1] - w * 0.04);
    // 石台：灰色八角形 + 白边
    g.beginPath();
    for (var q = 0; q < 8; q++) {
      var qa = Math.PI / 8 + q * Math.PI / 4, qr = w * 0.38;
      if (q) g.lineTo(Math.cos(qa) * qr, Math.sin(qa) * qr); else g.moveTo(Math.cos(qa) * qr, Math.sin(qa) * qr);
    }
    g.closePath();
    var up = lv >= 2;
    g.fillStyle = up ? '#6f6650' : '#7b8291';      // 2 级：铜色石台、金边
    g.fill();
    g.lineWidth = Math.max(1.2, w * (up ? 0.09 : 0.07));
    g.strokeStyle = up ? '#ffcf4a' : '#fff';
    g.stroke();
    // 炮管和炮座（2 级的炮管长一截，带一道金箍）
    g.rotate(ang);
    g.fillStyle = cool > 0 ? '#5d626c' : '#23262d';     // 装填中：炮管发灰
    g.beginPath();
    var bl = up ? 0.54 : 0.46;
    if (g.roundRect) g.roundRect(0, -w * 0.09, w * bl, w * 0.18, w * 0.05); else g.rect(0, -w * 0.09, w * bl, w * 0.18);
    g.fill();
    if (up) { g.fillStyle = '#ffcf4a'; g.fillRect(w * (bl - 0.12), -w * 0.1, w * 0.05, w * 0.2); g.fillStyle = cool > 0 ? '#5d626c' : '#23262d'; }
    g.beginPath(); g.arc(0, 0, w * 0.17, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#9aa1ad';
    g.beginPath(); g.arc(0, 0, w * 0.07, 0, Math.PI * 2); g.fill();
    g.restore();
    if (cool > 0) emojiAt(g, c[0] + w * 0.3, c[1] - w * 0.3, w * 0.36, '⏳', a);
    if (up) badgeAt(g, c[0] - w * 0.32, c[1] - w * 0.32, Math.max(5, w * 0.17), '#d69614', 'II', a);
    if (ammo > 0) {
      g.save();
      g.globalAlpha = a;
      var gap = Math.min(0.17, 0.9 / ammo);
      for (var n = 0; n < ammo; n++) {
        g.beginPath();
        g.arc(c[0] + (n - (ammo - 1) / 2) * w * gap, c[1] + w * 0.38, Math.max(1.3, w * Math.min(0.06, gap * 0.38)), 0, Math.PI * 2);
        g.fillStyle = '#2b2e35'; g.fill();
        g.strokeStyle = '#fff'; g.lineWidth = Math.max(0.8, w * 0.025); g.stroke();
      }
      g.restore();
    }
  };

  // 发射出去的东西：主人颜色的圆底 + 图标；TNT 右上角是还有几回合爆炸
  BoardView.prototype.drawShot = function (L, i, k, col, fuse, alpha, at) {
    var g = this.ctx, c = at || cellCenterPx(L, i), w = cellW(L, i), a = alpha == null ? 1 : alpha;
    if (a <= 0) return;
    g.save();
    g.globalAlpha = a;
    g.fillStyle = '#fffaf0';
    g.beginPath(); g.arc(c[0], c[1], w * 0.4, 0, Math.PI * 2); g.fill();
    g.lineWidth = Math.max(1.5, w * 0.09);
    g.strokeStyle = col;
    g.stroke();
    g.restore();
    emojiAt(g, c[0], c[1] + w * 0.02, w * 0.52, ITEM_ICON[k], a);
    if (fuse > 0) badgeAt(g, c[0] + w * 0.34, c[1] - w * 0.34, Math.max(5, w * 0.2), '#e0452b', String(fuse), a);
  };

  // 一样东西够得着哪里：TNT 的爆炸圈（圈里的敌方方块、床），炮塔的射程和现在会打的那格
  BoardView.prototype.drawReach = function (L, r, color) {
    var g = this.ctx, self = this;
    if (r.k === Engine.ITEM.TURRET) {
      this.tint(L, r.area, color, 0.08);
      this.outlineA(L, r.area, color, Math.max(1.5, L.inr * 0.14), [L.k * 0.18, L.k * 0.12], 0.85);
    } else {
      this.tint(L, r.area, '#ff5a2a', 0.2);
      this.outline(L, r.area, '#ff5a2a', Math.max(1.8, L.inr * 0.18), [L.k * 0.18, L.k * 0.12]);
    }
    r.hits.forEach(function (x) { self.outlineA(L, [x], palette.danger, Math.max(1.8, L.inr * 0.2), null, 0.95); });
    r.beds.forEach(function (cells) { self.outlineA(L, cells, palette.danger, Math.max(2.5, L.inr * 0.3), null, 1); });
    if (r.target >= 0) {
      var from = cellCenterPx(L, r.at), to = cellCenterPx(L, r.target);
      g.save();
      g.strokeStyle = palette.danger;
      g.lineWidth = Math.max(1.5, L.inr * 0.14);
      g.setLineDash([L.k * 0.16, L.k * 0.12]);
      g.globalAlpha = 0.9;
      g.beginPath(); g.moveTo(from[0], from[1]); g.lineTo(to[0], to[1]); g.stroke();
      g.restore();
      this.outlineA(L, [r.target], palette.danger, Math.max(2, L.inr * 0.24), null, 1);
    }
  };

  // 床边的发射方向：每个方向一个箭头（选中 / 光标指着的那个实心放大）
  // 发射点：现在的发射点描一圈实线；光标指着的另一格能当发射点就描一圈虚线
  BoardView.prototype.drawLaunchOrigins = function (L, lc, color) {
    var g = this.ctx;
    var ring = function (i, dash) {
      var c = cellCenterPx(L, i), w = cellW(L, i);
      g.save();
      g.lineWidth = Math.max(2, w * 0.1);
      if (dash) g.setLineDash([w * 0.18, w * 0.12]);
      g.strokeStyle = '#fff';
      g.globalAlpha = 0.9;
      g.strokeRect(c[0] - w * 0.46, c[1] - w * 0.46, w * 0.92, w * 0.92);
      g.strokeStyle = color;
      g.lineWidth = Math.max(1.2, w * 0.05);
      g.strokeRect(c[0] - w * 0.46, c[1] - w * 0.46, w * 0.92, w * 0.92);
      g.restore();
    };
    if (lc.origins && lc.origins.length === 1) ring(lc.origins[0], false);
    if (lc.hoverOrigin >= 0) ring(lc.hoverOrigin, true);
  };
  // 🛡️ 护床罩：床上一个半透明的泡泡（主人的颜色描边，表面有六角格和一道流光）；
  //   alpha 透明度，now 让流光转起来，crack > 0 时画出裂纹和迸出去的碎片，scale 放大（罩上来、碎掉时用）
  BoardView.prototype.drawShield = function (L, cells, col, alpha, now, crack, scale) {
    var g = this.ctx, a = alpha == null ? 1 : alpha;
    if (a <= 0 || !cells || !cells.length) return;
    var c = cellsCenter(L, cells), w = cellW(L, cells[0]), r = w * 1.25 * (scale || 1), k;
    g.save();
    g.globalAlpha = a;
    var grad = g.createRadialGradient(c[0] - r * 0.3, c[1] - r * 0.35, r * 0.1, c[0], c[1], r);
    grad.addColorStop(0, 'rgba(255,255,255,0.55)');
    grad.addColorStop(0.55, 'rgba(140,215,255,0.22)');
    grad.addColorStop(1, 'rgba(90,170,255,0.38)');
    g.beginPath();
    g.arc(c[0], c[1], r, 0, Math.PI * 2);
    g.fillStyle = grad;
    g.fill();
    // 六角格：只在泡泡里面
    g.save();
    g.clip();
    g.strokeStyle = 'rgba(255,255,255,0.28)';
    g.lineWidth = Math.max(0.8, w * 0.03);
    var hs = w * 0.32;
    for (var hy = -r; hy <= r; hy += hs * 1.5) {
      for (var hx = -r; hx <= r; hx += hs * 1.732) {
        var ox = c[0] + hx + (Math.round(hy / (hs * 1.5)) % 2 ? hs * 0.866 : 0), oy = c[1] + hy;
        g.beginPath();
        for (k = 0; k < 6; k++) {
          var ha = Math.PI / 6 + k * Math.PI / 3;
          if (k) g.lineTo(ox + Math.cos(ha) * hs * 0.5, oy + Math.sin(ha) * hs * 0.5); else g.moveTo(ox + Math.cos(ha) * hs * 0.5, oy + Math.sin(ha) * hs * 0.5);
        }
        g.closePath();
        g.stroke();
      }
    }
    // 一道慢慢转的流光
    var sweep = ((now || 0) / 1800) % (Math.PI * 2);
    g.strokeStyle = 'rgba(255,255,255,0.7)';
    g.lineWidth = Math.max(1.5, w * 0.08);
    g.beginPath();
    g.arc(c[0], c[1], r * 0.82, sweep, sweep + 0.7);
    g.stroke();
    g.restore();
    // 外圈：白边 + 主人的颜色
    g.lineWidth = Math.max(2, w * 0.1);
    g.strokeStyle = 'rgba(255,255,255,0.9)';
    g.beginPath(); g.arc(c[0], c[1], r, 0, Math.PI * 2); g.stroke();
    g.lineWidth = Math.max(1.2, w * 0.05);
    g.strokeStyle = col;
    g.stroke();
    if (crack > 0) {
      // 裂纹 + 往外飞的碎片
      g.strokeStyle = '#fff';
      g.lineWidth = Math.max(1.2, w * 0.05);
      for (k = 0; k < 7; k++) {
        var ca = k * 0.9 + 0.3, len = r * (0.5 + 0.5 * ((k * 37) % 10) / 10);
        g.beginPath();
        g.moveTo(c[0], c[1]);
        g.lineTo(c[0] + Math.cos(ca) * len * 0.5 + Math.sin(ca) * w * 0.1, c[1] + Math.sin(ca) * len * 0.5);
        g.lineTo(c[0] + Math.cos(ca) * len, c[1] + Math.sin(ca) * len);
        g.stroke();
        var fd = r * (1 + crack * 1.2), fs = w * 0.14 * (1 - crack * 0.5);
        g.fillStyle = 'rgba(190,230,255,0.9)';
        g.beginPath();
        g.moveTo(c[0] + Math.cos(ca) * fd, c[1] + Math.sin(ca) * fd - fs);
        g.lineTo(c[0] + Math.cos(ca) * fd + fs, c[1] + Math.sin(ca) * fd + fs * 0.6);
        g.lineTo(c[0] + Math.cos(ca) * fd - fs, c[1] + Math.sin(ca) * fd + fs * 0.6);
        g.closePath();
        g.fill();
      }
    }
    g.restore();
  };
  // 炮塔打 TNT 的炮口火光：一团往外炸开的黄光 + 散开的烟圈（u：0 → 1）
  BoardView.prototype.drawMuzzle = function (L, from, to, u) {
    var g = this.ctx, c = cellCenterPx(L, from), n = cellCenterPx(L, to), w = cellW(L, from);
    var ang = Math.atan2(n[1] - c[1], n[0] - c[0]), mx = c[0] + Math.cos(ang) * w * 0.5, my = c[1] - w * 0.04 + Math.sin(ang) * w * 0.5;
    g.save();
    g.globalAlpha = Math.max(0, 1 - u) * 0.9;
    g.fillStyle = '#ffd34d';
    g.beginPath();
    for (var q = 0; q < 10; q++) {
      var qa = ang + q * Math.PI / 5, qr = w * (q % 2 ? 0.12 : 0.32) * (0.6 + u);
      if (q) g.lineTo(mx + Math.cos(qa) * qr, my + Math.sin(qa) * qr); else g.moveTo(mx + Math.cos(qa) * qr, my + Math.sin(qa) * qr);
    }
    g.closePath();
    g.fill();
    g.globalAlpha = Math.max(0, 1 - u) * 0.6;
    g.strokeStyle = '#d9dde6';
    g.lineWidth = Math.max(1.5, w * 0.08);
    g.beginPath();
    g.arc(mx, my, w * (0.2 + 0.5 * u), 0, Math.PI * 2);
    g.stroke();
    g.restore();
  };
  BoardView.prototype.drawLaunchArrows = function (L, opts, sel, color) {
    var g = this.ctx;
    opts.forEach(function (o) {
      var on = sel && sel.at === o.at && sel.dir === o.dir;
      if (o.ok === false && !on) { g.save(); g.globalAlpha = 0.35; }
      var c = cellCenterPx(L, o.cell), w = cellW(L, o.cell), d = Engine.DIRS[o.dir], r = w * (on ? 0.4 : 0.3);
      g.save();
      g.translate(c[0], c[1]);
      g.rotate(Math.atan2(d[1], d[0]));
      g.beginPath();
      g.moveTo(r, 0); g.lineTo(-r * 0.7, -r * 0.8); g.lineTo(-r * 0.35, 0); g.lineTo(-r * 0.7, r * 0.8); g.closePath();
      g.globalAlpha = on ? 1 : 0.8;
      g.fillStyle = on ? color : '#fff';
      g.fill();
      g.lineWidth = Math.max(1.2, w * 0.07);
      g.strokeStyle = on ? '#fff' : color;
      g.stroke();
      g.restore();
      if (o.ok === false && !on) g.restore();
    });
  };

  // 发射路线预览：从床出发经过的格子（在路上滑 = 实线，飞 = 虚线）、弹性 TNT 的转弯、落点和落地后的效果
  BoardView.prototype.drawFlight = function (L, pv, color) {
    var g = this.ctx, self = this, f = pv.f, IT = Engine.ITEM;
    var pts = [cellCenterPx(L, f.at)].concat(f.path.map(function (i) { return cellCenterPx(L, i); }));
    g.save();
    g.lineCap = 'round';
    g.lineJoin = 'round';
    g.strokeStyle = '#fff';
    g.lineWidth = Math.max(3, L.inr * 0.36);
    g.globalAlpha = 0.85;
    g.beginPath();
    pts.forEach(function (p, n) { if (n) g.lineTo(p[0], p[1]); else g.moveTo(p[0], p[1]); });
    g.stroke();
    g.strokeStyle = color;
    g.lineWidth = Math.max(1.6, L.inr * 0.2);
    g.globalAlpha = 1;
    g.setLineDash(f.k === IT.ELASTIC ? [] : [L.k * 0.18, L.k * 0.12]);
    g.beginPath();
    pts.forEach(function (p, n) { if (n) g.lineTo(p[0], p[1]); else g.moveTo(p[0], p[1]); });
    g.stroke();
    g.restore();
    f.turns.forEach(function (i) {
      var c = cellCenterPx(L, i);
      emojiAt(g, c[0], c[1], cellW(L, i) * 0.5, '↪️', 0.95);
    });
    if (f.k === IT.EGG) {
      pv.lay.forEach(function (x) { self.drawCell(L, x, color, 0.5, 0.8); });
      this.outlineA(L, pv.lay, color, Math.max(1.8, L.inr * 0.18), [L.k * 0.18, L.k * 0.12], 0.95);
      return;
    }
    if (f.k === IT.PAINT) {
      this.tint(L, pv.area, color, 0.2);
      this.outlineA(L, pv.area, color, Math.max(1.8, L.inr * 0.18), [L.k * 0.18, L.k * 0.12], 0.95);
      pv.paint.forEach(function (x) { self.drawCell(L, x, color, 0.45, 0.62); });
    } else {
      this.tint(L, pv.area, '#ff5a2a', 0.14);
      this.outline(L, pv.area, '#ff5a2a', Math.max(1.8, L.inr * 0.18), [L.k * 0.18, L.k * 0.12]);
      pv.hits.forEach(function (h) { self.outlineA(L, [h.cell], h.obs ? '#9a7bd8' : palette.danger, Math.max(1.8, L.inr * 0.2), null, 0.95); });
      pv.tnts.forEach(function (x) { self.outlineA(L, [x], '#2fae63', Math.max(2, L.inr * 0.22), null, 1); });
      pv.beds.forEach(function (cells) { self.outlineA(L, cells, palette.danger, Math.max(2.5, L.inr * 0.3), null, 1); });
    }
    this.drawShot(L, f.land, f.k, color, f.k === IT.TNT ? Engine.SKY.FUSE : f.k === IT.ELASTIC ? Engine.SKY.ELASTIC_FUSE : 0, 0.85);
  };

  // 上一步的事件各在动画的哪一段演：落子时的（发射、放东西）先演，落地的效果接着演，下一位回合开始时的（爆炸、炮击、坠落）最后演
  var SKY_SLOTS = {
    place: { launch: [0, 0.42], item: [0, 0.4], fire: [0.4, 0.8], egg: [0.4, 0.8], paint: [0.4, 0.75], boom: [0.4, 0.82], bedhit: [0.45, 0.88], bed: [0.45, 0.9], fall: [0.62, 0.95], shield: [0.45, 0.95] },
    start: { boom: [0.5, 1], shot: [0.5, 0.95], bedhit: [0.58, 1], bed: [0.58, 1], fall: [0.75, 1], shield: [0.55, 1], shieldGone: [0, 0.6], showdown: [0, 0.8], meteorWarn: [0, 0.7], meteor: [0.05, 0.75] }
  };
  function skySlot(e, fx) {
    var s = SKY_SLOTS[e.phase === 'start' ? 'start' : 'place'][e.type];
    return s ? clamp((fx - s[0]) / (s[1] - s[0]), 0, 1) : 1;
  }
  // 发射出去的东西飞到第 n 段（0..1）时的位置
  function flightPos(L, e, t) {
    var pts = [e.from].concat(e.path), u = t * (pts.length - 1), k = Math.min(pts.length - 2, Math.floor(u)), f = u - k;
    if (pts.length < 2) return cellCenterPx(L, e.from);
    var a = cellCenterPx(L, pts[k]), b = cellCenterPx(L, pts[k + 1]);
    return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
  }

  // 床、方块上的黑曜石和炮塔、飞出去的 TNT；上一步的发射、爆炸、染色、炮击、坠落；悬停查看；试放预览
  BoardView.prototype.drawSky = function (L, state, ov, anim, now, colorOf) {
    var g = this.ctx, self = this, sky = state.sky, IT = Engine.ITEM, board = state.board, vis = L.vis;
    var lm = state.lastMove, evs = lm && lm.sky && anim && SKY_FX_MS ? lm.sky : null;
    var fx = evs ? clamp((now - anim.t0 - PLACE_MS * LAND_T) / SKY_FX_MS, 0, 1) : 1;
    var live = evs && fx < 1 ? evs : [];
    // 还没演到的事：刚发射的 TNT 还没落地、染色还没染上
    var hideTnt = {};
    live.forEach(function (e) {
      if (e.type === 'launch' && (e.item === IT.TNT || e.item === IT.ELASTIC) && skySlot(e, fx) < 1) hideTnt[e.land] = 1;
    });
    // 资源格被方块盖住时：方块左上角一个小图标
    L.topo.cells.forEach(function (i) {
      var tile = SKY_TILE[sky.land[i]];
      if (!vis[i] || !tile || board[i] < 0) return;
      var c = cellCenterPx(L, i), w = cellW(L, i);
      emojiAt(g, c[0] - w * 0.32, c[1] - w * 0.32, w * 0.32, tile[1], 0.95);
    });
    // 染色：还没染上的格子先照原来的颜色画
    live.forEach(function (e) {
      if (e.type !== 'paint') return;
      var t = skySlot(e, fx);
      e.cells.forEach(function (x) { if (t < 1) self.drawCell(L, x.cell, colorOf(x.from), 1 - t); });
    });
    state.players.forEach(function (pl, p) { if (pl.bed) self.drawBed(L, pl.bedCells, colorOf(p), pl.bedHp, 1, anim ? now : 0, state === game.state ? bedSkinOf(p) : null); });
    // 🛡️ 护床罩：刚罩上的那一下由动画画出来
    var newShield = {};
    live.forEach(function (e) { if (e.type === 'item' && e.item === IT.SHIELD && skySlot(e, fx) < 1) newShield[e.player] = 1; });
    state.players.forEach(function (pl, p) { if (pl.bed && pl.shield > 0 && !newShield[p]) self.drawShield(L, pl.bedCells, colorOf(p), 1, now, 0); });
    // ⬆️ 刚升级的炮塔：升级那一下由动画画出来，之前先照 1 级画
    var newUp = {};
    live.forEach(function (e) { if (e.type === 'item' && e.item === IT.UPGRADE && skySlot(e, fx) < 0.5) newUp[e.cell] = 1; });
    // 炮塔打 TNT：瞄准时、刚打出去时，炮管转向发射的方向
    var aimAt = {}, sel = ov && ov.launch && ov.launch.sel;
    if (sel && sky.item[sel.at] === IT.TURRET) aimAt[sel.at] = Engine.skyStep(state.topo, sel.at, sel.dir);
    live.forEach(function (e) { if (e.type === 'launch' && Engine.skyTntKind(e.item) && e.path.length && sky.item[e.from] === IT.TURRET) aimAt[e.from] = e.path[0]; });
    L.topo.cells.forEach(function (i) {
      if (!vis[i] || board[i] < 0) return;
      if (sky.obs[i]) self.drawObsidian(L, i, sky.obs[i], 1);
      if (sky.item[i] === IT.TURRET) self.drawTurret(L, i, sky.ammo[i], 1, aimAt[i] != null ? aimAt[i] : Engine.turretTarget(state, board[i], i), sky.cool[i], newUp[i] ? 1 : sky.lv && sky.lv[i]);
    });
    // TNT / 停下来点着的弹性 TNT：爆炸圈（主人的颜色，虚线）+ 图标和倒数
    L.topo.cells.forEach(function (i) {
      if (!(sky.fuse[i] > 0) || hideTnt[i]) return;
      var col = colorOf(sky.owner[i]), area = Engine.skyArea(state, i, 1);
      self.tint(L, area, '#ff5a2a', sky.fuse[i] <= 1 ? 0.16 : 0.08);
      self.outlineA(L, area, col, Math.max(1.4, L.inr * 0.14), [L.k * 0.16, L.k * 0.12], 0.8);
    });
    L.topo.cells.forEach(function (i) {
      if (sky.fuse[i] > 0 && !hideTnt[i] && vis[i]) self.drawShot(L, i, sky.elas[i] ? IT.ELASTIC : IT.TNT, colorOf(sky.owner[i]), sky.fuse[i], 1);
    });
    // 💠 能量核心：区域描一圈（有主人是他的颜色、一明一暗；没人是紫色虚线），左上角一个 💠
    if (sky.core && sky.core.length) {
      var co = Engine.skyCoreOwner(state), ccol = co >= 0 ? colorOf(co) : '#8f7bff';
      self.tint(L, sky.core, ccol, co >= 0 ? 0.09 : 0.05);
      self.outlineA(L, sky.core, ccol, Math.max(1.6, L.inr * 0.16), co >= 0 ? null : [L.k * 0.22, L.k * 0.14],
        co >= 0 && anim ? 0.6 + 0.3 * Math.sin(now / 480) : 0.8);
      var cp = cellCenterPx(L, sky.core[0]), cw = cellW(L, sky.core[0]);
      emojiAt(self.ctx, cp[0] - cw * 0.45, cp[1] - cw * 0.45, cw * 0.62, '💠', 0.95);
    }
    // ☄️ 标好的陨石落点（刚标上的那一下由动画淡入）
    var warnT = 1;
    live.forEach(function (e) { if (e.type === 'meteorWarn') warnT = skySlot(e, fx); });
    (sky.meteors || []).forEach(function (m) { self.drawMeteorWarn(L, state, m, warnT, anim ? now : 0); });

    // 上一步的动画
    var gone = function (cell, own, tt, item, obs) {
      if (tt >= 1) return;
      self.drawCell(L, cell, colorOf(own), 1 - tt, 1 - 0.6 * tt);
      if (obs) self.drawObsidian(L, cell, 1, 1 - tt);
      if (item === IT.TURRET) self.drawTurret(L, cell, 0, 1 - tt);
    };
    live.forEach(function (e) {
      var t = skySlot(e, fx), c, w;
      if (t >= 1) return;
      if (e.type === 'launch') {
        var col = colorOf(e.player), pts = [e.from].concat(e.path);
        if (t <= 0) return;
        if (Engine.skyTntKind(e.item) && e.path.length && t < 0.4) self.drawMuzzle(L, e.from, e.path[0], t / 0.4);
        g.save();
        g.strokeStyle = col;
        g.globalAlpha = 0.5;
        g.lineWidth = Math.max(1.5, L.inr * 0.2);
        g.lineCap = 'round';
        g.beginPath();
        var head = flightPos(L, e, t), upto = Math.floor(t * (pts.length - 1));
        pts.slice(0, upto + 1).forEach(function (x, n) { var p = cellCenterPx(L, x); if (n) g.lineTo(p[0], p[1]); else g.moveTo(p[0], p[1]); });
        g.lineTo(head[0], head[1]);
        g.stroke();
        g.restore();
        self.drawShot(L, e.land, e.item, col, 0, 1, head);
      } else if (e.type === 'item' && e.item === IT.SHIELD) {
        var sp = state.players[e.player];
        if (t > 0) self.drawShield(L, sp.bedCells, colorOf(e.player), t, now, 0, 0.4 + 0.6 * t);
      } else if (e.type === 'shield' || e.type === 'shieldGone') {
        // 罩子碎了（挡下一次爆炸）/ 时间到散掉：往外胀、变淡，碎的时候迸出几片
        var vp = state.players[e.type === 'shield' ? e.victim : e.player];
        if (vp.bedCells.length) self.drawShield(L, vp.bedCells, colorOf(e.type === 'shield' ? e.victim : e.player), 1 - t, now, e.type === 'shield' && t > 0 ? t : 0, 1 + 0.35 * t);
      } else if (e.type === 'item') {
        c = cellCenterPx(L, e.cell); w = cellW(L, e.cell);
        if (e.item === IT.TURRET) {
          g.save(); g.translate(0, -w * 0.9 * (1 - t)); self.drawTurret(L, e.cell, 0, t); g.restore();
        } else if (e.item === IT.UPGRADE) {
          // 升级：金光一圈圈往外扩，三个 ⬆️ 往上飘，炮塔闪一下金色
          if (t > 0) {
            g.save();
            g.strokeStyle = '#ffcf4a';
            for (var ui = 0; ui < 2; ui++) {
              var ut = clamp(t * 1.4 - ui * 0.3, 0, 1);
              if (ut <= 0 || ut >= 1) continue;
              g.globalAlpha = 0.9 * (1 - ut);
              g.lineWidth = Math.max(1.5, w * 0.1 * (1 - ut));
              g.beginPath(); g.arc(c[0], c[1], w * (0.35 + 0.9 * ut), 0, Math.PI * 2); g.stroke();
            }
            g.restore();
            [-0.3, 0, 0.3].forEach(function (dx, k) { emojiAt(g, c[0] + dx * w, c[1] - w * (0.2 + 0.9 * t) - k % 2 * w * 0.15, w * 0.34, '⬆️', 1 - t); });
            floatText(g, c[0], c[1] - w * 0.5, w * 0.55, 'Lv 2', '#ffcf4a', t);
          }
        } else {
          g.save(); g.translate(0, -w * 0.9 * (1 - t)); self.drawObsidian(L, e.cell, 3, t); g.restore();
        }
      } else if (e.type === 'egg') {
        // 搭桥蛋：一格一格铺出来（白光从近到远扫过去）
        e.cells.forEach(function (x, n) {
          var u = clamp(t * e.cells.length - n, 0, 1);
          if (u <= 0) return;
          self.tint(L, [x], '#ffffff', 0.55 * (1 - u) * (u > 0 ? 1 : 0));
        });
      } else if (e.type === 'fire') {
        if (e.cell < 0) return;
        c = cellCenterPx(L, e.cell);
        if (t <= 0) {
          if (!e.tnt && e.obs == null) gone(e.cell, e.owner, 0, e.item, e.wasObs);
          return;
        }
        if (e.tnt) emojiAt(g, c[0], c[1] - cellW(L, e.cell) * 0.6 * t, cellW(L, e.cell) * 0.5, '⏳', 1 - t);   // TNT 还在，只是晚一回合
        else if (e.obs != null) emojiAt(g, c[0], c[1], cellW(L, e.cell) * 0.5, '🛡️', 1 - t);
        else gone(e.cell, e.owner, t, e.item, e.wasObs);
        fireAt(g, c[0], c[1], L.k * (0.4 + 0.9 * Math.sqrt(t)), 1 - t);
      } else if (e.type === 'paint') {
        c = cellCenterPx(L, e.cell);
        g.save();
        g.globalAlpha = 0.8 * (1 - t);
        g.strokeStyle = colorOf(e.player);
        g.lineWidth = Math.max(2, L.inr * 0.3);
        g.beginPath(); g.arc(c[0], c[1], L.k * (0.4 + 1.4 * t), 0, Math.PI * 2); g.stroke();
        g.restore();
        if (t < 0.3) self.drawShot(L, e.cell, IT.PAINT, colorOf(e.player), 0, 1 - t / 0.3);
      } else if (e.type === 'boom') {
        c = cellCenterPx(L, e.cell);
        if (t <= 0) {
          self.drawShot(L, e.cell, e.how === 'elastic' ? IT.ELASTIC : IT.TNT, colorOf(e.player), 1, 1);
          e.hits.forEach(function (h) {
            if (h.tnt) self.drawShot(L, h.cell, h.elastic ? IT.ELASTIC : IT.TNT, colorOf(h.owner), 1, 1);
            else if (h.obs == null) gone(h.cell, h.owner, 0, h.item, h.wasObs);
          });
          return;
        }
        self.tint(L, e.blast, '#ff7a2a', 0.35 * (1 - t));
        e.hits.forEach(function (h) {
          if (h.tnt) self.drawShot(L, h.cell, h.elastic ? IT.ELASTIC : IT.TNT, colorOf(h.owner), 0, 1 - t);
          else if (h.obs != null) { var hc = cellCenterPx(L, h.cell); emojiAt(g, hc[0], hc[1], cellW(L, h.cell) * 0.5, '🛡️', 1 - t); }
          else gone(h.cell, h.owner, t, h.item, h.wasObs);
        });
        if (t < 0.25) self.drawShot(L, e.cell, e.how === 'elastic' ? IT.ELASTIC : IT.TNT, colorOf(e.player), 0, 1 - t / 0.25);
        fireAt(g, c[0], c[1], L.k * (0.6 + 1.6 * Math.sqrt(t)), 1 - t);
        var lost = e.hits.filter(function (h) { return !h.tnt && h.obs == null && h.owner !== e.player; }).length;
        if (lost) floatText(g, c[0], c[1] - L.k * 0.4, L.k * 0.8, '−' + lost, '#ff6b4a', t);
      } else if (e.type === 'shot') {
        var a = cellCenterPx(L, e.from), b = cellCenterPx(L, e.to);
        if (e.ammo <= 0) self.drawTurret(L, e.from, 0, 1 - t, e.to);
        if (t <= 0) {
          if (e.tnt) self.drawShot(L, e.to, e.elastic ? IT.ELASTIC : IT.TNT, colorOf(e.owner), 1, 1);
          else if (e.obs == null) gone(e.to, e.owner, 0, e.item);
          return;
        }
        var k = clamp(t / 0.35, 0, 1);
        if (t < 0.45) {
          var bx = a[0] + (b[0] - a[0]) * k, by = a[1] + (b[1] - a[1]) * k;
          g.save();
          g.fillStyle = '#2b2e35';
          g.beginPath(); g.arc(bx, by, Math.max(2, L.inr * 0.22), 0, Math.PI * 2); g.fill();
          g.restore();
        }
        var ht = clamp((t - 0.3) / 0.7, 0, 1);
        if (e.tnt) self.drawShot(L, e.to, e.elastic ? IT.ELASTIC : IT.TNT, colorOf(e.owner), 0, 1 - ht);
        else if (e.obs != null) { if (t >= 0.3) emojiAt(g, b[0], b[1], cellW(L, e.to) * 0.5, '🛡️', 1 - ht); }
        else gone(e.to, e.owner, ht, e.item);
        if (t >= 0.3) fireAt(g, b[0], b[1], L.k * (0.3 + 0.6 * Math.sqrt(ht)), 1 - ht);
      } else if (e.type === 'fall') {
        e.drops.forEach(function (d) {
          gone(d.cell, d.owner, t, d.item, d.obs);
          var dc = cellCenterPx(L, d.cell);
          if (t > 0) emojiAt(g, dc[0], dc[1] + L.k * 0.5 * t, L.k * 0.6, '⬇️', 1 - t);
        });
      } else if (e.type === 'bedhit' || e.type === 'bed') {
        var vic = state.players[e.victim], bc = cellsCenter(L, vic.bedCells);
        if (e.type === 'bed') {
          g.save();
          g.translate(Math.sin(t * Math.PI * 8) * L.inr * 0.25 * (1 - t), 0);
          self.drawBed(L, vic.bedCells, colorOf(e.victim), null, 1 - t);
          g.restore();
          if (t > 0) emojiAt(g, bc[0], bc[1], L.k * (0.9 + 0.8 * t), '💥', 1 - t);
          if (e.player >= 0 && e.player !== e.victim) {
            var kc = cellsCenter(L, state.players[e.player].bedCells.length ? state.players[e.player].bedCells : vic.bedCells);
            floatText(g, kc[0], kc[1] - L.k * 0.8, L.k * 0.9, '+' + Engine.SKY.KILL_POINTS, '#ffd34d', t);
          }
        } else if (t > 0) {
          emojiAt(g, bc[0], bc[1] - L.k * 0.6 * t, L.k * (0.8 + 0.4 * t), '💔', 1 - t);
          floatText(g, bc[0] + L.k * 0.9, bc[1] - L.k * 0.3, L.k * 0.75, '−1❤️', '#ff4d5e', t);
        }
      } else if (e.type === 'meteor') {
        // 陨石从右上方斜着砸下来（前 40%），落地一闪、冲击波、方块碎掉
        var fall = clamp(t / 0.4, 0, 1), hitT = clamp((t - 0.4) / 0.6, 0, 1);
        e.hits.forEach(function (h) {
          if (h.tnt) self.drawShot(L, h.cell, h.elastic ? IT.ELASTIC : IT.TNT, colorOf(h.owner), 0, 1 - hitT);
          else if (h.obs != null) { if (hitT > 0) { var oc = cellCenterPx(L, h.cell); emojiAt(g, oc[0], oc[1], cellW(L, h.cell) * 0.5, '🛡️', 1 - hitT); } }
          else gone(h.cell, h.owner, hitT, h.item, h.wasObs);
        });
        e.cells.forEach(function (m, mi) {
          var mc = cellCenterPx(L, m), lag = mi * 0.08, ft = clamp(fall * (1 + lag) - lag, 0, 1);
          if (fall < 1) {
            self.drawMeteorWarn(L, state, m, 1, now);
            var sx = mc[0] + L.k * 7 * (1 - ft), sy = mc[1] - L.k * 9 * (1 - ft);
            g.save();
            g.globalAlpha = 0.5 * ft;
            g.strokeStyle = '#ffb347';
            g.lineWidth = L.k * 0.5;
            g.lineCap = 'round';
            g.beginPath(); g.moveTo(sx + L.k * 2.2, sy - L.k * 2.8); g.lineTo(sx, sy); g.stroke();
            g.restore();
            emojiAt(g, sx, sy, L.k * (0.9 + 0.6 * ft), '☄️', 1);
          } else {
            self.tint(L, Engine.skyArea(state, m, 1), '#ff5a1f', 0.45 * (1 - hitT));
            fireAt(g, mc[0], mc[1], L.k * (0.9 + 2.2 * Math.sqrt(hitT)), 1 - hitT);
            g.save();
            g.globalAlpha = 0.8 * (1 - hitT);
            g.strokeStyle = '#ffe2b0';
            g.lineWidth = Math.max(2, L.k * 0.25 * (1 - hitT));
            g.beginPath(); g.arc(mc[0], mc[1], L.k * (0.6 + 3.2 * hitT), 0, Math.PI * 2); g.stroke();
            g.restore();
          }
        });
        var lostM = e.hits.filter(function (h) { return !h.tnt && h.obs == null; }).length;
        if (lostM && hitT > 0) { var mc0 = cellCenterPx(L, e.cells[0]); floatText(g, mc0[0], mc0[1] - L.k * 0.6, L.k * 0.85, '−' + lostM, '#ff6b4a', hitT); }
      } else if (e.type === 'showdown') {
        (e.beds || []).forEach(function (q) {
          var sc = cellsCenter(L, state.players[q].bedCells);
          if (state.players[q].bed) floatText(g, sc[0], sc[1] - L.k * 0.5, L.k * 0.75, '−1❤️', '#ff4d5e', t);
        });
      }
    });

    // 悬停在一样东西上：它够得着哪里
    if (ov.inspect) this.drawReach(L, ov.inspect, ov.inspect.color);
    // 先挑了黑曜石 / 炮塔：能放的格子
    if (ov.skyTargets) {
      ov.skyTargets.forEach(function (i) {
        if (!vis[i]) return;
        var tc = cellCenterPx(L, i), tw = cellW(L, i);
        g.save();
        g.globalAlpha = 0.9;
        g.strokeStyle = '#fff';
        g.lineWidth = Math.max(1.5, tw * 0.08);
        g.beginPath(); g.arc(tc[0], tc[1], tw * 0.3, 0, Math.PI * 2); g.stroke();
        g.strokeStyle = ov.skyColor;
        g.lineWidth = Math.max(1, tw * 0.05);
        g.stroke();
        g.restore();
      });
    }
    // 试放：会进敌方炮塔射程的格子
    if (ov.danger && ov.danger.length) this.outlineA(L, ov.danger, palette.danger, Math.max(1.8, L.inr * 0.18), [L.k * 0.12, L.k * 0.1], 0.95);
    // 发射：方向箭头、路线和落点
    if (ov.launch) {
      if (ov.launch.flight) this.drawFlight(L, ov.launch.flight, ov.skyColor);
      this.drawLaunchOrigins(L, ov.launch, ov.skyColor);
      this.drawLaunchArrows(L, ov.launch.opts, ov.launch.sel, ov.skyColor);
    }
    if (ov.itemAt) {
      var ia = ov.itemAt;
      if (ia.reach) this.drawReach(L, ia.reach, ov.skyColor);
      if (ia.k === IT.TURRET) this.drawTurret(L, ia.at, Engine.SKY.TURRET_AMMO, ia.hover ? 0.6 : 0.9, ia.reach ? ia.reach.target : -1);
      else if (ia.k === IT.UPGRADE) this.drawTurret(L, ia.at, Engine.SKY.TURRET_AMMO + Engine.SKY.UPGRADE_AMMO, ia.hover ? 0.7 : 0.95, ia.reach ? ia.reach.target : -1, 0, 2);
      else if (ia.k === IT.SHIELD) this.drawShield(L, game.state.players[game.state.current].bedCells, ov.skyColor, 0.6, performance.now(), 0);
      else this.drawObsidian(L, ia.at, Engine.SKY.OBSIDIAN_LIFE, ia.hover ? 0.6 : 0.9);
    }
  };

  // 在格子上写字：白色粗体，按格子宽度缩小字号；hot 时加一圈金色
  BoardView.prototype.drawWord = function (L, i, text, hot, alpha) {
    if (!text) return;
    var g = this.ctx;
    var c = cellCenterPx(L, i);
    var w = L.box[i * 4 + 2];
    var size = Math.min(w * 0.42, w * 1.45 / Math.max(2.2, text.length * 0.62));
    g.save();
    g.globalAlpha = alpha == null ? 1 : alpha;
    if (hot) {
      g.strokeStyle = '#ffd34d';
      g.lineWidth = Math.max(2, w * 0.1);
      pathPoly(g, cellPolyPx(L, i));
      g.stroke();
    }
    g.font = '800 ' + size.toFixed(1) + 'px Rubik, system-ui, sans-serif';
    // 量一下实际宽度，超出格子就缩小（相邻两格都有字时不会挤在一起）
    var mw = g.measureText(text).width;
    if (mw > w * 0.84) {
      size *= w * 0.84 / mw;
      g.font = '800 ' + size.toFixed(1) + 'px Rubik, system-ui, sans-serif';
    }
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.lineWidth = Math.max(1, size * 0.18);
    g.strokeStyle = 'rgba(0,0,0,0.35)';
    g.strokeText(text, c[0], c[1] + size * 0.04);
    g.fillStyle = '#fff';
    g.fillText(text, c[0], c[1] + size * 0.04);
    g.restore();
  };

  /* ================= 棋子图形（托盘 / 预览） ================= */

  function fmtPts(poly) {
    return poly.map(function (v) { return v[0].toFixed(3) + ',' + v[1].toFixed(3); }).join(' ');
  }

  function pieceSVG(orient, box) {
    var B = box;
    var ox = (B - orient.boxW) / 2, oy = (B - orient.boxH) / 2;
    var out = '<svg viewBox="-0.1 -0.1 ' + (B + 0.2).toFixed(2) + ' ' + (B + 0.2).toFixed(2) + '" aria-hidden="true">';
    orient.polys.forEach(function (poly, k) {
      var pts = poly.map(function (v) { return [v[0] + ox, v[1] + oy]; });
      var c = polyCentroid(pts), r = inradius(pts, c);
      out += '<polygon points="' + fmtPts(shrink(pts, c, (r - 0.05) / r)) + '" style="fill:var(--c)"/>' +
        '<polygon points="' + fmtPts(shrink(pts, c, 0.46)) + '" fill="#fff" fill-opacity="0.2"/>';
    });
    return out + '</svg>';
  }

  /* ================= 音效 ================= */

  var audio = null;
  function unlockAudio() {
    try {
      if (!audio) {
        var Ctx = window.AudioContext || window.webkitAudioContext;
        if (Ctx) audio = new Ctx();
      }
      if (audio && audio.state === 'suspended') audio.resume();
    } catch (e) { audio = null; }
  }

  function sound(kind, quiet) {
    if (!prefs.sound || Platform.muted() || !audio || audio.state !== 'running') return;
    var t = audio.currentTime;
    var k = quiet ? 0.5 : 1;
    function tone(freq, start, dur, type, gain) {
      var o = audio.createOscillator();
      var gn = audio.createGain();
      o.type = type || 'triangle';
      o.frequency.setValueAtTime(freq, t + start);
      gn.gain.setValueAtTime(0.0001, t + start);
      gn.gain.exponentialRampToValueAtTime(gain * k, t + start + 0.008);
      gn.gain.exponentialRampToValueAtTime(0.0001, t + start + dur);
      o.connect(gn);
      gn.connect(audio.destination);
      o.start(t + start);
      o.stop(t + start + dur + 0.03);
    }
    if (kind === 'place') { tone(300, 0, 0.09, 'square', 0.035); tone(180, 0.005, 0.12, 'triangle', 0.09); }
    else if (kind === 'bad') { tone(150, 0, 0.16, 'sawtooth', 0.035); }
    else if (kind === 'turn') { tone(660, 0, 0.1, 'sine', 0.06); tone(990, 0.09, 0.16, 'sine', 0.05); }
    else if (kind === 'select') { tone(880, 0, 0.06, 'sine', 0.04); }
    else if (kind === 'boom') { tone(110, 0, 0.32, 'sawtooth', 0.06); tone(70, 0.03, 0.4, 'square', 0.04); }
    else if (kind === 'hit') { tone(440, 0, 0.1, 'square', 0.04); tone(220, 0.08, 0.2, 'sawtooth', 0.04); }
    else if (kind === 'win') { [523, 659, 784, 1047].forEach(function (f, i) { tone(f, i * 0.11, 0.3, 'triangle', 0.07); }); }
    // 空岛床战：拆床（往下掉的三声 + 一团闷响）、自己的床挨打（短促的警报）
    else if (kind === 'bedbreak') { tone(196, 0, 0.16, 'square', 0.045); tone(147, 0.12, 0.2, 'square', 0.045); tone(98, 0.26, 0.5, 'sawtooth', 0.06); tone(55, 0.3, 0.6, 'triangle', 0.09); }
    else if (kind === 'coin') { tone(988, 0, 0.07, 'square', 0.035); tone(1319, 0.07, 0.22, 'square', 0.035); }
    else if (kind === 'shield') { tone(1568, 0, 0.12, 'sine', 0.05); tone(2093, 0.05, 0.3, 'sine', 0.04); tone(784, 0, 0.4, 'triangle', 0.04); }
    else if (kind === 'upgrade') { [523, 659, 784, 1047, 1319].forEach(function (f, i) { tone(f, i * 0.06, 0.16, 'triangle', 0.045); }); }
    else if (kind === 'shatter') { [2637, 2093, 1760, 1319].forEach(function (f, i) { tone(f, i * 0.04, 0.12, 'square', 0.025); }); }
    else if (kind === 'cannon') { tone(160, 0, 0.12, 'square', 0.05); tone(80, 0.02, 0.28, 'triangle', 0.1); }
    else if (kind === 'meteor') { tone(1200, 0, 0.5, 'sine', 0.03); tone(900, 0.1, 0.5, 'sine', 0.03); tone(55, 0.45, 0.7, 'sawtooth', 0.07); tone(40, 0.5, 0.8, 'square', 0.05); }
    else if (kind === 'alarm') { [0, 0.18, 0.36].forEach(function (s) { tone(880, s, 0.08, 'square', 0.03); tone(660, s + 0.09, 0.08, 'square', 0.03); }); }
    if (kind === 'cannon') noise(0, 0.22, 0.1, 1400);
    if (kind === 'meteor') { noise(0, 0.5, 0.03, 4000); noise(0.45, 0.8, 0.16, 700); }
    if (kind === 'shatter') noise(0, 0.25, 0.06, 3000);
    if (kind === 'boom' || kind === 'bedbreak') noise(kind === 'boom' ? 0 : 0.26, kind === 'boom' ? 0.45 : 0.7, kind === 'boom' ? 0.12 : 0.16, kind === 'boom' ? 900 : 600);
    // 一团往下沉的噪声：爆炸的「轰」
    function noise(start, dur, gain, freq) {
      var len = Math.max(1, Math.floor(audio.sampleRate * dur)), buf = audio.createBuffer(1, len, audio.sampleRate), d = buf.getChannelData(0);
      for (var i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2);
      var src = audio.createBufferSource(), f = audio.createBiquadFilter(), g = audio.createGain();
      src.buffer = buf;
      f.type = 'lowpass';
      f.frequency.setValueAtTime(freq, t + start);
      f.frequency.exponentialRampToValueAtTime(80, t + start + dur);
      g.gain.setValueAtTime(gain * k, t + start);
      src.connect(f); f.connect(g); g.connect(audio.destination);
      src.start(t + start);
    }
  }

  /* ================= 设置 ================= */

  function defaultSeats(n) {
    var out = [];
    for (var i = 0; i < n; i++) out.push({ type: i === 0 ? 'human' : 'ai', level: 'normal', name: '', model: '' });
    return out;
  }

  var DEFAULT_PREFS = {
    mode: 'classic',
    tab: 'local',
    nick: '',
    seats: { classic: defaultSeats(4), duo: defaultSeats(2), trigon: defaultSeats(4), gemblo: defaultSeats(6), cube: defaultSeats(4), prism: defaultSeats(4), infect: defaultSeats(4), infect3: defaultSeats(4), infect6: defaultSeats(6), siege: defaultSeats(4) },
    // 每种棋盘的参战人数：用前 n 个座位
    counts: { classic: 4, duo: 2, trigon: 4, gemblo: 6, cube: 4, prism: 4, infect: 4, infect3: 4, infect6: 4, siege: 4 },
    hints: true,
    sound: true,
    speed: 'normal',
    theme: 'light',
    lang: '',
    // 默认用三维牌桌；环境（房间）记住上次的选择
    view3d: true,
    tableEnv: 'study',
    // 空岛床战 4 人局：2v2 组队
    skyTeams: false,
    // 空岛床战：轮到别人时镜头转过去
    skyFollow: true
  };

  function loadPrefs() {
    var p = JSON.parse(JSON.stringify(DEFAULT_PREFS));
    var saved = load(STORE_PREFS);
    if (!saved || typeof saved !== 'object') return p;
    // 棋盘不记忆：每次打开网站都从标准棋盘开始（本次访问内切换会保留）
    if (saved.tab === 'online') p.tab = 'online';
    if (typeof saved.nick === 'string') p.nick = Online.cleanName(saved.nick);
    ALL_MODES.forEach(function (m) {
      var list = saved.seats && saved.seats[m];
      if (!Array.isArray(list)) return;
      // 旧版的“空位”：去掉空位，其余座位往前排，人数等于剩下的座位数
      var used = list.filter(function (s) { return s && s.type !== 'off'; });
      var rest = list.filter(function (s) { return s && s.type === 'off'; });
      used.concat(rest).forEach(function (s, i) {
        var seat = p.seats[m][i];
        if (!seat) return;
        if (s.type === 'human' || s.type === 'ai') seat.type = s.type;
        if (LEVEL_CHOICES.indexOf(s.level) >= 0) seat.level = s.level;
        else if (s.level === 'llm') seat.level = 'expert';
        if (typeof s.name === 'string') seat.name = s.name.slice(0, 12);
        if (typeof s.model === 'string') seat.model = LLM.profileName(s.model);
      });
      var n = saved.counts && saved.counts[m];
      if (!Engine.validCount(m, n) && rest.length) n = used.length;
      if (Engine.validCount(m, n)) p.counts[m] = n;
    });
    if (typeof saved.hints === 'boolean') p.hints = saved.hints;
    if (typeof saved.sound === 'boolean') p.sound = saved.sound;
    if (Object.prototype.hasOwnProperty.call(SPEED_MS, saved.speed)) p.speed = saved.speed;
    if (saved.theme === 'dark') p.theme = 'dark';
    if (I18n.LANGS.some(function (l) { return l.code === saved.lang; })) p.lang = saved.lang;
    if (typeof saved.view3d === 'boolean') p.view3d = saved.view3d;
    if (saved.skyTeams === true) p.skyTeams = true;
    if (saved.skyFollow === false) p.skyFollow = false;
    if (typeof saved.tableEnv === 'string' && /^[a-z0-9-]{1,24}$/.test(saved.tableEnv)) p.tableEnv = saved.tableEnv;
    return p;
  }

  var prefs = loadPrefs();
  function savePrefs() { save(STORE_PREFS, prefs); }

  // 宝石阵棋盘可以选 3、4、6 方，空岛床战 2 或 4 方；其他棋盘人数固定（座位全用）
  function countOptions(mode) {
    return Engine.MODES[mode].counts || [Engine.MODES[mode].seats.length];
  }

  function seatCount(mode) {
    var opts = countOptions(mode);
    return opts.indexOf(prefs.counts[mode]) >= 0 ? prefs.counts[mode] : opts[opts.length - 1];
  }

  /* ---------- 棋盘选择卡片 ---------- */

  var MODE_ICONS = {
    classic: '<rect x="3" y="3" width="18" height="18" rx="2.5" class="ico-base"/><rect x="5" y="5" width="4.5" height="4.5" rx="1" fill="var(--p-blue)"/><rect x="14.5" y="5" width="4.5" height="4.5" rx="1" fill="var(--p-yellow)"/><rect x="14.5" y="14.5" width="4.5" height="4.5" rx="1" fill="var(--p-red)"/><rect x="5" y="14.5" width="4.5" height="4.5" rx="1" fill="var(--p-green)"/>',
    duo: '<rect x="3" y="3" width="18" height="18" rx="2.5" class="ico-base"/><rect x="7" y="7" width="4.5" height="4.5" rx="1" fill="var(--p-violet)"/><rect x="12.5" y="12.5" width="4.5" height="4.5" rx="1" fill="var(--p-orange)"/>',
    trigon: '<path d="M7.5 4.2h9L21 12l-4.5 7.8h-9L3 12z" class="ico-base"/><path d="M7.5 4.2L12 12 3 12z" fill="var(--p-blue)"/><path d="M16.5 4.2L21 12h-9z" fill="var(--p-yellow)"/><path d="M12 12h9l-4.5 7.8z" fill="var(--p-red)"/><path d="M3 12h9l-4.5 7.8z" fill="var(--p-green)"/>',
    gemblo: '<path d="M8.5 3.5h4l2 3.4-2 3.5h-4l-2-3.5z" fill="var(--p-violet)"/><path d="M14.5 7h4l2 3.4-2 3.5h-4l-2-3.5z" fill="var(--p-yellow)"/><path d="M8.5 10.5h4l2 3.4-2 3.5h-4l-2-3.5z" class="ico-base"/><path d="M2.5 7h4l2 3.4-2 3.5h-4L.5 10.4z" fill="var(--p-orange)"/><path d="M14.5 14h4l2 3.4-2 3.5h-4l-2-3.5z" fill="var(--p-blue)"/>',
    cube: '<path d="M12 3.5l8 4.2-8 4.3-8-4.3z" fill="var(--p-blue)"/><path d="M4 7.7l8 4.3v8.5l-8-4.3z" fill="var(--p-blue)" opacity=".72"/><path d="M20 7.7L12 12v8.5l8-4.3z" fill="var(--p-blue)" opacity=".5"/>',
    prism: '<path d="M6 7l12-2 3 5.5-12 2z" fill="var(--p-red)"/><path d="M6 7l3 5.5v8L6 15z" fill="var(--p-red)" opacity=".72"/><path d="M9 12.5l12-2v8l-12 2z" fill="var(--p-red)" opacity=".5"/>',
    // 空岛床战：两座浮岛，中间用方块搭的路连起来；左边的岛上是床，右边方块上立着箭塔
    siege: '<path d="M.8 14.2h7.4l-1.6 4.2H2.4z" fill="#82bf5c"/><path d="M15.8 14.2h7.4l-1.6 4.2h-4.2z" fill="#82bf5c"/>' +
      '<rect x="8.3" y="12.2" width="2.4" height="2.4" rx=".4" fill="var(--p-blue)"/><rect x="10.8" y="12.2" width="2.4" height="2.4" rx=".4" fill="var(--p-blue)"/><rect x="13.3" y="12.2" width="2.4" height="2.4" rx=".4" fill="var(--p-blue)"/>' +
      '<rect x="1.6" y="10.4" width="5.6" height="3.6" rx="1" fill="#fff6e6" stroke="var(--p-red)" stroke-width="1.1"/>' +
      '<rect x="17.6" y="10.2" width="3.8" height="3.8" rx=".5" fill="var(--p-yellow)"/><path d="M19.5 10V5.4" stroke="#8a6a3a" stroke-width="1.3"/><path d="M17.4 6.4l2.1-2.6 2.1 2.6z" fill="#8a6a3a"/>',
    // 机关阵：绿色棋子贴着一颗点着的炸弹，红色圆牌上是引信（还有几手爆炸）
    infect: '<rect x="1.5" y="14" width="6.5" height="6.5" rx="1.3" fill="var(--p-green)"/><rect x="8.5" y="14" width="6.5" height="6.5" rx="1.3" fill="var(--p-green)"/>' +
      '<circle cx="15" cy="9" r="6" fill="#2b2e35"/><path d="M18.6 4.6l2.2-2.2" stroke="#d9a52b" stroke-width="1.5" stroke-linecap="round"/><circle cx="21.4" cy="1.9" r="1.4" fill="#ff7a2a"/>' +
      '<circle cx="19.2" cy="14.6" r="3.6" fill="var(--p-red)" stroke="#fff" stroke-width="1"/>' +
      '<text x="19.2" y="16.5" font-size="5.4" font-weight="800" text-anchor="middle" fill="#fff" font-family="Rubik,system-ui,sans-serif">3</text>'
  };

  /* ---------- 空岛床战：资源格和上层的东西 ---------- */

  var SKY_TILE = {};
  SKY_TILE[Engine.LAND.DIA] = ['#4cc3dc', '💎'];
  SKY_TILE[Engine.LAND.EM] = ['#3fbf73', '💚'];
  var SHOP = [Engine.ITEM.TNT, Engine.ITEM.OBSIDIAN, Engine.ITEM.TURRET, Engine.ITEM.ELASTIC, Engine.ITEM.PAINT, Engine.ITEM.FIRE, Engine.ITEM.EGG, Engine.ITEM.SHIELD, Engine.ITEM.UPGRADE];
  var ITEM_ICON = {}, ITEM_KEY = {};
  ITEM_ICON[Engine.ITEM.TNT] = '🧨';
  ITEM_ICON[Engine.ITEM.OBSIDIAN] = '⬛';
  ITEM_ICON[Engine.ITEM.TURRET] = '🗼';
  ITEM_ICON[Engine.ITEM.ELASTIC] = '🌀';
  ITEM_ICON[Engine.ITEM.PAINT] = '🎨';
  ITEM_KEY[Engine.ITEM.TNT] = 'tnt';
  ITEM_KEY[Engine.ITEM.OBSIDIAN] = 'obsidian';
  ITEM_KEY[Engine.ITEM.TURRET] = 'turret';
  ITEM_KEY[Engine.ITEM.ELASTIC] = 'elastic';
  ITEM_KEY[Engine.ITEM.PAINT] = 'paint';
  ITEM_ICON[Engine.ITEM.FIRE] = '🔥';
  ITEM_KEY[Engine.ITEM.FIRE] = 'fire';
  ITEM_ICON[Engine.ITEM.EGG] = '🥚';
  ITEM_KEY[Engine.ITEM.EGG] = 'egg';
  ITEM_ICON[Engine.ITEM.SHIELD] = '🛡️';
  ITEM_KEY[Engine.ITEM.SHIELD] = 'shield';
  ITEM_ICON[Engine.ITEM.UPGRADE] = '⬆️';
  ITEM_KEY[Engine.ITEM.UPGRADE] = 'upgrade';
  // 价钱写成 🪙3 / 💎2 / 💚2
  function costText(cost) {
    var s = '';
    if (cost.c) s += '🪙' + cost.c;
    if (cost.d) s += '💎' + cost.d;
    if (cost.e) s += '💚' + cost.e;
    return s;
  }
  // 光标移过的格子上有没有炮塔 / TNT（有就要重画射程、爆炸圈）；挑了东西时，光标在哪都要重画
  function skyHoverMatters(a, b) {
    var st = game.state, has = function (c) {
      var i = cellIdxOf(st, c);
      return i >= 0 && ((st.sky.item[i] && st.board[i] >= 0) || st.sky.fuse[i] > 0);
    };
    return !!game.item || has(a) || has(b);
  }

  function modeIcon(mode) {
    return '<svg class="mode-ico" viewBox="0 0 24 24" aria-hidden="true">' + MODE_ICONS[cardOf(mode)] + '</svg>';
  }

  // 3×2 的棋盘卡片，选中的那张下面垫一块会滑动的高亮
  function modeCards(name, checked, disabled) {
    return '<i class="mode-thumb" aria-hidden="true"></i>' + MODE_LIST.map(function (m) {
      return '<label class="mode-card"><input type="radio" name="' + name + '" id="' + name + '-' + m + '" value="' + m + '"' +
        (m === cardOf(checked) ? ' checked' : '') + (disabled ? ' disabled' : '') + '>' +
        '<span>' + modeIcon(m) + '<b>' + escapeHtml(modeLabel(m)) + '</b></span></label>';
    }).join('');
  }

  // 机关阵的棋盘选择（方格 / 三角块 / 宝石阵）：选中机关阵卡片时出现在卡片下面
  function boardVariant(box, name, mode, disabled) {
    if (!box) return;
    box.hidden = cardOf(mode) !== 'infect';
    if (box.hidden) return;
    var key = I18n.lang() + '|' + mode + '|' + !!disabled;
    if (box.dataset.key === key) return;
    box.dataset.key = key;
    box.innerHTML = INFECT_BOARDS.map(function (m) {
      return '<label class="variant"><input type="radio" name="' + name + '" value="' + m + '"' + (m === mode ? ' checked' : '') + (disabled ? ' disabled' : '') + '>' +
        '<span>' + modeIcon(BOARD_NAME[m]) + escapeHtml(t(VARIANT_KEY[m])) + '</span></label>';
    }).join('');
  }

  function moveThumb(box, instant) {
    var thumb = box && box.querySelector('.mode-thumb');
    var input = box && box.querySelector('input:checked');
    if (!thumb || !input || !box.offsetParent) return;
    var card = input.parentNode;
    if (instant) thumb.classList.add('no-anim');
    thumb.style.width = card.offsetWidth + 'px';
    thumb.style.height = card.offsetHeight + 'px';
    thumb.style.transform = 'translate(' + card.offsetLeft + 'px,' + card.offsetTop + 'px)';
    thumb.style.opacity = '1';
    if (instant) { void thumb.offsetWidth; thumb.classList.remove('no-anim'); }
  }

  function buildModeSeg() {
    $('mode-seg').innerHTML = modeCards('mode', prefs.mode, false);
    moveThumb($('mode-seg'), true);
  }

  // n 个座位的快速开局：1、2、3 个人类玩家（人类尽量隔开坐）、全是人类、全是电脑
  function presetsFor(n) {
    var hs = [1, 2, 3, n, 0].filter(function (h, i, a) { return h <= n && a.indexOf(h) === i; });
    return hs.map(function (h) {
      var types = [];
      for (var i = 0; i < n; i++) types.push(Math.ceil((i + 1) * h / n) > Math.ceil(i * h / n) ? 'human' : 'ai');
      return types;
    });
  }

  // 📅 每日挑战的按钮：只在空岛床战下面显示，写今天最好成绩和连胜天数
  function dailyDate(key) {
    var m = /^(\d+)-(\d+)-(\d+)$/.exec(key);
    if (!m) return key;
    try { return new Date(+m[1], +m[2] - 1, +m[3]).toLocaleDateString(I18n.lang(), { month: 'short', day: 'numeric' }); } catch (e) { return key; }
  }
  function dailyResText(r) {
    return r.win ? t('daily.resWin', { n: r.rounds }) : t('daily.resLoss', { s: r.score });
  }
  function renderDaily(mode) {
    var box = $('daily-field'), SS = window.BlokusSkyStats;
    if (!box) return;
    box.hidden = mode !== 'siege' || !SS || !SS.dailyKey;
    if (box.hidden) return;
    var key = SS.dailyKey(), store = load(STORE_DAILY) || {}, day = store.days && store.days[key], streak = SS.dailyStreak(store, key);
    var sub = day && day.best ? t('daily.best', { r: dailyResText(day.best), n: day.tries }) : t('daily.sub');
    if (streak) sub += t('list.sep') + t('daily.streak', { n: streak });
    $('daily-btn').innerHTML = '<span class="db-ico" aria-hidden="true">📅</span><span class="db-main"><b>' + th('daily.title', { date: dailyDate(key) }) + '</b><small>' + escapeHtml(sub) + '</small></span>';
  }
  function startDaily() {
    var SS = window.BlokusSkyStats;
    if (!SS || !SS.dailyKey) return;
    var key = SS.dailyKey(), you = (prefs.seats.siege && prefs.seats.siege[0] && prefs.seats.siege[0].name || '').trim() || '你';
    var seats = Engine.MODES.siege.seats;
    var cfg = Engine.buildConfig('siege', [{ seat: 0, name: you, type: 'human' }, { seat: 1, name: seats[1].label + '方电脑', type: 'ai', level: 'hard' }], { seed: SS.dailySeed(key), skyMap: 1 });
    cfg.daily = key;
    unlockAudio();
    enterGame('local', cfg);
  }
  // 每日挑战这一局的结算：记今天最好成绩（重开结算不重复记）
  function dailyRow(st, me) {
    var SS = window.BlokusSkyStats, key = game.config && game.config.daily;
    if (!key || !SS || !SS.dailyUpdate || !st.over) return '';
    var r = game.dailyRes && game.dailyRes.state === st ? game.dailyRes : null;
    if (!r) {
      r = SS.dailyUpdate(load(STORE_DAILY), key, st, me);
      if (!r) return '';
      if (!r.dup) save(STORE_DAILY, r.store);
      r.state = st;
      game.dailyRes = r;
    }
    var streak = SS.dailyStreak(r.store, key);
    return '<div class="ec-daily"><span aria-hidden="true">📅</span><div><b>' + th('daily.title', { date: dailyDate(key) }) + '</b> ' + escapeHtml(dailyResText(r.res)) +
      (r.isBest && r.day.tries > 1 ? ' <span class="ec-daily-best">' + th('daily.newBest') + '</span>' : '') +
      '<small>' + escapeHtml(t('daily.best', { r: dailyResText(r.day.best), n: r.day.tries }) + (streak ? t('list.sep') + t('daily.streak', { n: streak }) : '')) + '</small></div></div>';
  }

  function presetLabel(types) {
    var h = types.filter(function (x) { return x === 'human'; }).length;
    var a = types.filter(function (x) { return x === 'ai'; }).length;
    if (!h) return t('preset.watch');
    if (!a) return t('preset.hotseat', { n: h });
    if (h === 1 && a === 1) return t('preset.vsAI');
    return t('preset.mix', { n: h, a: a });
  }

  function seatTypeOptions() {
    return [['human', t('seat.human')], ['ai', t('seat.ai')]];
  }

  function renderSetup() {
    var mode = prefs.mode;
    $('mode-' + cardOf(mode)).checked = true;
    moveThumb($('mode-seg'));
    boardVariant($('board-variant'), 'board-variant', mode, false);
    $('mode-note').textContent = t('modeNote.' + cardOf(mode));
    $('opt-hints').checked = prefs.hints;
    $('opt-follow').checked = prefs.skyFollow;
    $('follow-opt').hidden = mode !== 'siege';
    $('opt-sound').checked = prefs.sound;
    $('opt-speed').value = prefs.speed;
    $('opt-dark').checked = prefs.theme === 'dark';
    // 本地 / 联机两个面板叠在同一格里，切换只换内容，不改变高度
    var onlineTab = prefs.tab === 'online';
    $('tab-local').setAttribute('aria-selected', onlineTab ? 'false' : 'true');
    $('tab-online').setAttribute('aria-selected', onlineTab ? 'true' : 'false');
    [['local-panel', !onlineTab], ['online-panel', onlineTab]].forEach(function (x) {
      var el = $(x[0]);
      el.classList.toggle('inactive', !x[1]);
      el.inert = !x[1];
      el.setAttribute('aria-hidden', x[1] ? 'false' : 'true');
    });

    var n = seatCount(mode);
    var opts = countOptions(mode);
    var countSeg = $('count-seg');
    countSeg.hidden = opts.length < 2;
    countSeg.innerHTML = opts.map(function (c) {
      return '<label><input type="radio" name="seat-count" id="seat-count-' + c + '" value="' + c + '"' + (c === n ? ' checked' : '') + '><span>' + c + '</span></label>';
    }).join('');

    var seats = prefs.seats[mode];
    var presetList = presetsFor(n);
    $('presets').style.setProperty('--cols', presetList.length === 4 ? 2 : Math.min(3, presetList.length));
    $('presets').innerHTML = presetList.map(function (types, k) {
      var active = types.every(function (type, i) { return seats[i].type === type; });
      return '<button type="button" class="btn' + (active ? ' active' : '') + '" data-preset="' + k + '">' + escapeHtml(presetLabel(types)) + '</button>';
    }).join('');

    renderDaily(mode);
    // 👥 空岛床战 4 人局才能组队
    var teamsOn = mode === 'siege' && n === 4;
    $('teams-opt').hidden = !teamsOn;
    $('opt-teams').checked = !!prefs.skyTeams;
    var teamed = teamsOn && prefs.skyTeams;
    var list = $('seats');
    list.classList.toggle('cols2', n > 4);
    list.style.setProperty('--rows', 4);
    var humanNo = 0;
    var humans = seats.slice(0, n).filter(function (s) { return s.type === 'human'; }).length;
    list.innerHTML = Engine.MODES[mode].seats.slice(0, n).map(function (seat, i) {
      var s = seats[i];
      var human = s.type === 'human';
      if (human) humanNo++;
      var color = colorName(seat.color);
      var typeRadios = seatTypeOptions().map(function (o) {
        return '<label><input type="radio" name="seat-type-' + i + '" id="seat-type-' + i + '-' + o[0] + '" value="' + o[0] + '" data-seat="' + i + '"' +
          (s.type === o[0] ? ' checked' : '') + '><span>' + escapeHtml(o[1]) + '</span></label>';
      }).join('');
      // 一行：玩家填名字，电脑选难度（大模型再选配置），行高不变
      var main = human
        ? '<input type="text" class="seat-name" id="seat-name-' + i + '" data-seat="' + i + '" maxlength="12" aria-label="' + th('seat.nameAria', { color: color }) + '"' +
          ' placeholder="' + escapeHtml(humans === 1 ? t('seat.you') : t('seat.player', { n: humanNo })) + '" value="' + escapeHtml(s.name) + '">'
        : '<span class="seat-ai"><select class="seat-level-sel" id="seat-level-' + i + '" data-seat="' + i + '" aria-label="' + th('seat.levelAria') + ' · ' + escapeHtml(t('seat.aiName', { color: color })) + '">' +
          LEVEL_CHOICES.map(function (lv) { return '<option value="' + lv + '"' + (s.level === lv ? ' selected' : '') + '>' + escapeHtml(levelLabel(lv)) + '</option>'; }).join('') +
          '</select>' +
          (s.level === 'llm' ? '<select class="seat-model-sel" id="seat-model-' + i + '" data-seat="' + i + '" aria-label="' + th('seat.modelAria', { color: color }) + '">' + profileOptions(s.model) + '</select>' +
            '<button type="button" class="btn icon seat-llm" data-llm="' + i + '" title="' + th('llm.open') + '" aria-label="' + th('llm.open') + '"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M5.3 18.7l2.1-2.1M16.6 7.4l2.1-2.1"/></svg></button>' : '') +
          '</span>';
      return '<li class="seat" style="--c: var(--p-' + seat.color + ')">' +
        '<span class="seat-swatch" aria-hidden="true">' + escapeHtml(t('colorShort.' + seat.color)) +
        (teamed ? '<b class="seat-team t' + (i % 2) + '" title="' + th('sky.teamTag', { t: 'AB'[i % 2] }) + '">' + 'AB'[i % 2] + '</b>' : '') + '</span>' +
        '<div class="seat-main">' + main + '</div>' +
        '<div class="seg small seat-type" role="radiogroup" aria-label="' + th('seat.typeAria', { color: color }) + '">' + typeRadios + '</div>' +
        '</li>';
    }).join('');

    $('setup-error').hidden = true;
    $('resume-btn').hidden = !loadSaved();
    renderOnlinePanel();
  }

  function buildLocalConfig() {
    var mode = prefs.mode;
    var n = seatCount(mode);
    var seats = prefs.seats[mode].slice(0, n);
    var humans = seats.filter(function (s) { return s.type === 'human'; }).length;
    var entries = [];
    var humanNo = 0;
    Engine.MODES[mode].seats.slice(0, n).forEach(function (seat, i) {
      var s = seats[i];
      // 默认名字存成中文（“你”“玩家2”“蓝方电脑”），显示时由 nameOf 按当前语言翻译
      var name = s.name.trim();
      if (s.type === 'human') {
        humanNo++;
        if (!name) name = humans === 1 ? '你' : '玩家' + humanNo;
      } else {
        name = seat.label + '方电脑';
      }
      var entry = { seat: i, name: name, type: s.type, level: s.level };
      if (s.type === 'ai' && s.level === 'llm') entry.model = llmProfile(s.model).name;
      entries.push(entry);
    });
    if (entries.length < 2 || !Engine.validCount(mode, entries.length)) return null;
    // 机关阵、推字：每局随机摆字
    // 空岛床战：每局随机生成群岛
    return Engine.buildConfig(mode, entries, { seed: layoutSeed(), skyMap: 1, teams: mode === 'siege' && entries.length === 4 && prefs.skyTeams ? 1 : 0 });
  }

  /* ================= 大师搜索与大模型电脑 ================= */

  var llm = {
    cfg: LLM.normalizeConfig(load(STORE_LLM)),
    saved: !!load(STORE_LLM),
    sample: null,
    sampleP: null,
    lastError: '',
    // 设置框里正在编辑的副本
    dcfg: null,
    didx: 0,
    dialogProvider: 'openai'
  };

  function inClaudePage() {
    return !!window.claude && typeof window.claude.use === 'function';
  }

  // Claude 发布的页面自带的 Claude（页面没有声明或不在查看器里时为 null）
  function claudeSample() {
    if (!llm.sampleP) {
      llm.sampleP = !inClaudePage() ? Promise.resolve(null) : Promise.resolve(window.claude.use('sample')).then(function (fn) {
        llm.sample = typeof fn === 'function' ? fn : null;
        return llm.sample;
      }, function () { return null; });
    }
    return llm.sampleP;
  }

  // 在 Claude 发布的页面里、还没保存过设置时，默认用页面自带的 Claude（页面不能访问外部网络）
  function withClaudeDefault(cfg) {
    if (llm.saved || !llm.sample) return cfg;
    var out = LLM.normalizeConfig(cfg);
    out.profiles.forEach(function (p) { p.provider = 'claude'; });
    return out;
  }

  // 座位用的模型配置：按名字找，找不到用第一个
  function llmProfile(name) {
    return LLM.findProfile(withClaudeDefault(llm.cfg), name);
  }

  function profileReady(p) {
    return LLM.isReady(p) && (p.provider !== 'claude' || !!llm.sample);
  }

  function llmReady(name) { return profileReady(llmProfile(name)); }

  function profileNames() {
    return llm.cfg.profiles.map(function (p) { return p.name; });
  }

  function profileOptions(selected) {
    var names = profileNames();
    if (names.indexOf(selected) < 0) selected = names[0];
    return names.map(function (n) {
      return '<option value="' + escapeHtml(n) + '"' + (n === selected ? ' selected' : '') + '>' + escapeHtml(profileLabel(n)) + '</option>';
    }).join('');
  }

  function llmEnv(signal) {
    return { signal: signal, sample: llm.sample, proxy: netInfo.net && netInfo.net.llmProxy ? 'api/llm' : null, lang: I18n.info().english };
  }

  function wait(ms) {
    return new Promise(function (resolve) { setTimeout(resolve, ms); });
  }

  /**
   * 大师搜索：在局面副本上分段推演（每段约 12 毫秒），不卡界面。
   * isLive() 为假时停止（Promise 失败）；完成后得到推演结果，按好坏排序。
   */
  function searchExpert(isLive) {
    var copy = Engine.replay(game.config, game.state.actions);
    var search = new AI.ExpertSearch(copy);
    return new Promise(function (resolve, reject) {
      (function tick() {
        if (!isLive()) { reject({ code: 'cancelled' }); return; }
        var t0 = Date.now();
        while (!search.done() && Date.now() - t0 < 12) search.step();
        if (search.done()) resolve(search.results());
        else setTimeout(tick, 0);
      })();
    });
  }

  /**
   * 大师 / 大模型电脑替当前玩家选一步：{ move, note }，大模型出错时还有 error（move 是大师的选择）。
   * 没有合法落子时 move 为 null；被取消时 Promise 失败。
   */
  function thinkMove(pl, isLive, signal) {
    return wait(20).then(function () {
      if (!isLive()) throw { code: 'cancelled' };
      return searchExpert(isLive);
    }).then(function (results) {
      var best = results.length ? results[0].move : null;
      // 空岛床战的东西大模型看不懂：大模型座位按大师下
      if (pl.level !== 'llm' || !best || game.state.sky) return { move: best, note: '' };
      return claudeSample().then(function () {
        if (!isLive()) throw { code: 'cancelled' };
        var profile = llmProfile(pl.model);
        if (!profileReady(profile)) return { move: best, error: 'setup', setup: true };
        return LLM.decide(game.state, profile, llmEnv(signal), results).then(function (r) {
          if (r.asked) llm.lastError = '';
          return { move: r.move || best, note: llmNote(profile, r) };
        }, function (err) {
          if (err && err.code === 'cancelled') throw err;
          return { move: best, error: (profile.name ? profileLabel(profile.name) + ': ' : '') + llmErrText(err) };
        });
      });
    });
  }

  // 模型落子附带的那句话：Jev 不写文字，按它的选择和把握生成
  function llmNote(profile, r) {
    if (!r.asked) return '';
    if (profile.provider !== 'jev') return r.reason || '';
    var note = t('llm.jevReason', { k: r.index + 1, n: r.options });
    if (typeof r.confidence === 'number' && isFinite(r.confidence)) {
      note += t('list.sep') + t('llm.confidence', { p: Math.round(clamp(r.confidence, 0, 1) * 100) });
    }
    return note;
  }

  // 大模型调用出错时给人看的说明
  function llmErrText(err) {
    var code = err && err.code;
    if (code === 'http') {
      var hint = err.status === 401 || err.status === 403 ? t('llmErr.auth') : err.status === 404 ? t('llmErr.notFound') : err.status === 429 ? t('llmErr.rate') : '';
      return t('llmErr.http', { status: err.status }) + (hint ? ' (' + hint + ')' : '') + (err.detail ? ': ' + err.detail : '');
    }
    if (code === 'timeout') return t('llmErr.timeout', { s: err.seconds });
    if (code && I18n.has('llmErr.' + code)) return t('llmErr.' + code);
    return code ? t('llmErr.failed') + ' (' + code + ')' : t('llmErr.failed');
  }

  // 自动生成的配置名（“默认”“模型 2”）按当前语言显示
  function profileLabel(name) {
    if (name === '默认') return t('llm.defaultName');
    var m = /^模型 (\d+)$/.exec(name || '');
    return m ? t('llm.newName', { n: +m[1] }) : name;
  }

  // 同样的错误只提示一次
  function reportLLMError(r) {
    var msg = r.setup ? t('llm.toastSetup') : t('llm.toastError', { error: r.error });
    if (msg === llm.lastError) return;
    llm.lastError = msg;
    toast(msg, 'warn');
  }

  function ensureLLMSetup(name) {
    claudeSample().then(function () { if (!llmReady(name)) openLlmDialog(name); });
  }

  function lastNote(st, p) {
    for (var i = st.actions.length - 1; i >= 0; i--) {
      if (st.actions[i].player === p && st.actions[i].note) return st.actions[i].note;
    }
    return '';
  }

  // 重放时带上大模型落子附带的那句话
  function replayWithNotes(config, actions) {
    var st = Engine.replay(config, actions);
    for (var i = 0; i < st.actions.length; i++) {
      var a = actions[i];
      if (a && typeof a.note === 'string' && a.note) st.actions[i].note = a.note.slice(0, 60);
    }
    return st;
  }

  /* ---------- 设置框：多个模型配置 ---------- */

  function llmProviderValue() {
    var r = document.querySelector('input[name="llm-provider"]:checked');
    return r ? r.value : 'openai';
  }

  function currentDraft() { return llm.dcfg.profiles[llm.didx]; }

  // OpenAI 兼容接口和 Jev 的填写分开保存在配置里，切换来源时互不覆盖
  function showEndpoint(provider) {
    var ep = currentDraft()[provider];
    $('llm-url').value = ep.baseUrl;
    $('llm-key').value = ep.apiKey;
    $('llm-model').value = ep.model;
    $('llm-url').placeholder = provider === 'jev' ? LLM.JEV_URL : 'https://api.deepseek.com/v1';
    $('llm-model').placeholder = provider === 'jev' ? LLM.JEV_MODEL : t('llm.modelPlaceholder');
    $('llm-key').placeholder = provider === 'jev' ? t('llm.keyPlaceholderJev') : t('llm.keyPlaceholder');
  }

  function keepEndpoint(provider) {
    if (provider === 'claude' || !llm.dcfg) return;
    currentDraft()[provider] = { baseUrl: $('llm-url').value, apiKey: $('llm-key').value, model: $('llm-model').value };
  }

  function syncLlmProvider() {
    var p = llmProviderValue();
    $('llm-endpoint').hidden = p === 'claude';
    $('llm-claude').hidden = p !== 'claude';
    $('llm-openai-note').hidden = p !== 'openai';
    $('llm-jev-note').hidden = p !== 'jev';
    $('llm-jev-presets').hidden = p !== 'jev';
    $('llm-nothink-row').hidden = p !== 'openai';
    $('llm-artifact-note').hidden = p === 'claude' || !inClaudePage();
    if (p !== 'claude') showEndpoint(p);
  }

  function setLlmStatus(text, kind) {
    var el = $('llm-status');
    el.textContent = text;
    el.className = 'llm-status' + (kind ? ' ' + kind : '');
  }

  // 把表单写回正在编辑的配置
  function storeDraft() {
    var d = currentDraft();
    var p = llmProviderValue();
    keepEndpoint(p);
    d.provider = p;
    d.tier = $('llm-tier').value;
    d.timeout = $('llm-timeout').value;
    d.noThink = $('llm-nothink').checked;
    d.name = $('llm-profile-name').value;
  }

  function renderProfileSelect() {
    $('llm-profile').innerHTML = llm.dcfg.profiles.map(function (p, i) {
      return '<option value="' + i + '"' + (i === llm.didx ? ' selected' : '') + '>' + escapeHtml(profileLabel(LLM.profileName(p.name)) || t('llm.unnamed')) + '</option>';
    }).join('');
    $('llm-profile-del').disabled = llm.dcfg.profiles.length < 2;
  }

  function loadDraft() {
    var d = LLM.normalizeSettings(currentDraft());
    var keepName = currentDraft().name;
    d.name = keepName;
    d.orig = currentDraft().orig;
    llm.dcfg.profiles[llm.didx] = d;
    var p = d.provider === 'claude' && !llm.sample ? 'openai' : d.provider;
    $('llm-provider-' + p).checked = true;
    llm.dialogProvider = p;
    $('llm-tier').value = d.tier;
    $('llm-timeout').value = d.timeout;
    $('llm-nothink').checked = d.noThink;
    $('llm-profile-name').value = d.name;
    setLlmStatus('', '');
    syncLlmProvider();
  }

  function openLlmDialog(focusName) {
    llm.dcfg = withClaudeDefault(LLM.normalizeConfig(llm.cfg));
    // 记下原来的名字，改名后座位跟着改
    llm.dcfg.profiles.forEach(function (p) {
      p.orig = p.name;
      if (profileLabel(p.name) !== p.name) p.name = profileLabel(p.name);
    });
    var names = llm.dcfg.profiles.map(function (p) { return p.name; });
    llm.didx = Math.max(0, names.indexOf(focusName));
    $('llm-provider-claude-label').hidden = !inClaudePage();
    $('llm-provider-claude').disabled = !llm.sample;
    renderProfileSelect();
    loadDraft();
    openDialog('llm-dialog');
  }

  function llmFormProblem(s) {
    if (s.provider === 'claude') return llm.sample ? '' : t('llm.errNoClaude');
    var ep = s[s.provider];
    if (!/^https?:\/\/[^\s]+$/i.test(ep.baseUrl)) return t('llm.errUrl');
    if (!ep.model) return t('llm.errModel');
    return '';
  }

  // 改名或删除配置后，座位里记的名字跟着更新
  function renameSeatModels(map) {
    ALL_MODES.forEach(function (m) {
      prefs.seats[m].forEach(function (seat) {
        if (seat.model && Object.prototype.hasOwnProperty.call(map, seat.model)) seat.model = map[seat.model];
      });
    });
    savePrefs();
  }

  function bindLlmDialog() {
    document.querySelectorAll('.llm-open').forEach(function (b) {
      b.addEventListener('click', function () { claudeSample().then(function () { openLlmDialog(); }); });
    });
    document.querySelectorAll('input[name="llm-provider"]').forEach(function (r) {
      r.addEventListener('change', function () {
        keepEndpoint(llm.dialogProvider);
        llm.dialogProvider = llmProviderValue();
        syncLlmProvider();
        setLlmStatus('', '');
      });
    });
    $('llm-form').addEventListener('submit', function (e) { e.preventDefault(); });
    function jevPreset(url, model) {
      $('llm-url').value = url;
      $('llm-model').value = model;
      keepEndpoint('jev');
      setLlmStatus('', '');
    }
    $('llm-jev-typesafe').addEventListener('click', function () { jevPreset(LLM.JEV_URL, LLM.JEV_MODEL); });
    $('llm-jev-openrouter').addEventListener('click', function () { jevPreset(LLM.JEV_OPENROUTER_URL, LLM.JEV_OPENROUTER_MODEL); });
    $('llm-profile').addEventListener('change', function () {
      storeDraft();
      llm.didx = +$('llm-profile').value;
      renderProfileSelect();
      loadDraft();
    });
    $('llm-profile-name').addEventListener('input', function () {
      currentDraft().name = $('llm-profile-name').value;
      var opt = $('llm-profile').options[llm.didx];
      if (opt) opt.textContent = LLM.profileName($('llm-profile-name').value) || t('llm.unnamed');
    });
    $('llm-profile-add').addEventListener('click', function () {
      if (llm.dcfg.profiles.length >= 12) { setLlmStatus(t('llm.errMax'), 'err'); return; }
      storeDraft();
      var used = llm.dcfg.profiles.map(function (p) { return LLM.profileName(p.name); });
      var n = llm.dcfg.profiles.length + 1;
      while (used.indexOf(t('llm.newName', { n: n })) >= 0) n++;
      var d = LLM.normalizeSettings(null);
      d.name = t('llm.newName', { n: n });
      llm.dcfg.profiles.push(d);
      llm.didx = llm.dcfg.profiles.length - 1;
      renderProfileSelect();
      loadDraft();
      $('llm-profile-name').focus();
      $('llm-profile-name').select();
    });
    $('llm-profile-del').addEventListener('click', function () {
      if (llm.dcfg.profiles.length < 2) return;
      llm.dcfg.profiles.splice(llm.didx, 1);
      llm.didx = 0;
      renderProfileSelect();
      loadDraft();
    });
    $('llm-cancel').addEventListener('click', function () { closeDialog('llm-dialog'); });
    $('llm-save').addEventListener('click', function () {
      storeDraft();
      var names = {};
      for (var i = 0; i < llm.dcfg.profiles.length; i++) {
        var raw = llm.dcfg.profiles[i];
        var name = LLM.profileName(raw.name);
        var s = LLM.normalizeSettings(raw);
        var empty = s.provider === 'openai' && !s.openai.baseUrl && !s.openai.model;
        var problem = !name ? t('llm.errNoName') : names[name] ? t('llm.errDupName', { name: name }) : empty && llm.dcfg.profiles.length === 1 ? '' : llmFormProblem(s);
        if (problem) {
          if (i !== llm.didx) {
            llm.didx = i;
            renderProfileSelect();
            loadDraft();
          }
          setLlmStatus(problem, 'err');
          return;
        }
        names[name] = 1;
      }
      var map = {};
      var removed = profileNames();
      llm.dcfg.profiles.forEach(function (p) {
        if (p.orig) map[p.orig] = LLM.profileName(p.name);
      });
      removed.forEach(function (n) { if (!Object.prototype.hasOwnProperty.call(map, n)) map[n] = ''; });
      llm.cfg = LLM.normalizeConfig(llm.dcfg);
      llm.saved = true;
      llm.lastError = '';
      save(STORE_LLM, llm.cfg);
      renameSeatModels(map);
      closeDialog('llm-dialog');
      toast(t('toast.llmSaved'));
      if (!$('setup').hidden) renderSetup();
      if (!$('lobby').hidden) renderLobby();
    });
    $('llm-test').addEventListener('click', function () {
      storeDraft();
      var s = LLM.normalizeSettings(currentDraft());
      var problem = llmFormProblem(s);
      if (problem) { setLlmStatus(problem, 'err'); return; }
      var btn = $('llm-test');
      btn.disabled = true;
      setLlmStatus(t('llm.connecting'), '');
      LLM.ping(s, llmEnv(null)).then(function (r) {
        setLlmStatus(t('llm.ok', { s: (r.ms / 1000).toFixed(1) }) + (r.text ? t('llm.okReply', { text: r.text }) : '') +
          (r.thinking ? t('llm.okThinking') : ''), r.thinking ? '' : 'ok');
      }, function (err) {
        setLlmStatus(err ? llmErrText(err) : t('llm.fail'), 'err');
      }).then(function () { btn.disabled = false; });
    });
  }

  /* ================= 演示局 ================= */

  var demo = { view: null, state: null, timer: 0, anim: null, round: 0 };

  function demoNew() {
    // 演示局下的是开局页面选中的棋盘和人数
    var mode = prefs.mode;
    var n = seatCount(mode);
    demo.state = Engine.createGame(Engine.buildConfig(mode, Engine.MODES[mode].seats.slice(0, n).map(function (s, i) { return { seat: i }; }), { seed: layoutSeed(), skyMap: 1 }));
    demo.anim = null;
    demo.mode = mode;
    $('demo-label').innerHTML = modeIcon(mode) + '<b>' + escapeHtml(modeLabel(mode)) + '</b>';
  }

  function demoStep() {
    clearTimeout(demo.timer);
    if ($('setup').hidden || document.hidden) return;
    if (!demo.state || demo.state.over) {
      if (demo.state && demo.state.over && !demo.resetPending) {
        demo.resetPending = true;
        demo.timer = setTimeout(demoStep, 2600);
        return;
      }
      demo.resetPending = false;
      demoNew();
    }
    var st = demo.state;
    var move = AI.chooseMove(st, st.current % 2 ? 'normal' : 'hard');
    if (move) {
      var p = st.current;
      Engine.applyAction(st, { type: 'place', piece: move.piece, orient: move.orient, x: move.x, y: move.y, z: move.z, item: move.item });
      demo.anim = { cells: Engine.placementIndices(st, move.piece, move.orient, move.x, move.y, move.z), player: p, t0: performance.now() };
      animate();
    }
    demo.timer = setTimeout(demoStep, 520);
  }

  // 换了棋盘或人数：演示局马上按新的设置重开
  function restartDemo() {
    clearTimeout(demo.timer);
    demo.state = null;
    demo.anim = null;
    demo.resetPending = false;
    if (!$('setup').hidden) {
      replayClass(document.querySelector('.demo-frame'), 'swap');
      replayClass(document.querySelector('.hero-caption'), 'swap');
      startDemo();
    }
  }

  function startDemo() {
    if (!demo.view) {
      // 演示局和真实对局画法一样：落子动画 + 上一步的同色柔光
      demo.view = new BoardView($('demo-board'), function () { return demo.state; }, function () {
        var st = demo.state;
        return { anim: demo.anim, lastMove: st && st.lastMove ? cellsToIdx(st, st.lastMove.cells) : null };
      });
    }
    demo.view.resize();
    if (REDUCED_MOTION) {
      if (!demo.state) {
        demoNew();
        for (var k = 0; k < 44 && !demo.state.over; k++) {
          var m = AI.chooseMove(demo.state, 'normal');
          Engine.applyAction(demo.state, { type: 'place', piece: m.piece, orient: m.orient, x: m.x, y: m.y, z: m.z, item: m.item });
        }
      }
      demo.view.draw();
      return;
    }
    demoStep();
  }

  /* ================= 对局 ================= */

  var game = {
    mode: 'local',
    config: null,
    state: null,
    gameId: null,
    view: null,
    eventCursor: 0,
    sel: { piece: -1, rot: 0, flip: 0 },
    ghost: null,
    hover: null,
    hint: null,
    hintLockCell: null,
    ghostByTap: false,
    touch: null,
    perPiece: null,
    anchors: null,
    aiTimer: 0,
    aiToken: 0,
    paused: false,
    anim: null,
    endTimer: 0,
    lastWheel: 0,
    turnKey: '',
    trayKind: ''
  };

  // 联机会话；本地对局时为 null
  var online = null;

  function isOnlineGame() { return game.mode === 'online' && !!online; }
  function myId() { return online ? online.pid : null; }
  function cur() { return game.state.players[game.state.current]; }
  function humanCount() { return game.state.players.filter(function (p) { return p.type === 'human'; }).length; }
  function isMine(pl) { return pl.type === 'human' && !isReplay() && (!isOnlineGame() || pl.owner === myId()); }
  function isReplay() { return game.mode === 'replay'; }
  function canAct() { return !!game.state && !game.state.over && isMine(cur()); }
  function isLocalAITurn() { return game.mode === 'local' && !!game.state && !game.state.over && cur().type === 'ai'; }
  function colorVar(pl) { return 'var(--p-' + pl.color + ')'; }
  function cellsToIdx(state, cells) {
    return cells.map(function (c) { return Engine.cellIndex(state.topo, c); });
  }
  function is3D() { return !!game.state && game.state.topo.dims === 3; }
  function isCube() { return !!game.state && game.state.topo.kind === 'cube'; }

  function myPlayers() {
    return game.state.players.filter(isMine);
  }

  function trayOwner() {
    if (canAct()) return cur();
    var mine = myPlayers();
    if (mine.indexOf(cur()) >= 0) return cur();
    if (mine.length && (isOnlineGame() || mine.length === 1)) return mine[0];
    return cur();
  }

  function loadSaved() {
    var s = load(STORE_SAVE);
    if (!s || s.v !== 1 || !s.config || !Array.isArray(s.actions) || !Array.isArray(s.config.players)) return null;
    if (!Engine.isMode(s.config.mode)) return null;     // 已经去掉的模式（例如成句）的存档不再续玩
    return s;
  }

  function saveGame() {
    if (game.mode !== 'local') return;
    if (!game.state || game.state.over) save(STORE_SAVE, null);
    else save(STORE_SAVE, { v: 1, config: game.config, actions: game.state.actions });
  }

  function showScreen(name) {
    $('setup').hidden = name !== 'setup';
    $('lobby').hidden = name !== 'lobby';
    $('game').hidden = name !== 'game';
    if (name === 'setup') renderDaily(prefs.mode);
    if (name === 'setup' && prefs.tab === 'online' && netInfo.ready) setTimeout(renderOnlinePanel, 0);
    else if (name !== 'setup') stopHall();
    if (name !== 'game') {
      if (table) table.hide();
      cancelAI();
      pauseReplay();
      if (tour.steps) {
        tour.steps = null;
        game.touring = false;
        closeDialog('tour');
      }
    }
    syncGameplay();
    if (name === 'setup') {
      renderSetup();
      startDemo();
    } else {
      clearTimeout(demo.timer);
    }
  }

  // 进入对局画面（本地或联机）
  function enterGame(mode, config, actions, gameId) {
    clearTimeout(game.endTimer);
    closeDialog('end-dialog');
    stopReplay();
    game.mode = mode;
    game.config = config;
    game.gameId = gameId || null;
    game.state = actions && actions.length ? replayWithNotes(config, actions) : Engine.createGame(config);
    game.eventCursor = game.state.events.length;
    game.paused = false;
    game.anim = null;
    game.turnKey = '';
    game.viewPlayer = null;
    resetSelection();
    showScreen('game');
    // 透视默认关闭；同一局联机重新同步时保持原样（对局记录的编号也不变）
    var sameGame = !!gameId && gameId === game.seenGameId;
    if (!sameGame) {
      game.recordId = null;
      game.recordDate = null;
      game.recordSaved = false;
    }
    prepareView(!sameGame);
    if (!sameGame) playEntrance();
    // 新开的一局记一次游玩（联机由房主记，接着上局、回放不记）
    if (!sameGame && !(actions && actions.length) && (mode === 'local' || (online && online.room && online.room.host === myId()))) countPlay();
    game.seenGameId = gameId || null;
    saveGame();
    onTurnStart(true);
    renderGame();
    maybeStartTour();
  }

  function playEntrance() {
    game.leftShown = [];
    var el = $('game');
    replayClass(el, 'entering');
    clearTimeout(game.enterTimer);
    game.enterTimer = setTimeout(function () { el.classList.remove('entering'); }, 900);
  }

  function prepareView(resetXray) {
    if (game.trayKind !== game.state.set.kind + ':' + game.state.mode) buildTray();
    if (!game.view) {
      game.view = new BoardView($('board'), function () { return game.state; }, gameOverlay);
      new ResizeObserver(function () { if (game.view.resize()) game.view.draw(); }).observe($('board'));
    }
    if (resetXray) game.view.xray = false;
    applyModeControls();
    game.view.resize();
    camReset();
    syncTableMode(true);
  }

  function setXray(on) {
    if (!game.view) return;
    game.view.xray = !!on;
    $('xray-btn').setAttribute('aria-pressed', on ? 'true' : 'false');
    drawBoard();
  }

  function setSlice(n) {
    if (!game.view || !is3D()) return;
    var H = game.state.topo.height;
    n = clamp(Math.round(n), 1, H);
    game.view.slice = n >= H ? null : n;
    $('layer-range').value = n;
    $('layer-val').textContent = n >= H ? t('cam.layerAll') : t('cam.layerRange', { n: n });
    drawBoard();
  }

  function applyModeControls() {
    var cube = is3D();
    if (cube && game.view) {
      $('layer-range').max = game.state.topo.height;
      setSlice(game.state.topo.height);
      $('xray-btn').setAttribute('aria-pressed', game.view.xray ? 'true' : 'false');
    }
    $('cam-ctl').hidden = !cube;
    $('board-wrap').classList.toggle('cube', cube);
    $('roll-btn').hidden = !isCube();
    $('rot-ccw').title = t(cube ? 'ctl.turnLeft' : 'ctl.rotLeft');
    $('rot-cw').title = t(cube ? 'ctl.turnRight' : 'ctl.rotRight');
    $('flip-btn').title = t(isCube() ? 'ctl.tipForward' : cube ? 'ctl.flipOver' : 'ctl.flip');
    $('keys-help').textContent = t(cube ? (isCube() ? 'keys.cube' : 'keys.prism') : game.state.sky ? 'keys.sky' : 'keys.flat');
    if (!cube && game.state.sky) $('keys-help').textContent += ' · ' + t('keys.skyJump');
  }

  function resetSelection() {
    game.sel = { piece: -1, rot: 0, flip: 0 };
    game.ghost = null;
    game.hint = null;
    game.hintLockCell = null;
    game.ghostByTap = false;
    game.touch = null;
  }

  function cancelAI() {
    clearTimeout(game.aiTimer);
    game.aiToken++;
    if (game.aiAbort) game.aiAbort.abort();
    game.aiAbort = null;
  }

  function turnKeyOf() {
    var st = game.state;
    return st.actions.length + ':' + st.current + ':' + st.over + ':' + cur().type + ':' + (cur().owner || '');
  }

  function onTurnStart(first) {
    if (!first) replayClass($('turn'), 'flash');
    game.turnKey = turnKeyOf();
    game.turnStart = Date.now();
    resetSelection();
    game.perPiece = null;
    game.anchors = null;
    game.item = null;
    game.pending = null;
    var st = game.state;
    if (st.over) {
      saveGame();
      clearTimeout(game.endTimer);
      syncGameplay();
      if (first) game.endTimer = setTimeout(function () { showEnd(); }, 0);
      // 刚下完的一局：先让最后一步落定、看一眼终局，再放平台的插页广告（只在这里放），之后弹结算
      else game.endTimer = setTimeout(function () { endOfGameAd().then(function () { showEnd(); }, function () {}); }, Platform.active ? 900 : 700);
      return;
    }
    var pl = cur();
    skyTurnCam(first);
    if (canAct()) {
      game.viewPlayer = null;
      computeAnchors();
      game.anchorsT0 = performance.now();
      if (ANCHOR_MS) animate();
      if (st.topo.dims === 3) {
        // 立体：只标出棋子落下后能停住的角点
        var hm = Engine.heightMap(st.board, st.topo);
        game.anchorDots = game.anchors.list.filter(function (i) {
          var c = View3D.coordOf(st.topo, i);
          return hm[c[2] * st.topo.cols + c[0]] === c[1];
        });
      }
      if (!first) {
        if (isOnlineGame()) {
          toast(t('turn.yours', { color: colorName(pl.color) }));
          sound('turn');
        } else if (humanCount() > 1) {
          toast(t('turn.named', { name: nameOf(pl), color: colorName(pl.color) }));
          sound('turn');
        }
      }
    } else if (isLocalAITurn()) {
      scheduleAI();
    }
  }

  function scheduleAI() {
    cancelAI();
    if (game.paused || game.touring || !isLocalAITurn()) return;
    var token = game.aiToken;
    var delay = (SPEED_MS[prefs.speed] || SPEED_MS.normal) + (game.turnCamDelay || 0);
    game.turnCamDelay = 0;
    // 大师 / 大模型马上开始算，用时算进电脑速度里
    if (cur().level === 'expert' || cur().level === 'llm') {
      runLocalThink(token, delay);
      return;
    }
    game.aiTimer = setTimeout(function () {
      if (token !== game.aiToken || !isLocalAITurn()) return;
      var st = game.state;
      var move = AI.chooseMove(st, cur().level);
      if (!move) {
        Engine.applyAction(st, { type: 'resign' });
        afterAction();
        return;
      }
      commitMove(move, true);
    }, delay);
  }

  // 大师 / 大模型替本地电脑选一步
  function runLocalThink(token, minMs) {
    var ctl = new AbortController();
    var t0 = Date.now();
    var pl = cur();
    function live() { return token === game.aiToken && isLocalAITurn(); }
    game.aiAbort = ctl;
    renderTurn();
    thinkMove(pl, live, ctl.signal).then(function (r) {
      return new Promise(function (resolve) { game.aiTimer = setTimeout(resolve, Math.max(0, minMs - (Date.now() - t0))); }).then(function () { return r; });
    }).then(function (r) {
      if (!live()) return;
      game.aiAbort = null;
      if (r.error) reportLLMError(r);
      if (!r.move) {
        Engine.applyAction(game.state, { type: 'resign' });
        afterAction();
        return;
      }
      commitMove(r.move, true, r.note);
    }, function () { /* 已取消 */ });
  }

  function commitMove(move, byAI, note) {
    var st = game.state;
    var p = st.current;
    var reason = Engine.applyAction(st, { type: 'place', piece: move.piece, orient: move.orient, x: move.x, y: move.y, z: move.z, item: move.item });
    if (reason) return reason;
    if (note) {
      st.actions[st.actions.length - 1].note = note;
      toast(nameOf(st.players[p]) + ': ' + note);
    }
    game.anim = { cells: cellsToIdx(st, st.lastMove.cells), player: p, t0: performance.now() };
    sound('place', byAI && humanCount() > 0);
    afterAction();
    return null;
  }

  function processEvents() {
    var st = game.state;
    var notes = [];
    for (; game.eventCursor < st.events.length; game.eventCursor++) {
      var ev = st.events[game.eventCursor];
      if (ev.type === 'blocked') notes.push(t('toast.blocked', { name: nameOf(st.players[ev.player]) }));
      else if (ev.type === 'resign') notes.push(t('toast.stopped', { name: nameOf(st.players[ev.player]) }));
      else if (ev.type === 'bomb') { notes.push(bombNote(st, ev)); sound('boom'); }
      else if (st.sky) { skyNote(st, ev, notes); skyFx(st, ev); skyFeed(st, ev); tipEvent(st, ev); }
    }
    if (st.sky) { skyRoundFx(st); missionCheck(false); tipState(st); }
    return notes;
  }

  // 被炸掉的棋子按原主人合计，例如「红方 5 格、蓝方 3 格」
  function victimsText(st, changes) {
    var by = {}, order = [];
    changes.forEach(function (c) {
      if (by[c.from] == null) { by[c.from] = 0; order.push(c.from); }
      by[c.from] += c.size;
    });
    return order.map(function (q) { return t('bomb.victim', { name: nameOf(st.players[q]), n: by[q] }); }).join(t('list.sep'));
  }
  // 机关阵：机关生效，例如「💥 蓝方的炸弹爆炸，炸回手上：红方 −5」「🎨 蓝方的颜料染走：红方 −4」「⭐ 蓝方 +5 分」
  function boomParts(st, b, who) {
    var parts = [], sunk = b.changes.filter(function (c) { return c.cause !== 'paint'; }), paint = b.changes.filter(function (c) { return c.cause === 'paint'; });
    if (sunk.length) parts.push(t('bomb.boom', { name: who, s: victimsText(st, sunk) }));
    if (paint.length) parts.push(t('bomb.paint', { name: who, s: victimsText(st, paint) }));
    if (b.stars) parts.push(t('bomb.star', { name: who, n: b.stars }));
    if (b.shields && b.shields.length) parts.push(t('bomb.shield', { name: who, n: b.shields.length }));
    return parts;
  }
  function bombNote(st, ev) {
    return ev.booms.map(function (b) {
      var who = b.owner >= 0 ? nameOf(st.players[b.owner]) : '';
      var parts = boomParts(st, b, who);
      return parts.length ? parts.join(t('list.sep')) : t('bomb.dud', { name: who });
    }).join(t('list.sep'));
  }

  // 空岛床战：发射、放东西、爆炸、染色、炮击、拆床、坠落、出局
  function skyNote(st, ev, notes) {
    var who = function (q) { return nameOf(st.players[q]); };
    if (ev.type === 'launch') {
      var lit = ev.item === Engine.ITEM.TNT || ev.item === Engine.ITEM.ELASTIC;
      notes.push(t(lit ? 'sky.launchTnt' : 'sky.launch', { name: who(ev.player), item: itemLabel(ev.item), n: ev.item === Engine.ITEM.TNT ? Engine.SKY.FUSE : Engine.SKY.ELASTIC_FUSE }));
      sound(lit ? 'cannon' : 'select');
    } else if (ev.type === 'item') {
      notes.push(t('sky.item', { name: who(ev.player), item: itemLabel(ev.item) }));
      if (ev.item === Engine.ITEM.SHIELD) sound('shield');
      else if (ev.item === Engine.ITEM.UPGRADE) sound('upgrade');
    } else if (ev.type === 'shield') {
      notes.push(t('sky.shield', { name: who(ev.player), victim: who(ev.victim) }));
      sound('shatter');
    } else if (ev.type === 'shieldGone') {
      notes.push(t('sky.shieldGone', { name: who(ev.player) }));
    } else if (ev.type === 'boom') {
      var n = 0, cracked = 0, tnts = 0;
      ev.hits.forEach(function (h) { if (h.tnt) tnts++; else if (h.obs != null) cracked++; else n++; });
      var parts = [n ? t('sky.boom', { name: who(ev.player), item: itemLabel(ev.how === 'elastic' ? Engine.ITEM.ELASTIC : Engine.ITEM.TNT), n: n }) :
        t('sky.boomMiss', { name: who(ev.player), item: itemLabel(ev.how === 'elastic' ? Engine.ITEM.ELASTIC : Engine.ITEM.TNT) })];
      if (cracked) parts.push(t('sky.boomObs', { n: cracked }));
      if (tnts) parts.push(t('sky.boomTnt', { n: tnts }));
      notes.push(parts.join(t('list.sep')));
      sound('boom');
    } else if (ev.type === 'egg') {
      notes.push(t('sky.egg', { name: who(ev.player), n: ev.cells.length }));
      sound('place');
    } else if (ev.type === 'fire') {
      notes.push(ev.cell < 0 ? t('sky.fireMiss', { name: who(ev.player) }) : t(ev.tnt ? 'sky.fireTnt' : ev.obs != null ? 'sky.fireObs' : 'sky.fire', { name: who(ev.player), victim: who(ev.owner) }));
      sound(ev.cell < 0 ? 'select' : 'hit');
    } else if (ev.type === 'paint') {
      notes.push(t('sky.paint', { name: who(ev.player), n: ev.cells.length }));
      sound('hit');
    } else if (ev.type === 'shot') {
      notes.push(t(ev.tnt ? 'sky.shotTnt' : ev.obs != null ? 'sky.shotObs' : 'sky.shot', { name: who(ev.player), victim: who(ev.owner) }));
      sound('hit');
    } else if (ev.type === 'bedhit') {
      notes.push(t('sky.bedhit', { name: who(ev.player), victim: who(ev.victim), n: ev.hp }));
      sound(skyMine().indexOf(ev.victim) >= 0 ? 'alarm' : 'hit');
    } else if (ev.type === 'bed') {
      notes.push(t('sky.bed', { name: who(ev.player), victim: who(ev.victim) }));
      sound('bedbreak');
    } else if (ev.type === 'fall') {
      notes.push(t('sky.fall', { n: ev.drops.length }));
    } else if (ev.type === 'out') {
      notes.push(t('sky.out', { name: who(ev.player) }));
    } else if (ev.type === 'pass') {
      notes.push(t('sky.pass', { name: who(ev.player) }));
    } else if (ev.type === 'showdown') {
      notes.push(t('sky.showdown', { n: ev.rounds, pay: ev.pay, fly: Engine.SKY.FLY + Engine.SKY.SHOWDOWN_FLY }));
      sound('alarm');
    } else if (ev.type === 'meteorWarn') {
      notes.push(t('sky.meteorWarn', { n: ev.cells.length }));
      sound('alarm');
    } else if (ev.type === 'meteor') {
      notes.push(t('sky.meteor', { n: ev.hits.filter(function (h) { return !h.tnt && h.obs == null; }).length }));
      sound('meteor');
    } else if (ev.type === 'crate') {
      notes.push(t('sky.crate', { n: ev.coins }));
      sound('select');
    } else if (ev.type === 'crateGone') {
      notes.push(t('sky.crateGone'));
    } else if (ev.type === 'loot') {
      notes.push(t('sky.loot', { name: who(ev.player), n: ev.coins }));
      sound('coin');
    } else if (ev.type === 'core') {
      notes.push(ev.player >= 0 ? t('sky.core', { name: who(ev.player) }) : t('sky.coreTie'));
    } else if (ev.type === 'sale') {
      notes.push(t('sky.sale', { item: itemLabel(ev.item), s: costText(ev.cost), n: ev.rounds }));
    } else if (ev.type === 'lastCall' && ev.players.length) {
      notes.push(t('sky.lastCall', { names: joinNames(ev.players.map(who)) }));
    }
  }
  /* ---------- 空岛床战的大事：横幅、震屏 ---------- */
  // 「自己人」：联机时是我的座位，本地是所有真人。只有一个时横幅用「你」，几个真人轮流坐时用名字
  // 自己上一次落子以来，别人下的棋子（不含最后一步，它已经有柔光）；最多往回看 8 步
  function skyRecentMoves(st) {
    var mine = skyMine();
    if (!mine.length) return null;
    var out = [], acts = st.actions, seenLast = false;
    for (var k = acts.length - 1, n = 0; k >= 0 && n < 8; k--, n++) {
      var a = acts[k];
      if (a.type !== 'place') continue;
      if (mine.indexOf(a.player) >= 0) break;
      if (!seenLast) { seenLast = true; continue; }
      out.push({ player: a.player, cells: cellsToIdx(st, Engine.placementCells(st, a.piece, a.orient, a.x, a.y, a.z)) });
    }
    return out;
  }

  function skyMine() {
    var st = game.state, out = [];
    if (isOnlineGame()) st.players.forEach(function (p, i) { if (p.owner && p.owner === myId()) out.push(i); });
    else st.players.forEach(function (p, i) { if (p.type === 'human') out.push(i); });
    return out;
  }
  function skyFx(st, ev) {
    var mine = skyMine(), solo = mine.length === 1;
    var who = function (q) { return nameOf(st.players[q]); };
    var isMine = function (q) { return mine.indexOf(q) >= 0; };
    if (ev.type === 'boom') {
      if (ev.hits.length) skyShake(false);
    } else if (ev.type === 'bedhit') {
      if (!isMine(ev.victim)) return;
      skyBanner('🚨', t(solo ? 'sky.bnBedHit' : 'sky.bnBedHitOf', { name: who(ev.player), victim: who(ev.victim), n: ev.hp }), 'danger');
      skyShake(false);
      camShow(st.players[ev.victim].bedCells);
    } else if (ev.type === 'bed') {
      var lost = isMine(ev.victim), won = !lost && isMine(ev.player);
      skyBanner(lost ? '💔' : '🛏️💥', t(lost && solo ? 'sky.bnBedLost' : won && solo ? 'sky.bnBedWin' : 'sky.bnBed', { name: who(ev.player), victim: who(ev.victim) }), lost ? 'danger' : won ? 'good' : 'info');
      skyShake(true);
    } else if (ev.type === 'shield') {
      if (!isMine(ev.victim) && !isMine(ev.player)) return;
      skyBanner('🛡️', t(isMine(ev.victim) && solo ? 'sky.bnShieldMe' : 'sky.bnShield', { name: who(ev.player), victim: who(ev.victim) }), isMine(ev.victim) ? 'good' : 'warn');
      skyShake(false);
    } else if (ev.type === 'showdown') {
      skyBanner('⚡', t('sky.bnShowdown', { n: ev.rounds }), 'danger');
      skyShake(true);
    } else if (ev.type === 'meteorWarn') {
      skyBanner('☄️', t('sky.bnMeteorWarn', { n: ev.cells.length }), 'warn');
    } else if (ev.type === 'meteor') {
      var mineHit = ev.hits.filter(function (h) { return !h.tnt && h.obs == null && isMine(h.owner); }).length;
      skyBanner('☄️', t(mineHit && solo ? 'sky.bnMeteorMe' : 'sky.bnMeteor', { n: mineHit || ev.hits.filter(function (h) { return !h.tnt && h.obs == null; }).length }), mineHit ? 'danger' : 'info');
      skyShake(true);
    } else if (ev.type === 'crate') {
      skyBanner('📦', t('sky.bnCrate', { n: ev.coins }), 'warn');
    } else if (ev.type === 'loot') {
      var mineLoot = isMine(ev.player);
      skyBanner('📦', t(mineLoot && solo ? 'sky.bnLootMe' : 'sky.bnLoot', { name: who(ev.player), n: ev.coins }), mineLoot ? 'good' : 'info');
    } else if (ev.type === 'core' && solo && (isMine(ev.player) || isMine(ev.prev))) {
      if (isMine(ev.player)) { skyBanner('💠', t('sky.bnCoreMe', { c: Engine.SKY.CORE_PAY.c }), 'good'); sound('upgrade'); }
      else skyBanner('💠', ev.player >= 0 ? t('sky.bnCoreLost', { name: who(ev.player) }) : t('sky.bnCoreTie'), 'warn');
    } else if (ev.type === 'sale') {
      skyBanner('🏷️', t('sky.bnSale', { item: itemLabel(ev.item), s: costText(ev.cost), n: ev.rounds }), 'info');
      sound('coin');
    } else if (ev.type === 'lastCall' && ev.players.length) {
      // ⚖️ 床的胜负分出来了，这一回合剩下的人还有一步
      var mineLast = solo && ev.players.some(function (q) { return isMine(st.players[q]); });
      skyBanner('⚖️', mineLast ? t('sky.bnLastCallMe') : t('sky.bnLastCall', { names: joinNames(ev.players.map(who)) }), mineLast ? 'danger' : 'warn');
      sound('alarm');
    } else if (ev.type === 'out') {
      var me = isMine(ev.player);
      skyBanner('☠️', t(me && solo ? 'sky.bnOutMe' : 'sky.bnOut', { name: who(ev.player) }), me ? 'danger' : 'info');
    }
  }
  // 换了一轮：剩最后三轮、最后一轮时提醒一下
  function skyRoundFx(st) {
    var r = st.sky.round;
    if (game.skyRound == null || st.over) { game.skyRound = r; return; }
    if (r === game.skyRound) return;
    game.skyRound = r;
    var left = st.sky.rounds - r + 1;
    if (left === Engine.SKY.SHOWDOWN + 1) skyBanner('⚡', t('sky.bnShowdownSoon'), 'warn');
    else if (left === 3) skyBanner('⏳', t('sky.bnLast', { n: left }), 'warn');
    else if (left === 1) { skyBanner('⏳', t('sky.bnFinal'), 'warn'); sound('turn'); }
  }
  // 横幅一次一条，排着队播；排太多就丢掉最早没播的
  /* ---------- 空岛床战：🎯 本局挑战（只有一个真人 / 联机自己的座位时才有） ---------- */
  function missionSeat() {
    var st = game.state, mine;
    if (!st || !st.sky || isReplay()) return -1;
    mine = skyMine();
    return mine.length === 1 ? mine[0] : -1;
  }
  // 自己的床用哪种样式（只改自己看到的自己的床）；读一次存一下，换样式或战绩变了再读
  var skinCache = null;
  function bedSkinOf(p) {
    var SS = window.BlokusSkyStats;
    if (!SS || !SS.skinPick || p !== missionSeat()) return null;
    if (skinCache === null) skinCache = SS.skinPick(load(STORE_SKIN), (load(STORE_CAREER) || {}).stars || 0);
    return skinCache === 'classic' ? null : skinCache;
  }
  function missionText(m) {
    return t('sky.m.' + m.id, { n: m.id === 'fastBed' ? m.by : m.n });
  }
  function missionRow(st) {
    var SS = window.BlokusSkyStats, me = missionSeat();
    if (!SS || !SS.missionProgress || me < 0) return '';
    var list = SS.missionProgress(st, me);
    if (!list.length) return '';
    var got = 0;
    list.forEach(function (m) { if (m.done) got += m.stars; });
    return '<div class="items-missions" role="list" aria-label="' + escapeHtml(t('sky.missions')) + '"><span class="im-head" title="' + escapeHtml(t('sky.missions')) + '">🎯 ' + got + '★</span>' +
      list.map(function (m) {
        var state = m.done ? 'done' : m.failed ? 'failed' : '';
        var prog = m.done ? '✓' : m.failed ? '✗' : m.n > 1 ? m.have + '/' + m.n : '';
        var tip = missionText(m) + ' · ' + '★'.repeat(m.stars) + (m.done ? ' · ' + t('sky.missionOk') : m.failed ? ' · ' + t('sky.missionFail') : '');
        return '<span class="im-chip ' + state + '" role="listitem" title="' + escapeHtml(tip) + '"><i aria-hidden="true">' + m.icon + '</i>' +
          '<span class="im-txt">' + escapeHtml(missionText(m)) + '</span>' + (prog ? '<b>' + prog + '</b>' : '') + '<small aria-hidden="true">' + '★'.repeat(m.stars) + '</small></span>';
      }).join('') + '</div>';
  }
  // 刚完成的挑战弹一条绿色横幅；换局、读档、悔棋后先静悄悄记下已经完成的，不弹
  function missionCheck(silent) {
    var SS = window.BlokusSkyStats, st = game.state, me = missionSeat();
    if (!SS || !SS.missionProgress || me < 0) { game.missionSeen = null; return; }
    var list = SS.missionProgress(st, me);
    var seen = game.missionSeen && game.missionSeen.state === st && game.missionSeen.me === me ? game.missionSeen : null;
    if (!seen) { silent = true; seen = game.missionSeen = { state: st, me: me, done: {} }; }
    list.forEach(function (m) {
      if (!m.done || seen.done[m.id]) return;
      seen.done[m.id] = true;
      if (silent) return;
      skyBanner('🎯', t('sky.missionDone', { m: missionText(m), s: '★'.repeat(m.stars) }), 'good');
      sound('coin');
    });
  }
  /* ---------- 空岛床战：第一次碰到某件事时弹一张小提示卡（每条每台设备一次，可以全关） ---------- */
  var TIP_ICON = { tnt: '🧨', defend: '🛡️', meteor: '☄️', crate: '📦', core: '💠', sale: '🏷️', showdown: '⚡', nobed: '💔', teams: '👥' };
  var tips = { q: [], cur: null };
  function tipsSeen() { var s = load(STORE_TIPS); return s && typeof s === 'object' ? s : {}; }
  function tipsReset() { save(STORE_TIPS, {}); }
  function tipShow(id, vars) {
    if (missionSeat() < 0 || game.touring) return;
    var seen = tipsSeen();
    if (seen.off || seen[id] || (tips.cur && tips.cur.id === id) || tips.q.some(function (x) { return x.id === id; })) return;
    tips.q.push({ id: id, vars: vars || {} });
    if (!tips.cur) tipNext();
  }
  function tipNext() {
    var box = $('sky-tip');
    tips.cur = tips.q.shift() || null;
    if (!tips.cur) { if (box) box.hidden = true; return; }
    if (!box) {
      box = document.createElement('div');
      box.id = 'sky-tip';
      box.className = 'sky-tip';
      box.setAttribute('role', 'status');
      box.innerHTML = '<i aria-hidden="true"></i><p></p><div class="st-btns"><button type="button" class="st-ok"></button><button type="button" class="st-off"></button></div>';
      box.querySelector('.st-ok').addEventListener('click', function () { tipDone(false); });
      box.querySelector('.st-off').addEventListener('click', function () { tipDone(true); });
      $('board-wrap').appendChild(box);
    }
    box.setAttribute('aria-label', t('sky.tipAria'));
    box.querySelector('i').textContent = TIP_ICON[tips.cur.id] || '💡';
    box.querySelector('p').textContent = t('sky.tip.' + tips.cur.id, tips.cur.vars);
    box.querySelector('.st-ok').textContent = t('sky.tipOk');
    box.querySelector('.st-off').textContent = t('sky.tipOff');
    box.hidden = false;
    replayClass(box, 'pop');
  }
  function tipDone(off) {
    var seen = tipsSeen();
    if (tips.cur) seen[tips.cur.id] = 1;
    if (off) { seen.off = 1; tips.q = []; }
    save(STORE_TIPS, seen);
    tipNext();
  }
  function tipClear() {
    tips.q = [];
    tips.cur = null;
    var box = $('sky-tip');
    if (box) box.hidden = true;
  }
  function tipEvent(st, ev) {
    var me = missionSeat(), S = Engine.SKY;
    if (me < 0) return;
    if (ev.type === 'bedhit' && ev.victim === me) tipShow('defend');
    else if (ev.type === 'bed' && ev.victim === me) tipShow('nobed');
    else if (ev.type === 'meteorWarn') tipShow('meteor');
    else if (ev.type === 'crate') tipShow('crate');
    else if (ev.type === 'core') tipShow('core', { c: S.CORE_PAY.c });
    else if (ev.type === 'sale') tipShow('sale', { n: ev.rounds });
    else if (ev.type === 'showdown') tipShow('showdown', { n: ev.rounds, pay: ev.pay, fly: S.FLY + S.SHOWDOWN_FLY });
  }
  // 轮到自己、钱够买 TNT 又有炮塔：讲一下怎么发射
  function tipState(st) {
    var me = missionSeat();
    if (me < 0 || st.over || st.current !== me) return;
    var pl = st.players[me];
    if (st.teams) {
      var mate = st.players.filter(function (q, qi) { return qi !== me && st.teams[qi] === st.teams[me]; })[0];
      if (mate) tipShow('teams', { name: nameOf(mate) });
    }
    if (pl.bed && Engine.turretsOf(st, me) > 0 && Engine.canPay(pl, Engine.skyCost(st, Engine.ITEM.TNT))) tipShow('tnt', { fly: Engine.SKY.FLY });
  }
  /* ---------- 空岛床战：右上角的滚动战报（像射击游戏的击杀栏） ---------- */
  var FEED_MAX = 5, FEED_LIFE = 9000;
  function skyFeed(st, ev) {
    var SS = window.BlokusSkyStats;
    if (!SS || !SS.feedItem) return;
    var f = SS.feedItem(ev, st.players.length);
    if (!f) return;
    var box = $('sky-feed');
    if (!box) {
      box = document.createElement('div');
      box.id = 'sky-feed';
      box.className = 'sky-feed';
      box.setAttribute('role', 'log');
      box.setAttribute('aria-live', 'off');
      $('board-wrap').appendChild(box);
    }
    box.setAttribute('aria-label', t('sky.feed'));
    var mine = skyMine(), solo = mine.length === 1;
    var row = document.createElement('div');
    row.className = 'sf-row k-' + f.kind;
    if (f.b >= 0 && mine.indexOf(f.b) >= 0) row.classList.add('bad');
    else if (f.a >= 0 && mine.indexOf(f.a) >= 0) row.classList.add('good');
    var chip = function (q) {
      var c = document.createElement('span');
      c.className = 'sf-name';
      c.style.setProperty('--pc', colorVar(st.players[q]));
      c.textContent = solo && mine[0] === q ? t('sky.feedYou') : nameOf(st.players[q]);
      return c;
    };
    if (f.a >= 0) row.appendChild(chip(f.a));
    var ic = document.createElement('span');
    ic.className = 'sf-icon';
    ic.textContent = f.icon;
    row.appendChild(ic);
    if (f.kind === 'showdown') {
      var sd = document.createElement('span');
      sd.className = 'sf-text';
      sd.textContent = t('sky.feedShowdown');
      row.appendChild(sd);
    }
    if (f.b >= 0) row.appendChild(chip(f.b));
    if (f.n != null) {
      var num = document.createElement('span');
      num.className = 'sf-num';
      num.textContent = f.kind === 'hit' ? '❤️' + f.n : f.n > 0 ? '+' + f.n : String(f.n);
      row.appendChild(num);
    }
    box.appendChild(row);
    while (box.children.length > FEED_MAX) box.removeChild(box.firstChild);
    setTimeout(function () {
      row.classList.add('gone');
      setTimeout(function () { if (row.parentNode) row.parentNode.removeChild(row); }, 700);
    }, FEED_LIFE);
  }
  function feedClear() {
    var box = $('sky-feed');
    if (box) box.textContent = '';
  }
  var banner = { q: [], timer: 0 };
  function skyBanner(icon, text, kind) {
    if (banner.q.length >= 3) banner.q.shift();
    banner.q.push({ icon: icon, text: text, kind: kind || 'info' });
    if (!banner.timer) bannerNext();
  }
  function bannerNext() {
    var el = $('sky-banner'), b = banner.q.shift();
    if (!b) { banner.timer = 0; if (el) el.hidden = true; return; }
    if (!el) {
      el = document.createElement('div');
      el.id = 'sky-banner';
      el.setAttribute('role', 'status');
      el.setAttribute('aria-live', 'assertive');
      $('board-wrap').appendChild(el);
    }
    el.textContent = '';
    var ic = document.createElement('span'), tx = document.createElement('span');
    ic.className = 'sb-icon'; ic.textContent = b.icon;
    tx.className = 'sb-text'; tx.textContent = b.text;
    el.appendChild(ic); el.appendChild(tx);
    el.className = 'sky-banner ' + b.kind;
    el.hidden = false;
    void el.offsetWidth;
    el.classList.add('show');
    banner.timer = setTimeout(bannerNext, 1900);
  }
  function bannerClear() {
    feedClear();
    tipClear();
    banner.q = [];
    clearTimeout(banner.timer);
    banner.timer = 0;
    var el = $('sky-banner');
    if (el) el.hidden = true;
  }
  // 震一下棋盘（三维牌桌就震整张桌子）；系统设了「减少动态效果」就不震
  var shakeTimer = 0;
  function skyShake(big) {
    if (REDUCED_MOTION) return;
    var g = $('game'), el = g && g.classList.contains('table-mode') ? $('table-root') : $('board');
    if (!el) return;
    if (!big && el.classList.contains('shake-big')) return;
    el.classList.remove('shake', 'shake-big');
    void el.offsetWidth;
    el.classList.add(big ? 'shake-big' : 'shake');
    clearTimeout(shakeTimer);
    shakeTimer = setTimeout(function () { el.classList.remove('shake', 'shake-big'); }, 800);
  }
  // 这几格不在视口里就慢慢移过去
  function camShow(cells) {
    var cam = skyCam(), st = game.state;
    if (!cam || !cells || !cells.length) return;
    var cols = st.topo.cols;
    var seen = cells.every(function (i) {
      var x = i % cols, y = Math.floor(i / cols);
      return x >= cam.x && x < cam.x + cam.n && y >= cam.y && y < cam.y + cam.n;
    });
    if (!seen) { camCenterOn(cells, true); game.fxCamAt = performance.now(); }
  }

  // 没在试放时，提示栏说明这种玩法：机关阵的炸弹（场上几颗、点着几颗、还能补几颗）、空岛床战的回合
  function modeStatus() {
    var st = game.state;
    if (!st || st.over) return '';
    if (st.sky) return t('sky.round', { n: st.sky.round, m: st.sky.rounds }) + '\n' + t('sky.legend');
    if (st.blockMode !== 'bombs') return '';
    var on = 0, lit = 0;
    for (var i = 0; i < st.wordKind.length; i++) if (st.wordKind[i]) { on++; if (st.fuse[i] > 0) lit++; }
    return t('bomb.legend', { f: Engine.fuseOf(st) }) + '\n' + t('bomb.stock', { n: on, lit: lit, m: st.bombsLeft || 0 });
  }

  function afterAction() {
    // 空岛床战：别人（电脑 / 联机的对手）刚下的棋子不在视口里，就先移过去看一眼
    var st0 = game.state, la = st0.actions[st0.actions.length - 1];
    if (st0.sky && la && la.type === 'place' && st0.lastMove && !isMine(st0.players[la.player]) && prefs.skyFollow) camShow(cellsToIdx(st0, st0.lastMove.cells));
    var notes = processEvents();
    saveGame();
    onTurnStart(false);
    if (notes.length) toast(notes.join(t('list.sep')));
    renderGame();
    animate();
  }

  /* ---------- 联机对局同步 ---------- */

  function sameAction(a, b) {
    return !!a && !!b && a.type === b.type && a.player === b.player &&
      (a.type === 'resign' || (a.piece === b.piece && a.orient === b.orient && a.x === b.x && a.y === b.y && a.z === b.z &&
        JSON.stringify(a.item || null) === JSON.stringify(b.item || null)));
  }

  function refreshMeta(config) {
    config.players.forEach(function (cp, i) {
      var pl = game.state.players[i];
      if (!pl) return;
      pl.type = cp.type;
      pl.level = cp.level;
      pl.name = cp.name;
      pl.owner = cp.owner;
      pl.model = cp.model;
    });
  }

  function syncOnlineGame(room) {
    var g = room.game;
    if (!isOnlineGame() || !game.state || game.gameId !== g.id || $('game').hidden) {
      enterGame('online', g.config, g.actions, g.id);
      maybeRunAI();
      return;
    }
    var local = game.state.actions, remote = g.actions;
    // 自己刚落的子还没写进房间：先不回退
    if (online.pending && remote.length <= online.pending.at) {
      refreshMeta(g.config);
      renderGame();
      return;
    }
    // 已确认的这一步到了房间里：不用再等
    if (online.pending && online.pending.acked) { online.pending = null; clearTimeout(online.ackTimer); }
    var prefix = local.length <= remote.length;
    for (var i = 0; prefix && i < local.length; i++) if (!sameAction(local[i], remote[i])) prefix = false;
    if (prefix && remote.length > local.length) {
      var placed = false;
      var said = null;
      for (var j = local.length; j < remote.length; j++) {
        if (Engine.applyAction(game.state, remote[j])) { prefix = false; break; }
        if (remote[j].type === 'place') placed = true;
        if (remote[j].note) {
          game.state.actions[j].note = remote[j].note;
          said = remote[j];
        }
      }
      if (prefix && said && game.state.players[said.player]) toast(nameOf(game.state.players[said.player]) + ': ' + said.note);
      if (prefix && placed && game.state.lastMove) {
        game.anim = { cells: cellsToIdx(game.state, game.state.lastMove.cells), player: game.state.lastMove.player, t0: performance.now() };
        sound('place', true);
        // 空岛床战：对手刚下的棋子不在视口里就移过去看一眼
        if (game.state.sky && prefs.skyFollow && !isMine(game.state.players[game.state.lastMove.player])) camShow(cellsToIdx(game.state, game.state.lastMove.cells));
      }
    }
    if (!prefix) {
      game.state = replayWithNotes(g.config, remote);
      game.eventCursor = game.state.events.length;
      game.anim = null;
    }
    refreshMeta(g.config);
    var notes = processEvents();
    if (turnKeyOf() !== game.turnKey) onTurnStart(false);
    if (notes.length) toast(notes.join(t('list.sep')));
    renderGame();
    animate();
    maybeRunAI();
  }

  function onlineSubmit(action) {
    var st = game.state;
    var at = st.actions.length;
    var reason = Engine.applyAction(st, action);
    if (reason) return reason;
    if (action.type === 'place') {
      game.anim = { cells: cellsToIdx(st, st.lastMove.cells), player: st.lastMove.player, t0: performance.now() };
      sound('place');
    }
    online.pending = { at: at };
    var notes = processEvents();
    onTurnStart(false);
    if (notes.length) toast(notes.join(t('list.sep')));
    renderGame();
    animate();
    var session = online;
    sendOp({ type: 'act', at: at, action: action }, true).then(function () {
      if (online !== session) return;
      var room = online.room;
      // 回执可能比房间更新先到：手上的房间里还没有这一步。这时同步会先退回到落子前
      // （又弹一次「轮到你了」），等房间更新到了再前进。所以先等房间更新，过一会儿还没来再同步
      if (room && room.game && room.game.id === game.gameId && room.game.actions.length <= at) {
        online.pending = { at: at, acked: true };
        clearTimeout(online.ackTimer);
        online.ackTimer = setTimeout(function () {
          if (online !== session || !online.pending || !online.pending.acked) return;
          online.pending = null;
          if (online.room && online.room.game) syncOnlineGame(online.room);
        }, 5000);
        return;
      }
      online.pending = null;
      if (room && room.game) syncOnlineGame(room);
    }, function (err) {
      if (online !== session) return;
      online.pending = null;
      toast(err.code === 'stale' ? t('online.stale') : errText(err), 'warn');
      game.gameId = null;
      if (online.room && online.room.game) syncOnlineGame(online.room);
    });
    return null;
  }

  // 共享存储模式下，电脑回合由房主（或在线玩家中的一位）代为落子；
  // 「大模型」电脑在两种联机方式下都由房主的浏览器调用模型（自建服务器只在等太久时代下）
  function maybeRunAI() {
    if (!online) return;
    clearTimeout(online.aiTimer);
    var room = online.room;
    if (!room || room.status !== 'playing' || !isOnlineGame() || !game.state || game.state.over || online.pending) return;
    var pl = cur();
    if (pl.type !== 'ai') return;
    var llmSeat = pl.level === 'llm';
    var heavy = llmSeat || pl.level === 'expert';
    if (online.net.serverRunsAI && !llmSeat) return;
    var at = game.state.actions.length;
    if (online.aiBusy === at) return;
    var runner = Online.aiRunner(room, online.peers);
    var mine = runner === online.pid;
    if (online.net.serverRunsAI && !mine) return;
    var speed = SPEED_MS[room.speed] || SPEED_MS.normal;
    var delay = mine ? (heavy ? 0 : speed) : (llmSeat ? 160000 : 12000) + Math.random() * 4000;
    var session = online;
    function stale() {
      return online !== session || !game.state || game.state.over || game.state.actions.length !== at || cur().type !== 'ai';
    }
    online.aiTimer = setTimeout(function () {
      if (stale()) return;
      var ask;
      if (heavy && mine) {
        online.aiBusy = at;
        online.aiAbort = new AbortController();
        renderTurn();
        var t0 = Date.now();
        ask = thinkMove(pl, function () { return !stale(); }, online.aiAbort.signal).then(function (r) {
          return wait(Math.max(0, speed - (Date.now() - t0))).then(function () { return r; });
        });
      } else {
        // 替掉线的人兜底时用快的算法
        ask = Promise.resolve({ move: AI.chooseMove(game.state, heavy ? 'hard' : pl.level), note: '' });
      }
      ask.then(function (r) {
        if (online !== session) return;
        if (online.aiBusy === at) {
          online.aiBusy = -1;
          online.aiAbort = null;
        }
        if (stale()) return;
        if (r.error) reportLLMError(r);
        var move = r.move;
        var action = move ? { type: 'place', piece: move.piece, orient: move.orient, x: move.x, y: move.y, z: move.z, item: move.item } : { type: 'resign' };
        var op = { type: 'act', at: at, action: action };
        if (move && r.note) op.note = r.note;
        sendOp(op, true).catch(function () {});
      }, function () {
        if (online === session && online.aiBusy === at) {
          online.aiBusy = -1;
          online.aiAbort = null;
        }
      });
    }, delay);
  }

  /* ---------- 选择 / 放置 ---------- */

  function currentOrient() {
    var set = game.state.set;
    return set.dims === 3 ? game.sel.orient : set.orientFor(game.sel.piece, game.sel.rot, game.sel.flip);
  }

  function clampGhost() {
    if (!game.ghost || game.sel.piece < 0) return;
    var topo = game.state.topo;
    if (topo.kind === 'tri') return;
    var o = game.state.set.pieces[game.sel.piece].orients[currentOrient()];
    game.ghost.x = clamp(game.ghost.x, o.pivot[0], topo.cols - o.w + o.pivot[0]);
    if (topo.dims === 3) game.ghost.z = clamp(game.ghost.z, o.pivot[2], topo.depth - o.d + o.pivot[2]);
    else game.ghost.y = clamp(game.ghost.y, o.pivot[1], topo.rows - o.h + o.pivot[1]);
  }

  function ghostMove() {
    if (game.sel.piece < 0 || !game.ghost) return null;
    var oi = currentOrient();
    var o = game.state.set.pieces[game.sel.piece].orients[oi];
    if (is3D()) {
      // 立体：对准的是一列，高度由重力决定
      var pv3 = o.pivot, gx3 = game.ghost.x, gz3 = game.ghost.z;
      // 三棱柱：光标所在列与对准格的三角形朝向必须一致，否则换一个朝向相同的格子对准
      if (game.state.topo.parity && ((gx3 + gz3 + pv3[0] + pv3[2]) & 1)) {
        var best3 = null, bd3 = Infinity;
        o.cells.forEach(function (c) {
          if ((gx3 + gz3 + c[0] + c[2]) & 1) return;
          var d = (c[0] - pv3[0]) * (c[0] - pv3[0]) + (c[2] - pv3[2]) * (c[2] - pv3[2]) + c[1] * c[1] * 4;
          if (d < bd3) { bd3 = d; best3 = c; }
        });
        if (!best3) { gx3 += 1; best3 = pv3; }
        pv3 = best3;
      }
      var px = gx3 - pv3[0], pz = gz3 - pv3[2];
      var y = Engine.dropY(game.state, game.sel.piece, oi, px, pz, true);
      if (y < 0) return null;
      return { piece: game.sel.piece, orient: oi, x: px, y: y, z: pz };
    }
    var gx = game.ghost.x, gy = game.ghost.y;
    var pv = o.pivot;
    // 三角格：光标格与对准格的尖朝向必须一致，否则换一个朝向相同的格子对准
    if (game.state.topo.parity && ((gx + gy + pv[0] + pv[1]) & 1)) {
      var best = null, bd = Infinity;
      o.cells.forEach(function (c) {
        if ((gx + gy + c[0] + c[1]) & 1) return;
        var d = (c[0] - pv[0]) * (c[0] - pv[0]) + (c[1] - pv[1]) * (c[1] - pv[1]);
        if (d < bd) { bd = d; best = c; }
      });
      if (!best) { gx += 1; best = pv; }
      pv = best;
    }
    return { piece: game.sel.piece, orient: oi, x: gx - pv[0], y: gy - pv[1] };
  }

  function defaultGhost() {
    var topo = game.state.topo;
    var list = game.anchorDots && game.anchorDots.length ? game.anchorDots
      : game.anchors && game.anchors.list.length ? game.anchors.list : topo.cells;
    var best = list[0], bd = Infinity;
    list.forEach(function (i) {
      if (topo.centerDist[i] < bd) { bd = topo.centerDist[i]; best = i; }
    });
    if (topo.dims === 3) {
      var c = View3D.coordOf(topo, best);
      return { x: c[0], z: c[2] };
    }
    return { x: best % topo.cols, y: Math.floor(best / topo.cols) };
  }

  // 联机时当前玩家（不是自己）正在尝试的位置；内容来自别人，先校验再用
  function remotePreview() {
    if (!isOnlineGame() || !online.previews || canAct()) return null;
    var st = game.state;
    if (st.over) return null;
    var pl = cur();
    if (pl.type !== 'human' || !pl.owner) return null;
    var pv = online.previews[pl.owner];
    if (!pv || pv.at !== st.actions.length) return null;
    var piece = Number.isInteger(pv.piece) ? st.set.pieces[pv.piece] : null;
    if (!piece || !Number.isInteger(pv.orient) || !piece.orients[pv.orient]) return null;
    var coords = st.topo.dims === 3 ? [pv.x, pv.y, pv.z] : [pv.x, pv.y];
    if (!coords.every(function (v) { return Number.isInteger(v) && Math.abs(v) <= 64; })) return null;
    return pv;
  }

  // 透视时保持不透明的玩家：联机是自己的座位；本地是正在落子的玩家，电脑回合时是所有真人
  function ownPlayers() {
    var st = game.state, out = [];
    if (isOnlineGame()) {
      st.players.forEach(function (p, i) { if (p.owner && p.owner === myId()) out.push(i); });
    } else if (!st.over && cur().type === 'human') {
      out.push(st.current);
    } else {
      st.players.forEach(function (p, i) { if (p.type === 'human') out.push(i); });
    }
    return out;
  }

  function remotePreviewSafe() { return game.state && isOnlineGame() ? remotePreview() : null; }

  function gameOverlay() {
    var st = game.state;
    var ov = { lastMove: st.lastMove ? cellsToIdx(st, st.lastMove.cells) : null, anim: game.anim };
    if (st.sky && !st.over && !isReplay()) ov.recent = skyRecentMoves(st);
    var topo = st.topo;
    var cube = topo.dims === 3;
    if (cube && game.view) {
      ov.slice = game.view.slice;
      ov.xray = game.view.xray;
      ov.own = ownPlayers();
    }
    var rp = remotePreview();
    if (rp) {
      var rcolor = palette.colors[cur().color];
      var rcells = Engine.placementCells(st, rp.piece, rp.orient, rp.x, rp.y, rp.z);
      ov.remote = {
        cells: cube ? rcells : cellsToIdx(st, rcells.filter(function (c) { return Engine.inBounds(topo, c); })),
        color: rcolor,
        valid: Engine.checkPlacement(st, st.current, rp.piece, rp.orient, rp.x, rp.y, rp.z) === null
      };
    }
    // 空岛床战：悬停在炮塔 / TNT 上，看它够得着哪里（谁的回合都行）
    if (st.sky) {
      var hr = itemReach(st, cellIdxOf(st, game.hover));
      if (hr) { hr.color = palette.colors[st.players[hr.owner].color] || palette.ink; ov.inspect = hr; }
      ov.edge = skyEdgeMarks();
    }
    if (!canAct()) return ov;
    var pl = cur();
    var color = palette.colors[pl.color];
    if (prefs.hints && game.anchors) ov.anchors = { list: game.anchorDots || game.anchors.list, color: color, t0: game.anchorsT0 };
    if (game.hint) {
      var h = game.hint;
      ov.hint = {
        cells: cube ? Engine.placementCells(st, h.piece, h.orient, h.x, h.y, h.z) : Engine.placementIndices(st, h.piece, h.orient, h.x, h.y),
        color: palette.ink
      };
    }
    if (st.sky) {
      ov.skyColor = color;
      if (game.pending) {
        var pc = Engine.placementIndices(st, game.pending.piece, game.pending.orient, game.pending.x, game.pending.y);
        ov.ghost = { cells: pc, color: color, valid: true };
        skyOverlay(ov, st, pc);
        return ov;
      }
    }
    var m = ghostMove();
    if (!m) {
      if (st.sky) skyOverlay(ov, st, null);
      return ov;
    }
    var valid = placeCheck(st, m) === null;
    if (cube) {
      var hm = Engine.heightMap(st.board, topo);
      var foot = st.set.pieces[m.piece].orients[m.orient].foot;
      var shadow = [];
      for (var k = 0; k < foot.length; k += 3) {
        var fx = m.x + foot[k], fz = m.z + foot[k + 1];
        shadow.push([fx, hm[fz * topo.cols + fx], fz]);
      }
      ov.ghost = { cells: Engine.placementCells(st, m.piece, m.orient, m.x, m.y, m.z), shadow: shadow, color: color, valid: valid };
      return ov;
    }
    var cells = Engine.placementCells(st, m.piece, m.orient, m.x, m.y).filter(function (c) { return Engine.inBounds(topo, c); });
    ov.ghost = { cells: cellsToIdx(st, cells), color: color, valid: valid };
    if (st.sky) skyOverlay(ov, st, valid ? ov.ghost.cells : null);
    if (valid && st.blockMode === 'bombs') ov.bombs = bombPreview(st, m);
    return ov;
  }

  function selectPiece(pi) {
    if (!canAct() || !cur().remaining[pi]) return;
    if (game.sel.piece === pi) {
      game.sel.piece = -1;
      game.hint = null;
    } else {
      game.sel = { piece: pi, rot: 0, flip: 0, orient: game.state.set.pieces[pi].display };
      game.hint = null;
      game.hintLockCell = null;
      game.ghostByTap = false;
      if (!game.ghost) {
        game.ghost = defaultGhost();
        if (prefs.hints) snapGhostToLegal();
      }
      clampGhost();
      // 让方向键 / 回车直接作用于棋盘
      try { $('board').focus({ preventScroll: true }); } catch (e) { /* 忽略 */ }
    }
    renderDock();
    drawBoard();
  }

  // 自动摆出的预览：挪到当前朝向下离它最近的合法位置（手机上选好棋子就能直接放）
  function snapGhostToLegal() {
    var st = game.state, pi = game.sel.piece, oi = currentOrient();
    var filter = st.set.pieces.map(function (p, i) { return i === pi; });
    var all = Engine.legalMoves(st, st.current, filter);
    if (!all.length || !game.ghost) return;
    // 当前朝向放得下就保持朝向，否则换成放得下的朝向
    var same = all.filter(function (m) { return m.orient === oi; });
    var moves = same.length ? same : all;
    var d3 = st.topo.dims === 3, orients = st.set.pieces[pi].orients;
    var tx = game.ghost.x, ty = d3 ? game.ghost.z : game.ghost.y;
    var best = null, bd = Infinity;
    moves.forEach(function (m) {
      var pv = orients[m.orient].pivot;
      var gx = m.x + pv[0], gy = d3 ? m.z + pv[2] : m.y + pv[1];
      var d = (gx - tx) * (gx - tx) + (gy - ty) * (gy - ty);
      if (d < bd) { bd = d; best = m; }
    });
    var o = orients[best.orient];
    if (d3) game.sel.orient = best.orient;
    else { game.sel.rot = o.rot; game.sel.flip = o.flip; }
    game.ghost = d3 ? { x: best.x + o.pivot[0], z: best.z + o.pivot[2] } : { x: best.x + o.pivot[0], y: best.y + o.pivot[1] };
  }

  function afterTurnPiece() {
    clampGhost();
    renderSelection();
    drawBoard();
  }

  // 方块 / 三角：平面内旋转；立体：绕竖轴转 90°
  function rotate(d) {
    if (game.sel.piece < 0 || !canAct()) return;
    if (tableActive() && table.turn('rotate', d)) return;
    var set = game.state.set;
    if (set.dims === 3) {
      game.sel.orient = set.turn(game.sel.piece, game.sel.orient, 1, d);
    } else {
      var R = set.rotations;
      game.sel.rot = (game.sel.rot + d + R) % R;
    }
    afterTurnPiece();
  }

  // 方块 / 三角：始终沿屏幕竖轴镜像（F·R^k = R^-k·F）；立体：向前翻
  function flip() {
    if (game.sel.piece < 0 || !canAct()) return;
    if (tableActive() && table.turn(is3D() ? 'tip' : 'mirror', 1)) return;
    var set = game.state.set;
    if (set.dims === 3) {
      game.sel.orient = set.turn(game.sel.piece, game.sel.orient, View3D.screenAxes(game.view).tip, 1);
    } else {
      var R = set.rotations;
      game.sel.flip ^= 1;
      game.sel.rot = (R - game.sel.rot) % R;
    }
    afterTurnPiece();
  }

  // 立体：向侧面翻
  function roll() {
    if (game.sel.piece < 0 || !canAct() || !isCube()) return;
    if (tableActive() && table.turn('roll', 1)) return;
    game.sel.orient = game.state.set.turn(game.sel.piece, game.sel.orient, View3D.screenAxes(game.view).roll, 1);
    afterTurnPiece();
  }

  function reasonText(reason) {
    if (is3D()) {
      if (reason === 'edge' || reason === 'corner' || reason === 'start') return t('reason.' + reason + '3d');
    }
    return I18n.has('reason.' + reason) ? t('reason.' + reason) : t('reason.default');
  }

  function tryPlace() {
    if (!canAct()) return false;
    var st = game.state;
    // 空岛床战：棋子已经落好、正在挑放东西的格子 / 发射方向（回车 / 放置按钮 = 默认的那个）
    if (game.pending) { pendingDefault(st); return true; }
    var m = ghostMove();
    if (!m) {
      toast(t(game.sel.piece < 0 ? 'toast.pickPiece' : 'toast.pickSpot'));
      return false;
    }
    var reason = placeCheck(st, m);
    if (reason) {
      toast(reasonText(reason), 'warn');
      sound('bad');
      return false;
    }
    // 挑了东西还没定位置：黑曜石 / 炮塔在光标那格正好能放就一起放下；否则先把棋子定住，再点一格放东西（发射的东西点一个方向）
    if (st.sky && game.item && game.item.at == null) {
      var it = isLaunch(game.item.k) ? null : skyItemAt(st, Engine.placementIndices(st, m.piece, m.orient, m.x, m.y));
      if (!it) {
        game.pending = m;
        toast(t(isLaunch(game.item.k) ? 'item.aim' : 'item.pickCell', { item: itemLabel(game.item.k) }));
        sound('select');
        renderDock();
        drawBoard();
        return true;
      }
      game.item = { k: it.k, at: it.at };
    }
    submitMove(m);
    return true;
  }

  function submitMove(m) {
    var st = game.state;
    if (st.sky && game.item && game.item.at != null) m.item = Engine.cleanItem(game.item);
    resetSelection();
    game.pending = null;
    if (isOnlineGame()) {
      var action = { type: 'place', piece: m.piece, orient: m.orient, x: m.x, y: m.y };
      if (m.z !== undefined) action.z = m.z;
      if (m.item) action.item = m.item;
      onlineSubmit(action);
    } else commitMove(m, false);
  }

  /* ---------- 空岛床战：上层的东西 ---------- */

  // 这一步的落子合不合规则（已经定了放东西的格子 / 发射方向时，连它一起检查）
  function placeCheck(st, m) {
    syncHintItem();
    var r = Engine.checkPlacement(st, st.current, m.piece, m.orient, m.x, m.y, m.z);
    if (r || !st.sky || !game.item || game.item.at == null) return r;
    return Engine.skyItemCheck(st, st.current, game.item, Engine.placementIndices(st, m.piece, m.orient, m.x, m.y));
  }

  // 能落子的格子、每块棋子还能不能下
  function computeAnchors() {
    var st = game.state;
    var forb = Engine.forbiddenMask(st.board, st.topo, st.current);
    game.anchors = Engine.anchorMask(st.board, st.topo, st.current, st.players[st.current], forb, st);
    game.perPiece = Engine.movesPerPiece(st, st.current);
    // 空岛床战：绿色岛面上几乎处处能下，点太密反而看不清，只在虚空里标点
    game.anchorDots = st.sky ? game.anchors.list.filter(function (i) { return !st.sky.land[i]; }) : game.anchors.list;
  }

  function itemName(k) { return t('item.' + ITEM_KEY[k]); }
  function itemLabel(k) { return ITEM_ICON[k] + ' ' + itemName(k); }
  function isLaunch(k) { return !!Engine.LAUNCH[k]; }
  function chebDist(cols, a, b) {
    var ax = a % cols, ay = (a - ax) / cols, bx = b % cols, by = (b - bx) / cols;
    return Math.max(Math.abs(ax - bx), Math.abs(ay - by));
  }
  // 把新棋子的格子临时算成 p 的方块，算完放回去
  function withPiece(st, p, cells, fn) {
    var board = st.board, put = (cells || []).filter(function (c) { return board[c] === EMPTY; });
    put.forEach(function (c) { board[c] = p; });
    try { return fn(); } finally { put.forEach(function (c) { board[c] = EMPTY; }); }
  }

  // 黑曜石 / 炮塔现在能放的格子：自己的方块（还没有同样的东西）；extra 是还没落下的那块棋子
  // 有没有还能升级的炮塔（自己的、还是 1 级）
  function upgradable(st, p) {
    for (var i = 0; i < st.board.length; i++) if (st.board[i] === p && st.sky.item[i] === Engine.ITEM.TURRET && !(st.sky.lv[i] >= 2)) return true;
    return false;
  }
  function itemTargets(st, k, extra) {
    var out = [], ex = extra || [], p = st.current;
    st.topo.cells.forEach(function (i) {
      if ((st.board[i] === p || ex.indexOf(i) >= 0) && !Engine.skyItemCheck(st, p, { k: k, at: i }, ex)) out.push(i);
    });
    return out;
  }

  // 提示给的东西放在提示的那块棋子上：棋子挪开了，位置就作废（回到还没定）
  function syncHintItem() {
    var it = game.item, h = game.hint, m;
    if (!it || !it.hint) return;
    m = ghostMove();
    if (h && m && m.piece === h.piece && m.orient === h.orient && m.x === h.x && m.y === h.y) return;
    game.item = { k: it.k, at: null };
  }

  // 黑曜石 / 炮塔要放在哪一格：定了的位置；还没定时看光标（拿着棋子时是棋子对准的那格）能不能放
  function skyItemAt(st, cells) {
    syncHintItem();
    if (!st.sky || !game.item || isLaunch(game.item.k)) return null;
    if (game.item.at != null) return game.item;
    var ref = !game.pending && game.sel.piece >= 0 ? game.ghost : game.hover;
    var h = cellIdxOf(st, ref), ex = cells || [];
    if (h < 0 || (st.board[h] !== st.current && ex.indexOf(h) < 0)) return null;
    return Engine.skyItemCheck(st, st.current, { k: game.item.k, at: h }, ex) ? null : { k: game.item.k, at: h, hover: true };
  }

  // 默认的发射点：TNT / 弹性 TNT 从自己的炮塔发射，别的东西从床的两格
  function homeOrigins(st, k) {
    return Engine.skyTntKind(k) ? Engine.skyOrigins(st, st.current, k) : st.players[st.current].bedCells;
  }
  // 现在的发射点：挑过的（自己基地岛上的一格方块 / 另一座炮塔），没挑就用默认的
  function launchOrigins(st) {
    var it = game.item;
    return it && it.from != null ? [it.from] : homeOrigins(st, it && it.k);
  }
  // 还没落下的新棋子（棋子已经落好、正在挑方向时）
  function pendingCells(st) {
    var m = game.pending;
    return m ? Engine.placementIndices(st, m.piece, m.orient, m.x, m.y) : [];
  }
  // 这一格能不能当发射点（新棋子算作已经放下）
  function isOriginCell(st, ci, cells) {
    if (ci < 0) return false;
    var k = game.item && game.item.k;
    return !!withPiece(st, st.current, cells, function () { return Engine.skyOrigin(st, st.current, ci, k); });
  }
  // 发射点四周的方向（炮塔打 TNT 是八个方向）：[{ at: 发射点, dir, cell: 箭头所在的格子 }]
  function launchOpts(st) {
    var from = launchOrigins(st), bed = st.players[st.current].bedCells, out = [], nd = Engine.skyDirs(game.item && game.item.k);
    if (!st.players[st.current].bed) return out;
    from.forEach(function (at) {
      for (var d = 0; d < nd; d++) {
        var nx = Engine.skyStep(st.topo, at, d);
        if (nx >= 0 && bed.indexOf(nx) < 0) out.push({ at: at, dir: d, cell: nx });
      }
    });
    return out;
  }
  // 点的那一格对应哪个发射方向：箭头那一格，或者从发射点往那个方向的直线上（点的是别的发射点就不算方向，换发射点）
  function launchAtCell(st, ci, cells) {
    if (ci < 0) return null;
    var opts = launchOpts(st), cols = st.topo.cols, hit = null, x = ci % cols, y = (ci - x) / cols;
    opts.forEach(function (o) { if (o.cell === ci) hit = o; });
    if (hit) return hit;
    if (launchOrigins(st).indexOf(ci) < 0 && isOriginCell(st, ci, cells)) return null;
    opts.forEach(function (o) {
      var bx = o.at % cols, by = (o.at - bx) / cols, d = Engine.DIRS[o.dir];
      var along = d[0] ? (x - bx) * d[0] : (y - by) * d[1];
      if (x - bx === along * d[0] && y - by === along * d[1] && along > 0 && (!hit || along < hit.along)) hit = { at: o.at, dir: o.dir, cell: o.cell, along: along };
    });
    return hit;
  }
  // 现在要预览的发射方向：定了的，或者光标指着的
  function aimNow(st) {
    var it = game.item;
    if (!it || !isLaunch(it.k)) return null;
    if (it.at != null) return { at: it.at, dir: it.dir };
    var o = launchAtCell(st, cellIdxOf(st, game.hover), pendingCells(st));
    return o ? { at: o.at, dir: o.dir } : null;
  }
  // 发射预览（cells：还没落下的新棋子，算作已经放下）：路线、落点的 3×3、会炸到 / 染到的敌方方块、会炸掉的敌方 TNT、床
  var flightPrev = { key: '', val: null };
  function flightPreview(st, item, cells) {
    var key = st.actions.length + ':' + st.current + ':' + item.k + '@' + item.at + '>' + item.dir + ':' + (cells || []).join(',');
    if (flightPrev.key === key && flightPrev.st === st) return flightPrev.val;
    var p = st.current, sky = st.sky, IT = Engine.ITEM;
    var val = withPiece(st, p, cells, function () {
      var f = Engine.skyFlight(st, p, item.k, item.at, item.dir);
      if (!f) return null;
      var r = { f: f, area: item.k === IT.EGG ? f.lay.slice() : item.k === IT.FIRE ? (f.hit >= 0 ? [f.hit] : []) : Engine.skyArea(st, f.land, 1), hits: [], tnts: [], paint: [], beds: [], bedVictims: [], lay: f.lay || [] };
      if (item.k === IT.EGG) { r.res = f.lay.filter(function (x) { return sky.land[x] === Engine.LAND.DIA || sky.land[x] === Engine.LAND.EM; }).length; r.shooters = []; r.cooling = []; return r; }
      r.area.forEach(function (x) {
        var v = st.board[x];
        if (item.k === IT.PAINT) { if (v >= 0 && v !== p && !sky.obs[x]) r.paint.push(x); return; }
        if (sky.fuse[x] > 0 && sky.owner[x] !== p) r.tnts.push(x);
        if (v >= 0 && v !== p) r.hits.push({ cell: x, obs: sky.obs[x] > 1 });
      });
      if (item.k !== IT.PAINT && item.k !== IT.FIRE) Engine.skyBedVictims(st, p, f.land).forEach(function (qi) {
        r.beds.push(st.players[qi].bedCells);
        r.bedVictims.push(qi);
      });
      // 落地后等着爆炸的 TNT / 弹性 TNT：射程里的敌方炮塔（装填中的下回合不开炮）
      r.shooters = []; r.cooling = [];
      if (item.k !== IT.PAINT && item.k !== IT.FIRE) Engine.skyArea(st, f.land, Engine.SKY.TURRET_RANGE).forEach(function (x) {
        var o = st.board[x];
        if (sky.item[x] !== IT.TURRET || o < 0 || o === p) return;
        var list = sky.cool[x] > 0 ? r.cooling : r.shooters;
        if (list.indexOf(o) < 0) list.push(o);
      });
      return r;
    });
    flightPrev = { key: key, st: st, val: val };
    return val;
  }
  // 一个发射方向有多好（回车时挑默认方向用）：炸到床最好，再看炸到 / 染到几格
  function flightScore(pv) {
    return pv ? 100 * pv.bedVictims.length + pv.hits.length + pv.paint.length + 2 * pv.tnts.length + 0.5 * pv.lay.length + 2 * (pv.res || 0) + 0.01 * pv.f.path.length : -1;
  }

  // 棋子落好以后按回车：发射的东西挑光标指着的 / 效果最好的方向；黑曜石 / 炮塔放在新棋子上第一个能放的格子，没有就放在别的方块上
  function pendingDefault(st) {
    var m = game.pending, cells = Engine.placementIndices(st, m.piece, m.orient, m.x, m.y), k = game.item.k;
    if (isLaunch(k)) {
      var best = launchAtCell(st, cellIdxOf(st, game.hover), cells), bv = -1;
      if (!best) launchOpts(st).forEach(function (o) {
        var v = flightScore(flightPreview(st, { k: k, at: o.at, dir: o.dir }, cells));
        if (v > bv) { bv = v; best = o; }
      });
      chooseLaunch(best);
      return;
    }
    var all = itemTargets(st, k, cells), own = all.filter(function (i) { return cells.indexOf(i) >= 0; });
    placeItemAt(own.length ? own[0] : all.length ? all[0] : -1);
  }

  // 点商店里的东西：挑中（再点一次取消）
  function pickItem(k) {
    var st = game.state, pl = cur();
    if (!canAct() || !st.sky || !ITEM_KEY[k]) return;
    if (game.item && game.item.k === k) { clearItem(true); return; }
    var cost = Engine.skyCost(st, k);
    if (!Engine.canPay(pl, cost)) {
      toast(t('item.poor', { s: costText(cost) }), 'warn');
      sound('bad');
      return;
    }
    if (isLaunch(k) && !pl.bed) {
      toast(t('reason.launchBed'), 'warn');
      sound('bad');
      return;
    }
    if (Engine.skyTntKind(k) && !Engine.turretsOf(st, pl.index)) {
      toast(t('reason.noTurret'), 'warn');
      sound('bad');
      return;
    }
    if (k === Engine.ITEM.UPGRADE && !upgradable(st, pl.index)) {
      toast(t('reason.noUpgrade'), 'warn');
      sound('bad');
      return;
    }
    if (k === Engine.ITEM.SHIELD) {
      game.item = { k: k, at: null, from: null };
      camEnsure(pl.bedCells, 2);
      placeItemAt(pl.bedCells[0]);
      if (game.item && game.item.k === k && game.item.at == null) game.item = null;
      return;
    }
    game.item = { k: k, at: null, from: null };
    toast(t(Engine.skyTntKind(k) ? 'item.aimTurret' : isLaunch(k) ? 'item.aim' : game.pending ? 'item.pickCell' : 'item.where', { item: itemLabel(k) }));
    if (isLaunch(k)) camEnsure(homeOrigins(st, k), 3);
    sound('select');
    renderDock();
    drawBoard();
  }

  function clearItem(say) {
    if (!game.item && !game.pending) return;
    game.item = null;
    game.pending = null;
    if (say) toast(t('item.cancel'));
    renderDock();
    drawBoard();
  }

  // 黑曜石 / 炮塔：点了一格。棋子已经落好就一起提交，否则先记下位置，等落子时一起放
  function placeItemAt(ci) {
    var st = game.state, k = game.item.k, extra = game.pending ? Engine.placementIndices(st, game.pending.piece, game.pending.orient, game.pending.x, game.pending.y) : [];
    var bad = ci < 0 ? 'itemCell' : Engine.skyItemCheck(st, st.current, { k: k, at: ci }, extra);
    if (bad) {
      toast(reasonText(bad), 'warn');
      sound('bad');
      return;
    }
    game.item = { k: k, at: ci };
    if (game.pending) {
      var m = game.pending;
      game.pending = null;
      submitMove(m);
      return;
    }
    toast(t('item.ready', { item: itemLabel(k) }));
    sound('select');
    renderDock();
    drawBoard();
  }

  // 发射的东西：点了一个方向。棋子已经落好就一起提交，否则先记下方向（还能改），等落子时一起发射
  function chooseLaunch(o) {
    var st = game.state, k = game.item.k, extra = game.pending ? Engine.placementIndices(st, game.pending.piece, game.pending.orient, game.pending.x, game.pending.y) : [];
    var item = o ? { k: k, at: o.at, dir: o.dir } : null;
    var bad = item ? Engine.skyItemCheck(st, st.current, item, extra) : 'launch';
    if (bad) {
      toast(reasonText(bad), 'warn');
      sound('bad');
      return;
    }
    item.from = game.item.from != null ? game.item.from : null;
    game.item = item;
    if (game.pending) {
      var m = game.pending;
      game.pending = null;
      submitMove(m);
      return;
    }
    toast(t('item.aimed', { item: itemLabel(k) }));
    sound('select');
    renderDock();
    drawBoard();
  }

  // 空岛床战里点了棋盘上的一格：挑了发射的东西时点方向，挑了黑曜石 / 炮塔时点自己的方块；用掉了这次点击就返回 true
  function skyItemClick(cell) {
    var st = game.state, it = game.item;
    if (!st.sky || !it) return false;
    var ci = cellIdxOf(st, cell);
    game.hover = cell;
    if (isLaunch(it.k)) {
      if (!game.pending && game.sel.piece >= 0) return false;
      var pc = pendingCells(st), o = launchAtCell(st, ci, pc);
      if (o) { chooseLaunch(o); return true; }
      // 点了自己基地岛上的另一格方块：换成从这格发射
      if (launchOrigins(st).indexOf(ci) < 0 && isOriginCell(st, ci, pc)) {
        game.item = { k: it.k, at: null, from: homeOrigins(st, it.k).indexOf(ci) >= 0 ? null : ci };
        toast(t('item.from', { item: itemLabel(it.k) }));
        sound('select');
        renderDock();
        drawBoard();
        return true;
      }
      if (game.pending) { toast(t('item.aim', { item: itemLabel(it.k) })); return true; }
      return false;
    }
    if (it.at != null) return false;
    if (game.pending || (ci >= 0 && st.board[ci] === st.current)) { placeItemAt(ci); return true; }
    return false;
  }

  function cellIdxOf(st, cell) {
    if (!cell || st.topo.dims === 3) return -1;
    var i = cell.y * st.topo.cols + cell.x;
    return cell.x >= 0 && cell.y >= 0 && cell.x < st.topo.cols && cell.y < st.topo.rows && st.topo.valid[i] ? i : -1;
  }

  // 炮塔会打的那格是谁的（TNT 算 TNT 的主人）
  function targetOwner(st, p, x) { return st.sky.fuse[x] > 0 && st.sky.owner[x] !== p ? st.sky.owner[x] : st.board[x]; }
  // 棋盘上一样东西够得着哪里：TNT 的爆炸圈（圈里主人的敌方方块、床），炮塔的射程和现在会打的那格
  function itemReach(st, i) {
    if (i < 0) return null;
    var sky = st.sky, IT = Engine.ITEM, r = { k: 0, at: i, owner: -1, area: [], target: -1, hits: [], beds: [] };
    if (sky.fuse[i] > 0) {
      var p = r.owner = sky.owner[i];
      r.k = sky.elas[i] ? IT.ELASTIC : IT.TNT;
      r.area = Engine.skyArea(st, i, 1);
      r.area.forEach(function (x) { var v = st.board[x]; if (v >= 0 && v !== p) r.hits.push(x); });
      Engine.skyBedVictims(st, p, i).forEach(function (qi) { r.beds.push(st.players[qi].bedCells); });
      return r;
    }
    if (sky.item[i] === IT.TURRET && st.board[i] >= 0) {
      r.k = IT.TURRET;
      r.owner = st.board[i];
      r.area = Engine.skyArea(st, i, Engine.turretRange(st, i));
      r.target = Engine.turretTarget(st, r.owner, i);
      return r;
    }
    return null;
  }
  // 放上去以后的炮塔（cells：还没落下的新棋子）
  function turretReach(st, at, cells) {
    var p = st.current;
    return withPiece(st, p, cells, function () {
      return { k: Engine.ITEM.TURRET, at: at, owner: p, area: Engine.skyArea(st, at, Engine.SKY.TURRET_RANGE), target: Engine.turretTarget(st, p, at), hits: [], beds: [] };
    });
  }
  // 新棋子哪些格子在敌方炮塔的射程里、是谁的炮塔（同一个落点只算一次）
  var dangerPrev = { key: '', val: null };
  function turretDanger(st, cells) {
    var key = st.actions.length + ':' + st.current + ':' + cells.join(',');
    if (dangerPrev.key === key && dangerPrev.st === st) return dangerPrev.val;
    var p = st.current, cols = st.topo.cols, val = { cells: [], owners: [] };
    for (var i = 0; i < st.topo.n; i++) {
      if (st.sky.item[i] !== Engine.ITEM.TURRET || st.board[i] < 0 || st.board[i] === p) continue;
      var R = Engine.turretRange(st, i);
      var hit = cells.filter(function (c) { return chebDist(cols, i, c) <= R; });
      if (!hit.length) continue;
      if (val.owners.indexOf(st.board[i]) < 0) val.owners.push(st.board[i]);
      hit.forEach(function (c) { if (val.cells.indexOf(c) < 0) val.cells.push(c); });
    }
    dangerPrev = { key: key, st: st, val: val };
    return val;
  }
  // 新棋子的格子：已经落好的，或者合法的试放；都没有就是 null
  function pieceCells(st) {
    var m = game.pending;
    if (!m && game.sel.piece >= 0) { m = ghostMove(); if (m && Engine.checkPlacement(st, st.current, m.piece, m.orient, m.x, m.y) !== null) m = null; }
    return m ? Engine.placementIndices(st, m.piece, m.orient, m.x, m.y) : null;
  }
  // 棋盘上的空岛预览：会挨炮的格子；发射的方向箭头、路线和落点；黑曜石 / 炮塔能放的格子和放上去的样子
  function skyOverlay(ov, st, cells) {
    var it = game.item;
    if (cells) ov.danger = turretDanger(st, cells).cells;
    if (!it) return;
    if (isLaunch(it.k)) {
      var aim = aimNow(st);
      var opts = launchOpts(st);
      opts.forEach(function (o) { o.ok = !!withPiece(st, st.current, cells, function () { return Engine.skyFlight(st, st.current, it.k, o.at, o.dir); }); });
      var hc = cellIdxOf(st, game.hover);
      ov.launch = { opts: opts, sel: aim, flight: aim ? flightPreview(st, { k: it.k, at: aim.at, dir: aim.dir }, cells) : null,
        origins: launchOrigins(st), hoverOrigin: !aim && it.at == null && launchOrigins(st).indexOf(hc) < 0 && isOriginCell(st, hc, cells) ? hc : -1 };
      return;
    }
    var at = skyItemAt(st, cells);
    if (!at && it.at == null && (game.pending || game.sel.piece < 0)) ov.skyTargets = itemTargets(st, it.k, cells);
    if (at) ov.itemAt = { k: at.k, at: at.at, hover: !!at.hover, reach: at.k === Engine.ITEM.TURRET ? turretReach(st, at.at, cells) : null };
  }

  // 机关阵：试放一块棋子会推开哪些炸弹、点着 / 抢到哪几颗、这一手会不会有炸弹爆炸、炸掉谁（同一个落点只算一次）
  var bombPrev = { key: '', val: null };
  function bombPreview(st, m) {
    var key = st.actions.length + ':' + st.current + ':' + m.piece + ':' + m.orient + ':' + m.x + ':' + m.y;
    if (bombPrev.key === key && bombPrev.st === st) return bombPrev.val;
    var cells = Engine.placementIndices(st, m.piece, m.orient, m.x, m.y), pre = st.fuse.slice();
    var val = { pushes: [], lit: [], booms: [], hits: [], changes: [], color: palette.colors[st.players[st.current].color] };
    var changes = Engine.previewSpread(st, st.current, cells, function (s1, ps, r) {
      val.pushes = ps.map(function (q) { return { from: q.from, to: q.to, owner: q.owner, fuse: q.fuse, kind: s1.wordKind[q.to] }; });
      r.lit.forEach(function (c) {
        if (!s1.wordKind[c]) return;
        var from = c;
        ps.forEach(function (q) { if (q.to === c) from = q.from; });
        val.lit.push({ cell: c, fuse: s1.fuse[c], stolen: pre[from] > 0, kind: s1.wordKind[c] });
      });
      val.booms = r.booms.map(function (b) { return { blast: b.blast.slice(), cells: b.cells.slice(), owner: b.owner, kinds: b.kinds.slice(), stars: b.stars, shields: b.shields.slice(), changes: [] }; });
    });
    var n = st.pieces.length;
    val.changes = changes;
    val.hits = changes.map(function (c) { return { cells: c.piece < n ? st.pieces[c.piece].cells : cells, paint: c.cause === 'paint' }; });
    bombPrev = { key: key, st: st, val: val };
    return val;
  }

  // 拿着棋子悬停时的说明：机关阵会点着 / 抢到几颗炸弹、会炸掉谁；空岛床战会拆掉谁的 TNT、放上去的东西会打谁、会不会挨箭
  function modePreview() {
    var st = game.state;
    if (!st || !canAct() || st.topo.dims === 3) return '';
    if (st.sky) return skyPreviewText(st);
    if (st.blockMode !== 'bombs' || game.sel.piece < 0) return '';
    var m = ghostMove();
    if (!m || Engine.checkPlacement(st, st.current, m.piece, m.orient, m.x, m.y) !== null) return '';
    var pv = bombPreview(st, m), parts = [];
    var fresh = pv.lit.filter(function (l) { return !l.stolen; }), stolen = pv.lit.filter(function (l) { return l.stolen; });
    var icons = function (list) { return list.map(function (l) { return kindEmoji(l.kind); }).join(''); };
    if (fresh.length) parts.push(t('bomb.pvLight', { s: icons(fresh), f: fresh[0].fuse }));
    if (stolen.length) parts.push(t('bomb.pvSteal', { s: icons(stolen) }));
    var sunk = pv.changes.filter(function (c) { return c.cause !== 'paint'; }), paint = pv.changes.filter(function (c) { return c.cause === 'paint'; });
    var stars = 0, shields = 0;
    pv.booms.forEach(function (b) { stars += b.stars; shields += b.shields.length; });
    if (sunk.length) parts.push(t('bomb.pvBoom', { s: victimsText(st, sunk) }));
    if (paint.length) parts.push(t('bomb.pvPaint', { s: victimsText(st, paint) }));
    if (stars) parts.push(t('bomb.pvStar', { n: stars }));
    if (shields) parts.push(t('bomb.pvShield', { n: shields }));
    if (pv.booms.length && !sunk.length && !paint.length && !stars && !shields) parts.push(t('bomb.pvDud'));
    return parts.length ? t('preview.here', { s: parts.join(t('list.sep')) }) : '';
  }
  function skyPreviewText(st) {
    var IT = Engine.ITEM, cells = pieceCells(st), it = game.item, parts = [], p = st.current;
    var who = function (q) { return nameOf(st.players[q]); };
    if (it && isLaunch(it.k)) {
      var aim = aimNow(st), pv = aim ? flightPreview(st, { k: it.k, at: aim.at, dir: aim.dir }, cells) : null;
      if (pv && it.k === IT.PAINT) parts.push(t('sky.pvPaint', { n: pv.paint.length }));
      else if (pv && it.k === IT.EGG) parts.push(t(pv.res ? 'sky.pvEggRes' : 'sky.pvEgg', { n: pv.lay.length, r: pv.res }));
      else if (pv && it.k === IT.FIRE) parts.push(t(pv.tnts.length ? (game.state.sky.fuse[pv.tnts[0]] > (game.state.sky.elas[pv.tnts[0]] ? Engine.SKY.ELASTIC_FUSE : Engine.SKY.FUSE) ? 'sky.pvFireTntMax' : 'sky.pvFireTnt') : !pv.hits.length ? 'sky.pvFireMiss' : pv.hits[0].obs ? 'sky.pvFireObs' : 'sky.pvFire', { n: Engine.SKY.FIRE_RANGE }));
      else if (pv) {
        var key = it.k === IT.TNT ? 'sky.pvTnt' : 'sky.pvElastic';
        var fz = it.k === IT.TNT ? Engine.SKY.FUSE : Engine.SKY.ELASTIC_FUSE;
        parts.push(pv.bedVictims.length ? t(key + 'Bed', { victim: joinNames(pv.bedVictims.map(who)), n: pv.hits.length, f: fz }) : t(key, { n: pv.hits.length, f: fz }));
        if (pv.tnts.length) parts.push(t('sky.pvTntHit', { n: pv.tnts.length }));
        if (pv.shooters.length) parts.push(t('sky.pvShot', { owner: joinNames(pv.shooters.map(who)) }));
        else if (pv.cooling.length) parts.push(t('sky.pvCooling', { owner: joinNames(pv.cooling.map(who)) }));
      } else if (aim) parts.push(t('reason.launch'));
      else if (it.at == null && isOriginCell(st, cellIdxOf(st, game.hover), cells || pendingCells(st)) && launchOrigins(st).indexOf(cellIdxOf(st, game.hover)) < 0) parts.push(t('sky.pvFrom'));
    } else if (it) {
      var at = skyItemAt(st, cells);
      if (at && at.k === IT.TURRET) {
        var r = turretReach(st, at.at, cells);
        parts.push(r.target >= 0 ? t('sky.pvTurret', { victim: who(targetOwner(st, p, r.target)) }) : t('sky.pvTurretIdle'));
      } else if (at) parts.push(t('sky.pvObsidian', { n: Engine.SKY.OBSIDIAN_LIFE - 1 }));
    }
    if (cells) turretDanger(st, cells).owners.forEach(function (q) { parts.push(t('sky.pvDanger', { owner: who(q) })); });
    if (!parts.length && !cells && !it) {
      var hc = cellIdxOf(st, game.hover);
      if (hc >= 0 && st.sky.item[hc] === IT.TURRET && st.board[hc] >= 0) {
        var to = st.board[hc], tg = Engine.turretTarget(st, to, hc);
        parts.push(t(st.sky.cool[hc] > 0 ? 'sky.pvTurretCool' : 'sky.pvTurretReady', { owner: who(to), n: st.sky.ammo[hc] }));
        if (!(st.sky.cool[hc] > 0)) parts.push(tg >= 0 ? t('sky.pvTurret', { victim: who(targetOwner(st, to, tg)) }) : t('sky.pvTurretIdle'));
      }
    }
    if (!parts.length) return '';
    return cells ? t('preview.here', { s: parts.join(t('list.sep')) }) : parts.join(t('list.sep'));
  }

  // 商店：小地图、床和耐久、回合、三种资源（下回合进账）；五样东西
  function itemDescDefault() {
    var it = game.item;
    if (it && isLaunch(it.k)) return t(it.at == null ? 'item.aim' : 'item.aimed', { item: itemLabel(it.k) });
    if (game.pending && it) return t('item.pickCell', { item: itemLabel(it.k) });
    if (it) return it.at == null ? t('item.where', { item: itemLabel(it.k) }) : t('item.ready', { item: itemLabel(it.k) });
    return t('item.idle');
  }
  function setItemDesc(k) {
    var el = $('items') && $('items').querySelector('.items-desc');
    if (el) el.textContent = k ? t('item.tip.' + ITEM_KEY[k]) : itemDescDefault();
  }
  function bedText(pl) {
    if (!pl.bed) return '💔';
    var s = '🛏️';
    for (var k = 0; k < Engine.SKY.BED_HP; k++) s += k < pl.bedHp ? '❤️' : '🖤';
    if (pl.shield > 0) s += '🛡️' + pl.shield;
    return s;
  }
  // 床旁边那颗 ⚠️：别人点着几颗 TNT（离床近的变红）；点它一处一处看
  function threatPill(p) {
    var list = skyThreats(p);
    if (!list.length) return '';
    var near = list.filter(function (x) { return x.d <= THREAT_NEAR; }).length;
    return '<button type="button" class="res-pill threat' + (near ? ' near' : '') + '" data-jump="threat" title="' +
      escapeHtml(t('sky.threatTitle', { n: list.length, m: near })) + '">⚠️' + list.length + '</button>';
  }
  // 💠 能量核心在谁手里：自己的是金色 ✓，别人的带他的颜色，没人是灰的；悬停看双方在核心区里各几格
  function corePill(st, p) {
    if (!st.sky.core || !st.sky.core.length) return '';
    var o = Engine.skyCoreOwner(st), cnt = Engine.skyCoreCount(st), top = 0, pay = Engine.SKY.CORE_PAY;
    cnt.forEach(function (k, q) { if (q !== p && k > top) top = k; });
    var title = t('sky.coreTitle', { owner: o >= 0 ? nameOf(st.players[o]) : t('sky.coreNone'), mine: cnt[p] || 0, top: top, c: pay.c, d: pay.d, e: pay.e });
    return '<span class="res-pill core' + (o === p ? ' mine' : o >= 0 ? ' theirs' : ' none') + '"' + (o >= 0 && o !== p ? ' style="--pc:' + colorVar(st.players[o]) + '"' : '') +
      ' title="' + escapeHtml(title) + '">💠' + (o === p ? '✓' : (cnt[p] || 0) + ':' + top) + '</span>';
  }
  // 🏷️ 限时特价的小药丸：哪件、还剩几回合
  function salePill(st) {
    var sl = Engine.skySaleOn(st);
    if (!sl) return '';
    var left = sl.from + Engine.SKY.SALE_LEN - st.sky.round;
    return '<span class="res-pill sale" title="' + escapeHtml(t('sky.saleTitle', { item: itemLabel(sl.k), s: costText(Engine.skyCost(st, sl.k)), n: left })) + '">🏷️' + ITEM_ICON[sl.k] + '<small>' + left + '</small></span>';
  }
  function renderShop(owner, active) {
    var box = $('items'), st = game.state;
    box.hidden = !st.sky;
    if (box.hidden) return;
    var inc = Engine.skyIncome(st, owner.index);
    var pill = function (cls, title, icon, n, plus) {
      return '<span class="res-pill ' + cls + '" title="' + escapeHtml(t(title)) + '">' + icon + n + '<small>+' + plus + '</small></span>';
    };
    var top = '<div class="items-top"><span class="mini-slot" title="' + escapeHtml(t('sky.minimap')) + '"></span><div class="items-info">' +
      '<div class="items-bar"><button type="button" class="items-hp" data-jump="bed" title="' + escapeHtml(t(owner.bed ? 'item.bedTitle' : 'item.noBedTitle') + ' · ' + t('sky.jumpBed')) + '">' + bedText(owner) + '</button>' + threatPill(owner.index) +
      (Engine.skyShowdown(st) ? '<span class="res-pill showdown" title="' + escapeHtml(t('sky.showdownTitle', { pay: Engine.SKY.SHOWDOWN_PAY, fly: Engine.SKY.FLY + Engine.SKY.SHOWDOWN_FLY })) + '">⚡' + escapeHtml(t('sky.round', { n: st.sky.round, m: st.sky.rounds })) + '</span>' :
        '<span class="res-pill">' + escapeHtml(t('sky.round', { n: st.sky.round, m: st.sky.rounds })) + '</span>') + corePill(st, owner.index) + salePill(st) + '</div>' +
      '<div class="items-res">' + pill('gold', 'item.coinsTitle', '🪙', owner.coins || 0, inc.c) + pill('dia', 'item.diaTitle', '💎', owner.dia || 0, inc.d) +
      pill('em', 'item.emTitle', '💚', owner.em || 0, inc.e) + '</div></div></div>';
    var sl = Engine.skySaleOn(st), saleLeft = sl ? sl.from + Engine.SKY.SALE_LEN - st.sky.round : 0;
    var btns = SHOP.map(function (k) {
      var on = !!game.item && game.item.k === k, cost = Engine.skyCost(st, k), onSale = !!sl && sl.k === k, poor = !Engine.canPay(owner, cost) || (isLaunch(k) && !owner.bed);
      var full = k === Engine.ITEM.TURRET && Engine.turretsOf(st, owner.index) >= Engine.SKY.TURRET_MAX;
      var noTur = Engine.skyTntKind(k) && !Engine.turretsOf(st, owner.index);
      var shielded = k === Engine.ITEM.SHIELD && (owner.shield > 0 || !owner.bed);
      var noUp = k === Engine.ITEM.UPGRADE && !upgradable(st, owner.index);
      if (full || noTur || shielded || noUp) poor = true;
      return '<button type="button" class="item-btn' + (on ? ' on' : '') + (poor ? ' poor' : '') + (onSale ? ' sale' : '') + '" data-k="' + k + '"' +
        (active && (!poor || on) ? '' : ' disabled') +
        ' title="' + escapeHtml(t('item.tip.' + ITEM_KEY[k]) + (onSale ? t('list.sep') + t('sky.saleTip', { s: costText(Engine.ITEM_COST[k]), n: saleLeft }) : '') + (full ? t('list.sep') + t('reason.turretMax') : noTur ? t('list.sep') + t('reason.noTurret') : shielded && owner.bed ? t('list.sep') + t('reason.shieldMax') : noUp ? t('list.sep') + t('reason.noUpgrade') : '')) + '" aria-pressed="' + on + '">' +
        '<kbd aria-hidden="true">' + (SHOP.indexOf(k) + 1) + '</kbd><i aria-hidden="true">' + ITEM_ICON[k] + '</i><span>' + escapeHtml(itemName(k)) + '</span><b>' + (onSale ? '<s>' + costText(Engine.ITEM_COST[k]) + '</s>' : '') + costText(cost) + '</b></button>';
    }).join('');
    var html = top + '<div class="items-grp">' + btns + '</div><div class="items-desc">' + escapeHtml(itemDescDefault()) + '</div>';
    html += missionRow(st);
    if (box.dataset.html !== html) { box.innerHTML = html; box.dataset.html = html; }
    var slot = box.querySelector('.mini-slot');
    if (slot && miniCanvas().parentNode !== slot) {
      slot.appendChild(mini.canvas);
      mini.key = '';
    }
    drawMinimap();
  }

  /* ---------- 空岛床战：大地图的视口（只看一块；光标移到边上、拖动、滚轮、方向键、小地图都能换地方） ---------- */

  var EDGE_DWELL = 140;     // 光标在边上停多久开始滚（毫秒）
  var EDGE_SPEED = 16;      // 每秒最多滚几格
  function skyCam() { return game.view && game.state && game.state.sky && game.state.topo.dims !== 3 ? game.view.camera : null; }
  // 换了一局：空岛床战建一个视口，先对准自己（联机的座位 / 轮到的真人 / 第一个真人）的床；别的玩法去掉视口
  function camReset() {
    var v = game.view, st = game.state;
    if (!v) return;
    game.camTo = null;
    game.edge = null;
    game.skyRound = null;
    bannerClear();
    game.missionSeen = null;
    game.pan = null;
    game.threatAt = null;
    if (!st || !st.sky) { v.camera = null; return; }
    v.camera = { x: 0, y: 0, n: camCells(v.css || 600, st.topo.cols), css: v.css };
    var own = ownPlayers(), p = own.length ? own[0] : st.current;
    game.camFor = st.current;
    game.camMem = {};
    clearTimeout(game.turnCamTimer);
    turnCardClear();
    camCenterOn(camFocusCells(p), false);
    missionCheck(true);
  }
  // 看一家时对准哪里：床还在就是床，没了就是他的方块
  function camFocusCells(p) {
    var st = game.state, pl = st.players[p], out = [];
    if (pl.bed) return pl.bedCells;
    for (var i = 0; i < st.board.length; i++) if (st.board[i] === p) out.push(i);
    return out.length ? out : pl.bedCells;
  }
  // 威胁：别人点着的 TNT，离这家的床（床没了就按他的方块）由近到远
  function skyThreats(p) {
    var st = game.state, sky = st.sky, cols = st.topo.cols, base = camFocusCells(p), out = [];
    if (!sky) return out;
    for (var i = 0; i < st.topo.n; i++) {
      if (!(sky.fuse[i] > 0) || sky.owner[i] === p) continue;
      var x = i % cols, y = (i - x) / cols, d = Infinity;
      base.forEach(function (b) { var bx = b % cols; d = Math.min(d, Math.max(Math.abs(bx - x), Math.abs((b - bx) / cols - y))); });
      out.push({ cell: i, d: d });
    }
    return out.sort(function (a, b) { return a.d - b.d || a.cell - b.cell; });
  }
  var THREAT_NEAR = 6;
  // 棋盘边上指向看不到的地方：离床近的 TNT（红）、别的 TNT（主人的颜色）、自己的床
  function skyEdgeMarks() {
    var st = game.state, me = skyMe(), out = [];
    if (!skyCam() || st.over) return out;
    skyThreats(me).forEach(function (t) {
      var near = t.d <= THREAT_NEAR;
      out.push({ cells: [t.cell], icon: '🧨', near: near, color: near ? palette.danger : palette.colors[st.players[st.sky.owner[t.cell]].color] || palette.ink });
    });
    var pl = st.players[me];
    if (pl.bed) out.push({ cells: pl.bedCells, icon: '🛏️', color: palette.colors[pl.color] || palette.ink });
    if (st.sky.crate >= 0) out.push({ cells: [st.sky.crate], icon: '📦', color: '#d69614' });
    return out;
  }   // 离床这么近（格）的 TNT 算紧急
  function skyMe() {
    var own = ownPlayers();
    return own.length ? own[0] : game.state.current;
  }
  // 看自己的床（B 键 / 点床的血量）
  function camToBed() {
    if (!skyCam()) return;
    camCenterOn(camFocusCells(skyMe()), true);
  }
  // 一处一处看别人点着的 TNT，最近的先看（T 键 / 点 ⚠️）
  function camToThreat() {
    if (!skyCam()) return;
    var list = skyThreats(skyMe());
    if (!list.length) { toast(t('sky.noThreat')); return; }
    var n = game.threatAt = ((game.threatAt == null ? -1 : game.threatAt) + 1) % list.length;
    camCenterOn([list[n].cell], true);
    toast(t('sky.threatAt', { i: n + 1, n: list.length, d: list[n].d }));
  }
  // 🎥 换人时的镜头转场：轮到别人（电脑、联机对手、同屏的另一位）就先停一下让刚才的爆炸看清，
  //   再滑到他那边（床，床没了就是他的方块），中间弹一张「谁的回合」卡；轮回自己时回到自己上回离开时看的地方
  var FOLLOW_HOLD = { quiet: 300, fx: 950, slide: 450 };
  var FOLLOW_SPEED = { fast: 0.45, normal: 1, slow: 1.3 };
  function skyTurnCam(first) {
    var st = game.state, cam = skyCam();
    if (!st.sky || !cam || st.over) return;
    var p = st.current, prev = game.camFor;
    game.camMem = game.camMem || {};
    if (prev === p) return;
    if (prev >= 0 && st.players[prev] && isMine(st.players[prev])) {
      var at = game.camTo || cam;
      game.camMem[prev] = { x: at.x, y: at.y };
    }
    game.camFor = p;
    if (first || isReplay()) return;
    var mine = isMine(st.players[p]);
    // 只有一个真人时，轮回自己不用弹卡（提示栏已经写了）；同屏多人才弹
    var card = !mine || humanCount() > 1;
    if (!mine && !prefs.skyFollow) return;
    clearTimeout(game.turnCamTimer);
    var k = FOLLOW_SPEED[prefs.speed] || 1;                                   // 电脑速度快，转场也快
    var hold = (game.fxCamAt && performance.now() - game.fxCamAt < 1300 ? FOLLOW_HOLD.fx : FOLLOW_HOLD.quiet) * k;
    if (!mine && isLocalAITurn()) game.turnCamDelay = hold + FOLLOW_HOLD.slide * k;   // 电脑等镜头到了再下
    game.turnCamTimer = setTimeout(function () {
      if (game.state !== st || st.current !== p || st.over || !skyCam()) return;
      if (card) turnCard(p);
      if (game.pan || game.edge || mini.drag) return;                          // 正在自己拖着看：不抢镜头
      var mem = mine && game.camMem[p];
      if (mem) camGo(mem, true); else camCenterOn(camFocusCells(p), true);
    }, mine ? FOLLOW_HOLD.quiet : hold);
  }
  // 「谁的回合」卡：棋盘上方中间滑进来，一秒多后淡出
  var turnCardTimer = 0;
  function turnCard(p) {
    var st = game.state, pl = st.players[p], el = $('sky-turn');
    if (!el) {
      el = document.createElement('div');
      el.id = 'sky-turn';
      el.className = 'sky-turn';
      el.setAttribute('aria-hidden', 'true');
      $('board-wrap').appendChild(el);
    }
    el.textContent = '';
    el.style.setProperty('--pc', colorVar(pl));
    var dot = document.createElement('i'), tx = document.createElement('span');
    tx.textContent = isMine(pl) && humanCount() === 1 ? t('sky.turnYou') : t('sky.turnOf', { name: nameOf(pl) });
    el.appendChild(dot);
    el.appendChild(tx);
    if (st.teams) {
      var tm = document.createElement('b');
      tm.className = 'team t' + st.teams[p];
      tm.textContent = t('sky.teamTag', { t: 'AB'[st.teams[p]] });
      el.appendChild(tm);
    }
    el.hidden = false;
    el.classList.remove('show');
    void el.offsetWidth;
    el.classList.add('show');
    clearTimeout(turnCardTimer);
    turnCardTimer = setTimeout(function () {
      el.classList.remove('show');
      turnCardTimer = setTimeout(function () { el.hidden = true; }, 350);
    }, 1400);
  }
  function turnCardClear() {
    clearTimeout(turnCardTimer);
    var el = $('sky-turn');
    if (el) { el.classList.remove('show'); el.hidden = true; }
  }
  function toggleFollow() {
    prefs.skyFollow = !prefs.skyFollow;
    savePrefs();
    toast(t(prefs.skyFollow ? 'sky.followOn' : 'sky.followOff'));
  }
  function camCenterOn(cells, smooth) {
    var cam = skyCam(), st = game.state;
    if (!cam || !cells.length) return;
    var cols = st.topo.cols, x = 0, y = 0;
    cells.forEach(function (i) { x += (i % cols + 0.5) / cells.length; y += (Math.floor(i / cols) + 0.5) / cells.length; });
    camGo({ x: x - cam.n / 2, y: y - cam.n / 2 }, smooth);
  }
  // 移到 to（smooth：慢慢滑过去）
  function camGo(to, smooth) {
    var cam = skyCam();
    if (!cam) return;
    to = { x: to.x, y: to.y, n: cam.n };
    camClamp(to, game.state.topo.cols);
    if (smooth && !REDUCED_MOTION) {
      game.camTo = to;
      camLoop();
    } else {
      cam.x = to.x;
      cam.y = to.y;
      game.camTo = null;
      camPointer();
    }
  }
  // 让这些格子留在视口里（离边至少 margin 格）
  function camEnsure(cells, margin) {
    var cam = skyCam(), st = game.state;
    if (!cam || !cells || !cells.length) return;
    var cols = st.topo.cols, m = Math.min(margin, (cam.n - 1) / 2), x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    cells.forEach(function (i) {
      var x = i % cols, y = Math.floor(i / cols);
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    });
    var base = game.camTo || cam, nx = base.x, ny = base.y;
    if (x0 - m < nx) nx = x0 - m; else if (x1 + 1 + m > nx + cam.n) nx = x1 + 1 + m - cam.n;
    if (y0 - m < ny) ny = y0 - m; else if (y1 + 1 + m > ny + cam.n) ny = y1 + 1 + m - cam.n;
    if (nx !== base.x || ny !== base.y) camGo({ x: nx, y: ny }, true);
  }
  function camMoveBy(dx, dy) {
    var cam = skyCam();
    if (!cam) return false;
    var ox = cam.x, oy = cam.y;
    cam.x += dx;
    cam.y += dy;
    camClamp(cam, game.state.topo.cols);
    game.camTo = null;
    if (cam.x === ox && cam.y === oy) return false;
    camPointer();
    return true;
  }
  // 视口动了：光标下面换了一格，跟着更新悬停的格子和试放棋子的位置
  function camPointer() {
    var e = game.lastPtr;
    if (!e || !game.view || !game.state) return;
    var cell = game.view.cellAt(e.x, e.y, game.state);
    if (!cell) return;
    game.hover = cell;
    if (canAct() && game.sel.piece >= 0 && !game.pending && !game.hintLockCell) {
      game.ghost = copyCell(cell);
      clampGhost();
    }
  }
  // 光标在棋盘边上：往那边滚（越靠边越快）；touch 只在拖着棋子时滚
  function edgeUpdate(e, canvas) {
    var cam = skyCam();
    if (!cam || game.pan || (e.pointerType !== 'mouse' && !game.touch)) { game.edge = null; return; }
    var r = canvas.getBoundingClientRect(), band = Math.max(18, r.width * 0.06);
    var px = e.clientX - r.left, py = e.clientY - r.top;
    var axis = function (v, size) {
      if (v < band) return -Math.max(0.25, 1 - Math.max(0, v) / band);
      if (v > size - band) return Math.max(0.25, Math.min(1, (v - size + band) / band));
      return 0;
    };
    var dx = axis(px, r.width), dy = axis(py, r.height);
    if (!dx && !dy) { game.edge = null; return; }
    if (!game.edge) game.edge = { t0: performance.now() };
    game.edge.dx = dx;
    game.edge.dy = dy;
    camLoop();
  }
  var camRaf = 0, camLast = 0;
  function camLoop() {
    if (camRaf) return;
    camLast = 0;
    camRaf = requestAnimationFrame(camTick);
  }
  function camTick(now) {
    camRaf = 0;
    var cam = skyCam();
    if (!cam || $('game').hidden) { game.edge = null; game.camTo = null; return; }
    var dt = camLast ? Math.min(0.05, (now - camLast) / 1000) : 1 / 60, more = false, moved = false;
    camLast = now;
    var ed = game.edge;
    if (ed) {
      more = true;
      if (now - ed.t0 >= EDGE_DWELL) moved = camMoveBy(ed.dx * EDGE_SPEED * dt, ed.dy * EDGE_SPEED * dt);
    }
    if (game.camTo) {
      var to = game.camTo;
      cam.x += (to.x - cam.x) * 0.2;
      cam.y += (to.y - cam.y) * 0.2;
      if (Math.abs(to.x - cam.x) < 0.02 && Math.abs(to.y - cam.y) < 0.02) { cam.x = to.x; cam.y = to.y; game.camTo = null; } else more = true;
      camPointer();
      moved = true;
    }
    if (moved) drawBoard();
    if (more) camRaf = requestAnimationFrame(camTick);
  }

  // 小地图：整张地图（陆地、资源、各家的方块、床、TNT），白框是现在看到的那一块；点 / 拖动换地方
  var mini = { canvas: null, key: '', st: null, drag: false };
  function miniCanvas() {
    if (mini.canvas) return mini.canvas;
    var c = mini.canvas = document.createElement('canvas');
    c.className = 'minimap';
    var jump = function (e) {
      var cam = skyCam(), st = game.state;
      if (!cam) return;
      var r = c.getBoundingClientRect(), size = st.topo.cols;
      camGo({ x: (e.clientX - r.left) / r.width * size - cam.n / 2, y: (e.clientY - r.top) / r.height * size - cam.n / 2 }, false);
      drawBoard();
    };
    c.addEventListener('pointerdown', function (e) {
      e.preventDefault();
      mini.drag = true;
      try { c.setPointerCapture(e.pointerId); } catch (err) { /* 忽略 */ }
      jump(e);
    });
    c.addEventListener('pointermove', function (e) { if (mini.drag) jump(e); });
    c.addEventListener('pointerup', function () { mini.drag = false; });
    c.addEventListener('pointercancel', function () { mini.drag = false; });
    return c;
  }
  function drawMinimap() {
    var c = mini.canvas, st = game.state, cam = skyCam();
    if (!c || !c.isConnected || !cam) return;
    var css = c.clientWidth || 88, dpr = Math.min(3, window.devicePixelRatio || 1), W = Math.max(48, Math.round(css * dpr));
    var key = [st.actions.length, st.over, cam.x.toFixed(2), cam.y.toFixed(2), cam.n, W, themeVersion].join('|');
    if (mini.key === key && mini.st === st) return;
    mini.key = key;
    mini.st = st;
    if (c.width !== W) c.width = c.height = W;
    var g = c.getContext('2d'), size = st.topo.cols, s = W / size, sky = st.sky, LAND = Engine.LAND, i, x, y;
    var colorOf = function (p) { return palette.colors[st.players[p].color] || palette.ink; };
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, W, W);
    g.fillStyle = 'rgba(115,176,230,0.25)';
    g.fillRect(0, 0, W, W);
    for (i = 0; i < st.topo.n; i++) {
      var v = st.board[i], col = null;
      if (v >= 0) col = colorOf(v);
      else if (sky.land[i] === LAND.DIA || sky.land[i] === LAND.EM) col = SKY_TILE[sky.land[i]][0];
      else if (sky.land[i]) col = '#9fcd80';
      if (!col) continue;
      x = i % size; y = (i - x) / size;
      g.fillStyle = col;
      g.fillRect(x * s, y * s, Math.ceil(s), Math.ceil(s));
    }
    st.players.forEach(function (pl, p) {
      if (!pl.bed) return;
      pl.bedCells.forEach(function (b) {
        var bx = b % size, by = (b - bx) / size;
        g.fillStyle = '#fff';
        g.fillRect(bx * s - s * 0.3, by * s - s * 0.3, s * 1.6, s * 1.6);
        g.fillStyle = colorOf(p);
        g.fillRect(bx * s, by * s, s, s);
      });
    });
    g.fillStyle = '#e0452b';
    for (i = 0; i < st.topo.n; i++) {
      if (!(sky.fuse[i] > 0)) continue;
      x = i % size; y = (i - x) / size;
      g.beginPath(); g.arc((x + 0.5) * s, (y + 0.5) * s, Math.max(1.5, s * 0.9), 0, Math.PI * 2); g.fill();
    }
    // ☄️ 标好的陨石落点：3×3 的红框
    (sky.meteors || []).forEach(function (m) {
      x = m % size; y = (m - x) / size;
      g.strokeStyle = '#ff3b30';
      g.lineWidth = Math.max(1.2, dpr);
      g.strokeRect((x - 1) * s, (y - 1) * s, s * 3, s * 3);
    });
    // 💠 能量核心：主人颜色（没人是紫色）的方框
    if (sky.core && sky.core.length) {
      var c0 = sky.core[0], c1 = sky.core[sky.core.length - 1], x0 = c0 % size, y0 = (c0 - x0) / size, x1 = c1 % size, y1 = (c1 - x1) / size;
      var co = Engine.skyCoreOwner(st);
      g.strokeStyle = co >= 0 ? palette.colors[st.players[co].color] || '#8f7bff' : '#8f7bff';
      g.lineWidth = Math.max(1.5, dpr * 1.2);
      g.strokeRect(x0 * s, y0 * s, (x1 - x0 + 1) * s, (y1 - y0 + 1) * s);
    }
    if (sky.crate >= 0) {
      x = sky.crate % size; y = (sky.crate - x) / size;
      g.fillStyle = '#ffce40';
      g.strokeStyle = '#8a5a00';
      g.lineWidth = Math.max(1, dpr);
      g.fillRect((x - 0.6) * s, (y - 0.6) * s, s * 2.2, s * 2.2);
      g.strokeRect((x - 0.6) * s, (y - 0.6) * s, s * 2.2, s * 2.2);
    }
    g.lineWidth = Math.max(1.5, dpr * 1.5);
    g.strokeStyle = 'rgba(20,24,36,0.85)';
    g.strokeRect(cam.x * s, cam.y * s, cam.n * s, cam.n * s);
    g.lineWidth = Math.max(1, dpr);
    g.strokeStyle = '#fff';
    g.strokeRect(cam.x * s, cam.y * s, cam.n * s, cam.n * s);
  }

  function giveHint() {
    if (!canAct()) return;
    var move = AI.chooseMove(game.state, 'hard');
    if (!move) return;
    var piece = game.state.set.pieces[move.piece];
    var o = piece.orients[move.orient];
    if (game.state.set.dims === 3) {
      game.sel = { piece: move.piece, rot: 0, flip: 0, orient: move.orient };
      game.ghost = { x: move.x + o.pivot[0], z: move.z + o.pivot[2] };
    } else {
      game.sel = { piece: move.piece, rot: o.rot, flip: o.flip };
      game.ghost = { x: move.x + o.pivot[0], y: move.y + o.pivot[1] };
    }
    game.hint = move;
    if (skyCam()) camEnsure(Engine.placementIndices(game.state, move.piece, move.orient, move.x, move.y), 2);
    var extra = '';
    if (game.state.sky) {
      game.pending = null;
      var prevItem = game.item;
      game.item = move.item ? Engine.cleanItem(move.item) : null;
      // 提示没带东西时，留着自己已经选好的东西（选好的位置在新棋子下还合规则才留）
      if (!move.item && prevItem && (prevItem.at == null ||
          Engine.skyItemCheck(game.state, game.state.current, prevItem, Engine.placementIndices(game.state, move.piece, move.orient, move.x, move.y)) === null)) game.item = prevItem;
      if (game.item && !isLaunch(game.item.k) && game.state.board[game.item.at] !== game.state.current) game.item.hint = true;
      if (move.item) extra = t('list.sep') + t('item.ready', { item: itemLabel(move.item.k) });
    }
    game.ghostByTap = false;
    game.hintLockCell = game.hover ? copyCell(game.hover) : null;
    toast(t('toast.hint', { piece: pieceName(piece) }) + extra);
    renderDock();
    animate();
  }

  // 立体视角：yaw 每步 45°，pitch 每步约 11°
  function turnCamera(dYaw, dPitch) {
    if (!game.view) return;
    var cam = game.view.cam || (game.view.cam = { yaw: View3D.DEFAULT_CAM.yaw, pitch: View3D.DEFAULT_CAM.pitch });
    var t = game.view.camTarget || { yaw: cam.yaw, pitch: cam.pitch };
    t = { yaw: t.yaw + dYaw * Math.PI / 4, pitch: View3D.clampPitch(t.pitch + dPitch * 0.2) };
    if (REDUCED_MOTION) {
      cam.yaw = t.yaw;
      cam.pitch = t.pitch;
      renderSelection();
      drawBoard();
      return;
    }
    game.view.camTarget = t;
    animate();
  }

  function undo() {
    if (game.mode !== 'local') return;
    var st = game.state;
    var i = st.actions.length - 1;
    while (i >= 0 && st.players[st.actions[i].player].type !== 'human') i--;
    if (i < 0) return;
    cancelAI();
    clearTimeout(game.endTimer);
    closeDialog('end-dialog');
    game.state = replayWithNotes(game.config, st.actions.slice(0, i));
    game.eventCursor = game.state.events.length;
    feedClear();
    missionCheck(true);
    game.anim = null;
    saveGame();
    onTurnStart(true);
    renderGame();
    toast(t('toast.undone', { name: nameOf(cur()) }));
  }

  function resign() {
    if (!canAct()) return;
    var pl = cur();
    confirmBox(t('resign.title'), t('resign.text', { name: nameOf(pl), n: pl.remaining.filter(Boolean).length }), t('resign.yes')).then(function (ok) {
      if (!ok || !canAct() || cur() !== pl) return;
      resetSelection();
      if (isOnlineGame()) {
        onlineSubmit({ type: 'resign' });
        return;
      }
      Engine.applyAction(game.state, { type: 'resign' });
      afterAction();
    });
  }

  /* ---------- 渲染 ---------- */

  var rafId = 0;
  function animate() {
    if (rafId) return;
    rafId = requestAnimationFrame(function (now) {
      rafId = 0;
      var more = false;
      // 三维牌桌有自己的绘制循环：这里只把最新的局面交给它
      if (tableActive() && !$('game').hidden) table.update();
      if (game.view && !$('game').hidden && game.state && !tableActive()) {
        if (game.anim && now - game.anim.t0 >= animTotal(game.state)) game.anim = null;
        var ct = game.view.camTarget;
        if (ct) {
          var cam = game.view.cam;
          cam.yaw += (ct.yaw - cam.yaw) * 0.25;
          cam.pitch += (ct.pitch - cam.pitch) * 0.25;
          if (Math.abs(ct.yaw - cam.yaw) < 0.003 && Math.abs(ct.pitch - cam.pitch) < 0.003) {
            cam.yaw = ct.yaw;
            cam.pitch = ct.pitch;
            game.view.camTarget = null;
            renderSelection();
          } else more = true;
        }
        game.view.draw(now);
        drawMinimap();
        syncPreview();
        if (game.anim || (game.hint && !REDUCED_MOTION && canAct())) more = true;
        if (game.anchorsT0 && now - game.anchorsT0 < ANCHOR_MS) more = true;
      }
      if (demo.view && !$('setup').hidden) {
        if (demo.anim && now - demo.anim.t0 >= animMs(demo.state)) demo.anim = null;
        // 立体演示局缓慢环绕
        if (demo.state && demo.state.topo.dims === 3 && !REDUCED_MOTION && !document.hidden) {
          demo.view.cam = demo.view.cam || { yaw: View3D.DEFAULT_CAM.yaw, pitch: View3D.DEFAULT_CAM.pitch };
          demo.view.cam.yaw += 0.004;
          more = true;
        }
        demo.view.draw(now);
        if (demo.anim) more = true;
      }
      if (more) animate();
    });
  }

  function drawBoard() {
    if (tableActive()) table.update();
    else if (game.hint && !REDUCED_MOTION) animate();
    else if (game.view) game.view.draw();
    drawMinimap();
    updatePlaceButton();
    updateWordHint();
    syncPreview();
  }

  function updateWordHint() {
    var el = $('word-hint');
    var tip = modePreview(), text = tip || modeStatus();
    if (el) { el.textContent = text; el.hidden = !text; }
    text = tip;   // 立体牌桌的提示条只在试放时换成预览，平时留给操作说明
    if (tableActive()) {
      if (text) { $('th-tip').textContent = text; $('th-tip').classList.add('word-tip'); }
      else if ($('th-tip').classList.contains('word-tip')) { $('th-tip').classList.remove('word-tip'); renderTableHud(); }
    }
  }

  // 联机：把自己正在尝试的位置实时告诉其他人（最多约每 90ms 一次，内容不变不发）
  function syncPreview() {
    if (!isOnlineGame() || !online.net.preview) return;
    var pv = null;
    if (canAct()) {
      var m = ghostMove();
      if (m) {
        pv = { at: game.state.actions.length, piece: m.piece, orient: m.orient, x: m.x, y: m.y };
        if (m.z !== undefined) pv.z = m.z;
      }
    }
    var key = JSON.stringify(pv);
    online.pvWant = pv;
    online.pvKey = key;
    if (key === online.pvSent || online.pvTimer) return;
    online.pvTimer = setTimeout(flushPreview, Math.max(0, 90 - (Date.now() - (online.pvAt || 0))));
  }

  function flushPreview() {
    if (!online) return;
    online.pvTimer = 0;
    if (online.pvKey === online.pvSent) return;
    online.pvSent = online.pvKey;
    online.pvAt = Date.now();
    online.net.preview(online.pvWant);
  }

  // 告诉游戏平台对局是否正在进行（开局、继续时开始；结束、回到菜单、暂停、回放时停止；新手引导算在对局里）
  function syncGameplay() {
    Platform.gameplay(!$('game').hidden && game.mode !== 'replay' && !!game.state && !game.state.over && !game.paused);
  }

  function renderGame() {
    syncGameplay();
    if (!game.state || $('game').hidden) return;
    renderTurn();
    renderPlayers();
    renderDock();
    drawBoard();
    renderTableUi();
  }

  function peersKnown() { return !!(online && online.peers); }
  function isPeerOnline(id) { return !peersKnown() || online.peers.indexOf(id) >= 0; }

  function renderTurn() {
    var st = game.state;
    var root = $('game');
    var text, color;
    var onlineMode = isOnlineGame();
    var replaying = isReplay();
    if (replaying) {
      var last = replay.step ? replay.rec.actions[replay.step - 1] : null;
      if (st.over) {
        text = t('turn.overWinner', { winner: winnersText(st) });
        color = 'var(--ink)';
      } else if (!last) {
        text = t('turn.replayStart');
        color = 'var(--ink)';
      } else {
        var lp = st.players[last.player];
        color = colorVar(lp);
        text = last.type === 'place' ? t('turn.placed', { name: nameOf(lp), piece: pieceName(st.set.pieces[last.piece]) }) : t('turn.stopped', { name: nameOf(lp) });
      }
    } else if (st.over) {
      text = t('turn.over');
      color = 'var(--ink)';
    } else {
      var pl = cur();
      color = colorVar(pl);
      var who = { name: nameOf(pl), color: colorName(pl.color) };
      if (canAct()) text = t(!onlineMode && humanCount() > 1 ? 'turn.named' : 'turn.yours', who);
      else if (pl.type === 'human') {
        text = t('turn.waiting', who) +
          (onlineMode && !isPeerOnline(pl.owner) ? t('turn.offline') : remotePreview() ? t('turn.trying') : '');
      }
      else if (game.paused) text = t('turn.paused', who);
      else if (pl.level === 'llm') {
        var secs = Math.floor((Date.now() - (game.turnStart || Date.now())) / 1000);
        text = t('turn.asking', who) + (secs >= 2 ? t('turn.seconds', { n: secs }) : '');
      } else text = t('turn.thinking', who);
    }
    root.style.setProperty('--turn', color);
    $('turn-text').textContent = text;
    if (tableActive()) {
      $('tu-turn-text').textContent = text;
      $('tu-turn').style.setProperty('--c', color);
    }
    var placed = st.actions.filter(function (a) { return a.type === 'place'; }).length;
    $('turn-move').textContent = replaying ? t('move.step', { k: replay.step, n: replay.n })
      : st.over ? t('move.total', { n: placed }) : t('move.nth', { n: placed + 1 });

    var hasHuman = myPlayers().length > 0;
    var canUndo = !onlineMode && st.actions.some(function (a) { return st.players[a.player].type === 'human'; });
    $('undo-btn').disabled = !canUndo;
    $('undo-btn').hidden = onlineMode || !hasHuman;
    $('hint-btn').hidden = !hasHuman;
    $('hint-btn').disabled = !canAct();
    $('pause-btn').hidden = onlineMode || humanCount() > 0 || st.over || replaying;
    $('pause-btn').textContent = t(game.paused ? 'game.resume' : 'game.pause');
    $('result-btn').hidden = !st.over || replaying;
    $('sound-btn').setAttribute('aria-pressed', prefs.sound ? 'true' : 'false');
    $('menu-btn').textContent = t(replaying ? 'game.exitReplay' : onlineMode ? 'game.leave' : 'game.menu');
    $('menu-btn').title = t(replaying ? 'game.exitReplayTitle' : onlineMode ? 'game.leaveTitle' : 'game.menuTitle');
    var chip = $('room-chip');
    chip.hidden = !onlineMode;
    if (onlineMode) {
      var n = online.peers ? online.peers.length : null;
      chip.textContent = t('room.chip', { code: online.code }) + (online.connected ? (n ? t('room.online', { n: n }) : '') : t('room.reconnecting'));
      chip.classList.toggle('off', !online.connected);
    }
  }

  function trayOrder(set) {
    return set.pieces.map(function (p) { return p.index; })
      .sort(function (a, b) { return set.pieces[b].size - set.pieces[a].size || a - b; });
  }

  // 棋子小图标（颜色来自外层的 --c，所以与玩家无关，可以缓存）
  var miniCache = {};
  function pieceIcon(set, pi) {
    var key = set.kind + ':' + pi;
    if (!miniCache[key]) {
      var piece = set.pieces[pi];
      miniCache[key] = set.dims === 3 ? View3D.pieceSVG(piece.orients[piece.display], null, null, set.kind) : pieceSVG(piece.orients[piece.display], set.maxBox);
    }
    return miniCache[key];
  }

  function renderPlayers() {
    var st = game.state;
    renderSkyStats(st);
    var onlineMode = isOnlineGame();
    var amHost = onlineMode && online.room && online.room.host === myId();
    var total = st.set.total;
    var order = trayOrder(st.set);
    var viewing = dockOwner() !== trayOwner() ? dockOwner() : null;
    var replaying = isReplay();
    var prevLeft = game.leftShown || [];
    game.leftShown = [];
    var lastMover = replaying && replay.rec && replay.step ? replay.rec.actions[replay.step - 1].player : -1;
    $('players').innerHTML = st.players.map(function (pl, p) {
      var current = replaying ? p === lastMover : !st.over && p === st.current;
      var stateText = '';
      if (pl.resigned) stateText = th('card.stopped');
      else if (st.sky && pl.out) stateText = th('card.out');
      else if (pl.done) stateText = st.over ? '' : th('card.blocked');
      else if (current && !replaying) stateText = pl.type === 'human' ? th(isMine(pl) ? 'card.placing' : 'card.waiting') : (game.paused ? th('card.paused') : '<span class="thinking">' + th('card.thinking') + '</span>');
      var dot = '';
      if (onlineMode && pl.type === 'human' && peersKnown()) {
        var on = isPeerOnline(pl.owner);
        dot = '<span class="pcard-online' + (on ? '' : ' off') + '" title="' + th(on ? 'card.online' : 'card.offline') + '"></span>';
        if (!on && amHost && !pl.done && !st.over) {
          stateText += '<button type="button" class="btn" data-takeover="' + p + '">' + th('card.takeover') + '</button>';
        }
      }
      var placed = total - pl.remainingSquares;
      var kind = pl.type === 'human' ? t(onlineMode && pl.owner === myId() ? 'card.you' : 'card.player') : t('card.ai', { level: levelLabel(pl.level) }) + (pl.level === 'llm' && pl.model ? ' · ' + profileLabel(pl.model) : '');
      var pieces = order.map(function (pi) {
        return '<i' + (pl.remaining[pi] ? '' : ' class="used"') + '>' + pieceIcon(st.set, pi) + '</i>';
      }).join('');
      var left = pl.remaining.filter(Boolean).length;
      var bump = prevLeft[p] !== undefined && left < prevLeft[p] && !REDUCED_MOTION;
      game.leftShown[p] = left;
      var note = lastNote(st, p);
      // 机关阵：棋盘上占了多少格、手里点着的炸弹
      if (st.pieceAt) {
        var tagsI = [th('card.territory', { n: Engine.territory(st, p) })], mine = 0;
        for (var bi = 0; bi < st.wordKind.length; bi++) if (st.wordKind[bi] && st.fuse[bi] > 0 && st.wordOwner[bi] === p) mine++;
        if (pl.starPts) tagsI.push('⭐' + pl.starPts);
        if (mine) tagsI.push('⏱️' + mine);
        stateText += '<span class="pcard-tags">' + tagsI.map(function (x) { return '<i>' + escapeHtml(x) + '</i>'; }).join('') + '</span>';
      }
      // 空岛床战：床和耐久、三种资源、方块格数、拆床数
      if (st.sky) {
        var tagsS = [bedText(pl), '🪙' + (pl.coins || 0), '💎' + (pl.dia || 0), '💚' + (pl.em || 0), '🧱' + Engine.blocksOf(st, p)];
        if (pl.kills) tagsS.push('⚔️' + pl.kills);
        if (Engine.skyKomi(st, p)) tagsS.push(t('sky.komiTag', { n: Engine.skyKomi(st, p) }));
        if (st.teams) tagsS.unshift(t('sky.teamTag', { t: 'AB'[st.teams[p]] }));
        stateText += '<span class="pcard-tags">' + tagsS.map(function (x) { return '<i>' + escapeHtml(x) + '</i>'; }).join('') + '</span>';
      }
      return '<div class="pcard' + (current ? ' current' : '') + (pl.done ? ' done' : '') + (viewing === pl ? ' viewing' : '') +
        '" style="--c:' + colorVar(pl) + '" data-player="' + p + '" role="button" tabindex="0"' +
        ' title="' + th('card.title') + '" aria-label="' + th('card.aria', { name: nameOf(pl), n: left }) + '">' +
        '<span class="pcard-swatch" aria-hidden="true"></span>' +
        '<div class="pcard-name">' + dot + escapeHtml(nameOf(pl)) + '<small>' + th('card.sub', { color: colorName(pl.color), kind: kind }) + '</small></div>' +
        '<div class="pcard-left' + (bump ? ' bump' : '') + '" title="' + th('card.leftTitle', { n: left }) + '">' + th('card.leftHtml', { n: left }) + '</div>' +
        '<div class="pcard-bar" aria-hidden="true"><i style="--w:' + (placed / total * 100).toFixed(1) + '%"></i></div>' +
        '<div class="pcard-pieces" aria-hidden="true">' + pieces + '</div>' +
        '<div class="pcard-state">' + stateText + '</div>' +
        (note ? '<div class="pcard-note" title="' + escapeHtml(note) + '">' + escapeHtml(note) + '</div>' : '') +
        '</div>';
    }).join('');
  }

  function buildTray() {
    var set = game.state.set;
    game.trayKind = set.kind + ':' + game.state.mode;
    var order = trayOrder(set);
    var tray = $('tray');
    tray.innerHTML = '';
    order.forEach(function (pi) {
      var piece = set.pieces[pi];
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'piece-btn';
      b.id = 'piece-' + piece.id;
      b.dataset.piece = pi;
      b.setAttribute('role', 'option');
      b.setAttribute('aria-label', t('piece.aria', { piece: pieceName(piece), n: piece.size }));
      b.innerHTML = set.dims === 3 ? View3D.pieceSVG(piece.orients[piece.display], null, null, set.kind) : pieceSVG(piece.orients[piece.display], set.maxBox);
      b.addEventListener('click', function () { selectPiece(pi); });
      tray.appendChild(b);
    });
  }

  // 托盘里显示谁的棋子：点了玩家卡片就看那位玩家，否则看自己
  function dockOwner() {
    var pl = game.viewPlayer != null ? game.state.players[game.viewPlayer] : null;
    return pl || trayOwner();
  }

  function viewPlayerPieces(p) {
    game.viewPlayer = game.viewPlayer === p || game.state.players[p] === trayOwner() ? null : p;
    renderPlayers();
    renderDock();
  }

  function renderDock() {
    var st = game.state;
    var replaying = isReplay();
    $('replay-panel').hidden = !replaying;
    $('dock').classList.toggle('replaying', replaying);
    if (replaying) {
      $('dock').classList.remove('inactive');
      $('dock').style.setProperty('--c', 'var(--ink)');
      $('dock-title').textContent = t('dock.replay', { mode: modeLabel(st.mode) });
      $('dock-back').hidden = true;
      $('dock-count').textContent = t('dock.steps', { n: replay.n });
      $('resign-btn').hidden = true;
      $('items').hidden = true;
      renderReplayControls();
      return;
    }
    var owner = dockOwner();
    var browsing = owner !== trayOwner();
    var active = canAct() && owner === cur();
    var dock = $('dock');
    dock.classList.toggle('inactive', !active);
    dock.style.setProperty('--c', colorVar(owner));
    var ownerText = { color: colorName(owner.color), name: nameOf(owner) };
    $('dock-title').textContent = t(browsing ? 'dock.browsing' : active || st.over ? 'dock.owner' : owner.type === 'ai' ? 'dock.ai' : 'dock.waiting', ownerText);
    $('dock-back').hidden = !browsing;
    var left = owner.remaining.filter(Boolean).length;
    $('dock-count').textContent = t('dock.count', { n: left, cells: owner.remainingSquares });
    var set = st.set;
    $('tray').querySelectorAll('.piece-btn').forEach(function (b) {
      var pi = +b.dataset.piece;
      var used = !owner.remaining[pi];
      var stuck = active && !used && prefs.hints && game.perPiece && game.perPiece[pi] === 0;
      b.classList.toggle('used', used);
      b.classList.toggle('stuck', !!stuck);
      b.disabled = used || !active;
      b.setAttribute('aria-selected', active && game.sel.piece === pi ? 'true' : 'false');
      var piece = set.pieces[pi];
      b.title = used ? t('piece.used') : stuck ? t('piece.stuck', { piece: pieceName(piece) }) : t('piece.title', { piece: pieceName(piece), n: piece.size });
    });
    $('tray').querySelectorAll('.piece-btn').forEach(function (b) {
      var cd = st.sky && owner.cooldown && !owner.remaining[+b.dataset.piece] ? owner.cooldown[+b.dataset.piece] : 0;
      if (cd > 0 && owner.bed) { b.dataset.cd = cd; b.title = t('piece.cooldown', { n: cd }); } else delete b.dataset.cd;
    });
    renderShop(owner, active);
    $('resign-btn').hidden = !active;
    renderSelection();
  }

  function renderSelection() {
    var prev = $('sel-preview');
    var active = canAct();
    var has = active && game.sel.piece >= 0;
    if (has) {
      var set = game.state.set;
      var o = set.pieces[game.sel.piece].orients[currentOrient()];
      prev.innerHTML = set.dims === 3 ? View3D.pieceSVG(o, game.view && game.view.cam, null, set.kind) : pieceSVG(o, set.maxBox);
      prev.setAttribute('aria-label', t('sel.aria', { piece: pieceName(set.pieces[game.sel.piece]) }));
    } else {
      prev.textContent = t(active ? 'sel.pick' : game.state.over ? 'sel.over' : 'sel.wait');
      prev.removeAttribute('aria-label');
    }
    ['rot-ccw', 'rot-cw', 'flip-btn', 'roll-btn'].forEach(function (id) { $(id).disabled = !has; });
    updatePlaceButton();
    renderTableHud();
  }

  function updatePlaceButton() {
    $('place-btn').disabled = !(canAct() && (game.pending || ghostMove()));
    $('th-place').disabled = $('place-btn').disabled;
  }

  /* ---------- 提示条 ---------- */

  var toastTimer = 0;
  function toast(msg, kind) {
    var el = $('toast');
    el.textContent = msg;
    el.className = 'toast' + (kind ? ' ' + kind : '');
    el.hidden = false;
    void el.offsetWidth;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.hidden = true; }, Math.max(1600, msg.length * 110));
  }

  /* ---------- 弹窗 ---------- */

  function openDialog(id) {
    var d = $(id);
    if (d.open) return;
    // 对话框在 AR 画面里显示不出来：先回到普通画面
    if (table && table.arState().on) table.exitAR();
    if (typeof d.showModal === 'function') d.showModal();
    else d.setAttribute('open', '');
  }
  function closeDialog(id) {
    var d = $(id);
    if (!d.open) return;
    if (typeof d.close === 'function') d.close();
    else d.removeAttribute('open');
  }
  function anyDialogOpen() {
    return ['end-dialog', 'confirm-dialog', 'rules-dialog', 'llm-dialog', 'records-dialog', 'tour'].some(function (id) { return $(id).open; });
  }

  var confirmResolve = null;
  function confirmBox(title, text, yesLabel) {
    if (confirmResolve) finishConfirm(false);
    $('confirm-title').textContent = title;
    $('confirm-text').textContent = text;
    $('confirm-yes').textContent = yesLabel || t('confirm.ok');
    openDialog('confirm-dialog');
    return new Promise(function (resolve) { confirmResolve = resolve; });
  }
  function finishConfirm(ok) {
    closeDialog('confirm-dialog');
    if (confirmResolve) { var r = confirmResolve; confirmResolve = null; r(ok); }
  }

  // 每局结束时的广告：请求期间挡住界面（不可操作），广告真正开始后再静音；没有广告、出错、被拦截时直接继续
  function endOfGameAd() {
    if (!Platform.active) return Promise.resolve();
    var shield = $('ad-shield');
    var st = game.state;
    shield.hidden = false;
    return Platform.endOfGameAd({
      started: function () { shield.classList.add('playing'); }
    }).then(function () {
      shield.hidden = true;
      shield.classList.remove('playing');
      if (game.state !== st || $('game').hidden) throw new Error('left');
    });
  }

  function showEnd(reopen) {
    var st = game.state;
    if (!st || !st.over) return;
    var rows = Engine.standings(st);
    var winners = rows.filter(function (r) { return r.rank === 1; });
    var mine = rows.filter(function (r) { return isMine(r.player); });
    var title;
    if (mine.length === 1 && (isOnlineGame() || humanCount() === 1)) {
      var me = mine[0];
      title = me.rank === 1 ? t(winners.length > 1 ? 'end.tieFirst' : 'end.youWin') : t('end.yourRank', { n: me.rank });
      if (st.teams) title = winners.length > 2 ? t('end.teamTie') : t(me.rank === 1 ? 'end.teamWin' : 'end.teamLose');
    } else {
      title = winnersText(st);
    }
    $('end-title').textContent = title;
    $('end-note').textContent = t(st.sky ? 'end.noteSky' : st.pieceAt ? 'end.noteBombs' : st.players[0].noBonus ? 'end.noteNoBonus' : 'end.noteBonus');
    $('end-rows').innerHTML = rows.map(function (r, k) {
      var team = st.teams ? '<span class="bonus team t' + st.teams[r.index] + '">' + th('sky.teamTag', { t: 'AB'[st.teams[r.index]] }) + '</span>' : '';
      var tag = st.sky ? (r.alive ? (r.bed ? 'end.tagBed' : 'end.tagAlive') : 'end.tagOut') : r.monoLast ? 'end.tagMono' : r.allPlaced ? 'end.tagAll' : r.player.resigned ? 'end.tagStopped' : '';
      return '<tr style="--i:' + k + '">' +
        '<td><span class="rank' + (r.rank === 1 ? ' first' : '') + '">' + r.rank + '</span></td>' +
        '<td><span class="who" style="--c:' + colorVar(r.player) + '"><i></i><span>' + escapeHtml(nameOf(r.player)) + team +
        (tag ? '<span class="bonus">' + th(tag) + '</span>' : '') + '</span></span></td>' +
        '<td class="num left">' + (st.sky ? th('end.blocks', { n: r.territory }) + (r.kills ? ' ⚔️' + r.kills : '') + '<small>' + th('end.score', { n: r.score }) + (r.komi ? ' · ' + th('sky.komiTag', { n: r.komi }) : '') + '</small>' :
          r.territory != null ? th('end.territory', { n: r.territory }) + (r.stars ? ' ⭐' + r.stars : '') + '<small>' + (r.stars ? th('end.score', { n: r.score }) + ' · ' : '') + th('end.pieces', { n: r.piecesLeft }) + '</small>' :
          th('end.pieces', { n: r.piecesLeft }) + '<small>' + th('end.cells', { n: r.remainingSquares }) + '</small>') + '</td>' +
        '</tr>';
    }).join('');
    var onlineMode = isOnlineGame();
    var amHost = onlineMode && online.room && online.room.host === myId();
    $('end-again').disabled = onlineMode && !amHost;
    $('end-again').textContent = t(onlineMode && !amHost ? 'end.waitHost' : 'end.again');
    $('end-menu').textContent = t(onlineMode ? 'end.leaveRoom' : 'end.menu');
    $('end-record-note').textContent = '';
    renderRecordButtons();
    renderGame();
    renderCareer(st, reopen, mine);
    openDialog('end-dialog');
    if (!reopen) {
      sound('win');
      var myWin = mine.length === 1 && mine[0].rank === 1 && (isOnlineGame() || humanCount() === 1);
      if (myWin) setTimeout(function () { confetti(colorVar(mine[0].player)); }, 280);
      if (myWin) Platform.happytime();
    }
  }

  // 🏆 我的空岛战绩：只有一个真人（或联机时自己）时才记；同一局只算一次，再打开结算框时照上次的画
  var CAREER_REC = { firstWin: ['🎉', 'end.recFirstWin'], beds: ['🛏️', 'end.recBeds'], blocks: ['💣', 'end.recBlocks'], streak: ['🔥', 'end.recStreak'], fast: ['⚡', 'end.recFast'], allMissions: ['🎯', 'end.recAllMissions'], skin: ['🎨', 'end.recSkin'] };
  function renderCareer(st, reopen, mine) {
    var box = $('end-career'), SS = window.BlokusSkyStats;
    if (!box) return;
    var solo = mine.length === 1 && (isOnlineGame() || humanCount() === 1);
    var res = null;
    if (st.sky && solo && !isReplay() && SS && SS.careerUpdate) {
      if (reopen && game.careerRes && game.careerRes.state === st) res = game.careerRes;
      else {
        res = SS.careerUpdate(load(STORE_CAREER), st, mine[0].index);
        if (res && !res.dup) {
          try { storeFor(STORE_CAREER).setItem(STORE_CAREER, JSON.stringify(res.career)); } catch (e) { /* 存不下就只显示这次 */ }
          res.state = st;
          game.careerRes = res;
        } else if (res && game.careerRes && game.careerRes.state === st) res = game.careerRes;
      }
    }
    box.hidden = !res;
    if (!res) { box.innerHTML = ''; return; }
    var c = res.career, pct = c.games ? Math.round(100 * c.wins / c.games) : 0;
    var html = '<div class="ec-head"><span aria-hidden="true">🏆</span><b>' + th('end.career') + '</b>' + (res.mvp ? '<span class="ec-mvp">' + th('end.recMvp') + '</span>' : '') + '</div>';
    if (res.records.length) {
      html += '<ul class="ec-rec">' + res.records.map(function (r, i) {
        var d = CAREER_REC[r.id] || ['🏅', ''];
        return '<li style="--i:' + i + '"><span aria-hidden="true">' + d[0] + '</span>' + th(d[1], { n: r.n || 0, s: r.skin ? t('sky.skin.' + r.skin) : '' }) + '</li>';
      }).join('') + '</ul>';
    }
    if (res.missions && res.missions.length) {
      html += '<div class="ec-mis"><div class="ec-mis-head">' + th('sky.missions') + ' <b>' + (res.stars || 0) + '★</b></div><ul>' + res.missions.map(function (m) {
        return '<li class="' + (m.done ? 'done' : 'failed') + '"><span aria-hidden="true">' + m.icon + '</span><span>' + escapeHtml(missionText(m)) + '</span>' +
          '<small>' + (m.done ? '✓ ' : '✗ ') + '★'.repeat(m.stars) + '</small></li>';
      }).join('') + '</ul></div>';
    }
    html += dailyRow(st, mine[0].index);
    skinCache = null;
    var cur = SS.skinPick(load(STORE_SKIN), c.stars || 0);
    html += '<div class="ec-skins" role="group" aria-label="' + escapeHtml(t('sky.skins')) + '"><span class="ec-skins-head">' + th('sky.skins') + '</span>' + SS.BED_SKINS.map(function (k) {
      var open = (c.stars || 0) >= k.stars, on = k.id === cur;
      return '<button type="button" class="ec-skin' + (on ? ' on' : '') + '" data-skin="' + k.id + '"' + (open ? '' : ' disabled') + ' aria-pressed="' + on + '" title="' +
        escapeHtml(t('sky.skin.' + k.id) + (open ? '' : ' · ' + t('sky.skinLocked', { n: k.stars }))) + '"><span aria-hidden="true">' + (open ? k.icon : '🔒') + '</span>' +
        escapeHtml(t('sky.skin.' + k.id)) + (open ? '' : '<small>' + k.stars + '★</small>') + '</button>';
    }).join('') + '</div>';
    html += '<p class="ec-sum">' + th('end.careerSum', { g: c.games, w: c.wins, p: pct, b: c.beds, m: c.mvps, s: c.streak }) + (c.stars ? t('list.sep') + th('end.careerStars', { n: c.stars }) : '') + '</p>';
    box.innerHTML = html;
    if (!box.dataset.wired) {
      box.dataset.wired = '1';
      box.addEventListener('click', function (e) {
        var b = e.target.closest && e.target.closest('.ec-skin');
        if (!b || b.disabled) return;
        save(STORE_SKIN, b.dataset.skin);
        skinCache = null;
        box.querySelectorAll('.ec-skin').forEach(function (x) { var on = x === b; x.classList.toggle('on', on); x.setAttribute('aria-pressed', on); });
        sound('select');
        drawBoard();
      });
    }
  }

  // 彩纸：从结算框上方撒下，主色是赢家的颜色，约 2.5 秒后自动收掉
  function confetti(mainColor) {
    if (REDUCED_MOTION) return;
    var host = $('end-dialog');
    var cv = document.createElement('canvas');
    cv.className = 'confetti';
    host.appendChild(cv);
    var dpr = Math.min(2, window.devicePixelRatio || 1);
    var W = window.innerWidth, H = window.innerHeight;
    cv.width = W * dpr;
    cv.height = H * dpr;
    var g = cv.getContext('2d');
    g.scale(dpr, dpr);
    var cs = getComputedStyle(document.documentElement);
    var main = mainColor.replace(/^var\((--[\w-]+)\)$/, function (m, v) { return cs.getPropertyValue(v).trim(); });
    var colors = [main, main, main].concat(['--p-blue', '--p-yellow', '--p-red', '--p-green'].map(function (v) { return cs.getPropertyValue(v).trim(); }));
    var parts = [];
    for (var i = 0; i < 140; i++) {
      parts.push({
        x: W / 2 + (Math.random() - 0.5) * W * 0.5, y: H * 0.18 + (Math.random() - 0.5) * 60,
        vx: (Math.random() - 0.5) * 11, vy: -Math.random() * 9 - 3,
        r: Math.random() * Math.PI, vr: (Math.random() - 0.5) * 0.35,
        w: 5 + Math.random() * 6, h: 8 + Math.random() * 8, c: colors[i % colors.length]
      });
    }
    var t0 = performance.now();
    (function frame(now) {
      var t = (now - t0) / 2600;
      g.clearRect(0, 0, W, H);
      parts.forEach(function (q) {
        q.vy += 0.28;
        q.vx *= 0.985;
        q.x += q.vx;
        q.y += q.vy;
        q.r += q.vr;
        g.save();
        g.globalAlpha = Math.max(0, 1 - Math.max(0, t - 0.6) / 0.4);
        g.translate(q.x, q.y);
        g.rotate(q.r);
        g.scale(1, Math.abs(Math.cos(q.r * 1.7)) * 0.8 + 0.2);
        g.fillStyle = q.c;
        g.fillRect(-q.w / 2, -q.h / 2, q.w, q.h);
        g.restore();
      });
      if (t < 1 && host.open) requestAnimationFrame(frame);
      else cv.remove();
    })(t0);
  }

  // 空岛床战的结算：MVP、几个奖项、一行全局数字，展开能看每个人的数据
  var SKY_AWARD = { beds: ['🛏️', 'end.aBeds', 'end.sBeds'], blocks: ['💣', 'end.aBlocks', 'end.sBlocks'], stops: ['🛡️', 'end.aStops', 'end.sStops'],
    items: ['🎒', 'end.aItems', 'end.sItems'], iron: ['🏰', 'end.aIron', 'end.sHp'] };
  var SKY_MOMENT = { bed: '🛏️', firstHit: '🎯', shield: '🛡️', showdown: '⚡', out: '☠️', meteor: '☄️' };
  var SKY_COLS = [['beds', '🛏️', 'end.sBeds'], ['hits', '💥', 'end.sHits'], ['blocks', '💣', 'end.sBlocks'], ['stops', '🛡️', 'end.sStops'], ['items', '🎒', 'end.sItems'], ['crates', '📦', 'end.sCrates']];
  function renderSkyStats(st) {
    var box = $('end-sky');
    if (!box) return;
    var s = st.sky && window.BlokusSkyStats ? window.BlokusSkyStats.skyStats(st) : null;
    box.hidden = !s;
    if (!s) { box.innerHTML = ''; return; }
    var who = function (q) {
      return '<span class="who" style="--c:' + colorVar(st.players[q]) + '"><i></i><span>' + escapeHtml(nameOf(st.players[q])) + '</span></span>';
    };
    var html = '';
    if (s.mvp >= 0) {
      var m = s.players[s.mvp], why = [];
      [['beds', 'end.sBeds'], ['hits', 'end.sHits'], ['blocks', 'end.sBlocks'], ['stops', 'end.sStops'], ['painted', 'end.sPaint']].forEach(function (k) {
        if (m[k[0]] > 0 && why.length < 3) why.push(th(k[1], { n: m[k[0]] }));
      });
      html += '<div class="es-mvp" style="--c:' + colorVar(st.players[s.mvp]) + '"><span class="es-crown" aria-hidden="true">👑</span>' +
        '<div class="es-mvp-body"><span class="es-tag">' + th('end.mvp') + '</span>' + who(s.mvp) +
        (why.length ? '<small>' + why.join(' · ') + '</small>' : '') + '</div></div>';
    }
    var aw = s.awards.filter(function (w) { return SKY_AWARD[w.id]; });
    if (aw.length) {
      html += '<ul class="es-awards">' + aw.map(function (w, i) {
        var a = SKY_AWARD[w.id];
        return '<li style="--i:' + i + ';--c:' + colorVar(st.players[w.player]) + '"><span class="es-ico" aria-hidden="true">' + a[0] + '</span>' +
          '<span class="es-aw"><b>' + th(a[1]) + '</b>' + who(w.player) + '<small>' + th(a[2], { n: w.value }) + '</small></span></li>';
      }).join('') + '</ul>';
    }
    var mo = window.BlokusSkyStats.skyMoments ? window.BlokusSkyStats.skyMoments(st) : [];
    if (mo.length) {
      // 名字是带色块的 HTML，先用占位符翻译再换进去
      var fill = function (txt, m) {
        return txt.replace('@@A@@', m.player >= 0 ? who(m.player) : '').replace('@@B@@', m.victim >= 0 ? who(m.victim) : '');
      };
      html += '<div class="es-moments"><h4>' + th('end.moments') + '</h4><ol>' + mo.map(function (m, i) {
        var ic = SKY_MOMENT[m.kind] || '•';
        var key = m.kind === 'bed' && m.player < 0 ? 'end.mBedSelf' : m.kind === 'shield' && m.player < 0 ? 'end.mShieldAny' : 'end.m' + m.kind.charAt(0).toUpperCase() + m.kind.slice(1);
        var c = m.kind === 'out' ? m.player : m.victim >= 0 ? m.victim : -1;
        return '<li class="m-' + m.kind + '" style="--i:' + i + (c >= 0 ? ';--c:' + colorVar(st.players[c]) : '') + '">' +
          '<span class="es-rd">' + (m.rd ? th('end.mRound', { r: m.rd }) : '') + '</span><span class="es-ico" aria-hidden="true">' + ic + '</span>' +
          '<span class="es-mt">' + fill(th(key, { a: '@@A@@', b: '@@B@@', n: m.beds || 0 }), m) + '</span></li>';
      }).join('') + '</ol></div>';
    }
    html += '<p class="es-sum">' + th('end.skySum', { r: s.sum.rounds, b: s.sum.booms, d: s.sum.beds }) + '</p>';
    var rows = s.players.slice().sort(function (a, b) { return a.rank - b.rank || a.player - b.player; });
    html += '<details class="es-more"><summary>' + th('end.skyMore') + '</summary><table class="es-table"><thead><tr><th></th>' +
      SKY_COLS.map(function (c) { return '<th class="num" title="' + escapeHtml(t(c[2], { n: '' }).replace(/\s*[:：]?\s*$/, '')) + '">' + c[1] + '</th>'; }).join('') +
      '</tr></thead><tbody>' + rows.map(function (p) {
        return '<tr><td>' + who(p.player) + '</td>' + SKY_COLS.map(function (c) { return '<td class="num">' + p[c[0]] + '</td>'; }).join('') + '</tr>';
      }).join('') + '</tbody></table></details>';
    box.innerHTML = html;
  }

  /* ================= 对局记录与回放 ================= */

  var replay = { rec: null, n: 0, step: 0, playing: false, timer: 0, speed: 1 };
  var REPLAY_MS = 900;

  function winnersText(st) {
    if (st.teams) {
      var top = Engine.standings(st).filter(function (r) { return r.rank === 1; });
      return top.length > 2 ? t('end.teamTie') : t('end.teamWins', { t: 'AB'[st.teams[top[0].index]] });
    }
    var w = Engine.standings(st).filter(function (r) { return r.rank === 1; }).map(function (r) { return nameOf(r.player); });
    return w.length > 1 ? t('end.tied', { names: joinNames(w) }) : t('end.winner', { name: w[0] });
  }

  function loadRecords() {
    var list = load(STORE_RECORDS);
    if (!Array.isArray(list)) return [];
    return list.map(function (r) { return Record.parse(r); }).filter(Boolean);
  }

  function storeRecords(list) {
    try {
      storeFor(STORE_RECORDS).setItem(STORE_RECORDS, JSON.stringify(list));
      return true;
    } catch (e) {
      return false;
    }
  }

  // 存进本机的记录列表（同一局再存一次就覆盖），最多保留 RECORD_LIMIT 局
  function addRecord(rec) {
    var list = loadRecords().filter(function (r) { return r.id !== rec.id; });
    list.unshift(rec);
    if (list.length > RECORD_LIMIT) list.length = RECORD_LIMIT;
    return storeRecords(list);
  }

  function findRecord(id) {
    return loadRecords().filter(function (r) { return r.id === id; })[0] || null;
  }

  // 当前这一局的记录（同一局多次保存、导出用同一个编号）
  function currentRecord() {
    if (!game.state || !game.config) return null;
    if (!game.recordDate) game.recordDate = new Date().toISOString();
    var rec = Record.fromGame(game.config, game.state.actions, { id: game.recordId, date: game.recordDate, online: isOnlineGame() });
    if (rec) game.recordId = rec.id;
    return rec;
  }

  function renderRecordButtons() {
    $('end-save').disabled = !!game.recordSaved;
    $('end-save').textContent = t(game.recordSaved ? 'record.saved' : 'record.save');
  }

  function two(n) { return (n < 10 ? '0' : '') + n; }

  function fmtDate(iso) {
    var d = new Date(iso);
    return d.getFullYear() + '-' + two(d.getMonth() + 1) + '-' + two(d.getDate()) + ' ' + two(d.getHours()) + ':' + two(d.getMinutes());
  }

  // 文件名只用 ASCII：有的浏览器会把中文文件名换成 download
  function recordFileName(rec) {
    var d = new Date(rec.date);
    return 'blockturf-' + rec.mode + '-' + d.getFullYear() + two(d.getMonth() + 1) + two(d.getDate()) +
      '-' + two(d.getHours()) + two(d.getMinutes()) + '.json';
  }

  // 发布在 Claude 上的页面要经 downloads 能力把文件交给查看者；普通网页直接下载
  var downloadsP = null;
  function downloadsCap() {
    if (!downloadsP) {
      downloadsP = !inClaudePage() ? Promise.resolve(null) : Promise.resolve(window.claude.use('downloads')).then(function (d) {
        return d && typeof d.save === 'function' ? d : null;
      }, function () { return null; });
    }
    return downloadsP;
  }

  function browserDownload(name, text) {
    try {
      var url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
      var a = document.createElement('a');
      a.href = url;
      a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
      return true;
    } catch (e) {
      return false;
    }
  }

  // 结果：'saved' | 'declined' | 'failed'
  function exportRecord(rec) {
    if (!rec) return Promise.resolve('failed');
    var name = recordFileName(rec);
    // 导出文件里可读的流程用当前语言
    var text = Record.stringify(rec, {
      app: t('app.title'),
      seat: function (pl) { return t('record.seat', { color: colorName(pl.color), name: nameOf(pl) }); },
      piece: pieceName,
      blocked: t('record.blocked'),
      stopped: t('record.stopped'),
      over: t('record.over')
    });
    return downloadsCap().then(function (dl) {
      if (!dl) return browserDownload(name, text) ? 'saved' : 'failed';
      return dl.save({ filename: name, data: text }).then(function () { return 'saved'; }, function (err) {
        return err && err.code === 'declined' ? 'declined' : 'failed';
      });
    });
  }

  function exportText(result) {
    return result === 'saved' ? t('record.exported') : result === 'declined' ? '' : t('record.exportFail');
  }

  /* ---------- 记录列表 ---------- */

  function openRecords(msg) {
    renderRecords(msg);
    openDialog('records-dialog');
  }

  function renderRecords(msg) {
    var list = loadRecords();
    $('records-list').innerHTML = list.length ? list.map(recordItem).join('')
      : '<li class="records-empty">' + th('records.empty') + '</li>';
    var note = $('records-note');
    note.textContent = msg || '';
    note.hidden = !msg;
  }

  function recordItem(rec) {
    var st = Record.stateAt(rec);
    var moves = st.actions.filter(function (a) { return a.type === 'place'; }).length;
    var who = st.players.map(function (pl) {
      return '<span class="who" style="--c:' + colorVar(pl) + '"><i></i><span>' + escapeHtml(nameOf(pl)) + '</span></span>';
    }).join('');
    var status = st.over ? winnersText(st) : t('records.unfinished');
    return '<li class="record-item">' +
      '<div class="record-main">' +
      '<div class="record-head"><b>' + escapeHtml(modeLabel(rec.mode)) + '</b><span>' + fmtDate(rec.date) + (rec.online ? th('records.online') : '') + '</span></div>' +
      '<div class="record-who">' + who + '</div>' +
      '<small>' + th('move.total', { n: moves }) + ' · ' + escapeHtml(status) + '</small>' +
      '</div>' +
      '<div class="record-btns">' +
      '<button type="button" class="btn small primary" data-replay="' + rec.id + '">' + th('records.replay') + '</button>' +
      '<button type="button" class="btn small" data-export="' + rec.id + '">' + th('records.export') + '</button>' +
      '<button type="button" class="btn small ghost" data-delete="' + rec.id + '">' + th('records.delete') + '</button>' +
      '</div></li>';
  }

  function importRecordFile(file) {
    if (!file) return;
    if (file.size > 4 * 1024 * 1024) { renderRecords(t('records.tooBig')); return; }
    var reader = new FileReader();
    reader.onload = function () {
      var rec = null;
      try { rec = Record.parse(JSON.parse(String(reader.result))); } catch (e) { rec = null; }
      if (!rec) { renderRecords(t('records.bad')); return; }
      if (addRecord(rec)) {
        renderRecords(t('records.imported', { mode: modeLabel(rec.mode), date: fmtDate(rec.date) }));
        return;
      }
      closeDialog('records-dialog');
      enterReplay(rec);
      toast(t('records.noStore'), 'warn');
    };
    reader.onerror = function () { renderRecords(t('records.readFail')); };
    reader.readAsText(file);
  }

  /* ---------- 回放 ---------- */

  function enterReplay(rec) {
    clearTimeout(game.endTimer);
    closeDialog('end-dialog');
    cancelAI();
    stopReplay();
    replay.rec = rec;
    replay.n = rec.actions.length;
    game.mode = 'replay';
    $('toast').hidden = true;
    game.config = Record.configOf(rec);
    game.gameId = null;
    game.seenGameId = null;
    game.state = Engine.createGame(game.config);
    game.eventCursor = game.state.events.length;
    game.paused = false;
    game.anim = null;
    game.turnKey = '';
    game.viewPlayer = null;
    game.perPiece = null;
    game.anchors = null;
    resetSelection();
    showScreen('game');
    prepareView(true);
    buildReplayMoves();
    renderGame();
    setReplayPlaying(true);
  }

  function exitReplay() {
    stopReplay();
    showScreen('setup');
    openRecords();
  }

  function stopReplay() {
    pauseReplay();
    replay.rec = null;
    replay.n = 0;
    replay.step = 0;
  }

  // 走到第 k 步之后的局面；向前一步时直接接着下，并播放落子动画
  function goReplay(k) {
    k = clamp(k, 0, replay.n);
    var st = game.state;
    var forward = k === replay.step + 1;
    if (forward) {
      var a = replay.rec.actions[k - 1];
      Engine.applyAction(st, a);
      if (a.note) st.actions[st.actions.length - 1].note = a.note;
    } else if (k !== replay.step) {
      game.state = st = replayWithNotes(game.config, replay.rec.actions.slice(0, k));
    }
    replay.step = k;
    game.eventCursor = st.events.length;
    var last = k ? replay.rec.actions[k - 1] : null;
    game.anim = forward && last.type === 'place' && st.lastMove
      ? { cells: cellsToIdx(st, st.lastMove.cells), player: last.player, t0: performance.now() } : null;
    if (game.anim) sound('place', true);
    renderGame();
    animate();
  }

  function replayJump(k) {
    pauseReplay();
    goReplay(k);
  }

  function replayStep(d) { replayJump(replay.step + d); }

  function replayDelay() { return Math.round(REPLAY_MS / replay.speed); }

  function setReplayPlaying(on) {
    clearTimeout(replay.timer);
    replay.timer = 0;
    replay.playing = !!on && replay.n > 0;
    if (replay.playing && replay.step >= replay.n) goReplay(0);
    if (replay.playing) replay.timer = setTimeout(replayTick, replayDelay());
    renderReplayControls();
  }

  function pauseReplay() {
    if (replay.playing || replay.timer) setReplayPlaying(false);
  }

  function toggleReplayPlay() { setReplayPlaying(!replay.playing); }

  function replayTick() {
    replay.timer = 0;
    if (!isReplay() || !replay.playing || $('game').hidden) return;
    goReplay(replay.step + 1);
    if (replay.step >= replay.n) {
      replay.playing = false;
      renderReplayControls();
      return;
    }
    replay.timer = setTimeout(replayTick, replayDelay());
  }

  // 下棋流程列表：每一步一行，点一下跳到那一步
  function buildReplayMoves() {
    var st = game.state;
    var set = st.set;
    var items = ['<li><button type="button" data-step="0" style="--c:var(--line)"><span class="rp-n">0</span><i aria-hidden="true"></i><span class="rp-who">' + th('rp.start') + '</span></button></li>'];
    replay.rec.actions.forEach(function (a, i) {
      var pl = st.players[a.player];
      var what = a.type === 'place' ? pieceName(set.pieces[a.piece]) : t('rp.stopped');
      items.push('<li><button type="button" data-step="' + (i + 1) + '" style="--c:' + colorVar(pl) + '">' +
        '<span class="rp-n">' + (i + 1) + '</span><i aria-hidden="true"></i>' +
        '<span class="rp-who">' + escapeHtml(nameOf(pl)) + '</span><span class="rp-what">' + escapeHtml(what) + '</span>' +
        (a.note ? '<span class="rp-note">' + escapeHtml(a.note) + '</span>' : '') +
        '</button></li>');
    });
    $('rp-moves').innerHTML = items.join('');
    $('rp-moves').scrollTop = 0;
    $('rp-range').max = replay.n;
  }

  function renderReplayControls() {
    if (!replay.rec) return;
    var k = replay.step;
    $('rp-range').value = k;
    $('rp-first').disabled = k === 0;
    $('rp-prev').disabled = k === 0;
    $('rp-next').disabled = k >= replay.n;
    $('rp-last').disabled = k >= replay.n;
    $('rp-play').textContent = t(replay.playing ? 'rp.pause' : k >= replay.n ? 'rp.restart' : 'rp.play');
    var list = $('rp-moves');
    var old = list.querySelector('[aria-current]');
    if (old) old.removeAttribute('aria-current');
    var btn = list.querySelector('[data-step="' + k + '"]');
    if (!btn) return;
    btn.setAttribute('aria-current', 'step');
    // 只滚动列表本身，不带动整个页面
    var li = btn.parentNode;
    var top = li.offsetTop, bottom = top + li.offsetHeight;
    if (top < list.scrollTop) list.scrollTop = top;
    else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight;
  }

  /* ================= 三维牌桌 ================= */

  // 三维视图在 js/table/view.js（ES 模块），比这个文件晚加载；准备好后会发出 blockturf-table-ready
  var table = null, tableFailed = false;

  var tableApi = {
    state: function () { return game.state; },
    canAct: function () { return !!game.state && canAct(); },
    viewSeat: tableSeat,
    selection: function () {
      if (!game.state || !canAct() || game.sel.piece < 0) return null;
      return { piece: game.sel.piece, orient: currentOrient() };
    },
    move: function () { return game.state ? ghostMove() : null; },
    anchors: function () { return game.anchorDots || (game.anchors && game.anchors.list) || null; },
    hint: function () { return game.hint; },
    remote: function () { return remotePreviewSafe(); },
    select: function (pi) { selectPiece(pi); },
    setOrient: function (o) {
      var set = game.state.set;
      if (set.dims === 3) game.sel.orient = o;
      else {
        var oo = set.pieces[game.sel.piece].orients[o];
        game.sel.rot = oo.rot;
        game.sel.flip = oo.flip;
      }
      afterTurnPiece();
    },
    setGhost: function (cell) {
      if (!canAct() || game.sel.piece < 0) return;
      if (game.ghost && game.ghost.x === cell.x && game.ghost.y === cell.y && game.ghost.z === cell.z) return;
      game.ghost = cell;
      game.hintLockCell = null;
      game.ghostByTap = true;
      clampGhost();
      drawBoard();
    },
    place: function () {
      var ok = tryPlace();
      if (!ok && table) table.shake();
      return ok;
    },
    drop: function () {
      if (game.sel.piece < 0) return;
      game.sel.piece = -1;
      game.hint = null;
      renderDock();
      drawBoard();
    },
    prefs: function () { return { env: prefs.tableEnv, hints: prefs.hints }; },
    onEnvChange: function (id) { prefs.tableEnv = id; savePrefs(); renderTableTools(); },
    onAR: function () { renderTableTools(); }
  };
  var arOK = false;   // 这台设备能不能用 AR（WebXR immersive-ar，安卓 Chrome + ARCore）

  // 镜头坐在谁的座位：轮到本机的真人时就是他；电脑回合时留在上一位真人那里；联机时是自己的座位
  function tableSeat() {
    var st = game.state;
    if (!st) return 0;
    if (canAct()) { game.tableSeat = st.current; return st.current; }
    if (isOnlineGame()) {
      var mine = st.players.findIndex(function (p) { return p.owner && p.owner === myId(); });
      if (mine >= 0) return mine;
    }
    if (game.tableSeat != null && game.tableSeat < st.players.length && st.players[game.tableSeat].type === 'human') return game.tableSeat;
    var first = st.players.findIndex(function (p) { return p.type === 'human'; });
    return first >= 0 ? first : 0;
  }

  function ensureTable() {
    if (table || tableFailed || !window.BlockTurfTable) return table;
    try { table = window.BlockTurfTable.create($('table-root'), tableApi); } catch (e) { table = null; }
    if (!table) tableFailed = true;
    else table.arSupported().then(function (ok) { arOK = !!ok; renderTableTools(); });
    return table;
  }

  function tableActive() { return !!table && $('game').classList.contains('table-mode') && !!game.state; }

  // 进入对局或切换 2D / 3D 时：决定用三维牌桌还是平面棋盘
  function syncTableMode(rebuild) {
    // 据点战只有平面棋盘（物资、瞄准、炮塔都画在平面上）
    var want = prefs.view3d && !!game.state && !game.state.sky && !!ensureTable();
    var root = $('game');
    var was = root.classList.contains('table-mode');
    root.classList.toggle('table-mode', want);
    $('table-root').hidden = !want;
    if (want) {
      if (rebuild || !was) { game.tableSeat = null; table.setGame(); }
      table.show();
      table.update();
    } else if (table) {
      table.hide();
      if (game.view) { game.view.resize(); game.view.draw(); }
    }
    renderTableTools();
  }

  function toggleTopView() {
    if (!tableActive()) return;
    table.setTopView(!table.topView);
    renderTableTools();
  }

  // 三维牌桌的界面（浮在场景上的面板）：顶栏、玩家列表、拿着棋子时的操作条
  function renderTableTools() {
    var on = tableActive();
    $('table-ui').hidden = !on;
    // 平面棋盘的顶栏里：切到三维牌桌的按钮（三维不可用时不显示）
    $('view3d-btn').hidden = on || tableFailed || !window.BlockTurfTable || !!(game.state && game.state.sky);
    if (!on) return;
    $('game').dataset.env = table.environment || '';
    var env = table.environments.find(function (e) { return e.id === table.environment; });
    $('tu-env-name').textContent = env ? t('env.' + env.id) : '';
    $('tu-top').setAttribute('aria-pressed', table.topView ? 'true' : 'false');
    $('tu-hints').setAttribute('aria-pressed', prefs.hints ? 'true' : 'false');
    $('tu-sound').setAttribute('aria-pressed', prefs.sound ? 'true' : 'false');
    var ar = table.arState();
    $('game').classList.toggle('ar-mode', ar.on);
    $('game').classList.toggle('ar-live', ar.live);
    $('tu-ar').hidden = !arOK;
    $('tu-ar').classList.toggle('on', ar.on);
    $('tu-ar-label').textContent = t(ar.on ? 'table.arExit' : 'table.ar');
    $('tu-ar-move').hidden = !(ar.on && ar.placed);
    renderTableUi();
  }

  function renderTableUi() {
    if (!tableActive()) return;
    var st = game.state;
    // 返回 / 离开房间
    $('tu-back-label').textContent = $('menu-btn').textContent.replace(/^[‹<]\s*/, '');
    $('tu-back').title = $('tu-back-label').textContent;
    // 轮到谁
    var turn = $('tu-turn');
    var thinking = !st.over && !isReplay() && cur().type === 'ai';
    turn.style.setProperty('--c', st.over ? '#888' : $('game').style.getPropertyValue('--turn') || colorVar(cur()));
    turn.classList.toggle('mine', !isReplay() && canAct());
    turn.classList.toggle('thinking', thinking);
    $('tu-turn-text').textContent = $('turn-text').textContent;
    // 和平面版顶栏同步的按钮
    [['tu-hint', 'hint-btn'], ['tu-undo', 'undo-btn'], ['tu-pause', 'pause-btn'], ['tu-result', 'result-btn']].forEach(function (m) {
      var src = $(m[1]), dst = $(m[0]);
      dst.hidden = src.hidden;
      dst.disabled = src.disabled;
    });
    $('tu-pause').textContent = $('pause-btn').textContent;
    $('tu-room').hidden = $('room-chip').hidden;
    $('tu-room').textContent = $('room-chip').textContent;
    // 玩家
    var onlineMode = isOnlineGame();
    $('tu-players').innerHTML = st.players.map(function (pl, i) {
      var left = pl.remaining.filter(Boolean).length;
      var on = i === st.current && !st.over;
      var off = onlineMode && pl.type === 'human' && pl.owner && !isPeerOnline(pl.owner);
      var sub = pl.type === 'ai' ? levelLabel(pl.level) : '';
      var right = pl.resigned ? th('card.stopped') : pl.done && !st.over ? th('card.blocked') : th('card.leftHtml', { n: left });
      if (st.pieceAt) right += ' · ' + th('card.territory', { n: Engine.territory(st, i) });   // 机关阵：占了多少格
      return '<li class="' + (on ? 'on' : '') + (pl.done ? ' out' : '') + '" data-n="' + left + '" style="--c:' + colorVar(pl) + '"><i></i>' +
        '<span>' + escapeHtml(nameOf(pl)) + (sub ? '<small>' + escapeHtml(sub) + '</small>' : '') + '</span>' +
        (off ? '<b class="off" title="' + th('card.offline') + '"></b>' : '') + '<em>' + right + '</em></li>';
    }).join('');
    renderTableHud();
  }

  function renderTableHud() {
    if (!tableActive()) return;
    var act = !isReplay() && canAct();
    var has = act && game.sel.piece >= 0;
    var ar = table.arState();
    var arWait = ar.on && !ar.placed;   // AR：棋盘还在跟着手机（没固定）
    $('th-hold').hidden = !has || arWait;
    // AR 操作条（调高低、固定）：拿着棋子时让位给棋子的操作条
    $('ar-bar').hidden = !ar.on || (has && !arWait);
    $('ar-fix').hidden = !arWait;
    var cube = is3D();
    $('th-flip').title = t(isCube() ? 'ctl.tipForward' : cube ? 'ctl.flipOver' : 'table.mirror');
    $('th-flip').setAttribute('aria-label', $('th-flip').title);
    $('th-flip-label').textContent = t(isCube() ? 'table.tipShort' : 'table.flipShort');
    $('th-roll').hidden = !isCube();
    $('th-place').disabled = !(act && ghostMove());
    $('th-stop').hidden = !act || arWait;
    var touch = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
    var tip = ar.on && ar.lost ? t('table.arLost') :
      arWait ? (ar.reset ? t('table.arReset') + ' · ' : '') + t('table.arManual') :
      !act ? '' : t(has ? (touch ? 'table.tipHoldTouch' : 'table.tipHold') : ar.on ? 'table.arTip' : (touch ? 'table.tipPickTouch' : 'table.tipPick'));
    // AR 画面里出错时直接显示出来（方便截图反馈）
    if (ar.on && ar.err) tip += ' ⚠ ' + ar.err;
    if (ar.on && ar.dbg) tip += ' [' + ar.dbg + ']';
    $('th-tip').textContent = tip;
  }

  window.addEventListener('blockturf-table-ready', function () {
    if (!$('game').hidden && game.state && prefs.view3d) { syncTableMode(true); renderGame(); }
    else renderTableTools();
  });

  /* ================= 全站游玩次数 ================= */

  // 自建服务器：服务器累计；Claude 发布的页面：每位访客在 plays/<自己的 id> 记自己的次数，首页显示所有人之和
  var plays = { total: null, kind: null, mine: 0, db: null, uid: null };

  function initPlays() {
    ensureNet().then(function (r) {
      var net = r && r.net;
      if (net && net.kind === 'server') {
        plays.kind = 'server';
        fetch('api/stats', { cache: 'no-store' }).then(function (res) { return res.ok ? res.json() : null; }).then(function (d) {
          if (d && typeof d.plays === 'number') { plays.total = d.plays; renderPlays(); }
        }, function () {});
      } else if (net && net.kind === 'artifact' && inClaudePage()) {
        Promise.all([window.claude.use('db'), window.claude.use('user')]).then(function (caps) {
          var db = caps[0], user = caps[1];
          if (!db) return;
          plays.db = db;
          plays.kind = 'artifact';
          db.collection('plays').onSnapshot(function (snap) {
            var sum = 0;
            snap.docs.forEach(function (d) {
              var n = d.exists && d.data() ? d.data().n : 0;
              if (typeof n === 'number' && isFinite(n) && n > 0) sum += Math.floor(n);
              if (d.id === plays.uid) plays.mine = typeof n === 'number' ? n : 0;
            });
            plays.total = sum;
            renderPlays();
          }, function () {});
          if (user && user.id) Promise.resolve(user.id()).then(function (id) { plays.uid = id || null; }, function () {});
        }, function () {});
      }
    });
  }

  function countPlay() {
    if (plays.kind === 'server') {
      fetch('api/stats/play', { method: 'POST' }).then(function (res) { return res.ok ? res.json() : null; }).then(function (d) {
        if (d && typeof d.plays === 'number') { plays.total = d.plays; renderPlays(); }
      }, function () {});
    } else if (plays.kind === 'artifact' && plays.db && plays.uid) {
      plays.mine += 1;
      plays.db.doc('plays/' + plays.uid).set({ n: plays.mine }).catch(function () { plays.mine -= 1; });
    }
  }

  function renderPlays() {
    var el = $('play-count');
    // CrazyGames 里不显示（这是整个网站的次数，不是这个平台上的）
    if (plays.total === null || Platform.crazyGames) { el.hidden = true; return; }
    var num = plays.total.toLocaleString(I18n.lang());
    el.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="3" width="8" height="8" rx="2"/><rect x="13" y="13" width="8" height="8" rx="2"/><rect x="13" y="3" width="8" height="8" rx="2" opacity=".45"/></svg>' +
      th('stats.plays', { n: plays.total, count: num });
    el.hidden = false;
  }

  /* ================= 界面语言 ================= */

  // 没选过语言时按浏览器语言自动选择（都不支持就用英文）
  function initLang() {
    // 在游戏平台上用平台给的语言（平台要求），否则用浏览器语言
    var platformLang = Platform.locale();
    var langs = platformLang ? [platformLang] : navigator.languages && navigator.languages.length ? navigator.languages : [navigator.language];
    I18n.setLang(prefs.lang || I18n.detect(langs));
  }

  function applyI18n() {
    document.documentElement.lang = I18n.lang();
    document.title = t('app.title');
    var meta = document.querySelector('meta[name="description"]');
    if (meta) meta.setAttribute('content', t('app.description'));
    document.querySelectorAll('[data-i18n]').forEach(function (el) { el.textContent = t(el.getAttribute('data-i18n')); });
    document.querySelectorAll('[data-i18n-html]').forEach(function (el) { el.innerHTML = t(el.getAttribute('data-i18n-html')); });
    document.querySelectorAll('[data-i18n-attr]').forEach(function (el) {
      el.getAttribute('data-i18n-attr').split(';').forEach(function (pair) {
        var i = pair.indexOf(':');
        el.setAttribute(pair.slice(0, i).trim(), t(pair.slice(i + 1).trim()));
      });
    });
    renderLogo();
    $('lang-select').innerHTML = I18n.LANGS.map(function (l) {
      return '<option value="' + l.code + '" lang="' + l.code + '"' + (l.code === I18n.lang() ? ' selected' : '') + '>' + escapeHtml(l.name) + '</option>';
    }).join('');
  }

  // 标题字：中日韩逐字上色，其他语言逐词上色（BlockTurf 拆成 Block / Turf）
  function renderLogo() {
    var title = t('app.title');
    var cjk = /^[぀-ヿ㐀-鿿가-힯]+$/.test(title);
    var parts = cjk ? Array.from(title) : title.split(/\s+|(?=[A-Z])/).filter(Boolean);
    var colors = ['blue', 'yellow', 'red', 'green'];
    var el = $('logo');
    el.setAttribute('aria-label', title);
    el.classList.toggle('words', !cjk);
    el.innerHTML = parts.map(function (part, i) {
      return '<span class="logo-ch" style="--c: var(--p-' + colors[i % colors.length] + '); --i: ' + i + '">' + escapeHtml(part) + '</span>';
    }).join('');
  }

  function setLanguage(code) {
    prefs.lang = I18n.setLang(code);
    savePrefs();
    applyI18n();
    if (!$('setup').hidden) {
      renderSetup();
      buildModeSeg();
      renderPlays();
      if (demo.mode) $('demo-label').innerHTML = modeIcon(demo.mode) + '<b>' + escapeHtml(modeLabel(demo.mode)) + '</b>';
    }
    if (!$('lobby').hidden) renderLobby();
    if (game.state && !$('game').hidden) {
      buildTray();
      applyModeControls();
      if (isReplay()) buildReplayMoves();
      renderGame();
    }
  }

  /* ================= 新手引导 ================= */

  // 每种棋盘第一次进入对局时弹出；看完或跳过后记在本机，顶栏的 ? 可以再看
  var TOUR_FAMILY = { classic: 'square', duo: 'square', trigon: 'trigon', gemblo: 'gemblo', cube: 'cube', prism: 'prism', infect: 'square', infect3: 'trigon', infect6: 'gemblo', siege: 'sky' };
  var tour = { steps: null, i: 0, mode: null };

  function toursSeen() {
    var s = load(STORE_TOURS);
    return s && typeof s === 'object' ? s : {};
  }

  function tourSteps(mode) {
    var fam = TOUR_FAMILY[mode];
    var flat = fam !== 'cube' && fam !== 'prism';
    var touch = !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
    var steps = [
      { target: 'board-wrap', title: 'tour.goalTitle', body: cardOf(mode) === 'infect' || mode === 'siege' ? 'tour.goal.' + cardOf(mode) : 'tour.goal.' + fam },
      { target: 'board-wrap', title: 'tour.startTitle', body: 'tour.start.' + (BOARD_NAME[mode] || mode) },
      fam === 'sky' ? { title: 'tour.ruleTitle', body: 'tour.rule.sky' } : { title: 'tour.ruleTitle', body: 'tour.rule.' + fam, diagram: fam },
      { target: 'dock', title: 'tour.controlsTitle', body: flat ? 'tour.controls.flat' : 'tour.controls.3d', extra: touch ? 'tour.controls.touch' : null },
      { target: 'players', title: 'tour.playersTitle', body: 'tour.players' },
      { target: 'help-btn', title: 'tour.helpTitle', body: 'tour.help' }
    ];
    if (fam === 'sky') steps.splice(3, 0, { target: 'items', title: 'tour.shopTitle', body: 'tour.shop' });
    return steps;
  }

  function maybeStartTour() {
    if (!game.state || isReplay() || toursSeen()[game.state.mode]) return;
    startTour(game.state.mode);
  }

  function startTour(mode) {
    if (tour.steps) return;
    tour.mode = mode;
    tour.steps = tourSteps(mode);
    tour.i = 0;
    // 本地电脑等引导结束再走
    game.touring = true;
    cancelAI();
    syncGameplay();
    var me = myPlayers()[0] || cur();
    $('tour').style.setProperty('--tc', colorVar(me));
    openDialog('tour');
    showTourStep();
  }

  function endTour() {
    if (!tour.steps) return;
    var seen = toursSeen();
    seen[tour.mode] = 1;
    save(STORE_TOURS, seen);
    tour.steps = null;
    game.touring = false;
    closeDialog('tour');
    if (isLocalAITurn()) scheduleAI();
    renderGame();
  }

  function tourGo(d) {
    if (!tour.steps) return;
    var i = tour.i + d;
    if (i >= tour.steps.length) { endTour(); return; }
    tour.i = clamp(i, 0, tour.steps.length - 1);
    showTourStep();
  }

  function showTourStep() {
    var step = tour.steps[tour.i];
    var n = tour.steps.length;
    $('tour-step').textContent = t('tour.step', { k: tour.i + 1, n: n });
    $('tour-title').textContent = t(step.title);
    $('tour-body').innerHTML = '<p>' + t(step.body) + '</p>' +
      (step.extra ? '<p class="tour-extra">' + t(step.extra) + '</p>' : '') +
      (step.diagram ? tourDiagram(step.diagram) : '');
    $('tour-back').disabled = tour.i === 0;
    $('tour-next').textContent = t(tour.i === n - 1 ? 'tour.done' : 'tour.next');
    placeTour();
    replayClass($('tour-card'), 'step-in');
    try { $('tour-next').focus({ preventScroll: true }); } catch (e) { /* 忽略 */ }
  }

  // 聚光框圈住要讲的界面，卡片放在旁边放得下的一侧；放不下时贴在底部
  function placeTour() {
    if (!tour.steps) return;
    var step = tour.steps[tour.i];
    var spot = $('tour-spot'), card = $('tour-card');
    var target = step.target ? $(step.target) : null;
    if (target && target.offsetParent) {
      var r0 = target.getBoundingClientRect();
      if (r0.top < 0 || r0.bottom > window.innerHeight) target.scrollIntoView({ block: r0.height > window.innerHeight * 0.6 ? 'start' : 'center' });
    }
    var r = target && target.offsetParent ? target.getBoundingClientRect() : null;
    $('tour').classList.toggle('dim', !r);
    spot.hidden = !r;
    var vw = document.documentElement.clientWidth, vh = window.innerHeight;
    var w = card.offsetWidth, h = card.offsetHeight, gap = 14, m = 12;
    var x = (vw - w) / 2, y = (vh - h) / 2;
    if (r) {
      var pad = 6;
      spot.style.left = (r.left - pad) + 'px';
      spot.style.top = (r.top - pad) + 'px';
      spot.style.width = (r.width + pad * 2) + 'px';
      spot.style.height = (r.height + pad * 2) + 'px';
      var midY = clamp(r.top + r.height / 2 - h / 2, m, vh - h - m);
      var midX = clamp(r.left + r.width / 2 - w / 2, m, vw - w - m);
      if (r.right + gap + w <= vw - m) { x = r.right + gap; y = midY; }
      else if (r.left - gap - w >= m) { x = r.left - gap - w; y = midY; }
      else if (r.bottom + gap + h <= vh - m) { x = midX; y = r.bottom + gap; }
      else if (r.top - gap - h >= m) { x = midX; y = r.top - gap - h; }
      else { x = midX; y = vh - h - m; }
    }
    card.style.left = Math.max(m, x) + 'px';
    card.style.top = Math.max(m, y) + 'px';
  }

  /* ---------- 规则示意图 ---------- */

  function fmtPoints(pts) {
    return pts.map(function (p) { return p[0].toFixed(3) + ',' + p[1].toFixed(3); }).join(' ');
  }

  function dgFigure(svg, ok, captionKey) {
    return '<figure class="tour-dg ' + (ok ? 'ok' : 'bad') + '">' + svg +
      '<figcaption><b aria-hidden="true">' + (ok ? '✓' : '✗') + '</b> ' + th(captionKey) + '</figcaption></figure>';
  }

  // 平面示意：cells 为 [x, y, 类别]，类别 own / new / other；mark 是接触点
  function dgFlat(geom, cells, mark, ok) {
    var has = {};
    cells.forEach(function (c) { has[c[0] + ',' + c[1]] = c[2]; });
    var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    var cx0 = Infinity, cx1 = -Infinity, cy0 = Infinity, cy1 = -Infinity;
    cells.forEach(function (c) {
      geom.cellPoly(c[0], c[1]).forEach(function (p) {
        minX = Math.min(minX, p[0]); maxX = Math.max(maxX, p[0]);
        minY = Math.min(minY, p[1]); maxY = Math.max(maxY, p[1]);
      });
      cx0 = Math.min(cx0, c[0]); cx1 = Math.max(cx1, c[0]); cy0 = Math.min(cy0, c[1]); cy1 = Math.max(cy1, c[1]);
    });
    var padV = 0.45;
    var out = '';
    // 周围的空格子当作棋盘底纹
    for (var x = cx0 - 2; x <= cx1 + 2; x++) {
      for (var y = cy0 - 2; y <= cy1 + 2; y++) {
        var poly = geom.cellPoly(x, y);
        var cen = geom.centroid(x, y);
        if (cen[0] < minX - padV || cen[0] > maxX + padV || cen[1] < minY - padV || cen[1] > maxY + padV) continue;
        var kind = has[x + ',' + y] || 'empty';
        out += '<polygon points="' + fmtPoints(poly) + '" class="dg-' + kind + '"/>';
      }
    }
    out += '<circle cx="' + mark[0].toFixed(3) + '" cy="' + mark[1].toFixed(3) + '" r="0.2" class="dg-mark"/>';
    var vb = [minX - padV, minY - padV, maxX - minX + padV * 2, maxY - minY + padV * 2];
    return '<svg viewBox="' + vb.map(function (v) { return v.toFixed(3); }).join(' ') + '" aria-hidden="true">' + out + '</svg>';
  }

  // 立体示意：cells 为 [x, 层, z, 类别]；floor(x, z) 给出这一格在地面上的多边形
  function dgSolid(floor, layerH, cells, mark, ok) {
    var C = Math.cos(Math.PI / 6), S = Math.sin(Math.PI / 6);
    function proj(px, py, pz) { return [(px - pz) * C, (px + pz) * S - py * layerH]; }
    var faces = [];
    // 地面格子当底纹，看得出棋子是并排放在地上
    var x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    cells.forEach(function (c) { x0 = Math.min(x0, c[0]); x1 = Math.max(x1, c[0]); z0 = Math.min(z0, c[2]); z1 = Math.max(z1, c[2]); });
    for (var fx = x0; fx <= x1; fx++) {
      for (var fz = z0; fz <= z1; fz++) {
        faces.push({ pts: floor(fx, fz).map(function (p) { return proj(p[0], 0, p[1]); }), kind: 'empty', shade: 'floor' });
      }
    }
    cells.slice().sort(function (a, b) {
      var ca = floor(a[0], a[2]), cb = floor(b[0], b[2]);
      function depth(poly) { return poly.reduce(function (s, p) { return s + p[0] + p[1]; }, 0) / poly.length; }
      return a[1] - b[1] || depth(ca) - depth(cb);
    }).forEach(function (c) {
      var poly = floor(c[0], c[2]);
      var mx = 0, mz = 0;
      poly.forEach(function (p) { mx += p[0] / poly.length; mz += p[1] / poly.length; });
      var y0 = c[1], y1 = c[1] + 1;
      for (var k = 0; k < poly.length; k++) {
        var a = poly[k], b = poly[(k + 1) % poly.length];
        var nx = b[1] - a[1], nz = -(b[0] - a[0]);
        if (nx * ((a[0] + b[0]) / 2 - mx) + nz * ((a[1] + b[1]) / 2 - mz) < 0) { nx = -nx; nz = -nz; }
        if (nx + nz <= 1e-9) continue;
        var shade = nx > nz ? 'r' : 'l';
        faces.push({ pts: [proj(a[0], y0, a[1]), proj(b[0], y0, b[1]), proj(b[0], y1, b[1]), proj(a[0], y1, a[1])], kind: c[3], shade: shade });
      }
      faces.push({ pts: poly.map(function (p) { return proj(p[0], y1, p[1]); }), kind: c[3], shade: 't' });
    });
    var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    var out = '';
    faces.forEach(function (f) {
      f.pts.forEach(function (p) {
        minX = Math.min(minX, p[0]); maxX = Math.max(maxX, p[0]);
        minY = Math.min(minY, p[1]); maxY = Math.max(maxY, p[1]);
      });
      out += '<polygon points="' + fmtPoints(f.pts) + '" class="dg-' + f.kind + (f.shade === 'floor' ? '' : ' dg-face-' + f.shade) + '"/>';
    });
    var mp = proj(mark[0], mark[1], mark[2]);
    out += '<circle cx="' + mp[0].toFixed(3) + '" cy="' + mp[1].toFixed(3) + '" r="0.2" class="dg-mark"/>';
    var pad = 0.4;
    var vb = [minX - pad, minY - pad, maxX - minX + pad * 2, maxY - minY + pad * 2];
    return '<svg viewBox="' + vb.map(function (v) { return v.toFixed(3); }).join(' ') + '" aria-hidden="true">' + out + '</svg>';
  }

  function tourDiagram(fam) {
    var G = Pieces.GEOMETRY;
    var H = Pieces.H;
    var figs = [];
    if (fam === 'square') {
      var own = [[0, 0, 'own'], [0, 1, 'own'], [1, 1, 'own']];
      figs.push(dgFigure(dgFlat(G.square, own.concat([[2, 2, 'new'], [2, 3, 'new'], [3, 2, 'new']]), [2, 2], true), true, 'tour.dg.corner'));
      figs.push(dgFigure(dgFlat(G.square, own.concat([[2, 1, 'new'], [3, 1, 'new'], [3, 0, 'new']]), [2, 1.5], false), false, 'tour.dg.side'));
    } else if (fam === 'trigon') {
      var tOwn = [[0, 0, 'own'], [1, 0, 'own']];
      figs.push(dgFigure(dgFlat(G.tri, tOwn.concat([[3, 0, 'new'], [4, 0, 'new']]), [1.5, 0], true), true, 'tour.dg.corner'));
      figs.push(dgFigure(dgFlat(G.tri, tOwn.concat([[2, 0, 'new'], [3, 0, 'new']]), [1.25, 0.5 * H], false), false, 'tour.dg.side'));
    } else if (fam === 'gemblo') {
      var hOwn = [[0, 0, 'own'], [0, 1, 'own']];
      var gap = [H / 2, 1.75];
      figs.push(dgFigure(dgFlat(G.hex, hOwn.concat([[1, 2, 'new'], [1, 3, 'new']]), gap, true), true, 'tour.dg.apex'));
      figs.push(dgFigure(dgFlat(G.hex, hOwn.concat([[1, 1, 'new'], [1, 2, 'new']]), [H / 2, 1.25], false), false, 'tour.dg.touch'));
      figs.push(dgFigure(dgFlat(G.hex, hOwn.concat([[1, 2, 'new'], [1, 3, 'new'], [1, 1, 'other'], [0, 2, 'other']]), gap, false), false, 'tour.dg.blocked'));
    } else if (fam === 'cube') {
      var square = function (x, z) { return [[x, z], [x + 1, z], [x + 1, z + 1], [x, z + 1]]; };
      var cOwn = [[0, 0, 0, 'own'], [1, 0, 0, 'own']];
      figs.push(dgFigure(dgSolid(square, 1, cOwn.concat([[2, 0, 1, 'new'], [2, 0, 2, 'new']]), [2, 0.5, 1], true), true, 'tour.dg.edge'));
      figs.push(dgFigure(dgSolid(square, 1, cOwn.concat([[2, 0, 0, 'new'], [2, 0, 1, 'new']]), [2, 0.5, 0.5], false), false, 'tour.dg.face'));
    } else {
      var tri = function (x, z) { return G.tri.cellPoly(x, z); };
      var pOwn = [[0, 0, 0, 'own'], [1, 0, 0, 'own']];
      figs.push(dgFigure(dgSolid(tri, 0.7, pOwn.concat([[3, 0, 0, 'new'], [4, 0, 0, 'new']]), [1.5, 0.5, 0], true), true, 'tour.dg.edge'));
      figs.push(dgFigure(dgSolid(tri, 0.7, pOwn.concat([[2, 0, 0, 'new'], [3, 0, 0, 'new']]), [1.25, 0.5, 0.5 * H], false), false, 'tour.dg.face'));
    }
    var legend = '<p class="tour-legend"><span class="lg own"></span>' + th('tour.dg.yours') + '<span class="lg new"></span>' + th('tour.dg.new') +
      (fam === 'gemblo' ? '<span class="lg other"></span>' + th('tour.dg.other') : '') + '</p>';
    return '<div class="tour-dgs">' + figs.join('') + '</div>' + legend;
  }

  /* ================= 联机 ================= */

  var netInfo = { ready: false, net: null, reason: null, promise: null };

  function ensureNet() {
    if (!netInfo.promise) {
      netInfo.promise = Net.detect().then(function (r) {
        netInfo.ready = true;
        netInfo.net = r.net;
        netInfo.reason = r.reason;
        renderOnlinePanel();
        return r;
      }, function () {
        netInfo.ready = true;
        netInfo.reason = 'error';
        renderOnlinePanel();
      });
    }
    return netInfo.promise;
  }

  function canWrite() { return !(netInfo.net && netInfo.net.canWrite === false); }

  function renderOnlinePanel() {
    var note = $('online-note');
    var net = netInfo.net;
    var usable = !!net;
    $('create-room').disabled = !usable || !canWrite();
    $('join-room').disabled = !usable;
    $('join-code').disabled = !usable;
    $('nick').value = prefs.nick;
    if (!netInfo.ready) note.textContent = t('online.checking');
    else if (net && net.kind === 'artifact') note.textContent = t(canWrite() ? 'online.noteShared' : 'online.noteReadOnly');
    else if (net) note.textContent = t('online.noteServer');
    else note.textContent = netInfo.reason === 'file' || netInfo.reason === 'static' ? '' : t('online.noteNone');
    note.hidden = !note.textContent;
    var last = load(STORE_ONLINE);
    var rejoin = $('rejoin-room');
    rejoin.hidden = !(usable && last && last.code && !online);
    if (!rejoin.hidden) rejoin.textContent = t('online.rejoin', { code: last.code });
    $('hall').hidden = !(usable && typeof net.list === 'function');
    if (hallVisible() && !hall.timer) startHall();
  }

  /* ---------- 联机大厅：列出开着的房间，每 5 秒刷新 ---------- */

  var hall = { timer: 0, busy: false };
  function hallVisible() {
    return prefs.tab === 'online' && !$('setup').hidden && !online && !!netInfo.net && typeof netInfo.net.list === 'function';
  }
  function startHall() {
    stopHall();
    if (!hallVisible()) return;
    refreshHall();
    hall.timer = setInterval(refreshHall, 5000);
  }
  function stopHall() {
    clearInterval(hall.timer);
    hall.timer = 0;
  }
  function refreshHall() {
    if (!hallVisible()) { stopHall(); return; }
    if (hall.busy || document.hidden) return;
    hall.busy = true;
    netInfo.net.list().then(renderHall, function () { renderHall(null); }).then(function () { hall.busy = false; });
  }
  function renderHall(list) {
    var ul = $('hall-list'), empty = $('hall-empty');
    empty.textContent = t(list ? 'hall.empty' : 'hall.error');
    empty.hidden = !!(list && list.length);
    ul.innerHTML = (list || []).map(function (r) {
      var waiting = r.status === 'lobby' && r.open > 0;
      var status = r.status === 'playing' ? th('hall.playing') : waiting ? th('hall.waiting', { n: r.open }) : th('hall.ready');
      var people = th('hall.people', { n: r.seated, m: r.seated + r.open });
      return '<li class="hall-row' + (waiting ? ' waiting' : '') + '">' + modeIcon(r.mode) +
        '<div class="hall-info"><b>' + th('hall.room', { name: r.host || t('player.default') }) + '</b>' +
        '<small>' + escapeHtml(modeLabel(r.mode)) + ' · ' + people + ' · ' + status + '</small></div>' +
        '<button type="button" class="btn' + (waiting ? ' primary' : '') + ' small" data-join="' + escapeHtml(r.code) + '">' + th(waiting ? 'online.join' : 'hall.watch') + '</button></li>';
    }).join('');
  }

  function showOnlineError(msg) {
    var el = $('online-error');
    el.textContent = msg || '';
    el.hidden = !msg;
  }

  function tokenFor(code) {
    var map = load(STORE_TOKENS) || {};
    if (!map[code] || typeof map[code] !== 'string') {
      map[code] = Net.randomToken();
      var keys = Object.keys(map);
      if (keys.length > 12) delete map[keys[0]];
      save(STORE_TOKENS, map);
    }
    return map[code];
  }

  function setTokenFor(code, token) {
    var map = load(STORE_TOKENS) || {};
    map[code] = token;
    save(STORE_TOKENS, map);
  }

  // 联机昵称：自己填的优先，其次是平台账号的用户名
  var platformNick = '';
  function nickName() { return Online.cleanName(prefs.nick) || platformNick || '玩家'; }

  function setOnlineBusy(busy) {
    ['create-room', 'join-room', 'rejoin-room'].forEach(function (id) { $(id).disabled = busy || !netInfo.net; });
    if (!busy) renderOnlinePanel();
  }

  function createOnlineRoom() {
    var net = netInfo.net;
    if (!net) return;
    unlockAudio();
    showOnlineError(null);
    setOnlineBusy(true);
    var token = Net.randomToken();
    net.create(token, nickName(), prefs.mode).then(function (code) {
      setTokenFor(code, token);
      return joinRoom(code, { autoClaim: false });
    }).catch(function (e) {
      showOnlineError(e && e.code ? errText(e) : t('online.errCreate'));
    }).then(function () { setOnlineBusy(false); });
  }

  function joinRoom(code, opts) {
    var net = netInfo.net;
    if (!net) return Promise.resolve();
    unlockAudio();
    showOnlineError(null);
    return net.exists(code).then(function (ok) {
      if (!ok) throw new Error(t('online.errNotFound', { code: code }));
      if (online) closeSession(false);
      var token = tokenFor(code);
      online = {
        net: net,
        code: code,
        token: token,
        pid: null,
        room: null,
        peers: null,
        connected: true,
        pending: null,
        aiTimer: 0,
        aiBusy: -1,
        aiAbort: null,
        hostMissingSince: 0,
        hostTried: -1,
        autoClaim: !(opts && opts.autoClaim === false),
        tick: setInterval(onlineTick, 3000),
        previews: {},
        pvSent: 'null'
      };
      save(STORE_ONLINE, { code: code });
      var session = online;
      function live(fn) {
        return function () { if (online === session) fn.apply(null, arguments); };
      }
      net.connect(code, token, {
        onIdentity: live(function (id) { online.pid = id; renderOnlineViews(); }),
        onRoom: live(onRoom),
        onPeers: live(function (ids) { online.peers = ids; renderOnlineViews(); maybeRunAI(); }),
        onPreview: live(function (id, pv) {
          var had = !!remotePreviewSafe();
          online.previews[id] = pv;
          if ($('game').hidden || !game.state) return;
          if (had !== !!remotePreviewSafe()) renderTurn();
          drawBoard();
        }),
        onConnection: live(function (c) { online.connected = c; renderOnlineViews(); }),
        onGone: live(function () {
          closeSession(true);
          save(STORE_ONLINE, null);
          prefs.tab = 'online';
          showScreen('setup');
          showOnlineError(t('online.errClosed', { code: code }));
        }),
        onError: live(function () { lobbyError(t('err.corrupt')); })
      });
      game.mode = 'online';
      showScreen('lobby');
      renderLobby();
    }).catch(function (e) {
      showOnlineError(e && e.code ? errText(e) : (e && e.message) || t('online.errJoin'));
    });
  }

  function onRoom(room) {
    online.room = room;
    if (online.autoClaim && room.status === 'lobby' && online.pid && canWrite()) {
      online.autoClaim = false;
      var hasSeat = room.seats.some(function (s) { return s.owner === online.pid; });
      var free = room.seats.findIndex(function (s) { return s.kind === 'open' && !s.owner; });
      if (!hasSeat && free >= 0) sendOp({ type: 'claim', seat: free, name: nickName() }, true).catch(function () {});
    }
    if (room.status === 'lobby') {
      if ($('lobby').hidden) {
        closeDialog('end-dialog');
        clearTimeout(game.endTimer);
        game.state = null;
        game.gameId = null;
        showScreen('lobby');
      }
      renderLobby();
    } else {
      syncOnlineGame(room);
    }
    reportRoom();
  }

  // 告诉平台玩家所在的房间：在房间里等人、还有空座位时朋友可以通过平台的「邀请朋友」加入
  function reportRoom() {
    if (!online || !online.room) return;
    var r = online.room;
    var open = r.seats.some(function (st) { return st.kind === 'open' && !st.owner; });
    Platform.updateRoom(online.code, r.status === 'lobby' && open);
  }

  // 从平台的邀请进入房间（打开游戏时，或者已经在玩时接受了邀请）
  function joinFromPlatform(code) {
    code = Online.normalizeCode(code);
    if (!code) return Promise.resolve();
    return ensureNet().then(function () {
      if (!netInfo.net || (online && online.code === code)) return;
      prefs.tab = 'online';
      if ($('setup').hidden) showScreen('setup');
      else renderSetup();
      setOnlineBusy(true);
      return joinRoom(code).then(function () { setOnlineBusy(false); });
    });
  }

  // CrazyGames：打开就直接进入对局（平台要求新玩家不经过菜单直接开玩，加载时间也算到对局开始为止）。
  // 从邀请进来时进朋友的房间；从平台的多人入口进来时直接建房间；否则继续没下完的局，或者按上次的设置开一局
  function landOnPlatform() {
    Platform.onJoinRoom(function (code) { joinFromPlatform(code); });
    Platform.username().then(function (name) {
      platformNick = Online.cleanName(name || '');
      if (platformNick) $('nick').placeholder = platformNick;
    });
    var invite = Platform.inviteRoom();
    if (invite) { joinFromPlatform(invite); return; }
    if (Platform.instantMultiplayer()) {
      ensureNet().then(function () {
        if (!netInfo.net) { startLocalNow(); return; }
        prefs.tab = 'online';
        renderSetup();
        createOnlineRoom();
      });
      return;
    }
    startLocalNow();
  }

  function startLocalNow() {
    var s = loadSaved();
    if (s) { enterGame('local', s.config, s.actions); return; }
    var cfg = buildLocalConfig();
    if (cfg) enterGame('local', cfg);
  }

  function renderOnlineViews() {
    if (!online) return;
    if (!$('lobby').hidden) renderLobby();
    if (!$('game').hidden && game.state) renderGame();
  }

  function onlineTick() {
    if (!online || !online.room || !online.peers || !online.pid) return;
    var room = online.room;
    if (online.peers.indexOf(room.host) >= 0) {
      online.hostMissingSince = 0;
      return;
    }
    if (!online.hostMissingSince) {
      online.hostMissingSince = Date.now();
      return;
    }
    if (Date.now() - online.hostMissingSince < 8000 || online.hostTried === room.rev) return;
    var owners = Online.seatOwners(room).filter(function (id) { return online.peers.indexOf(id) >= 0; }).sort();
    if (owners[0] !== online.pid) return;
    online.hostTried = room.rev;
    sendOp({ type: 'host' }, true).then(function () { toast(t('online.becameHost')); }, function () {});
  }

  function sendOp(op, quiet) {
    if (!online) return Promise.reject(new Error(t('online.errNotInRoom')));
    return online.net.op(op).catch(function (err) {
      if (!quiet && err.code !== 'stale') lobbyError(errText(err));
      throw err;
    });
  }

  function lobbyError(msg) {
    if (!$('lobby').hidden) {
      var el = $('lobby-error');
      el.textContent = msg;
      el.hidden = !msg;
    } else if (!$('game').hidden) {
      toast(msg, 'warn');
    }
  }

  function closeSession(notify) {
    if (!online) return;
    var o = online;
    online = null;
    clearInterval(o.tick);
    clearTimeout(o.aiTimer);
    clearTimeout(o.ackTimer);
    if (o.aiAbort) o.aiAbort.abort();
    clearTimeout(o.pvTimer);
    o.net.disconnect();
    Platform.updateRoom(null);
    if (!notify) o.net.opAt(o.code, o.token, { type: 'leave' }).catch(function () {});
    game.mode = 'local';
    game.state = null;
    game.gameId = null;
  }

  function leaveRoom() {
    var playing = online && online.room && online.room.status === 'playing' && myPlayers().length && !game.state.over;
    var go = function () {
      closeSession(false);
      save(STORE_ONLINE, null);
      closeDialog('end-dialog');
      prefs.tab = 'online';
      showScreen('setup');
    };
    if (!playing) return go();
    confirmBox(t('leave.title'), t('leave.text'), t('leave.yes')).then(function (ok) {
      if (ok) go();
    });
  }

  function renderLobby() {
    if (!online) return;
    $('lobby-code').textContent = online.code;
    var conn = $('lobby-conn');
    conn.textContent = t(online.connected ? 'lobby.connected' : 'lobby.reconnecting');
    conn.classList.toggle('off', !online.connected);
    var room = online.room;
    var seatsEl = $('lobby-seats');
    if (!room || !online.pid) {
      seatsEl.innerHTML = '<li class="seat"><span class="seat-swatch"></span><div class="ls-main"><b>' + th('lobby.entering') + '</b></div></li>';
      $('lobby-start').hidden = true;
      return;
    }
    var me = online.pid;
    var isHost = room.host === me;
    var M = Engine.MODES[room.mode];
    var known = peersKnown();

    var modeBox = $('lobby-mode');
    var modeKey = I18n.lang() + '|' + isHost;
    if (modeBox.dataset.key !== modeKey) {
      modeBox.dataset.key = modeKey;
      modeBox.innerHTML = modeCards('lobby-mode', room.mode, !isHost);
      moveThumb(modeBox, true);
    } else {
      $('lobby-mode-' + cardOf(room.mode)).checked = true;
      moveThumb(modeBox);
    }
    boardVariant($('lobby-variant'), 'lobby-variant', room.mode, !isHost);
    // 人数固定的棋盘：房主把之前设成空位的座位改回电脑
    if (isHost && countOptions(room.mode).length === 1 && online.fixedRev !== room.rev &&
        room.seats.some(function (s) { return s.kind === 'off'; })) {
      online.fixedRev = room.rev;
      room.seats.reduce(function (pr, s, i) {
        return s.kind === 'off' ? pr.then(function () { return sendOp({ type: 'seat', seat: i, kind: 'ai' }, true); }) : pr;
      }, Promise.resolve()).catch(function () {});
    }

    // 人数：没设成空位的座位数；房主改人数就把后面的座位设为空位或恢复
    var active = room.seats.filter(function (s) { return s.kind !== 'off'; }).length;
    var lobbyCount = $('lobby-count');
    var counts = countOptions(room.mode);
    lobbyCount.hidden = counts.length < 2;
    lobbyCount.innerHTML = counts.map(function (c) {
      return '<label><input type="radio" name="lobby-count" value="' + c + '"' + (c === active ? ' checked' : '') + (isHost ? '' : ' disabled') + '><span>' + c + '</span></label>';
    }).join('');

    seatsEl.innerHTML = M.seats.map(function (seat, i) {
      var s = room.seats[i];
      if (s.kind === 'off') return '';
      var mine = s.owner === me;
      var title, sub;
      var color = colorName(seat.color);
      if (s.kind === 'off') { title = t('lobby.offTitle'); sub = t('lobby.offSub'); }
      else if (s.kind === 'ai') { title = t('seat.aiName', { color: color }); sub = t('lobby.aiSub', { level: levelLabel(s.level) }) + (s.level === 'llm' && s.model ? ' · ' + profileLabel(s.model) : ''); }
      else if (s.owner) {
        title = nameOf({ type: 'human', name: s.name });
        sub = t(mine ? 'lobby.you' : 'lobby.player') + (s.owner === room.host ? ' · ' + t('lobby.host') : '') +
          (known ? ' · ' + t(isPeerOnline(s.owner) ? 'lobby.online' : 'lobby.offline') : '');
      } else { title = t('lobby.openTitle'); sub = t('lobby.openSub'); }
      var actions = '';
      if (s.kind === 'open' && !s.owner && canWrite()) actions += '<button type="button" class="btn primary" data-claim="' + i + '">' + th('lobby.claim') + '</button>';
      if (mine) actions += '<button type="button" class="btn" data-release="' + i + '">' + th('lobby.release') + '</button>';
      var hostCtl = '';
      if (isHost) {
        var kinds = [['open', t('seat.human')], ['ai', t('seat.ai')]];
        actions += '<div class="seg small" role="radiogroup" aria-label="' + th('seat.typeAria', { color: color }) + '">' + kinds.map(function (k) {
          return '<label><input type="radio" name="lobby-kind-' + i + '" value="' + k[0] + '" data-kind="' + i + '"' + (s.kind === k[0] ? ' checked' : '') + '><span>' + escapeHtml(k[1]) + '</span></label>';
        }).join('') + '</div>';
        if (s.kind === 'ai') {
          hostCtl = '<div class="seat-level">' + th('seat.level') + ' <div class="seg small" role="radiogroup" aria-label="' + th('seat.levelAria') + '">' + LEVEL_CHOICES.map(function (lv) {
            return '<label><input type="radio" name="lobby-level-' + i + '" value="' + lv + '" data-level="' + i + '"' + (s.level === lv ? ' checked' : '') + '><span>' + escapeHtml(levelLabel(lv)) + '</span></label>';
          }).join('') + '</div>' +
            (s.level === 'llm' ? '<label class="seat-model">' + th('seat.model') + ' <select data-model="' + i + '" aria-label="' + th('seat.modelAria', { color: color }) + '">' + profileOptions(s.model) + '</select></label>' : '') +
            '</div>';
        }
      }
      return '<li class="seat lobby-seat' + (s.kind === 'off' ? ' off' : '') + (mine ? ' mine' : '') + '" style="--c: var(--p-' + seat.color + ')">' +
        '<span class="seat-swatch" aria-hidden="true">' + escapeHtml(t('colorShort.' + seat.color)) + '</span>' +
        '<div class="ls-main"><b>' + escapeHtml(title) + '</b><small>' + escapeHtml(sub) + '</small></div>' +
        '<div class="ls-actions">' + actions + '</div>' + hostCtl +
        '</li>';
    }).join('');

    $('lobby-speed').value = room.speed;
    $('lobby-speed').disabled = !isHost;
    // 👥 空岛床战 4 人房间可以组队，房主来勾
    $('lobby-teams-opt').hidden = !(room.mode === 'siege' && room.seats.filter(function (s) { return s.kind !== 'off'; }).length === 4);
    $('lobby-teams').checked = !!room.teams;
    $('lobby-teams').disabled = !isHost;
    if (document.activeElement !== $('lobby-nick')) $('lobby-nick').value = prefs.nick;

    var start = $('lobby-start');
    var wait = $('lobby-wait');
    start.hidden = !isHost;
    if (isHost) {
      var check = Online.applyOp(room, { type: 'start' }, me, { now: Date.now() });
      start.disabled = !!check.error;
      wait.textContent = check.error ? errText(check) : '';
    } else {
      wait.textContent = t('lobby.waitHost');
    }

    var people = $('lobby-people');
    var ids = known ? online.peers.slice() : Online.seatOwners(room);
    if (ids.indexOf(me) < 0) ids.unshift(me);
    people.innerHTML = ids.map(function (id) {
      var seatIdx = room.seats.findIndex(function (s) { return s.owner === id; });
      var name = seatIdx >= 0 ? nameOf({ type: 'human', name: room.seats[seatIdx].name }) : t('lobby.spectator');
      var color = seatIdx >= 0 ? 'var(--p-' + M.seats[seatIdx].color + ')' : 'var(--ink-soft)';
      var tag = escapeHtml((id === me ? t('lobby.you') : '') + (id === room.host ? (id === me ? ' · ' : '') + t('lobby.host') : ''));
      return '<li style="--c:' + color + '"><i></i><span>' + escapeHtml(name) + '</span><small>' + tag + '</small></li>';
    }).join('');
  }

  /* ================= 事件绑定 ================= */

  // 空岛床战：拖动棋盘换地方（鼠标左键没拿棋子时、单指没拿棋子时、双指随时）
  function startPan(e, canvas) {
    var cam = skyCam();
    game.pan = { id: e.pointerId, x: e.clientX, y: e.clientY, cx: cam.x, cy: cam.y, moved: false, tap: canAct() && game.sel.piece < 0 };
    game.edge = null;
    try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* 忽略 */ }
  }
  function panMove(e) {
    var pan = game.pan, cam = skyCam();
    if (!cam) { game.pan = null; return; }
    if (!pan.moved && Math.abs(e.clientX - pan.x) + Math.abs(e.clientY - pan.y) > 5) pan.moved = true;
    if (!pan.moved) return;
    var k = game.view.layout(game.state.topo).k;
    cam.x = pan.cx - (e.clientX - pan.x) / k;
    cam.y = pan.cy - (e.clientY - pan.y) / k;
    camClamp(cam, game.state.topo.cols);
    game.camTo = null;
    drawBoard();
  }
  function touchMid(ptrs) {
    var ids = Object.keys(ptrs), x = 0, y = 0;
    ids.forEach(function (id) { x += ptrs[id].x / ids.length; y += ptrs[id].y / ids.length; });
    return { x: x, y: y };
  }

  function bindBoard() {
    var canvas = $('board');
    var orbit = null;
    var ptrs = {};    // 按在棋盘上的手指

    canvas.addEventListener('pointermove', function (e) {
      if (!game.state) return;
      if (orbit) {
        var dx = e.clientX - orbit.x, dy = e.clientY - orbit.y;
        if (Math.abs(dx) + Math.abs(dy) > 4) orbit.moved = true;
        var cam = game.view.cam;
        cam.yaw = orbit.yaw - dx * 0.009;
        cam.pitch = View3D.clampPitch(orbit.pitch + dy * 0.006);
        game.view.camTarget = null;
        drawBoard();
        return;
      }
      if (e.pointerType !== 'mouse' && ptrs[e.pointerId]) {
        ptrs[e.pointerId] = { x: e.clientX, y: e.clientY };
        if (game.pan2) {
          var mid = touchMid(ptrs), cam2 = skyCam(), k2 = game.view.layout(game.state.topo).k;
          if (cam2) {
            cam2.x = game.pan2.cx - (mid.x - game.pan2.x) / k2;
            cam2.y = game.pan2.cy - (mid.y - game.pan2.y) / k2;
            camClamp(cam2, game.state.topo.cols);
            game.camTo = null;
            drawBoard();
          }
          return;
        }
      }
      if (game.pan && game.pan.id === e.pointerId) { panMove(e); return; }
      if (e.pointerType === 'mouse' || game.touch) game.lastPtr = { x: e.clientX, y: e.clientY };
      edgeUpdate(e, canvas);
      var cell = game.view.cellAt(e.clientX, e.clientY, game.state);
      // 空岛床战：棋子已经落好、正在挑放东西的格子 / 发射方向时，只跟着光标预览
      if (game.pending && canAct()) {
        if (!sameCell(cell, game.hover)) { game.hover = cell; drawBoard(); }
        return;
      }
      if (e.pointerType === 'mouse') {
        var prevHover = game.hover;
        game.hover = cell;
        if (game.state.sky && !sameCell(prevHover, cell) && skyHoverMatters(prevHover, cell)) drawBoard();
        if (!canAct() || game.sel.piece < 0 || !cell) return;
        if (game.hintLockCell) {
          if (sameCell(cell, game.hintLockCell)) return;
          game.hintLockCell = null;
        }
        if (sameCell(cell, game.ghost)) return;
        game.ghost = copyCell(cell);
        clampGhost();
        drawBoard();
      } else if (game.touch && cell) {
        if (!sameCell(cell, game.touch.start)) game.touch.moved = true;
        game.ghost = copyCell(cell);
        clampGhost();
        drawBoard();
      }
    });

    canvas.addEventListener('pointerleave', function (e) {
      if (e.pointerType !== 'mouse') return;
      game.lastPtr = null;
      game.edge = null;
      var had = game.hover;
      game.hover = null;
      if (game.state && game.state.sky && had) drawBoard();
    });

    canvas.addEventListener('pointerdown', function (e) {
      if (!game.state) return;
      // 立体：右键拖动、Shift+拖动，或没选棋子时拖动 = 旋转视角
      if (is3D() && (e.button === 2 || (e.button === 0 && (e.shiftKey || game.sel.piece < 0 || !canAct())))) {
        e.preventDefault();
        var cam = game.view.cam || (game.view.cam = { yaw: View3D.DEFAULT_CAM.yaw, pitch: View3D.DEFAULT_CAM.pitch });
        orbit = { x: e.clientX, y: e.clientY, yaw: cam.yaw, pitch: cam.pitch, button: e.button, shift: e.shiftKey, moved: false };
        try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* 忽略 */ }
        return;
      }
      // 空岛床战：第二根手指按下 = 双指拖动棋盘
      if (e.pointerType !== 'mouse') {
        ptrs[e.pointerId] = { x: e.clientX, y: e.clientY };
        if (skyCam() && Object.keys(ptrs).length >= 2) {
          e.preventDefault();
          var m2 = touchMid(ptrs), c2 = skyCam();
          game.touch = null;
          game.pan = null;
          game.edge = null;
          game.pan2 = { x: m2.x, y: m2.y, cx: c2.x, cy: c2.y };
          try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* 忽略 */ }
          return;
        }
      }
      if (e.button === 2) { e.preventDefault(); rotate(1); return; }
      if (e.button === 1) { e.preventDefault(); flip(); return; }
      if (e.button !== 0) return;
      var cell = game.view.cellAt(e.clientX, e.clientY, game.state);
      // 空岛床战：挑了东西时点方向 / 自己的方块；没拿棋子（或者不是自己的回合）时拖动棋盘
      if (skyCam()) {
        if (canAct() && skyItemClick(cell)) return;
        if (!canAct() || (game.sel.piece < 0 && !game.pending)) { e.preventDefault(); startPan(e, canvas); return; }
      }
      if (!canAct()) return;
      if (game.sel.piece < 0) {
        toast(t(game.state.sky ? 'item.pickTray' : 'toast.pickTray'));
        return;
      }
      if (!cell) return;
      if (e.pointerType === 'mouse') {
        game.ghost = copyCell(cell);
        game.hintLockCell = null;
        clampGhost();
        tryPlace();
        return;
      }
      e.preventDefault();
      try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* 忽略 */ }
      var prev = game.ghost && game.ghostByTap ? copyCell(game.ghost) : null;
      game.ghost = copyCell(cell);
      clampGhost();
      game.touch = { start: cell, prev: prev, moved: false };
      drawBoard();
    });

    canvas.addEventListener('pointerup', function (e) {
      if (e.pointerType !== 'mouse') {
        delete ptrs[e.pointerId];
        if (game.pan2) {
          if (!Object.keys(ptrs).length) game.pan2 = null;
          return;
        }
        game.lastPtr = null;
        game.edge = null;
      }
      if (game.pan && game.pan.id === e.pointerId) {
        var pan = game.pan;
        game.pan = null;
        if (!pan.moved && pan.tap) toast(t('item.pickTray'));
        return;
      }
      if (orbit) {
        var o = orbit;
        orbit = null;
        if (!o.moved) {
          if (o.button === 2) rotate(1);
          else if (!o.shift && canAct() && game.sel.piece < 0) toast(t('toast.pickTray3d'));
        }
        renderSelection();
        return;
      }
      if (e.pointerType === 'mouse' || !game.touch) return;
      var tc = game.touch;     // 别叫 t：会把翻译函数 t() 遮住
      game.touch = null;
      // 在同一位置再点一次即放置
      if (!tc.moved && sameCell(tc.prev, game.ghost)) {
        tryPlace();
        return;
      }
      game.ghostByTap = true;
      drawBoard();
    });

    canvas.addEventListener('pointercancel', function (e) {
      delete ptrs[e.pointerId];
      game.touch = null;
      orbit = null;
      game.pan = null;
      game.pan2 = null;
      game.edge = null;
    });
    canvas.addEventListener('contextmenu', function (e) { e.preventDefault(); });
    canvas.addEventListener('wheel', function (e) {
      // 空岛床战：滚轮 / 触控板拖动棋盘（Shift + 滚轮左右拖）
      if (skyCam()) {
        e.preventDefault();
        var L = game.view.layout(game.state.topo), unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? L.css : 1;
        var dx = e.deltaX * unit, dy = e.deltaY * unit;
        if (e.shiftKey && !dx) { dx = dy; dy = 0; }
        if (camMoveBy(dx / L.k, dy / L.k)) drawBoard();
        return;
      }
      if (!canAct() || game.sel.piece < 0) return;
      e.preventDefault();
      var now = performance.now();
      if (now - game.lastWheel < 140) return;
      game.lastWheel = now;
      rotate(e.deltaY > 0 ? 1 : -1);
    }, { passive: false });
  }

  function moveGhostBy(dir) {
    var topo = game.state.topo;
    if (!game.ghost) {
      game.ghost = defaultGhost();
    } else if (topo.dims === 3) {
      var s = View3D.screenStep(game.view, dir, topo.kind);
      game.ghost = { x: game.ghost.x + s[0], z: game.ghost.z + s[1] };
    } else {
      var tri = topo.kind === 'tri';
      var d = { left: [tri ? -2 : -1, 0], right: [tri ? 2 : 1, 0], up: [0, -1], down: [0, 1] }[dir];
      // 平顶六边形：左右换列时上下交替半格，保持水平移动
      if (topo.kind === 'hex' && d[0]) d = [d[0], d[0] < 0 ? (game.ghost.x & 1 ? 1 : 0) : (game.ghost.x & 1 ? 0 : -1)];
      var nx = game.ghost.x + d[0], ny = game.ghost.y + d[1];
      if (tri && (nx < 0 || ny < 0 || nx >= topo.cols || ny >= topo.rows || !topo.valid[ny * topo.cols + nx])) return;
      game.ghost = { x: nx, y: ny };
    }
    game.hintLockCell = null;
    clampGhost();
    if (skyCam() && game.ghost) camEnsure([game.ghost.y * topo.cols + game.ghost.x], 3);
    drawBoard();
  }

  function bindKeys() {
    document.addEventListener('keydown', function (e) {
      if ($('game').hidden || anyDialogOpen() || !game.state || !$('ad-shield').hidden) return;
      var tag = (e.target && e.target.tagName) || '';
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
      var key = e.key;
      if ((e.ctrlKey || e.metaKey) && (key === 'z' || key === 'Z')) {
        e.preventDefault();
        undo();
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      var cube = is3D();
      var k = key.length === 1 ? key.toLowerCase() : key;
      if (isReplay()) {
        var steps = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -1, ArrowDown: 1 };
        if (steps[key]) { e.preventDefault(); replayStep(steps[key]); return; }
        if (key === 'Home') { e.preventDefault(); replayJump(0); return; }
        if (key === 'End') { e.preventDefault(); replayJump(replay.n); return; }
        if (key === ' ' && (document.activeElement === document.body || document.activeElement === $('board'))) {
          e.preventDefault();
          toggleReplayPlay();
          return;
        }
        if (!cube) return;
      }
      // 空岛床战：1–6 挑道具，B 看自己的床，T 一处一处看别人的 TNT
      if (game.state.sky && !cube && !isReplay()) {
        if (/^[1-9]$/.test(k) && SHOP[+k - 1] != null) { e.preventDefault(); pickItem(SHOP[+k - 1]); return; }
        if (k === 'b') { camToBed(); return; }
        if (k === 't') { camToThreat(); return; }
        if (k === 'c') { toggleFollow(); return; }
      }
      if (k === 'r') { rotate(e.shiftKey ? -1 : 1); return; }
      if (k === 'f') { flip(); return; }
      if (k === 'h') { giveHint(); return; }
      if (tableActive()) {
        if (k === 'g') { roll(); return; }
        if (k === 'v') { toggleTopView(); return; }
        if (k === 'e') { rotate(-1); return; }
      } else if (cube) {
        if (k === 'x') { setXray(!(game.view && game.view.xray)); return; }
        if (k === '[') { setSlice(+$('layer-range').value - 1); return; }
        if (k === ']') { setSlice(+$('layer-range').value + 1); return; }
        if (k === 'g') { roll(); return; }
        if (k === 'q') { turnCamera(-1, 0); return; }
        if (k === 'e') { turnCamera(1, 0); return; }
      } else if (k === 'e') { rotate(-1); return; }
      if (key === 'Escape') {
        if (game.pending) { game.pending = null; toast(t('item.unplace')); renderDock(); drawBoard(); return; }
        if (game.item) { clearItem(true); return; }
        if (game.sel.piece >= 0) { game.sel.piece = -1; game.hint = null; renderDock(); drawBoard(); }
        return;
      }
      var dirs = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' };
      // 空岛床战：没拿棋子时方向键拖动棋盘
      if (dirs[key] && skyCam() && !(canAct() && game.sel.piece >= 0) && (document.activeElement === document.body || document.activeElement === $('board'))) {
        e.preventDefault();
        var dd = { left: [-4, 0], right: [4, 0], up: [0, -4], down: [0, 4] }[dirs[key]], base = game.camTo || skyCam();
        camGo({ x: base.x + dd[0], y: base.y + dd[1] }, true);
        return;
      }
      if (dirs[key] && canAct() && game.sel.piece >= 0) {
        e.preventDefault();
        moveGhostBy(dirs[key]);
        return;
      }
      var focusOk = document.activeElement === document.body || document.activeElement === $('board');
      if ((key === 'Enter' || key === ' ') && focusOk && canAct() && game.sel.piece >= 0) {
        e.preventDefault();
        if (!game.ghost) { game.ghost = defaultGhost(); clampGhost(); drawBoard(); }
        else tryPlace();
      }
    });
  }

  function bindUI() {
    $('local-panel').addEventListener('submit', function (e) {
      e.preventDefault();
      unlockAudio();
      var cfg = buildLocalConfig();
      if (!cfg) {
        var err = $('setup-error');
        err.textContent = t(Engine.MODES[prefs.mode].counts ? 'setup.errGemblo' : 'setup.errFew');
        err.hidden = false;
        return;
      }
      enterGame('local', cfg);
    });

    [['tab-local', 'local'], ['tab-online', 'online']].forEach(function (t) {
      $(t[0]).addEventListener('click', function () {
        prefs.tab = t[1];
        savePrefs();
        renderSetup();
        if (t[1] === 'online') { ensureNet(); if (netInfo.ready) renderOnlinePanel(); } else stopHall();
      });
    });

    $('mode-seg').addEventListener('change', function (e) {
      if (e.target.name !== 'mode') return;
      prefs.mode = e.target.value === 'infect' ? (INFECT_BOARDS.indexOf(prefs.infectBoard) >= 0 ? prefs.infectBoard : 'infect') : e.target.value;
      savePrefs();
      renderSetup();
      restartDemo();
    });
    $('board-variant').addEventListener('change', function (e) {
      if (e.target.name !== 'board-variant' || INFECT_BOARDS.indexOf(e.target.value) < 0) return;
      prefs.mode = prefs.infectBoard = e.target.value;
      savePrefs();
      renderSetup();
      restartDemo();
    });
    $('daily-btn').addEventListener('click', startDaily);
    $('opt-teams').addEventListener('change', function (e) {
      prefs.skyTeams = e.target.checked;
      savePrefs();
      renderSetup();
    });
    $('presets').addEventListener('click', function (e) {
      var b = e.target.closest('[data-preset]');
      if (!b) return;
      var mode = prefs.mode;
      presetsFor(seatCount(mode))[+b.dataset.preset].forEach(function (type, i) { prefs.seats[mode][i].type = type; });
      savePrefs();
      renderSetup();
    });
    $('count-seg').addEventListener('change', function (e) {
      if (e.target.name !== 'seat-count') return;
      prefs.counts[prefs.mode] = +e.target.value;
      savePrefs();
      renderSetup();
      restartDemo();
      var again = $('seat-count-' + e.target.value);
      if (again) again.focus();
    });
    $('seats').addEventListener('click', function (e) {
      var b = e.target.closest('[data-llm]');
      if (b) claudeSample().then(function () { openLlmDialog(prefs.seats[prefs.mode][+b.dataset.llm].model); });
    });
    $('seats').addEventListener('input', function (e) {
      if (!e.target.classList.contains('seat-name')) return;
      prefs.seats[prefs.mode][+e.target.dataset.seat].name = e.target.value;
      savePrefs();
    });
    $('seats').addEventListener('change', function (e) {
      var el = e.target;
      if (el.dataset.seat === undefined) return;
      var i = +el.dataset.seat;
      var s = prefs.seats[prefs.mode][i];
      var focusId = el.id;
      if (el.name === 'seat-type-' + i) s.type = el.value;
      else if (el.classList.contains('seat-level-sel')) s.level = el.value;
      else if (el.classList.contains('seat-model-sel')) s.model = el.value;
      else return;
      savePrefs();
      renderSetup();
      var again = $(focusId);
      if (again) again.focus();
      if (s.type === 'ai' && s.level === 'llm' && el.name !== 'seat-type-' + i) ensureLLMSetup(s.model);
    });
    $('opt-hints').addEventListener('change', function (e) { prefs.hints = e.target.checked; savePrefs(); });
    $('opt-follow').addEventListener('change', function (e) { prefs.skyFollow = e.target.checked; savePrefs(); });
    $('opt-sound').addEventListener('change', function (e) { prefs.sound = e.target.checked; savePrefs(); });
    $('opt-speed').addEventListener('change', function (e) { prefs.speed = e.target.value; savePrefs(); });
    $('opt-dark').addEventListener('change', function (e) { setTheme(e.target.checked); });

    $('resume-btn').addEventListener('click', function () {
      unlockAudio();
      var s = loadSaved();
      if (!s) { renderSetup(); return; }
      enterGame('local', s.config, s.actions);
    });

    // 联机入口
    $('nick').addEventListener('input', function (e) { prefs.nick = Online.cleanName(e.target.value); savePrefs(); });
    $('create-room').addEventListener('click', createOnlineRoom);
    function doJoin() {
      var code = Online.normalizeCode($('join-code').value);
      if (!code) { showOnlineError(t('online.errCode')); return; }
      setOnlineBusy(true);
      joinRoom(code).then(function () { setOnlineBusy(false); });
    }
    $('join-room').addEventListener('click', doJoin);
    $('hall-refresh').addEventListener('click', function () { refreshHall(); });
    $('hall-list').addEventListener('click', function (e) {
      var b = e.target.closest('[data-join]');
      if (!b) return;
      setOnlineBusy(true);
      joinRoom(b.dataset.join).then(function () { setOnlineBusy(false); });
    });
    $('items').addEventListener('click', function (e) {
      var j = e.target.closest('[data-jump]');
      if (j) { if (j.dataset.jump === 'bed') camToBed(); else camToThreat(); return; }
      var b = e.target.closest('.item-btn');
      if (b && !b.disabled) pickItem(+b.dataset.k);
    });
    $('items').addEventListener('mouseover', function (e) {
      var b = e.target.closest('.item-btn');
      if (b) setItemDesc(+b.dataset.k);
    });
    $('items').addEventListener('focusin', function (e) {
      var b = e.target.closest('.item-btn');
      if (b) setItemDesc(+b.dataset.k);
    });
    $('items').addEventListener('mouseleave', function () { setItemDesc(null); });
    $('join-code').addEventListener('keydown', function (e) { if (e.key === 'Enter') doJoin(); });
    $('rejoin-room').addEventListener('click', function () {
      var last = load(STORE_ONLINE);
      if (!last || !last.code) return;
      setOnlineBusy(true);
      joinRoom(last.code, { autoClaim: false }).then(function () { setOnlineBusy(false); });
    });

    // 房间
    $('lobby-leave').addEventListener('click', leaveRoom);
    $('copy-code').addEventListener('click', function () {
      if (!online) return;
      var btn = $('copy-code');
      function done(ok) {
        btn.textContent = t(ok ? 'lobby.copied' : 'lobby.copyManual');
        setTimeout(function () { btn.textContent = t('lobby.copy'); }, 1600);
        if (!ok) {
          var range = document.createRange();
          range.selectNodeContents($('lobby-code'));
          var sel = window.getSelection();
          sel.removeAllRanges();
          sel.addRange(range);
        }
      }
      try {
        navigator.clipboard.writeText(online.code).then(function () { done(true); }, function () { done(false); });
      } catch (e) { done(false); }
    });
    $('lobby-mode').addEventListener('change', function (e) {
      if (e.target.name === 'lobby-mode') sendOp({ type: 'mode', mode: e.target.value === 'infect' && online.room && cardOf(online.room.mode) === 'infect' ? online.room.mode : e.target.value }).catch(renderLobby);
    });
    $('lobby-variant').addEventListener('change', function (e) {
      if (e.target.name === 'lobby-variant') sendOp({ type: 'mode', mode: e.target.value }).catch(renderLobby);
    });
    $('lobby-seats').addEventListener('click', function (e) {
      var b = e.target.closest('button');
      if (!b) return;
      $('lobby-error').hidden = true;
      if (b.dataset.claim) sendOp({ type: 'claim', seat: +b.dataset.claim, name: nickName() }).catch(function () {});
      if (b.dataset.release) sendOp({ type: 'release', seat: +b.dataset.release }).catch(function () {});
    });
    $('lobby-seats').addEventListener('change', function (e) {
      var t = e.target;
      $('lobby-error').hidden = true;
      if (t.dataset.kind) sendOp({ type: 'seat', seat: +t.dataset.kind, kind: t.value }).catch(renderLobby);
      if (t.dataset.level) {
        var op = { type: 'seat', seat: +t.dataset.level, level: t.value };
        if (t.value === 'llm') {
          op.model = llmProfile(online && online.room && online.room.seats[op.seat] ? online.room.seats[op.seat].model : '').name;
          ensureLLMSetup(op.model);
        }
        sendOp(op).catch(renderLobby);
      }
      if (t.dataset.model) {
        sendOp({ type: 'seat', seat: +t.dataset.model, model: t.value }).catch(renderLobby);
        ensureLLMSetup(t.value);
      }
    });
    $('lobby-count').addEventListener('change', function (e) {
      if (e.target.name !== 'lobby-count' || !online || !online.room) return;
      var n = +e.target.value;
      var room = online.room;
      // 前 n 个座位参战（原来是空位的改成电脑），其余设为空位；逐个发送
      var ops = [];
      room.seats.forEach(function (s, i) {
        var want = i < n ? (s.kind === 'off' ? 'ai' : s.kind) : 'off';
        if (want !== s.kind) ops.push({ type: 'seat', seat: i, kind: want });
      });
      ops.reduce(function (pr, op) { return pr.then(function () { return sendOp(op); }); }, Promise.resolve()).catch(renderLobby);
    });
    $('lobby-speed').addEventListener('change', function (e) { sendOp({ type: 'speed', speed: e.target.value }).catch(renderLobby); });
    $('lobby-teams').addEventListener('change', function (e) { sendOp({ type: 'teams', on: e.target.checked }).catch(renderLobby); });
    $('lobby-nick').addEventListener('change', function (e) {
      prefs.nick = Online.cleanName(e.target.value);
      savePrefs();
      if (online && online.room && online.room.seats.some(function (s) { return s.owner === online.pid; }) && prefs.nick) {
        sendOp({ type: 'rename', name: prefs.nick }).catch(function () {});
      }
    });
    $('lobby-start').addEventListener('click', function () {
      unlockAudio();
      $('lobby-error').hidden = true;
      sendOp({ type: 'start' }).catch(function () {});
    });

    // 对局
    document.querySelectorAll('.rules-open').forEach(function (b) {
      b.addEventListener('click', function () { openDialog('rules-dialog'); });
    });
    $('rules-close').addEventListener('click', function () { closeDialog('rules-dialog'); });
    bindLlmDialog();

    $('menu-btn').addEventListener('click', function () {
      if (isReplay()) { exitReplay(); return; }
      if (isOnlineGame()) { leaveRoom(); return; }
      saveGame();
      showScreen('setup');
    });
    $('players').addEventListener('click', function (e) {
      var b = e.target.closest('[data-takeover]');
      if (b) {
        sendOp({ type: 'takeover', player: +b.dataset.takeover }).catch(function () {});
        return;
      }
      var card = e.target.closest('.pcard');
      if (card && game.state) viewPlayerPieces(+card.dataset.player);
    });
    $('players').addEventListener('keydown', function (e) {
      if ((e.key === 'Enter' || e.key === ' ') && e.target.classList.contains('pcard')) {
        e.preventDefault();
        viewPlayerPieces(+e.target.dataset.player);
      }
    });
    $('dock-back').addEventListener('click', function () {
      game.viewPlayer = null;
      renderPlayers();
      renderDock();
    });
    $('xray-btn').addEventListener('click', function () { setXray(!(game.view && game.view.xray)); });
    $('layer-range').addEventListener('input', function (e) { setSlice(+e.target.value); });
    $('hint-btn').addEventListener('click', giveHint);
    $('undo-btn').addEventListener('click', undo);
    $('pause-btn').addEventListener('click', function () {
      game.paused = !game.paused;
      if (game.paused) cancelAI();
      else scheduleAI();
      renderGame();
    });
    $('sound-btn').addEventListener('click', function () {
      prefs.sound = !prefs.sound;
      savePrefs();
      if (prefs.sound) unlockAudio();
      renderTurn();
    });

    $('rot-ccw').addEventListener('click', function () { rotate(-1); });
    $('rot-cw').addEventListener('click', function () { rotate(1); });
    $('flip-btn').addEventListener('click', flip);
    $('roll-btn').addEventListener('click', roll);
    $('cam-left').addEventListener('click', function () { turnCamera(-1, 0); });
    $('cam-right').addEventListener('click', function () { turnCamera(1, 0); });
    $('cam-up').addEventListener('click', function () { turnCamera(0, 1); });
    $('cam-down').addEventListener('click', function () { turnCamera(0, -1); });
    $('place-btn').addEventListener('click', tryPlace);
    $('resign-btn').addEventListener('click', resign);
    // 三维牌桌
    function setView3d(on) {
      prefs.view3d = on;
      savePrefs();
      syncTableMode(true);
      renderGame();
    }
    $('view3d-btn').addEventListener('click', function () { setView3d(true); });
    $('tu-view').addEventListener('click', function () { setView3d(false); });
    $('tu-back').addEventListener('click', function () { $('menu-btn').click(); });
    $('tu-env').addEventListener('click', function () { if (tableActive()) table.nextEnvironment(); });
    $('tu-top').addEventListener('click', toggleTopView);
    $('tu-ar').addEventListener('click', function () {
      if (!tableActive()) return;
      if (table.arState().on) { table.exitAR(); return; }
      table.enterAR($('game')).then(function (ok) { if (!ok) toast(t('table.arFail') + (table.arFail() ? ' — ' + table.arFail() : ''), 'warn'); });
    });
    $('tu-ar-move').addEventListener('click', function () { if (table) table.replaceAR(); });
    $('ar-fix').addEventListener('click', function () { if (table) table.placeAR(); });
    // 调高低：点一下 1 厘米，按住连续调
    [['ar-up', 0.01], ['ar-down', -0.01]].forEach(function (b) {
      var el = $(b[0]), timer = null, rep = null;
      function stop() { clearTimeout(timer); clearInterval(rep); timer = rep = null; }
      el.addEventListener('pointerdown', function () {
        if (!table) return;
        table.nudgeAR(b[1]);
        stop();
        timer = setTimeout(function () { rep = setInterval(function () { table.nudgeAR(b[1]); }, 60); }, 350);
      });
      ['pointerup', 'pointerleave', 'pointercancel'].forEach(function (ev) { el.addEventListener(ev, stop); });
    });
    $('tu-hints').addEventListener('click', function () { $('opt-hints').checked = prefs.hints = !prefs.hints; savePrefs(); renderTableTools(); drawBoard(); });
    $('tu-sound').addEventListener('click', function () { $('sound-btn').click(); renderTableTools(); });
    $('tu-help').addEventListener('click', function () { $('help-btn').click(); });
    $('tu-hint').addEventListener('click', function () { $('hint-btn').click(); });
    $('tu-undo').addEventListener('click', function () { $('undo-btn').click(); });
    $('tu-pause').addEventListener('click', function () { $('pause-btn').click(); });
    $('tu-result').addEventListener('click', function () { $('result-btn').click(); });
    $('th-rot-cw').addEventListener('click', function () { rotate(1); });
    $('th-flip').addEventListener('click', flip);
    $('th-roll').addEventListener('click', roll);
    $('th-place').addEventListener('click', function () { if (!tryPlace() && table) table.shake(); });
    $('th-back').addEventListener('click', function () { tableApi.drop(); });
    $('th-stop').addEventListener('click', resign);

    $('end-again').addEventListener('click', function () {
      if (isOnlineGame()) {
        sendOp({ type: 'rematch' }).catch(function () {});
        return;
      }
      closeDialog('end-dialog');
      enterGame('local', game.config);
    });
    $('end-menu').addEventListener('click', function () {
      closeDialog('end-dialog');
      if (isOnlineGame()) { leaveRoom(); return; }
      showScreen('setup');
    });
    $('end-view').addEventListener('click', function () { closeDialog('end-dialog'); });
    $('end-save').addEventListener('click', function () {
      var rec = currentRecord();
      if (!rec) return;
      if (addRecord(rec)) {
        game.recordSaved = true;
        renderRecordButtons();
        $('end-record-note').textContent = t('record.savedNote');
      } else {
        $('end-record-note').textContent = t('record.saveFail');
      }
    });
    $('end-export').addEventListener('click', function () {
      exportRecord(currentRecord()).then(function (r) { $('end-record-note').textContent = exportText(r); });
    });
    $('result-btn').addEventListener('click', function () { showEnd(true); });
    $('theme-btn').addEventListener('click', function () { setTheme(prefs.theme !== 'dark'); });

    // 对局记录与回放
    $('records-open').addEventListener('click', function () { openRecords(); });
    $('records-close').addEventListener('click', function () { closeDialog('records-dialog'); });
    $('records-import').addEventListener('click', function () {
      var f = $('records-file');
      f.value = '';
      f.click();
    });
    $('records-file').addEventListener('change', function (e) { importRecordFile(e.target.files && e.target.files[0]); });
    $('records-list').addEventListener('click', function (e) {
      var b = e.target.closest('button');
      if (!b) return;
      var rec = findRecord(b.dataset.replay || b.dataset.export || b.dataset.delete || '');
      if (!rec) { renderRecords(); return; }
      if (b.dataset.replay) {
        closeDialog('records-dialog');
        unlockAudio();
        enterReplay(rec);
      } else if (b.dataset.export) {
        exportRecord(rec).then(function (r) { if (exportText(r)) renderRecords(exportText(r)); });
      } else {
        confirmBox(t('records.deleteTitle'), t('records.deleteText', { mode: modeLabel(rec.mode), date: fmtDate(rec.date) }), t('records.delete')).then(function (ok) {
          if (!ok) return;
          storeRecords(loadRecords().filter(function (r) { return r.id !== rec.id; }));
          renderRecords(t('records.deleted'));
        });
      }
    });
    $('rp-first').addEventListener('click', function () { replayJump(0); });
    $('rp-prev').addEventListener('click', function () { replayStep(-1); });
    $('rp-next').addEventListener('click', function () { replayStep(1); });
    $('rp-last').addEventListener('click', function () { replayJump(replay.n); });
    $('rp-play').addEventListener('click', toggleReplayPlay);
    $('rp-range').addEventListener('input', function (e) { replayJump(+e.target.value); });
    $('rp-speed').addEventListener('change', function (e) {
      replay.speed = +e.target.value || 1;
      if (replay.playing) setReplayPlaying(true);
    });
    $('rp-moves').addEventListener('click', function (e) {
      var b = e.target.closest('[data-step]');
      if (b) replayJump(+b.dataset.step);
    });
    $('rp-export').addEventListener('click', function () {
      exportRecord(replay.rec).then(function (r) { if (exportText(r)) toast(exportText(r), r === 'saved' ? '' : 'warn'); });
    });

    $('confirm-yes').addEventListener('click', function () { finishConfirm(true); });
    $('confirm-no').addEventListener('click', function () { finishConfirm(false); });
    $('confirm-dialog').addEventListener('cancel', function () { finishConfirm(false); });

    window.addEventListener('resize', function () {
      if (game.view && game.view.resize()) game.view.draw();
      if (demo.view && demo.view.resize()) demo.view.draw();
      placeTour();
      moveThumb($('mode-seg'), true);
      moveThumb($('lobby-mode'), true);
    });

    // 语言与新手引导
    $('lang-select').addEventListener('change', function (e) { setLanguage(e.target.value); });
    $('help-btn').addEventListener('click', function () { if (game.state) { if (game.state.sky) tipsReset(); startTour(game.state.mode); } });
    $('tour-next').addEventListener('click', function () { tourGo(1); });
    $('tour-back').addEventListener('click', function () { tourGo(-1); });
    $('tour-skip').addEventListener('click', endTour);
    $('tour').addEventListener('cancel', function (e) { e.preventDefault(); endTour(); });
    $('tour').addEventListener('keydown', function (e) {
      if (e.key === 'ArrowRight') { e.preventDefault(); tourGo(1); }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); tourGo(-1); }
    });
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden && !$('setup').hidden) demoStep();
    });
  }

  /* ================= 启动 ================= */

  if (!LLM_ON) {
    // CrazyGames 上不提供大模型电脑：去掉它的入口和规则说明
    $('lobby-llm-open').hidden = true;
    document.querySelector('[data-i18n-html="rules.llmHtml"]').hidden = true;
    document.querySelector('[data-i18n-html="rules.levelsHtml"]').setAttribute('data-i18n-html', 'rules.levelsNoLlmHtml');
  }
  initLang();
  applyI18n();
  buildModeSeg();
  applyTheme();
  readPalette();
  bindUI();
  // 等大模型时每秒刷新一次用时
  setInterval(function () {
    if ($('game').hidden || !game.state || game.state.over || game.paused) return;
    var pl = cur();
    if (pl.type === 'ai' && pl.level === 'llm') renderTurn();
  }, 1000);
  bindBoard();
  bindKeys();
  showScreen('setup');
  ensureNet();
  initPlays();
  claudeSample();
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(function () {
      if (demo.view && demo.view.resize()) demo.view.draw();
      moveThumb($('mode-seg'), true);
    });
  }
  Platform.loaded();
  if (Platform.crazyGames) landOnPlatform();
});
