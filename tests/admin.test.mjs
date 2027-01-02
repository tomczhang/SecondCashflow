import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { buildSite } from '../scripts/sync.mjs';
import { prepareDraft } from '../admin/draft.js';
import data from './fixtures/sample.json' with { type: 'json' };

// Exercise the real admin handlers and JSON round trip without DOM dependencies or network.
async function editor(t, initial = [], beforeWrite) {
  let rows = structuredClone(initial);
  const ids = new Map();
  class Node {
    constructor(tag, value = '') {
      this.tag = tag;
      this.type = tag === 'input' ? 'text' : tag;
      this.value = value;
      this.children = [];
      this.classList = { toggle() {} };
    }
    set id(key) { this.key = key; ids.set(key, this); }
    set value(v) { this.raw = this.type === 'text' ? String(v).replace(/[\r\n]/g, '') : String(v); }
    get value() { return this.raw; }
    get valueAsNumber() { return Number(this.value); }
    get descendants() { return this.children.flatMap(c => [c, ...c.descendants]); }
    get elements() { return this.descendants.filter(c => c.name); }
    setAttribute() {}
    scrollIntoView() {}
    append(...children) {
      for (const child of children) {
        child.parentElement = this;
        this.children.push(child);
      }
    }
    prepend(child) { this.append(child); }
    add(child) { this.append(child); if (this.children.length === 1) this.value = child.value; }
    replaceChildren(...children) { this.children = []; this.append(...children); }
    remove() { this.parentElement.children = this.parentElement.children.filter(c => c !== this); }
    dispatchEvent() { $('fields').oninput({ target: this }); }
    closest() {
      return this.key === 'pitfall' || this.className === 'tool-fields' || this.parentElement?.closest();
    }
    querySelectorAll() { return this.elements; }
    querySelector(selector) {
      if (selector === 'button') return new Node('button');
      return this.elements.find(c => selector === '[name=' + c.name + ']');
    }
  }
  function $(key) {
    if (!ids.has(key)) new Node('div').id = key;
    return ids.get(key);
  }
  $('editor').append($('fields'));
  const globals = {
    document: { getElementById: $, createElement: tag => new Node(tag) },
    location: { hostname: 'localhost', search: '' }, window: { addEventListener() {} }, Option: Node
  };
  Object.assign(globalThis, globals);
  t.after(() => { for (const key in globals) delete globalThis[key]; });
  t.mock.method(globalThis, 'fetch', async (url, request) => {
    if (url.endsWith('/user')) return Response.json({ login: 'tomczhang' });
    if (url.endsWith('-data')) return Response.json({ private: true, owner: { login: 'tomczhang' }, permissions: { push: true } });
    if (request.method === 'PUT') {
      if (beforeWrite) await beforeWrite();
      rows = JSON.parse(Buffer.from(JSON.parse(request.body).content, 'base64').toString());
      return Response.json({ content: { sha: 'next' } });
    }
    return Response.json({ sha: 'sample', encoding: 'base64', content: Buffer.from(JSON.stringify(rows)).toString('base64') });
  });
  await import('../admin/admin.js?test=' + crypto.randomUUID());
  const event = { preventDefault() {} };
  $('token').value = 'github_pat_mock';
  await $('auth').onsubmit(event);
  assert.equal($('auth-error').textContent, '');
  const field = name => $('fields').elements.find(el => el.name === name);
  const settle = () => new Promise(resolve => setImmediate(resolve));
  return {
    $, field, rows: () => rows,
    category: type => $('categories').children.find(c => c.value === type).onclick(),
    edit: () => $('list').descendants.find(c => c.textContent === '编辑').onclick(),
    set(name, value) {
      const input = field(name);
      assert.ok(!input.disabled);
      if (input.type === 'checkbox') input.checked = value;
      else input.value = value;
      $('fields').oninput({ target: input });
      input.onchange?.();
    },
    async save() { $('editor').onsubmit(event); await settle(); assert.match($('status').textContent, /已保存/); },
    prepare(input) { $('draft').value = input; $('draft').oninput(); $('prepare').onclick(); },
    async confirm() { $('confirm-draft').onclick(); await settle(); assert.match($('preview').textContent, /已私有入账/); }
  };
}

test('P0-1 撤回摘要和修改健康值均复位每日授权，重新仅授权摘要后构建无逐日值', async t => {
  const ui = await editor(t);
  ui.category('health');
  ui.set('date', '2026-12-20');
  ui.set('hours', 8);
  ui.set('visible', true);
  ui.set('publishDaily', true);
  await ui.save();
  assert.equal(ui.rows()[0].publishDaily, true);
  ui.edit();
  ui.set('visible', false);
  assert.equal(ui.field('publishDaily').checked, false);
  assert.equal(ui.field('publishDaily').disabled, true);
  await ui.save();
  assert.equal(ui.rows()[0].publishDaily, false);
  ui.edit();
  ui.set('weight', 68.4);
  ui.set('visible', true);
  assert.equal(ui.field('publishDaily').checked, false);
  await ui.save();
  const dir = await mkdtemp(join(tmpdir(), 'approval-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await buildSite(ui.rows(), dir, { today: '2026-12-31' });
  const month = JSON.parse(await readFile(join(dir, 'data/progress.json'))).months[0];
  assert.deepEqual(month.healthDaily, []);
  assert.equal(month.weight.latest, 68.4);
  assert.equal(month.sla[0].actual, 1);
  ui.edit();
  for (const [key, value] of [['hours', 7], ['kcal', 20], ['weight', 70], ['family', '是'], ['date', '2026-12-21']]) {
    ui.set('visible', true);
    ui.set('publishDaily', true);
    ui.set(key, value);
    assert.equal(ui.field('publishDaily').checked, false);
    assert.equal(ui.field('publishDaily').disabled, true);
  }
});

test('P0-2 带换行草稿原样编辑后再次导入被拒绝，旧换行记录也查重', async t => {
  const ui = await editor(t);
  const task = { type: 'task', date: '2026-12-20', stage: '剪\r\n辑', summary: '口播\n校对', minutes: 60 };
  const json = JSON.stringify(task);
  ui.prepare(json);
  await ui.confirm();
  assert.equal(ui.rows()[0].summary, '口播校对');
  ui.edit();
  await ui.save();
  ui.prepare(json);
  assert.match(ui.$('preview').textContent, /重复/);
  assert.equal(ui.$('confirm-draft').hidden, true);
  assert.match(ui.$('summary').textContent, /1 条.*60 分钟/);
  assert.throws(() => prepareDraft([task], json), /重复/);
});

test('P1-1 编辑与移除工具保留各自私有字段，公开投影不带出内部数据', async t => {
  const task = structuredClone(data.find(r => r.id === 'PRIVATE_EDIT'));
  task.note = '  PRIVATE_NOTE\n第二行  ';
  task.tools[1].note = 'PRIVATE_SECOND';
  const ui = await editor(t, [task]);
  ui.edit();
  ui.set('minutes', 45);
  ui.set('visible', true);
  await ui.save();
  assert.deepEqual(ui.rows()[0], { ...task, minutes: 45 });
  ui.edit();
  ui.$('usage').children[0].children.at(-1).onclick();
  ui.set('visible', true);
  await ui.save();
  assert.deepEqual(ui.rows()[0].tools, [task.tools[1]]);
  const dir = await mkdtemp(join(tmpdir(), 'edit-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const result = await buildSite(ui.rows(), dir, { today: task.date });
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE_/);
  assert.equal(result.months.at(-1).minutes, 45);
});

test('P1-3 两个方向提交都保留另一边未保存内容，草稿确认时再次查重', async t => {
  const ui = await editor(t);
  ui.set('date', '2026-12-20');
  ui.set('summary', '未提交的任务');
  ui.prepare('2026-12-20 平台激励到账0元');
  await ui.confirm();
  assert.equal(ui.field('summary').value, '未提交的任务');
  const text = '2026-12-20 副业支出48元';
  ui.prepare(text);
  const preview = ui.$('preview').textContent;
  await ui.save();
  assert.equal(ui.$('draft').value, text);
  assert.equal(ui.$('preview').textContent, preview);
  assert.equal(ui.$('confirm-draft').hidden, false);
  await ui.confirm();
  assert.deepEqual(ui.rows().map(r => r.type), ['income', 'task', 'cost']);
  ui.prepare('2026-12-20 副业支出49元');
  ui.category('cost');
  ui.set('date', '2026-12-20');
  ui.set('amount', 49);
  await ui.save();
  ui.$('confirm-draft').onclick();
  assert.match(ui.$('preview').textContent, /重复/);
  assert.equal(ui.rows().length, 4);
});

test('手工填写后先确认相同 AI 任务，手工新增被拦截，已有 ID 可编辑', async t => {
  const ui = await editor(t);
  ui.set('date', '2026-12-20');
  ui.set('stage', ' 剪辑 ');
  ui.set('summary', '剪片 ');
  ui.set('minutes', 60);
  ui.prepare('2026-12-20 剪辑 剪片，主动投入60分钟');
  await ui.confirm();
  ui.$('editor').onsubmit({ preventDefault() {} });
  assert.match(ui.$('status').textContent, /重复.*编辑原记录/);
  assert.equal(ui.rows().length, 1);
  assert.match(ui.$('summary').textContent, /1 条.*60 分钟/);
  assert.equal(ui.field('summary').value, '剪片 ');
  ui.edit();
  ui.set('minutes', 45);
  await ui.save();
  assert.equal(ui.rows().length, 1);
  assert.equal(ui.rows()[0].minutes, 45);
  ui.set('date', '2026-12-20');
  ui.set('stage', '剪辑');
  ui.set('summary', '校字幕');
  ui.set('minutes', 15);
  await ui.save();
  assert.match(ui.$('summary').textContent, /2 条.*60 分钟/);
});

test('延迟保存时双侧禁用并提示，成功或失败后恢复，保留另一侧输入', async t => {
  let gate = Promise.withResolvers();
  const ui = await editor(t, [], () => gate.promise);
  const input = '2026-12-20 平台激励到账0元';
  ui.set('summary', '手工录制');
  ui.prepare(input);
  const preview = ui.$('preview').textContent;
  const checkButtons = disabled => {
    for (const id of ['save', 'confirm-draft', 'prepare']) assert.equal(ui.$(id).disabled, disabled);
  };
  ui.$('editor').onsubmit({ preventDefault() {} });
  checkButtons(true);
  assert.match(ui.$('status').textContent, /正在保存中/);
  assert.match(ui.$('confirm-draft').textContent, /正在保存中/);
  assert.equal(ui.$('preview').textContent, preview);
  gate.resolve();
  await new Promise(resolve => setImmediate(resolve));
  checkButtons(false);
  assert.equal(ui.$('draft').value, input);
  assert.equal(ui.$('preview').textContent, preview);
  assert.equal(ui.rows().length, 1);

  ui.set('summary', '尚未保存的手工任务');
  gate = Promise.withResolvers();
  ui.$('confirm-draft').onclick();
  checkButtons(true);
  assert.match(ui.$('preview').textContent, /正在保存中/);
  assert.match(ui.$('save').textContent, /正在保存中/);
  await new Promise(resolve => setImmediate(resolve));
  gate.reject(new Error('测试写入失败'));
  await new Promise(resolve => setImmediate(resolve));
  checkButtons(false);
  assert.equal(ui.$('save').textContent, '保存记录');
  assert.equal(ui.field('summary').value, '尚未保存的手工任务');
  assert.equal(ui.$('draft').value, input);
  assert.match(ui.$('preview').textContent, /未能确认保存结果/);
  assert.equal(ui.rows().length, 1);
});

test('草稿保存期间取消编辑，完成后按钮与当前新增表单一致', async t => {
  const gate = Promise.withResolvers();
  const ui = await editor(t, [data.find(row => row.id === 'PRIVATE_EDIT')], () => gate.promise);
  ui.edit();
  assert.equal(ui.$('save').textContent, '保存修改');
  ui.prepare('2026-12-20 平台激励到账0元');
  ui.$('confirm-draft').onclick();
  assert.equal(ui.$('save').disabled, true);
  ui.$('cancel').onclick();
  assert.match(ui.$('save').textContent, /正在保存中/);
  ui.set('summary', '新任务');
  assert.equal(ui.$('save').disabled, true);
  gate.resolve();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(ui.rows().length, 2);
  assert.equal(ui.$('editor-title').textContent, '新增每日任务');
  assert.equal(ui.field('summary').value, '新任务');
  assert.equal(ui.$('save').textContent, '保存记录');
  assert.equal(ui.$('save').disabled, false);
});
