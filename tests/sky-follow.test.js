'use strict';

// 空岛床战：🎥 换人时镜头转场（界面代码没法在 node 里跑，这里检查接线和文字）
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const I18n = require('../js/i18n.js');

const ROOT = path.join(__dirname, '..');
I18n.LANGS.forEach((l) => require(path.join(ROOT, 'js/i18n', l.code + '.js')));
const app = fs.readFileSync(path.join(ROOT, 'js/app.js'), 'utf8');
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');

test('转场的文字每种语言都有，快捷键说明里有 C', () => {
  for (const l of I18n.LANGS) {
    const d = I18n.dict(l.code);
    for (const k of ['sky.turnOf', 'sky.turnYou', 'sky.followOn', 'sky.followOff', 'opt.skyFollow']) assert.ok(d[k], l.code + ' 缺 ' + k);
    assert.ok(d['sky.turnOf'].includes('{name}'), l.code + ' sky.turnOf 要有 {name}');
    assert.ok(/· C /.test(d['keys.skyJump']), l.code + ' 快捷键说明没写 C');
  }
});

test('每次换人都走转场，电脑等镜头到了再下，开局设置里能关', () => {
  const start = app.slice(app.indexOf('function onTurnStart('), app.indexOf('function scheduleAI('));
  assert.ok(start.includes('skyTurnCam(first)'), 'onTurnStart 调用 skyTurnCam');
  assert.ok(start.indexOf('skyTurnCam(first)') < start.indexOf('scheduleAI()'), '先排转场再排电脑');
  const sched = app.slice(app.indexOf('function scheduleAI('), app.indexOf('function runLocalThink('));
  assert.ok(sched.includes('game.turnCamDelay'), '电脑的等待里加上转场时间');
  assert.ok(html.includes('id="opt-follow"'));
  assert.ok(/skyFollow: true/.test(app), '默认开着');
  assert.ok(app.includes("if (k === 'c') { toggleFollow(); return; }"));
});
