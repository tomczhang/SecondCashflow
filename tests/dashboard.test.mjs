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
const income = (date, amount) => ({ type: 'income', id: 'a', date, amount, channel: 'AI工具商单', note: 'PRIVATE' });
const fan = (date, platform, count) => ({ type: 'followers', id: 'b', date, platform, count });
const health = (date, hours, kcal, family, weight = null) => ({ type: 'health', id: 'c', date, hours, kcal, family, weight });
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
  assert.deepEqual(months[1].channels.map(c => c.amount), [0, 0.3, 0, 0]);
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
  const calls = [];
  const data = await progress([
    income(today, 99), health('2027-01-02', 8.95, 789, true), fan(today, 'PRIVATE', 123),
    post, { ...post, name: 'PRIVATE', visible: false }, { ...post, date: '2027-01-04', name: 'PRIVATE' },
    { ...tool, name: 'PRIVATE', visible: false }, tool, { ...tool, name: '工具二', repository: 'https://github.com/owner/tool/' }
  ], { today, previous: { months: [{ month: '2026-12', impact: { totalStars: 3 } }] },
    stars: async path => { calls.push(path); return 8; } });
  assert.deepEqual(calls, ['owner/tool']);
  assert.deepEqual(data.months.map(m => [m.impact.posts.length, m.impact.totalStars]), [[0, 3], [1, 8]]);
  assert.equal(data.openSourceAssets.length, 2);
  assert.equal(data.meta.links.insureGuide, undefined);
  assert.equal(data.openSourceAssets[0].url, tool.repository);
  const dir = await mkdtemp(join(tmpdir(), 'dashboard-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await buildSite(data, dir);
  assert.deepEqual((await readdir(dir)).sort(), ['admin', 'app.js', 'data', 'icons.svg', 'index.html', 'styles.css']);
  assert.deepEqual(await readdir(join(dir, 'data')), ['progress.json']);
  const body = await readFile(join(dir, 'data/progress.json'), 'utf8');
  assert.doesNotMatch(body, /PRIVATE|2027-01-02|8\.95|789|review|planned/);
  assert.deepEqual(JSON.parse(body), data);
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
