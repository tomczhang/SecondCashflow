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
const health = (date, hours, kcal, family) => ({ type: 'health', id: 'c', date, hours, kcal, family });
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
