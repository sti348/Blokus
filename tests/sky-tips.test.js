'use strict';

// 空岛床战：💡 小提示卡和本局挑战的文字（词条名是拼出来的，通用的词条检查看不到）
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const I18n = require('../js/i18n.js');
const Stats = require('../js/skystats.js');

const ROOT = path.join(__dirname, '..');
I18n.LANGS.forEach((l) => require(path.join(ROOT, 'js/i18n', l.code + '.js')));
const app = fs.readFileSync(path.join(ROOT, 'js/app.js'), 'utf8');

test('每条小提示在每种语言里都有文字', () => {
  const m = app.match(/var TIP_ICON = \{([^}]*)\}/);
  assert.ok(m, '找到 TIP_ICON');
  const ids = [...m[1].matchAll(/(\w+):/g)].map((x) => x[1]);
  assert.ok(ids.length >= 8);
  for (const l of I18n.LANGS) {
    const d = I18n.dict(l.code);
    for (const id of ids) assert.ok(d['sky.tip.' + id], l.code + ' 缺 sky.tip.' + id);
    for (const k of ['sky.tipOk', 'sky.tipOff', 'sky.tipAria']) assert.ok(d[k], l.code + ' 缺 ' + k);
  }
  // 每个提示都有触发的地方
  for (const id of ids) assert.ok(app.includes("tipShow('" + id + "'"), id + ' 没有触发');
});

test('每个本局挑战在每种语言里都有文字', () => {
  const ids = new Set();
  Object.values(Stats.MISSIONS || {}).forEach((tier) => tier.forEach((m) => ids.add(m.id)));
  if (!ids.size) return;
  for (const l of I18n.LANGS) {
    const d = I18n.dict(l.code);
    for (const id of ids) assert.ok(d['sky.m.' + id], l.code + ' 缺 sky.m.' + id);
  }
});
