import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { shanghaiDay, upsert } from '../admin/model.js';
import { login } from '../admin/github.js';
import { progress } from '../scripts/progress.mjs';
import { buildSite } from '../scripts/sync.mjs';

const today = '2027-01-03';
const income = (date, amount) => ({ visible: true, type: 'income', id: 'a', date, amount, channel: 'AI工具商单', note: 'PRIVATE' });
const fan = (date, platform, count) => ({ visible: true, type: 'followers', id: 'b', date, platform, count });
const health = (date, hours, kcal, family, weight = null) => ({ visible: true, publishDaily: true, type: 'health', id: 'c', date, hours, kcal, family, weight });
const post = { id: 'd', type: 'posts', date: today, name: '内容', url: 'https://example.com/post', visible: true };
const tool = { id: 'e', type: 'tools', date: '2026-12-12', name: '工具', repository: 'https://github.com/Owner/Tool.git', visible: true };

test('上海时间跨月，按分累计收入，按平台沿用最近的粉丝数', async () => {
  assert.equal(shanghaiDay(new Date('2026-12-31T16:00Z')), '2027-01-01');
  const { months } = await progress([
    income('2026-12-31', 3), income('2027-01-01', 0.1), income(today, 0.2), income('2027-01-04', 999),
    fan(today, 'A', 15), fan('2026-12-01', 'A', 10), fan('2026-12-31', 'B', 30)
  ], { today });
  assert.deepEqual(months.map(m => [m.month, m.cashflowAmount, m.impact.totalFollowers]),
    [['2026-12', 3, 40], ['2027-01', 0.3, 45]]);
  assert.deepEqual(months[1].channels.map(c => c.amount), [0.3]);
});

test('达标按天计数，区分空白与零，拒绝工作日陪娃和重复打卡', async () => {
  const records = [
    health('2026-12-20', null, 450), health('2027-01-01', 7, 600),
    health('2027-01-02', 7.1, 601, true), health('2027-01-02', 8, 800, true),
    health(today, null, null, false), health('2027-01-09', 10, 900, true)
  ];
  const { months } = await progress(records, { today });
  assert.deepEqual(months.map(m => m.sla.map(x => x.actual)), [[null, 0, null], [1, 1, 1]]);
  assert.deepEqual(months[1].sla.map(x => x.target), [25, 25, 4]);
  assert.throws(() => upsert([], health('2027-01-01', null, 0, true)), /周末/);
  assert.throws(() => upsert(records, { ...records[0], id: 'new' }), /当天已有/);
  assert.equal(upsert([records[0]], records[0]).length, 1);
});

test('体重字段校验：范围、严格一位小数、仅填体重与空记录拦截', () => {
  assert.equal(upsert([], health('2026-12-20', null, null, null, 20)).length, 1);
  assert.equal(upsert([], health('2026-12-20', null, null, null, 300)).length, 1);
  assert.equal(upsert([], health('2026-12-20', null, null, null, 72.5)).length, 1);
  assert.throws(() => upsert([], health('2026-12-20', null, null, null, null)), /至少填写一项/);
  assert.throws(() => upsert([], health('2026-12-20', null, null, null, 19.9)), /20 至 300/);
  assert.throws(() => upsert([], health('2026-12-20', null, null, null, 0)), /20 至 300/);
  assert.throws(() => upsert([], health('2026-12-20', null, null, null, -5)), /20 至 300/);
  assert.throws(() => upsert([], health('2026-12-20', null, null, null, 300.1)), /20 至 300/);
  assert.throws(() => upsert([], health('2026-12-20', null, null, null, 72.55)), /一位小数/);
  assert.throws(() => upsert([], health('2026-12-20', null, null, null, 72.5000001)), /一位小数/);
  assert.throws(() => upsert([], health('2026-12-20', null, null, null, 72.4999999)), /一位小数/);
  assert.throws(() => upsert([], health('2026-12-20', null, null, null, 299.9999999)), /一位小数/);
  assert.throws(() => upsert([], health('2026-12-20', null, null, null, NaN)), /一位小数/);
  assert.throws(() => upsert([], health('2026-12-20', null, null, null, '72.5')), /一位小数/);
});

test('体重月度汇总：空值、单条、多条、小数精度与跨月变化', async () => {
  // 空值
  const empty = await progress([], { today: '2026-12-20' });
  assert.deepEqual(empty.months[0].weight, {
    latest: null, average: null, change: null, changeFrom: null, days: 0
  });

  // 首月单条：仅填体重不影响 SLA 各项保持 null
  const single = await progress([
    health('2026-12-10', null, null, null, 72.4)
  ], { today: '2026-12-20' });
  assert.deepEqual(single.months[0].weight, {
    latest: 72.4, average: 72.4, change: null, changeFrom: null, days: 1
  });
  assert.deepEqual(single.months[0].sla.map(x => x.actual), [null, null, null]);

  // 多月、多条、跨空月断档、同日去重、小数精度与未来日期过滤
  const multi = await progress([
    health('2026-12-20', 7.5, 650, true, 71.8),
    health('2026-12-05', null, null, null, 72.3),
    health('2027-02-01', null, null, null, 71.5),
    health('2027-02-10', null, null, null, 71.2),
    health('2027-02-10', null, null, null, 71.0),
    health('2027-02-20', null, null, null, 60.0),
    health('2027-03-01', null, null, null, 71.0)
  ], { today: '2027-03-05' });

  assert.deepEqual(multi.months.map(m => [m.month, m.weight]), [
    ['2026-12', { latest: 71.8, average: 72.1, change: -0.5, changeFrom: 'monthStart', days: 2 }],
    ['2027-01', { latest: null, average: null, change: null, changeFrom: null, days: 0 }],
    ['2027-02', { latest: 60, average: 67.5, change: -11.5, changeFrom: 'monthStart', days: 3 }],
    ['2027-03', { latest: 71, average: 71, change: 11, changeFrom: 'prevMonth', days: 1 }]
  ]);

  // 回归测试：跨空月断档不得沿用更早月份基准，空月后多条按月初算、单条隐藏变化值
  const gap = await progress([
    health('2026-12-15', null, null, null, 75.0),
    health('2027-02-01', null, null, null, 70.0),
    health('2027-02-20', null, null, null, 71.0),
    health('2027-04-10', null, null, null, 70.5),
    health('2027-05-05', null, null, null, 70.0)
  ], { today: '2027-05-10' });
  assert.deepEqual(gap.months.map(m => [m.month, m.weight]), [
    ['2026-12', { latest: 75, average: 75, change: null, changeFrom: null, days: 1 }],
    ['2027-01', { latest: null, average: null, change: null, changeFrom: null, days: 0 }],
    ['2027-02', { latest: 71, average: 70.5, change: 1, changeFrom: 'monthStart', days: 2 }],
    ['2027-03', { latest: null, average: null, change: null, changeFrom: null, days: 0 }],
    ['2027-04', { latest: 70.5, average: 70.5, change: null, changeFrom: null, days: 1 }],
    ['2027-05', { latest: 70, average: 70, change: -0.5, changeFrom: 'prevMonth', days: 1 }]
  ]);

  // 验证未来日期被忽略，且变化为 0 时为 +0（非 -0）
  const cutoff = await progress([
    health('2026-12-05', null, null, null, 72.3),
    health('2026-12-20', null, null, null, 71.8),
    health('2027-01-05', null, null, null, 71.8),
    health('2027-01-20', null, null, null, 65.0)
  ], { today: '2027-01-10' });
  assert.deepEqual(cutoff.months[1].weight, {
    latest: 71.8, average: 71.8, change: 0, changeFrom: 'prevMonth', days: 1
  });
  assert.equal(Object.is(cutoff.months[1].weight.change, 0), true);
});

test('发布白名单、仓库去重、历史 Star 快照、私有数据过滤', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'dashboard-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const calls = [];
  const data = await buildSite([
    income(today, 99), health('2027-01-02', 8.95, 789, true), fan(today, 'PRIVATE', 123),
    post, { ...post, name: 'PRIVATE', visible: false }, { ...post, date: '2027-01-04', name: 'PRIVATE' },
    { ...tool, name: 'PRIVATE', visible: false }, tool, { ...tool, name: '工具二', repository: 'https://github.com/owner/tool/' }
  ], dir, { today, previous: { months: [{ month: '2026-12', impact: { totalStars: 3 } }] },
    stars: async path => { calls.push(path); return 8; } });
  assert.deepEqual(calls, ['owner/tool']);
  assert.deepEqual(data.months.map(m => [m.impact.posts.length, m.impact.totalStars]), [[0, 3], [1, 8]]);
  assert.equal(data.openSourceAssets.length, 2);
  assert.equal(data.meta.links.insureGuide, undefined);
  assert.equal(data.openSourceAssets[0].url, tool.repository);
  assert.deepEqual((await readdir(dir)).sort(), ['admin', 'app.js', 'data', 'icons.svg', 'index.html', 'styles.css']);
  assert.deepEqual(await readdir(join(dir, 'data')), ['progress.json']);
  const body = await readFile(join(dir, 'data/progress.json'), 'utf8');
  assert.doesNotMatch(body, /PRIVATE|2027-01-04|planned/);
  assert.equal(data.months[1].review, null);
  assert.deepEqual(JSON.parse(body), data);
  // 健康每日趋势只包含不超过 today 的有效数值字段，且按日期升序
  assert.deepEqual(data.months[1].healthDaily, [{ date: '2027-01-02', hours: 8.95, kcal: 789 }]);
});

test('拒绝错误金额、危险链接、非 GitHub 仓库和 Star API 失败', async () => {
  await assert.rejects(progress([income(today, -1)], { today }), /数值/);
  await assert.rejects(progress([{ ...post, url: 'javascript:alert(1)' }], { today }), /HTTPS/);
  await assert.rejects(progress([{ ...tool, repository: 'https://github.com.fake/a/b' }], { today }), /GitHub/);
  await assert.rejects(progress([tool], { today, stars: async () => { throw Error('offline'); } }), /offline/);
});

test('凭据只发往 GitHub，拒绝其他账号和公开仓库，写入时校验版本', async t => {
  let owner = 'someone';
  let hidden = false;
  let version = 1;
  let content = btoa('[]');
  t.mock.method(globalThis, 'fetch', async (url, request) => {
    assert.equal(new URL(url).origin, 'https://api.github.com');
    assert.equal(request.headers.Authorization, 'Bearer github_pat_mock');
    assert.equal(request.redirect, 'error');
    if (url.endsWith('/user')) return Response.json({ login: owner });
    if (url.endsWith('-data')) return Response.json({ private: hidden, owner: { login: owner }, permissions: { push: true } });
    if (request.method === 'GET') return Response.json({ sha: String(version), encoding: 'base64', content });
    const body = JSON.parse(request.body);
    if (body.sha !== String(version)) return new Response(null, { status: 409 });
    content = body.content;
    return Response.json({ content: { sha: String(++version) } });
  });
  const connect = () => login('github_pat_mock');
  await assert.rejects(login('classic'), /细粒度/);
  await assert.rejects(connect(), /所有者/);
  owner = 'tomczhang';
  await assert.rejects(connect(), /私有/);
  hidden = true;
  const first = await connect();
  const second = await connect();
  await first.save([post]);
  await first.save([post, tool]);
  await assert.rejects(second.save([]), /已有更新/);
  assert.deepEqual((await connect()).rows, [post, tool]);
  hidden = false;
  await assert.rejects(first.save([]), /私有/);
});

// Lightweight DOM harness to test public dashboard UI (app.js) in Node without external deps
async function mountDashboard(progressData, {
  prefersDark = false,
  reducedMotion = false,
  storedTheme = null,
  disableStorage = false,
  search = '',
  hostname = 'localhost'
} = {}) {
  const vm = await import('node:vm');
  const appCode = await readFile(new URL('../app.js', import.meta.url), 'utf8');

  class FakeClassList {
    constructor(el) { this.el = el; this.set = new Set(); }
    add(...cls) { cls.forEach(c => this.set.add(c)); }
    remove(...cls) { cls.forEach(c => this.set.delete(c)); }
    toggle(c, force) {
      if (force === undefined) return this.set.has(c) ? (this.set.delete(c), false) : (this.set.add(c), true);
      if (force) this.set.add(c); else this.set.delete(c);
      return force;
    }
    contains(c) { return this.set.has(c); }
  }

  class FakeNode {
    constructor(tag, ns = null) {
      this.tagName = tag.toLowerCase();
      this.namespaceURI = ns;
      this.attrs = new Map();
      this.children = [];
      this.parentNode = null;
      this.listeners = new Map();
      this.style = {
        setProperty(k, v) { this[k] = String(v); }
      };
      this.dataset = {};
      this.classList = new FakeClassList(this);
      this.hidden = false;
      this._text = '';
      this.animateCalls = [];
    }
    set className(v) {
      this.attrs.set('class', v);
      this.classList.set = new Set(String(v).split(/\s+/).filter(Boolean));
    }
    get className() { return Array.from(this.classList.set).join(' '); }
    set id(v) { this.attrs.set('id', v); }
    get id() { return this.attrs.get('id') || ''; }
    set textContent(v) {
      this._text = String(v ?? '');
      this.children = [];
    }
    get textContent() {
      if (this.children.length === 0) return this._text;
      return this.children.map(c => c.textContent).join('');
    }
    setAttribute(k, v) {
      const s = String(v);
      this.attrs.set(k, s);
      if (k === 'class') this.className = s;
      if (k.startsWith('data-')) this.dataset[k.slice(5)] = s;
    }
    getAttribute(k) { return this.attrs.has(k) ? this.attrs.get(k) : null; }
    removeAttribute(k) { this.attrs.delete(k); }
    append(...nodes) {
      for (const n of nodes) {
        const child = typeof n === 'string' ? Object.assign(new FakeNode('#text'), { _text: n }) : n;
        child.parentNode = this;
        this.children.push(child);
      }
    }
    replaceChildren(...nodes) {
      this.children = [];
      this._text = '';
      this.append(...nodes);
    }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, []);
      this.listeners.get(type).push(fn);
    }
    dispatchEvent(type, ev = {}) {
      for (const fn of this.listeners.get(type) || []) fn(ev);
    }
    click() { this.dispatchEvent('click', { target: this }); }
    focus() {
      const changed = document.activeElement !== this;
      document.activeElement = this;
      if (changed) this.dispatchEvent('focus', { target: this });
    }
    scrollIntoView() {}
    contains(target) {
      if (target === this) return true;
      return this.children.some(c => c.contains?.(target));
    }
    animate(frames, opts) {
      this.animateCalls.push({ frames, opts });
      return { cancel() {} };
    }
    findAll(pred, acc = []) {
      if (pred(this)) acc.push(this);
      for (const c of this.children) c.findAll?.(pred, acc);
      return acc;
    }
    querySelector(sel) {
      if (sel === '[aria-pressed="true"]') return this.findAll(n => n.getAttribute('aria-pressed') === 'true')[0] || null;
      if (sel === '.modal-dialog') return this.findAll(n => n.classList.contains('modal-dialog'))[0] || null;
      return null;
    }
    querySelectorAll(sel) {
      if (sel === 'button, [tabindex]') {
        return this.findAll(n => n.tagName === 'button' || n.getAttribute('tabindex') !== null);
      }
      return [];
    }
  }

  const byId = new Map();
  const makeId = (id, tag = 'div', extra = {}) => {
    const node = new FakeNode(tag);
    node.id = id;
    Object.assign(node, extra);
    byId.set(id, node);
    return node;
  };

  [
    'author', 'site-title', 'site-subtitle', 'privacy-note', 'updated-at', 'city',
    'cashflow-formula', 'footer-tagline', 'hero-title', 'hero-card', 'hero-total', 'footer-links', 'demo-notice',
    'month-picker', 'month-select', 'month-menu', 'month-count', 'current-month',
    'work-sample', 'period-label', 'month-stage', 'sample-label', 'month-cost', 'month-net', 'month-minutes',
    'task-count', 'month-summary', 'month-tools', 'month-pitfall', 'month-next', 'work-totals', 'work-filter', 'work-list', 'btn-capture', 'btn-exit-capture', 'btn-theme',
    'theme-icon', 'circuit-banner', 'circuit-banner-text', 'cashflow-amount',
    'cashflow-target', 'cashflow-pct', 'next-goal', 'active-channels', 'lit-bills',
    'ring-svg', 'ring-progress', 'trend-value', 'trend-unit', 'trend-note', 'trend-legend', 'trend-chart',
    'health-period', 'sla-grid', 'expense-list', 'expense-head-status', 'expense-stack', 'expense-summary-text', 'cashflow-days',
    'income-stack', 'channel-mix', 'total-posts', 'total-followers', 'followers-badge',
    'oss-count', 'total-stars', 'recent-posts', 'recent-tools', 'post-list', 'tool-list',
    'health-modal', 'health-modal-ico', 'health-modal-title', 'health-modal-sub',
    'health-modal-close', 'health-modal-scope', 'health-modal-stats',
    'health-point-readout', 'health-modal-legend', 'health-line-chart', 'health-modal-note'
  ].forEach(id => makeId(id));
  byId.get('trend-chart').clientWidth = 520;
  byId.get('health-line-chart').clientWidth = 600;
  byId.get('health-modal').hidden = true;

  const appRoot = new FakeNode('div');
  appRoot.className = 'app';
  const healthModalDialog = new FakeNode('div');
  healthModalDialog.className = 'modal-dialog';
  healthModalDialog.setAttribute('tabindex', '-1');
  const closeBtn = byId.get('health-modal-close');
  closeBtn.tagName = 'button';
  byId.get('health-modal').append(healthModalDialog);

  const trendTabs = ['cashflow', 'followers', 'stars'].map((metric) => {
    const b = new FakeNode('button');
    b.dataset.metric = metric;
    b.setAttribute('aria-pressed', String(metric === 'cashflow'));
    return b;
  });

  const healthModalTabs = ['sleep', 'exercise', 'weight'].map((metric) => {
    const b = new FakeNode('button');
    b.dataset.healthMetric = metric;
    b.setAttribute('aria-pressed', 'false');
    return b;
  });

  const healthModalScopes = ['all', 'month'].map((scope) => {
    const b = new FakeNode('button');
    b.dataset.healthScope = scope;
    b.setAttribute('aria-pressed', String(scope === 'all'));
    return b;
  });

  healthModalDialog.append(
    closeBtn,
    ...healthModalTabs,
    byId.get('health-modal-scope'),
    byId.get('health-line-chart')
  );
  byId.get('health-modal-scope').append(...healthModalScopes);

  const store = new Map();
  if (storedTheme !== null) store.set('sc-theme', storedTheme);
  const localStorage = disableStorage
    ? {
        getItem: () => { throw new Error('SecurityError'); },
        setItem: () => { throw new Error('SecurityError'); }
      }
    : {
        getItem: (k) => (store.has(k) ? store.get(k) : null),
        setItem: (k, v) => store.set(k, String(v))
      };

  const documentElement = new FakeNode('html');
  const body = new FakeNode('body');
  const docListeners = new Map();
  const document = {
    documentElement,
    body,
    activeElement: null,
    getElementById: (id) => byId.get(id) || null,
    createElement: (tag) => new FakeNode(tag),
    createElementNS: (ns, tag) => new FakeNode(tag, ns),
    createTextNode: (t) => Object.assign(new FakeNode('#text'), { _text: String(t) }),
    querySelector: (sel) => (sel === '.app' ? appRoot : null),
    querySelectorAll: (sel) => {
      if (sel === '#trend-tabs button') return trendTabs;
      if (sel === '#health-modal-tabs button') return healthModalTabs;
      if (sel === '#health-modal-scope button') return healthModalScopes;
      return [];
    },
    addEventListener: (type, fn) => {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
    dispatchEvent: (type, ev = {}) => {
      for (const fn of docListeners.get(type) || []) fn(ev);
    }
  };

  const windowObj = {
    matchMedia: (q) => ({
      matches: q.includes('prefers-color-scheme: dark') ? prefersDark : q.includes('prefers-reduced-motion') ? reducedMotion : false,
      addEventListener: () => {}
    })
  };

  const resizeCallbacks = [];
  class FakeResizeObserver {
    constructor(cb) { this.cb = cb; }
    observe(target) { resizeCallbacks.push({ target, cb: this.cb }); }
  }

  const sandbox = {
    window: windowObj,
    document,
    localStorage,
    ResizeObserver: FakeResizeObserver,
    location: { search, hostname, hash: '' },
    URL,
    URLSearchParams,
    Intl,
    fetch: async () => ({ ok: true, status: 200, json: async () => progressData })
  };

  vm.runInNewContext(appCode, sandbox);
  await new Promise(r => setImmediate(r));
  return {
    byId, document, documentElement, appRoot, localStorage, trendTabs, healthModalTabs, healthModalScopes,
    triggerResize: (target) => resizeCallbacks.filter(r => r.target === target).forEach(r => r.cb())
  };
}

const sampleBase = {
  meta: {
    title: '汤姆喵 · 副业现金流进度仪表盘',
    subtitle: '副标题',
    author: '汤姆喵',
    tagline: '小满即万全',
    privacyNote: '隐私说明',
    updatedAt: '2026-12-20',
    links: { github: 'https://github.com/tomczhang/SecondCashflow' }
  },
  goals: {
    currency: '¥',
    city: '杭州',
    monthlyBaseTarget: 10000,
    cashflowTitle: '家庭刚性月开销覆盖进度',
    cashflowFormula: '公式',
    expenseItems: [
      { id: 'utilities', name: '水电物业宽带话费', amount: 700, desc: '' },
      { id: 'groceries', name: '全家买菜', amount: 9300, desc: '' }
    ]
  },
  openSourceAssets: []
};

test('主题切换：默认跟随系统偏好，手动切换持久化到 localStorage', async () => {
  const data = {
    ...sampleBase,
    months: [{
      month: '2026-12', cashflowAmount: 0, channels: [],
      impact: { posts: [], totalStars: 0, totalFollowers: 100 },
      sla: [], weight: { latest: null, average: null, change: null, changeFrom: null, days: 0 }
    }]
  };

  // 默认跟随系统深色偏好
  const sysDark = await mountDashboard(data, { prefersDark: true });
  assert.equal(sysDark.documentElement.dataset.theme, 'dark');
  assert.equal(sysDark.localStorage.getItem('sc-theme'), null);

  // 手动切换为浅色并持久化
  sysDark.byId.get('btn-theme').click();
  assert.equal(sysDark.documentElement.dataset.theme, 'light');
  assert.equal(sysDark.localStorage.getItem('sc-theme'), 'light');

  // 再次加载时 localStorage 优先于系统偏好
  const persisted = await mountDashboard(data, { prefersDark: true, storedTheme: 'light' });
  assert.equal(persisted.documentElement.dataset.theme, 'light');
});

test('健康小卡：单月数据不画折线，多月汇总才画折线；体重单条记录隐藏变化', async () => {
  const singleMonthData = {
    ...sampleBase,
    months: [{
      month: '2026-12',
      cashflowAmount: 12000,
      channels: [{ name: '平台激励', amount: 12000 }],
      impact: { posts: [] },
      sla: [
        { key: 'sleep', name: '睡眠超过 7 小时', actual: 10, target: 25, unit: '天', warnRatio: 0.85, failRatio: 0.75 },
        { key: 'exercise', name: '消耗超过 600 千卡', actual: 8, target: 25, unit: '天', warnRatio: 0.75, failRatio: 0.5 },
        { key: 'family', name: '周末陪娃', actual: 2, target: 4, unit: '天', warnRatio: 0.75, failRatio: 0.5 }
      ],
      weight: { latest: 72.4, average: 72.4, change: null, changeFrom: null, days: 1 }
    }]
  };

  const single = await mountDashboard(singleMonthData, { reducedMotion: true });
  // 单月不画任何迷你折线
  const singleSparks = single.byId.get('sla-grid').findAll(n => n.classList.contains('metric-spark'));
  assert.equal(singleSparks.length, 0);

  // 体重单条记录隐藏变化量（只显示月均，不含 较月初 / 较上月）
  const weightText = single.byId.get('sla-grid').children[3].textContent;
  assert.match(weightText, /72\.4/);
  assert.match(weightText, /月均 72\.4 kg/);
  assert.doesNotMatch(weightText, /较月初|较上月/);

  // 覆盖率 >= 100% 时环封顶 100，文字显示实际值 120%，且减少动态效果时不触发动画
  assert.equal(single.byId.get('ring-progress').getAttribute('stroke-dasharray'), '100 100');
  assert.equal(single.byId.get('cashflow-pct').textContent, '120%');
  assert.equal(single.byId.get('ring-progress').animateCalls.length, 0);

  // 无粉丝与 Star 公开汇总数据时隐藏后两项趋势切换
  assert.equal(single.trendTabs[0].hidden, false);
  assert.equal(single.trendTabs[1].hidden, true);
  assert.equal(single.trendTabs[2].hidden, true);

  // 多月数据：仅基于公开月度汇总绘制折线，且展示较上月变化
  const multiMonthData = {
    ...sampleBase,
    months: [
      singleMonthData.months[0],
      {
        month: '2027-01',
        cashflowAmount: 5000,
        channels: [{ name: '平台激励', amount: 5000 }],
        impact: { posts: [], totalFollowers: 15000, totalStars: 12 },
        sla: [
          { key: 'sleep', name: '睡眠超过 7 小时', actual: 20, target: 25, unit: '天', warnRatio: 0.85, failRatio: 0.75 },
          { key: 'exercise', name: '消耗超过 600 千卡', actual: 18, target: 25, unit: '天', warnRatio: 0.75, failRatio: 0.5 },
          { key: 'family', name: '周末陪娃', actual: 4, target: 4, unit: '天', warnRatio: 0.75, failRatio: 0.5 }
        ],
        weight: { latest: 71.8, average: 72.0, change: -0.6, changeFrom: 'prevMonth', days: 3 }
      }
    ]
  };

  const multi = await mountDashboard(multiMonthData);
  const multiSparks = multi.byId.get('sla-grid').findAll(n => n.classList.contains('metric-spark'));
  assert.equal(multiSparks.length, 4);
  const multiWeightText = multi.byId.get('sla-grid').children[3].textContent;
  assert.match(multiWeightText, /较上月 -0\.6 kg/);
  assert.equal(multi.trendTabs[1].hidden, false);
  assert.equal(multi.trendTabs[2].hidden, false);
});

test('P1-1 缺失历史 Star/粉丝保留 null 语义不画柱子，真正 0 照常绘制', async () => {
  const gapData = {
    ...sampleBase,
    months: [
      { month: '2026-10', cashflowAmount: 0, channels: [], impact: { posts: [], totalStars: 0, totalFollowers: 100 }, sla: [], weight: {} },
      { month: '2026-11', cashflowAmount: 1000, channels: [], impact: { posts: [], totalStars: null, totalFollowers: null }, sla: [], weight: {} },
      { month: '2026-12', cashflowAmount: 2000, channels: [], impact: { posts: [], totalStars: 15, totalFollowers: 200 }, sla: [], weight: {} }
    ]
  };
  const mounted = await mountDashboard(gapData);
  mounted.trendTabs[2].click(); // switch to Star
  const svg = mounted.byId.get('trend-chart').children[0];
  const rects = svg.findAll(n => n.tagName === 'rect');
  assert.equal(rects.length, 2); // only 2026-10 (0) and 2026-12 (15); 2026-11 (null) has no rect
  const texts = svg.findAll(n => n.tagName === 'text').map(n => n.textContent);
  assert.ok(texts.includes('—'));
  assert.ok(texts.includes('0'));
  assert.ok(texts.includes('15'));
});

test('P1-2 与 P1-3 目标图例独立于图表外，大额数值自适应布局、缩写与防重叠', async () => {
  const largeData = {
    ...sampleBase,
    months: [
      { month: '2026-11', cashflowAmount: 123456789, channels: [{ name: '平台激励', amount: 123456789 }], impact: { posts: [] }, sla: [], weight: {} },
      { month: '2026-12', cashflowAmount: 123456789, channels: [{ name: '平台激励', amount: 123456789 }], impact: { posts: [] }, sla: [], weight: {} }
    ]
  };
  const mounted = await mountDashboard(largeData);
  assert.equal(mounted.byId.get('hero-card').classList.contains('hero-wide'), true);
  assert.equal(mounted.byId.get('cashflow-pct').classList.contains('pct-xs'), true);
  assert.equal(mounted.byId.get('trend-legend').hidden, false);
  assert.match(mounted.byId.get('trend-legend').textContent, /目标 ¥10,000/);

  const svg = mounted.byId.get('trend-chart').children[0];
  const texts = svg.findAll(n => n.tagName === 'text').map(n => n.textContent);
  assert.ok(!texts.some(t => t.includes('目标')), '目标说明不应直接画在柱状图内部');
  assert.ok(texts.some(t => t.includes('亿')), '超过一亿应缩写为亿');
  // 纵轴刻度使用 1/2/2.5/5 × 10^n 好看的整数步长（如 ¥5,000万 / ¥1亿 / ¥1.5亿），不出现 ¥7098.8万
  assert.ok(texts.includes('¥5,000万'), `纵轴应包含整洁刻度 ¥5,000万，实际: ${texts.join(', ')}`);
  assert.ok(texts.includes('¥1亿'), `纵轴应包含整洁刻度 ¥1亿，实际: ${texts.join(', ')}`);
  assert.ok(texts.includes('¥1.5亿'), `纵轴应包含整洁刻度 ¥1.5亿，实际: ${texts.join(', ')}`);
  const titles = svg.findAll(n => n.tagName === 'title').map(n => n.textContent);
  assert.ok(titles.some(t => t.includes('¥123,456,789')), '完整数值应保留在 title 中');
});

test('P1-4 异常 JSON 结构归一化：缺字段、空 months、负数/超 100% 渠道、非法健康值均不中断', async () => {
  // 空 months 明确展示空状态
  const emptyMonths = await mountDashboard({ meta: {}, goals: {}, months: [] });
  assert.equal(emptyMonths.byId.get('current-month').textContent, '暂无月份');
  assert.match(emptyMonths.byId.get('next-goal').textContent, /暂无/);
  assert.match(emptyMonths.byId.get('trend-chart').textContent, /暂无/);
  assert.match(emptyMonths.byId.get('sla-grid').textContent, /暂无/);

  // 缺 openSourceAssets / meta.title，channels 含 null/负数/超 100%，sla 含非法字符串
  const malformed = await mountDashboard({
    meta: { author: '测试' },
    goals: { expenseItems: [{ id: 'utilities', name: '水电', amount: 700 }] },
    months: [{
      month: '2026-12',
      cashflowAmount: 699,
      channels: [null, { name: '负渠道', amount: -500 }, { name: '超百渠道', pct: 180 }],
      impact: { posts: [{ name: '危险链接', url: 'javascript:alert(1)' }] },
      sla: [{ key: 'sleep', name: '睡眠超过 7 小时', actual: 'not-a-number', target: 25, unit: '天' }],
      weight: { latest: 'bad', average: 'bad', change: 'bad', days: -1 }
    }]
  });

  // P2-5: 未点亮账单（699/700）向下取整最高显示 99%，状态写「还差 ¥1」，仅正在推进项带细进度条
  const expenseList = malformed.byId.get('expense-list');
  const expenseText = expenseList.textContent;
  assert.match(expenseText, /还差 ¥1/);
  assert.match(expenseText, /已覆盖 ¥699（99%）/);
  const currBars = expenseList.findAll(n => n.classList.contains('expense-curr-bar'));
  assert.equal(currBars.length, 1);
  assert.equal(currBars[0].getAttribute('aria-valuenow'), '99');
  assert.equal(malformed.byId.get('expense-summary-text').textContent, '已覆盖 ¥699 / ¥700');
  const bar = malformed.byId.get('expense-stack');
  assert.equal(bar.getAttribute('role'), 'progressbar');
  assert.equal(bar.getAttribute('aria-valuenow'), '699');
  assert.equal(bar.getAttribute('aria-valuemax'), '700');
  const fills = bar.findAll(n => n.classList.contains('expense-progress-fill'));
  assert.equal(fills.length, 1);
  assert.ok(parseFloat(fills[0].style.width) > 99 && parseFloat(fills[0].style.width) < 100);

  // 负渠道钳制为 ¥0，超 100% 渠道钳制为 100%
  const channelText = malformed.byId.get('channel-mix').textContent;
  assert.match(channelText, /负渠道¥0/);
  assert.match(channelText, /超百渠道100%/);

  // 非法健康值显示待记录，无 NaN
  const healthText = malformed.byId.get('sla-grid').textContent;
  assert.match(healthText, /待记录/);
  assert.doesNotMatch(healthText, /NaN/);

  // P2-8: 非 https 链接降级为纯文本（无 <a>）
  const recentPostLinks = malformed.byId.get('recent-posts').findAll(n => n.tagName === 'a');
  assert.equal(recentPostLinks.length, 0);
  assert.match(malformed.byId.get('recent-posts').textContent, /危险链接/);
});

test('P2-10 禁用 localStorage 时不中断初始化，跟随系统主题并在内存中切换', async () => {
  const data = {
    ...sampleBase,
    months: [{ month: '2026-12', cashflowAmount: 0, channels: [], impact: { posts: [] }, sla: [], weight: {} }]
  };
  const mounted = await mountDashboard(data, { prefersDark: true, disableStorage: true });
  assert.equal(mounted.documentElement.dataset.theme, 'dark');
  mounted.byId.get('btn-theme').click();
  assert.equal(mounted.documentElement.dataset.theme, 'light');
});

test('账单阶梯连续进度条：填充比例、动态分界刻度位置与超 100% 封顶', async () => {
  const customExpenses = [
    { id: 'a', name: '账单A', amount: 1000, desc: '' },
    { id: 'b', name: '账单B', amount: 3000, desc: '' },
    { id: 'c', name: '账单C', amount: 6000, desc: '' }
  ];

  // 45% 进度：10% 刻度已填充（is-filled），40% 刻度已填充（is-filled）
  const partial = await mountDashboard({
    ...sampleBase,
    goals: { ...sampleBase.goals, expenseItems: customExpenses },
    months: [{ month: '2026-12', cashflowAmount: 4500, channels: [], impact: { posts: [] }, sla: [], weight: {} }]
  });
  const bar = partial.byId.get('expense-stack');
  const fill = bar.findAll(n => n.classList.contains('expense-progress-fill'))[0];
  assert.equal(fill.style.width, '45%');
  assert.equal(bar.getAttribute('aria-valuenow'), '4500');
  assert.equal(bar.getAttribute('aria-valuemax'), '10000');
  assert.match(bar.getAttribute('aria-label'), /已覆盖 ¥4,500，共 ¥10,000，已点亮 2\/3 项/);

  const ticks = bar.findAll(n => n.classList.contains('expense-tick'));
  assert.equal(ticks.length, 2);
  assert.equal(ticks[0].style.left, '10%');
  assert.equal(ticks[0].classList.contains('is-filled'), true);
  assert.equal(ticks[1].style.left, '40%');
  assert.equal(ticks[1].classList.contains('is-filled'), true);

  // 20% 进度：仅 10% 刻度为 is-filled，40% 刻度未填充
  const low = await mountDashboard({
    ...sampleBase,
    goals: { ...sampleBase.goals, expenseItems: customExpenses },
    months: [{ month: '2026-12', cashflowAmount: 2000, channels: [], impact: { posts: [] }, sla: [], weight: {} }]
  });
  const lowTicks = low.byId.get('expense-stack').findAll(n => n.classList.contains('expense-tick'));
  assert.equal(lowTicks[0].classList.contains('is-filled'), true);
  assert.equal(lowTicks[1].classList.contains('is-filled'), false);

  // 超过 100%（¥15,000）时进度条封顶 100%，aria-valuenow 封顶 10000
  const over = await mountDashboard({
    ...sampleBase,
    goals: { ...sampleBase.goals, expenseItems: customExpenses },
    months: [{ month: '2026-12', cashflowAmount: 15000, channels: [], impact: { posts: [] }, sla: [], weight: {} }]
  });
  const overBar = over.byId.get('expense-stack');
  const overFill = overBar.findAll(n => n.classList.contains('expense-progress-fill'))[0];
  assert.equal(overFill.style.width, '100%');
  assert.equal(overBar.getAttribute('aria-valuenow'), '10000');
});

test('P1-1 整数分口径：9999.99 与 699.99 不因四舍五入显示已覆盖或还差 ¥0', async () => {
  const full8 = [
    { id: 'utilities', name: '水电物业宽带话费', amount: 700, desc: '' },
    { id: 'groceries', name: '全家买菜', amount: 2400, desc: '' },
    { id: 'daily', name: '商超日用', amount: 800, desc: '' },
    { id: 'commute', name: '养车通勤', amount: 1000, desc: '' },
    { id: 'child', name: '娃的生活费学费', amount: 600, desc: '' },
    { id: 'medical', name: '日常医疗', amount: 500, desc: '' },
    { id: 'social_security', name: '社保', amount: 1400, desc: '' },
    { id: 'insurance', name: '商业保险', amount: 2600, desc: '' }
  ];

  // 9999.99 / 10000：保留分、覆盖率 99.9%、仅点亮 7/8、商业保险还差 ¥0.01
  const almostAll = await mountDashboard({
    ...sampleBase,
    goals: { ...sampleBase.goals, expenseItems: full8 },
    months: [{ month: '2026-12', cashflowAmount: 9999.99, channels: [], impact: { posts: [] }, sla: [], weight: {} }]
  });
  assert.equal(almostAll.byId.get('cashflow-amount').textContent, '¥9,999.99');
  assert.equal(almostAll.byId.get('cashflow-pct').textContent, '99.9%');
  assert.equal(almostAll.byId.get('next-goal').textContent, '距 ¥10,000 目标还差 ¥0.01');
  assert.equal(almostAll.byId.get('lit-bills').textContent, '7/8');
  assert.equal(almostAll.byId.get('expense-summary-text').textContent, '已覆盖 ¥9,999.99 / ¥10,000');
  assert.equal(almostAll.byId.get('expense-stack').getAttribute('aria-valuenow'), '9999.99');
  const lastBillText = almostAll.byId.get('expense-list').children[7].textContent;
  assert.match(lastBillText, /还差 ¥0\.01/);
  assert.doesNotMatch(lastBillText, /还差 ¥0(?!\.)/);

  // 699.99 / 700：第一项未点亮，显示还差 ¥0.01 与 99%
  const almostFirst = await mountDashboard({
    ...sampleBase,
    goals: { ...sampleBase.goals, expenseItems: full8 },
    months: [{ month: '2026-12', cashflowAmount: 699.99, channels: [], impact: { posts: [] }, sla: [], weight: {} }]
  });
  assert.equal(almostFirst.byId.get('lit-bills').textContent, '0/8');
  const firstBill = almostFirst.byId.get('expense-list').children[0];
  assert.match(firstBill.textContent, /还差 ¥0\.01/);
  const firstBar = firstBill.findAll(n => n.classList.contains('expense-curr-bar'))[0];
  assert.equal(firstBar.getAttribute('aria-valuenow'), '99');
});

test('P1-2 异常金额对象（{toString: null}）不抛 TypeError，页面正常降级渲染', async () => {
  const hostile = await mountDashboard({
    ...sampleBase,
    goals: {
      ...sampleBase.goals,
      monthlyBaseTarget: { toString: null },
      expenseItems: [
        { id: 'bad', name: '异常项', amount: { toString: null }, desc: '' },
        { id: 'good', name: '正常项', amount: 1000, desc: '' }
      ]
    },
    months: [{
      month: '2026-12',
      cashflowAmount: { toString: null },
      channels: [{ name: '渠道', amount: { toString: null } }],
      impact: { posts: [], totalStars: { toString: null } },
      sla: [],
      weight: {}
    }]
  });
  assert.equal(hostile.byId.get('cashflow-amount').textContent, '未记录');
  assert.equal(hostile.byId.get('cashflow-target').textContent, '¥1,000');
  assert.equal(hostile.byId.get('expense-list').children.length, 2);
});

test('P2-1 小值计数指标（Star 最大值为 6）纵轴刻度严格等距整数', async () => {
  const starSmall = await mountDashboard({
    ...sampleBase,
    months: [
      { month: '2026-11', cashflowAmount: 0, channels: [], impact: { posts: [], totalStars: 2 }, sla: [], weight: {} },
      { month: '2026-12', cashflowAmount: 0, channels: [], impact: { posts: [], totalStars: 6 }, sla: [], weight: {} }
    ]
  });
  starSmall.trendTabs[2].click(); // switch to Star
  const svg = starSmall.byId.get('trend-chart').children[0];
  const tickTexts = svg.children
    .filter(n => n.tagName === 'text' && n.getAttribute('text-anchor') === 'end')
    .map(n => Number(n.textContent));
  assert.ok(tickTexts.length >= 3);
  assert.equal(tickTexts[0], 0);
  const step = tickTexts[1] - tickTexts[0];
  assert.ok(Number.isInteger(step) && step >= 1);
  for (let i = 1; i < tickTexts.length; i++) {
    assert.equal(tickTexts[i] - tickTexts[i - 1], step, `刻度应严格等距: ${tickTexts.join(',')}`);
  }
});

test('P2-2 账单百分比整数分计算无 IEEE-754 浮点误差（203/399/406 ÷ 700）', async () => {
  const cases = [
    [203, '29'],
    [399, '57'],
    [406, '58']
  ];
  for (const [amt, expectedPct] of cases) {
    const m = await mountDashboard({
      ...sampleBase,
      goals: {
        ...sampleBase.goals,
        expenseItems: [{ id: 'utilities', name: '水电', amount: 700, desc: '' }]
      },
      months: [{ month: '2026-12', cashflowAmount: amt, channels: [], impact: { posts: [] }, sla: [], weight: {} }]
    });
    const currBar = m.byId.get('expense-list').findAll(n => n.classList.contains('expense-curr-bar'))[0];
    assert.equal(currBar.getAttribute('aria-valuenow'), expectedPct, `${amt}/700 应为 ${expectedPct}%`);
  }
});

test('P2-3 趋势图每个柱子具备含月份和完整数值的 ARIA 标签与 title', async () => {
  const mounted = await mountDashboard({
    ...sampleBase,
    months: [
      { month: '2026-11', cashflowAmount: 123456789, channels: [], impact: { posts: [] }, sla: [], weight: {} },
      { month: '2026-12', cashflowAmount: 98765432, channels: [], impact: { posts: [] }, sla: [], weight: {} }
    ]
  });
  const svg = mounted.byId.get('trend-chart').children[0];
  const groups = svg.findAll(n => n.tagName === 'g');
  assert.equal(groups.length, 2);
  assert.equal(groups[0].getAttribute('role'), 'img');
  assert.equal(groups[0].getAttribute('aria-label'), '2026年11月：¥123,456,789');
  assert.equal(groups[1].getAttribute('role'), 'img');
  assert.equal(groups[1].getAttribute('aria-label'), '2026年12月：¥98,765,432');
  const titles = groups.map(g => g.findAll(n => n.tagName === 'title')[0]?.textContent);
  assert.deepEqual(titles, ['2026年11月：¥123,456,789', '2026年12月：¥98,765,432']);
});

test('第3轮 P2-1：?demo=99.9999 复用整数分口径，不出现 ¥9,999.99 配 100% 与还差 ¥0.01', async () => {
  const mounted = await mountDashboard({
    ...sampleBase,
    months: [{ month: '2026-12', cashflowAmount: 0, channels: [], impact: { posts: [] }, sla: [], weight: {} }]
  }, { search: '?demo=99.9999', hostname: 'localhost' });
  assert.equal(mounted.byId.get('cashflow-amount').textContent, '¥9,999.99');
  assert.equal(mounted.byId.get('cashflow-pct').textContent, '99.9%');
  assert.equal(mounted.byId.get('next-goal').textContent, '距 ¥10,000 目标还差 ¥0.01');
});

test('第3轮 P2-2：异常账单金额降级为 0 时不占用下一项，全部无效时差额非负', async () => {
  // 第一项异常降级为 0，第二项有效账单应成为 current 项
  const mixed = await mountDashboard({
    ...sampleBase,
    goals: {
      ...sampleBase.goals,
      expenseItems: [
        { id: 'bad', name: '异常账单', amount: { toString: null }, desc: '' },
        { id: 'valid', name: '有效账单', amount: 1000, desc: '' }
      ]
    },
    months: [{ month: '2026-12', cashflowAmount: 200, channels: [], impact: { posts: [] }, sla: [], weight: {} }]
  });
  const items = mixed.byId.get('expense-list').children;
  assert.equal(items[0].classList.contains('current'), false);
  assert.doesNotMatch(items[0].textContent, /还差 ¥0/);
  assert.equal(items[1].classList.contains('current'), true);
  assert.match(items[1].textContent, /还差 ¥800/);

  // 全部账单无效时回退 monthlyBaseTarget，差额不得为负数
  const allBad = await mountDashboard({
    ...sampleBase,
    goals: {
      ...sampleBase.goals,
      monthlyBaseTarget: 10000,
      expenseItems: [{ id: 'bad', name: '异常账单', amount: { toString: null }, desc: '' }]
    },
    months: [{ month: '2026-12', cashflowAmount: 500, channels: [], impact: { posts: [] }, sla: [], weight: {} }]
  });
  assert.equal(allBad.byId.get('next-goal').textContent, '距 ¥10,000 目标还差 ¥9,500');
  assert.doesNotMatch(allBad.byId.get('next-goal').textContent, /-/);
});

test('移动端顶栏防重叠：品牌区限制在网格轨道内，小屏隐藏截图按钮与窄屏隐藏副标题', async () => {
  const css = await readFile(new URL('../styles.css', import.meta.url), 'utf8');
  const brandBlock = css.match(/\.brand\s*\{[^}]*\}/)?.[0] || '';
  assert.match(brandBlock, /min-width:\s*0\s*;/);
  assert.match(brandBlock, /max-width:\s*100%\s*;/);

  const brandTextBlock = css.match(/\.brand-text\s*\{[^}]*\}/)?.[0] || '';
  assert.match(brandTextBlock, /min-width:\s*0\s*;/);
  assert.match(brandTextBlock, /overflow:\s*hidden\s*;/);

  const subtitleBlock = css.match(/\.brand-text small\s*\{[^}]*\}/)?.[0] || '';
  assert.match(subtitleBlock, /white-space:\s*nowrap\s*;/);
  assert.match(subtitleBlock, /overflow:\s*hidden\s*;/);
  assert.match(subtitleBlock, /text-overflow:\s*ellipsis\s*;/);

  const mobile640 = css.match(/@media\s*\(max-width:\s*640px\)\s*\{[\s\S]*?\n\}/)?.[0] || '';
  assert.match(mobile640, /#btn-capture\s*\{\s*display:\s*none\s*;\s*\}/);

  const mobile420 = css.match(/@media\s*\(max-width:\s*420px\)\s*\{[\s\S]*?\n\}/)?.[0] || '';
  assert.match(mobile420, /\.brand-text small\s*\{\s*display:\s*none\s*;\s*\}/);
});

test('健康每日折线数据聚合：按日期升序、跳过缺失字段不补0、保留真实0、过滤未来日期', async () => {
  const { months } = await progress([
    health('2026-12-28', null, null, null, 72.1),
    health('2026-12-25', 7.5, 650, null, 72.4),
    health('2026-12-26', 0, 0, true, null),
    health('2026-12-27', null, null, true, null), // 仅陪娃，不含数值字段，不进入 healthDaily
    health('2026-12-31', 8, 700, null, 71.0) // 未来日期被过滤
  ], { today: '2026-12-30' });

  assert.deepEqual(months[0].healthDaily, [
    { date: '2026-12-25', hours: 7.5, kcal: 650, weight: 72.4 },
    { date: '2026-12-26', hours: 0, kcal: 0 },
    { date: '2026-12-28', weight: 72.1 }
  ]);
  // 缺失字段必须不存在/undefined，绝不能变成 0
  assert.equal('hours' in months[0].healthDaily[2], false);
  assert.equal('kcal' in months[0].healthDaily[2], false);
  assert.equal('weight' in months[0].healthDaily[1], false);
});

test('健康指标卡片点击打开折线图弹窗：跳过缺失点、目标参考线、节点点击与切换、Escape关闭', async () => {
  const data = {
    ...sampleBase,
    months: [
      {
        month: '2026-12',
        cashflowAmount: 1000,
        channels: [],
        impact: { posts: [] },
        sla: [
          { key: 'sleep', name: '睡眠超过 7 小时', actual: 2, target: 25, unit: '天', warnRatio: 0.85, failRatio: 0.75 },
          { key: 'exercise', name: '消耗超过 600 千卡', actual: 1, target: 25, unit: '天', warnRatio: 0.75, failRatio: 0.5 },
          { key: 'family', name: '周末陪娃', actual: 1, target: 4, unit: '天', warnRatio: 0.75, failRatio: 0.5 }
        ],
        weight: { latest: 71.8, average: 72.1, change: -0.6, changeFrom: 'monthStart', days: 2 },
        healthDaily: [
          { date: '2026-12-25', hours: 7.5, kcal: 650, weight: 72.4 },
          { date: '2026-12-26', hours: 6.2 }, // 缺少 kcal 和 weight
          { date: '2026-12-28', hours: 8.1, kcal: 520, weight: 71.8 }
        ]
      },
      {
        month: '2027-01',
        cashflowAmount: 2000,
        channels: [],
        impact: { posts: [] },
        sla: [
          { key: 'sleep', name: '睡眠超过 7 小时', actual: 1, target: 25, unit: '天', warnRatio: 0.85, failRatio: 0.75 },
          { key: 'exercise', name: '消耗超过 600 千卡', actual: 1, target: 25, unit: '天', warnRatio: 0.75, failRatio: 0.5 },
          { key: 'family', name: '周末陪娃', actual: 1, target: 4, unit: '天', warnRatio: 0.75, failRatio: 0.5 }
        ],
        weight: { latest: 71.5, average: 71.5, change: -0.3, changeFrom: 'prevMonth', days: 1 },
        healthDaily: [
          { date: '2027-01-02', hours: 7.8, kcal: 710, weight: 71.5 }
        ]
      }
    ]
  };

  const mounted = await mountDashboard(data);
  const cards = mounted.byId.get('sla-grid').children;
  assert.equal(cards.length, 4);
  // 睡眠、消耗、体重可点击，周末陪娃不触发折线图
  assert.equal(cards[0].getAttribute('role'), 'button');
  assert.equal(cards[1].getAttribute('role'), 'button');
  assert.equal(cards[2].getAttribute('role'), null);
  assert.equal(cards[3].getAttribute('role'), 'button');

  // 点击体重卡片
  cards[3].click();
  const modal = mounted.byId.get('health-modal');
  assert.equal(modal.hidden, false);
  assert.equal(mounted.byId.get('health-modal-title').textContent, '体重趋势');
  assert.equal(mounted.byId.get('health-modal-legend').hidden, true);
  // 全部历史应仅绘制 3 个有效体重点（跳过 12-26 缺失体重）
  let svg = mounted.byId.get('health-line-chart').children[0];
  let nodes = svg.findAll(n => n.classList.contains('health-point-node'));
  assert.deepEqual(nodes.map(n => n.getAttribute('data-date')), ['2026-12-25', '2026-12-28', '2027-01-02']);
  assert.equal(svg.findAll(n => n.classList.contains('health-line-path')).length, 1);
  assert.equal(svg.findAll(n => n.classList.contains('health-target-line')).length, 0);
  // 默认选中最新点
  assert.match(mounted.byId.get('health-point-readout').textContent, /2027-01-02/);
  assert.match(mounted.byId.get('health-point-readout').textContent, /71\.5 kg/);

  // 点击第一个节点查看历史精确值
  nodes[0].click();
  assert.match(mounted.byId.get('health-point-readout').textContent, /2026-12-25/);
  assert.match(mounted.byId.get('health-point-readout').textContent, /72\.4 kg/);

  // 切换到「睡眠」标签：应有 4 个点 + 7h 目标参考线
  mounted.healthModalTabs[0].click();
  assert.equal(mounted.byId.get('health-modal-title').textContent, '睡眠时长趋势');
  assert.equal(mounted.byId.get('health-modal-legend').hidden, false);
  assert.match(mounted.byId.get('health-modal-legend').textContent, /7 小时/);
  svg = mounted.byId.get('health-line-chart').children[0];
  nodes = svg.findAll(n => n.classList.contains('health-point-node'));
  assert.equal(nodes.length, 4);
  assert.equal(svg.findAll(n => n.classList.contains('health-target-line')).length, 1);

  // 点击未达标节点（6.2h）显示未达标
  nodes[1].click();
  assert.match(mounted.byId.get('health-point-readout').textContent, /2026-12-26/);
  assert.match(mounted.byId.get('health-point-readout').textContent, /6\.2 小时/);
  assert.match(mounted.byId.get('health-point-readout').textContent, /未达标/);

  // 切换到「消耗」标签：跳过 12-26，仅 3 个点 + 600 千卡目标参考线
  mounted.healthModalTabs[1].click();
  assert.equal(mounted.byId.get('health-modal-title').textContent, '活动消耗趋势');
  assert.match(mounted.byId.get('health-modal-legend').textContent, /600 千卡/);
  svg = mounted.byId.get('health-line-chart').children[0];
  nodes = svg.findAll(n => n.classList.contains('health-point-node'));
  assert.deepEqual(nodes.map(n => n.getAttribute('data-date')), ['2026-12-25', '2026-12-28', '2027-01-02']);
  assert.equal(svg.findAll(n => n.classList.contains('health-target-line')).length, 1);

  // 切换到「所选月份」（2027-01），仅 1 条有效记录 -> 不画折线 path，但展示单点与友好提示
  mounted.healthModalScopes[1].click();
  svg = mounted.byId.get('health-line-chart').children[0];
  assert.equal(svg.findAll(n => n.classList.contains('health-point-node')).length, 1);
  assert.equal(svg.findAll(n => n.classList.contains('health-line-path')).length, 0);
  assert.match(mounted.byId.get('health-modal-note').textContent, /仅有 1 条有效记录/);

  // Escape 关闭弹窗
  mounted.document.dispatchEvent('keydown', { key: 'Escape' });
  assert.equal(modal.hidden, true);
});

test('健康折线图边界：0 条有效记录与畸形 healthDaily 条目友好降级', async () => {
  const data = {
    ...sampleBase,
    months: [{
      month: '2026-12',
      cashflowAmount: 0,
      channels: [],
      impact: { posts: [] },
      sla: [
        { key: 'sleep', name: '睡眠超过 7 小时', actual: null, target: 25, unit: '天', warnRatio: 0.85, failRatio: 0.75 },
        { key: 'exercise', name: '消耗超过 600 千卡', actual: null, target: 25, unit: '天', warnRatio: 0.75, failRatio: 0.5 },
        { key: 'family', name: '周末陪娃', actual: null, target: 4, unit: '天', warnRatio: 0.75, failRatio: 0.5 }
      ],
      weight: { latest: null, average: null, change: null, changeFrom: null, days: 0 },
      healthDaily: [
        null,
        { date: 'bad-date', weight: 72 },
        { date: '2026-12-20', hours: -1, kcal: 'bad', weight: 0 }
      ]
    }]
  };

  const mounted = await mountDashboard(data);
  mounted.byId.get('sla-grid').children[3].click();
  assert.equal(mounted.byId.get('health-modal').hidden, false);
  assert.match(mounted.byId.get('health-line-chart').textContent, /暂无体重记录/);
  assert.equal(mounted.byId.get('health-line-chart').findAll(n => n.tagName === 'svg').length, 0);
  mounted.byId.get('health-modal-close').click();
  assert.equal(mounted.byId.get('health-modal').hidden, true);
});

test('盲审回归：隐私文案一致性、稀疏日期防重叠、焦点约束、异常边界与同日口径一致', async () => {
  // P1-1: 隐私文案一致性（不含相互矛盾的“每日打卡明细不会发布 / 不公开具体称重日期”）
  const adminHtml = await readFile(new URL('../admin/index.html', import.meta.url), 'utf8');
  const adminJs = await readFile(new URL('../admin/admin.js', import.meta.url), 'utf8');
  const progressJson = await readFile(new URL('../data/progress.json', import.meta.url), 'utf8');
  for (const text of [adminHtml, adminJs, progressJson]) {
    assert.doesNotMatch(text, /每日打卡明细不会发布|不公开具体称重日期/);
  }

  // P2-2: 同日重复记录（8h/700kcal 后改为 6h/500kcal），月度达标与逐日折线图一致（均未达标）
  const dup = await progress([
    health('2026-12-20', 8, 700, true, 72.1),
    health('2026-12-20', 6, 500, false, 72.0)
  ], { today: '2026-12-30' });
  assert.deepEqual(dup.months[0].sla.map(s => s.actual), [0, 0, 0]);
  assert.deepEqual(dup.months[0].healthDaily, [{ date: '2026-12-20', hours: 6, kcal: 500, weight: 72 }]);

  // P1-2 + P1-3 + P2-1 + P2-3 + P2-4
  const data = {
    ...sampleBase,
    months: [{
      month: '2026-12',
      cashflowAmount: 0,
      channels: [],
      impact: { posts: [] },
      sla: [
        { key: 'sleep', name: '睡眠超过 7 小时', actual: 1, target: 25, unit: '天', warnRatio: 0.85, failRatio: 0.75 },
        { key: 'exercise', name: '消耗超过 600 千卡', actual: 1, target: 25, unit: '天', warnRatio: 0.75, failRatio: 0.5 },
        { key: 'family', name: '周末陪娃', actual: 0, target: 4, unit: '天', warnRatio: 0.75, failRatio: 0.5 }
      ],
      weight: { latest: 72.1, average: 72.1, change: 0.1, changeFrom: 'monthStart', days: 2 },
      healthDaily: [
        { date: '2026-12-01', weight: 72.0, kcal: 500 },
        { date: '2026-12-02', weight: 72.1, kcal: 650 },
        { date: '2026-12-30', weight: 72.1, kcal: 700 },
        // P2-1 异常条目：非法日历日期、跨月日期、越界数值
        { date: '2026-11-31', weight: 72.5 },
        { date: '2099-01-01', weight: 72.5 },
        { date: '2026-12-15', weight: 0.01, kcal: 1.7e308 }
      ]
    }]
  };

  const mounted = await mountDashboard(data);
  // 模拟窄屏 260px 容器
  mounted.byId.get('health-line-chart').clientWidth = 260;
  const weightCard = mounted.byId.get('sla-grid').children[3];
  weightCard.click();

  // P1-3: 打开弹窗后背景 inert=true 且焦点移入弹窗关闭按钮
  assert.equal(mounted.appRoot.inert, true);
  assert.equal(mounted.document.activeElement, mounted.byId.get('health-modal-close'));

  const svg = mounted.byId.get('health-line-chart').children[0];
  // P2-4: 交互图表容器使用 role="group" 而非遮蔽子节点的 role="img"
  assert.equal(svg.getAttribute('role'), 'group');

  // P2-1: 仅 3 个合法日期进入图表（2026-11-31 / 2099-01-01 / 0.01 / 1.7e308 均被拦截）
  const nodes = svg.findAll(n => n.classList.contains('health-point-node'));
  assert.deepEqual(nodes.map(n => n.getAttribute('data-date')), ['2026-12-01', '2026-12-02', '2026-12-30']);

  // P1-2: 稀疏日期在 260px 窄屏下相邻节点间距仍 >= 28px，无点击区重叠
  const xs = nodes.map(n => Number(n.findAll(c => c.classList.contains('health-point-dot'))[0].getAttribute('cx')));
  assert.ok(xs[1] - xs[0] >= 28, `节点间距应 >= 28px，实际 ${(xs[1] - xs[0]).toFixed(1)}px`);
  assert.ok(xs[2] - xs[1] >= 28, `节点间距应 >= 28px，实际 ${(xs[2] - xs[1]).toFixed(1)}px`);

  // P2-3: 体重平均值采用整数十分位（72.0, 72.1, 72.1 -> 72.1 kg），且 2 条 72.0/72.1 也是 72.1 kg
  assert.match(mounted.byId.get('health-modal-stats').textContent, /平均值72\.1 kg/);

  // P2-4: 节点支持 Enter / Space 键盘激活
  let prevented = false;
  nodes[0].dispatchEvent('keydown', { key: 'Enter', preventDefault() { prevented = true; } });
  assert.equal(prevented, true);
  assert.match(mounted.byId.get('health-point-readout').textContent, /2026-12-01/);
  assert.match(mounted.byId.get('health-point-readout').textContent, /72\.0 kg/);

  // P1-3: Shift+Tab 从第一个焦点元素回绕到最后一个，关闭后解除 inert 并恢复焦点到触发卡片
  mounted.byId.get('health-modal-close').focus();
  let tabPrevented = false;
  mounted.document.dispatchEvent('keydown', { key: 'Tab', shiftKey: true, preventDefault() { tabPrevented = true; } });
  assert.equal(tabPrevented, true);
  assert.equal(mounted.document.activeElement, nodes[nodes.length - 1]);

  mounted.document.dispatchEvent('keydown', { key: 'Escape' });
  assert.equal(mounted.byId.get('health-modal').hidden, true);
  assert.equal(mounted.appRoot.inert, false);
  assert.equal(mounted.document.activeElement, weightCard);

  // P2-3 精确验证：仅 [72.0, 72.1] 时弹窗平均值也为 72.1 kg（与 progress.mjs 一致）
  const pairData = {
    ...sampleBase,
    months: [{
      ...data.months[0],
      healthDaily: [
        { date: '2026-12-01', weight: 72.0 },
        { date: '2026-12-02', weight: 72.1 }
      ]
    }]
  };
  const pairMounted = await mountDashboard(pairData);
  pairMounted.byId.get('sla-grid').children[3].click();
  assert.match(pairMounted.byId.get('health-modal-stats').textContent, /平均值72\.1 kg/);
});

test('第2轮盲审回归：ResizeObserver保留选中与焦点、阈值取整一致、睡眠均值百分位舍入、卡片无障碍摘要', async () => {
  // P2-2: 7.00000001 小时与 600.000001 千卡按标准化精度取整后均不达标，SLA 与折线图一致
  const eps = await progress([
    health('2026-12-20', 7.00000001, 600.000001, null, null)
  ], { today: '2026-12-30' });
  assert.deepEqual(eps.months[0].sla.slice(0, 2).map(s => s.actual), [0, 0]);
  assert.deepEqual(eps.months[0].healthDaily, [{ date: '2026-12-20', hours: 7, kcal: 600 }]);

  // P2-1 + P2-3 + P2-4
  const data = {
    ...sampleBase,
    months: [{
      month: '2026-12',
      cashflowAmount: 0,
      channels: [],
      impact: { posts: [] },
      sla: [
        { key: 'sleep', name: '睡眠超过 7 小时', actual: 2, target: 25, unit: '天', warnRatio: 0.85, failRatio: 0.75 },
        { key: 'exercise', name: '消耗超过 600 千卡', actual: 1, target: 25, unit: '天', warnRatio: 0.75, failRatio: 0.5 },
        { key: 'family', name: '周末陪娃', actual: 0, target: 4, unit: '天', warnRatio: 0.75, failRatio: 0.5 }
      ],
      weight: { latest: 71.8, average: 72.1, change: -0.6, changeFrom: 'monthStart', days: 6 },
      healthDaily: [
        { date: '2026-12-01', hours: 7 },
        { date: '2026-12-02', hours: 7.2 },
        { date: '2026-12-03', hours: 7.85 }
      ]
    }]
  };

  const mounted = await mountDashboard(data);
  const cards = mounted.byId.get('sla-grid').children;
  // P2-4: 卡片无障碍名称包含核心数值摘要
  assert.match(cards[0].getAttribute('aria-label'), /睡眠超过 7 小时.*2 \/ .*天.*点击查看历史折线图/);
  assert.match(cards[3].getAttribute('aria-label'), /本月体重.*71\.8 kg.*月均 72\.1 kg.*点击查看历史折线图/);

  // 打开睡眠弹窗
  cards[0].click();
  // P2-3: [7, 7.2, 7.85] 精确均值 7.35 -> 整数百分位舍入为 7.4 小时
  assert.match(mounted.byId.get('health-modal-stats').textContent, /平均值7\.4 小时/);

  // P2-1: 聚焦 2026-12-01 后悬停 2026-12-02，触发 ResizeObserver 重绘后焦点与选中读数互不覆盖
  const lineWrap = mounted.byId.get('health-line-chart');
  const nodesBefore = lineWrap.children[0].findAll(n => n.classList.contains('health-point-node'));
  nodesBefore[0].focus();
  nodesBefore[1].dispatchEvent('pointerenter');
  assert.match(mounted.byId.get('health-point-readout').textContent, /2026-12-02/);
  assert.match(mounted.byId.get('health-point-readout').textContent, /7\.2 小时/);

  mounted.triggerResize(lineWrap);
  assert.equal(mounted.document.activeElement.getAttribute('data-date'), '2026-12-01');
  assert.equal(lineWrap.contains(mounted.document.activeElement), true);
  assert.match(mounted.byId.get('health-point-readout').textContent, /2026-12-02/);
  assert.match(mounted.byId.get('health-point-readout').textContent, /7\.2 小时/);

  // 横向溢出时重绘不强行跳回最右侧，保留历史选中点在可视区
  const wideData = {
    ...sampleBase,
    months: [{
      ...data.months[0],
      healthDaily: Array.from({ length: 20 }, (_, i) => ({
        date: `2026-12-${String(i + 1).padStart(2, '0')}`,
        hours: 7 + (i % 3) * 0.5
      }))
    }]
  };
  const wideMounted = await mountDashboard(wideData);
  const wideWrap = wideMounted.byId.get('health-line-chart');
  wideWrap.clientWidth = 300;
  wideMounted.byId.get('sla-grid').children[0].click();
  const wideNodes = wideWrap.children[0].findAll(n => n.classList.contains('health-point-node'));
  wideNodes[0].click();
  wideMounted.triggerResize(wideWrap);
  assert.equal(wideWrap.scrollLeft, 0);
});

test('公开与录屏模式展示零到账、负净额、主动时间及复盘，按工具和状态回看，切月清空筛选', async () => {
  const { sampleData } = await import('../scripts/preview.mjs');
  const data = await sampleData();
  const { byId, document } = await mountDashboard(data, { search: '?recording=1' });
  const read = id => byId.get(id).textContent;
  assert.equal(document.body.classList.contains('capture-mode'), true);
  assert.equal(byId.get('sample-label').hidden, false);
  assert.equal(read('month-stage'), '挑战第 1 / 12 月');
  assert.deepEqual(['cashflow-amount', 'month-cost', 'month-net', 'month-minutes'].map(read),
    ['¥0', '¥48', '−¥48', '2 小时']);
  assert.match(read('month-summary'), /60 秒样片/);
  assert.match(read('month-pitfall'), /待解决.*字幕慢/);
  assert.match(read('month-next'), /先定剪/);
  assert.match(read('month-tools'), /Whisper、剪映/);
  byId.get('btn-exit-capture').click();
  assert.equal(document.body.classList.contains('capture-mode'), false);
  const filter = label => byId.get('work-filter').children.find(n => n.textContent === label).click();
  assert.match(read('work-list'), /全日合计 2 小时.*录完第一段/);
  for (const label of ['Whisper', '剪映', '待解决 1']) {
    filter(label);
    assert.equal(byId.get('work-list').children[1].open, true);
    assert.match(read('work-list'), /40 分钟.*转成带时间码.*剪掉停顿.*未解决.*手动前移.*先锁定/);
    assert.doesNotMatch(read('work-list'), /录完第一段/);
  }
  filter('已解决 0');
  assert.match(read('work-list'), /没有匹配/);
  byId.get('month-menu').children[1].click();
  assert.match(read('month-stage'), /挑战前/);
  for (const id of ['cashflow-amount', 'month-net', 'month-cost', 'month-pitfall', 'month-next']) {
    assert.equal(read(id), '未记录');
  }
  assert.equal(read('month-summary'), '列出试拍提纲');
  assert.equal(read('cashflow-pct'), '—');
  assert.equal(byId.get('expense-stack').getAttribute('aria-valuenow'), null);
  assert.match(read('work-list'), /全日合计 未记录.*全日合计 0 分钟/);
  byId.get('month-menu').children[0].click();
  assert.match(read('work-list'), /全日合计 2 小时/);
  assert.equal(read('cashflow-amount'), '¥0');
});

test('回看只渲染已确认摘要，拒绝未授权嵌套内容和伪造合计，兼容旧渠道汇总', async () => {
  const data = { ...sampleBase, months: [{ month: '2027-01', channels: [{ name: '会员收费', amount: 12 }],
    minutes: 666, review: { summary: 'SECRET' }, workDays: [{ date: '2027-01-01', tasks: [
      { summary: 'SECRET', minutes: 666, approved: 'true' },
      { summary: '校对', approved: true, minutes: 0, note: 'SECRET', pitfall: { problem: '重叠', resolved: true } }
    ] }] }] };
  const { byId } = await mountDashboard(data);
  assert.equal(byId.get('cashflow-amount').textContent, '¥12');
  assert.equal(byId.get('month-stage').textContent, '挑战起点待定');
  assert.equal(byId.get('month-minutes').textContent, '0 分钟');
  assert.doesNotMatch([...byId.values()].map(n => n.textContent).join(''), /SECRET/);
  byId.get('work-filter').children[2].click();
  assert.match(byId.get('work-list').textContent, /已解决.*重叠/);
});
