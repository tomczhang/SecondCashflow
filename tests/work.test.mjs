import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { channels, upsert, validate } from '../admin/model.js';
import { prepareDraft, confirmDraft } from '../admin/draft.js';
import { progress } from '../scripts/progress.mjs';
import { sampleData } from '../scripts/preview.mjs';
import { buildSite } from '../scripts/sync.mjs';
import rows from './fixtures/sample.json' with { type: 'json' };

const today = '2027-01-02';
const edit = rows.find(row => row.id === 'PRIVATE_EDIT');
const latest = async rows => (await progress(rows, { today })).months.at(-1);

test('同日两任务，两工具和等待不增加主动时间，编辑后日月同步重算', async () => {
  const { months, meta } = await sampleData();
  assert.equal(meta.challengeStart, '2027-01');
  const [old, month] = months;
  assert.deepEqual(old.workDays.map(day => day.minutes), [0, null]);
  assert.deepEqual([old.cashflowAmount, old.costAmount, old.netAmount], [null, null, null]);
  assert.deepEqual([month.cashflowAmount, month.costAmount, month.netAmount], [0, 48, -48]);
  const [day] = month.workDays;
  assert.deepEqual([day.minutes, month.minutes, day.tasks.length], [120, 120, 2]);
  assert.equal(day.tasks[0].waitMinutes, 40);
  assert.deepEqual(day.tasks[0].tools.map(tool => tool.use), edit.tools.map(tool => tool.use));
  assert.equal(day.tasks[0].pitfall.resolved, false);
  assert.equal(month.review.next, '先定剪，再转写，最后校对字幕。');
  const changed = await latest(upsert(rows, { ...edit, minutes: 45, pitfall: { ...edit.pitfall, resolved: true } }));
  assert.deepEqual([changed.minutes, changed.workDays[0].minutes], [75, 75]);
  assert.equal(changed.workDays[0].tasks[0].pitfall.resolved, true);
  assert.equal((await latest([{ ...edit, minutes: null }])).minutes, null);
  assert.equal((await latest([{ ...edit, minutes: 0 }])).minutes, 0);
});

test('旧账可读且默认私有，明示公开后按分汇总新旧渠道，零成本与未知分开', async () => {
  const old = rows.find(row => row.id === 'old');
  const data = await progress([old], { today });
  assert.equal(data.meta.challengeStart, null);
  assert.equal(data.months.at(-1).cashflowAmount, null);
  const income = channels.map((channel, i) => ({ ...old, id: String(i), channel, amount: 0.1, visible: true }));
  assert.equal((await latest(income)).netAmount, null);
  const month = await latest([...income, { id: 'cost', type: 'cost', date: today, amount: 0, visible: true }]);
  assert.deepEqual(month.channels.map(c => c.name), channels);
  assert.deepEqual([month.cashflowAmount, month.costAmount, month.netAmount], [0.7, 0, 0.7]);
  const health = await latest([{ type: 'health', id: 'h', date: today, hours: 8, visible: true }]);
  assert.deepEqual(health.healthDaily, []);
  assert.equal(health.sla[0].actual, 1);
});

test('拒绝错误口径、重复任务、复盘与起点', async () => {
  for (const bad of [{ minutes: -1 }, { minutes: 0.1 }, { waitMinutes: '40' }, { visible: 1 },
    { tools: [{ name: '工具' }] }, { pitfall: { problem: '坑', resolved: 'false' } }, { stage: ' ' }]) {
    assert.throws(() => validate({ ...edit, ...bad }));
  }
  for (const amount of [-1, '1', null, 1.001, 0.00000001]) {
    assert.throws(() => validate({ id: 'x', date: today, type: 'cost', amount }));
  }
  assert.throws(() => upsert(rows, { ...edit, minutes: 1440 }), /同日/);
  assert.throws(() => upsert(rows, { ...rows.find(r => r.type === 'review'), id: 'other' }), /已有复盘/);
  await assert.rejects(latest([edit, edit]), /编号/);
  for (const challengeStart of ['2026-11', '2027-13', '2027-1', 1]) {
    await assert.rejects(progress([], { today, challengeStart }), /起点/);
  }
});

test('扫描构建目录每个文件，排除未授权逐笔数据、内部字段、备注及嵌套私密内容', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'sample-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await assert.rejects(buildSite({ note: 'PRIVATE_DATA' }, dir), /数组/);
  const data = await sampleData(dir);
  const result = await buildSite(rows, dir, { today, sample: true, challengeStart: '2027-01',
    previous: data, skipUnchanged: true });
  assert.equal(result, null);
  for (const file of await readdir(dir, { recursive: true, withFileTypes: true })) {
    if (file.isFile()) assert.doesNotMatch(await readFile(join(file.parentPath, file.name), 'utf8'),
      /PRIVATE_|8765\.43|6789\.12/);
  }
  assert.doesNotMatch(JSON.stringify(data), /88\.8|29\.9|18\.1|"(note|internal|visible|platform|waitSeconds)":/);
  assert.equal(data.months.at(-1).weight.latest, null);
});

test('规则和 AI JSON 两条入口，拒绝越权、模糊输入及重复，确认后仅私有入账', async () => {
  const input = '2026-12-20 剪辑 校对字幕，主动投入90分钟，等待40分钟';
  const draft = prepareDraft([], input);
  assert.equal(draft.waitMinutes, 40);
  assert.throws(() => confirmDraft([], draft, 'true'), /人工确认/);
  assert.throws(() => confirmDraft([], { ...draft, visible: true }, true), /私有/);
  const saved = confirmDraft([], draft, true);
  assert.throws(() => prepareDraft(saved, input), /重复/);
  assert.throws(() => confirmDraft(saved, draft, true), /重复/);
  assert.equal((await latest(saved)).minutes, null);
  const { type, stage, summary, minutes } = edit;
  const json = JSON.stringify({ type, stage, summary, minutes, date: '2026-12-20',
    tools: [{ name: '剪映', use: '校字幕' }], pitfall: { problem: '错位', resolved: false } });
  assert.equal(prepareDraft([], json).tools[0].use, '校字幕');
  for (const bad of ['今天挣了点钱', '2026-12-20 商单到账1.009元', '2026-12-20 副业支出-2元',
    { ...JSON.parse(json), visible: true }, { ...JSON.parse(json), id: 'x' }, { ...JSON.parse(json), minutes: 0.2 }]) {
    assert.throws(() => prepareDraft([], bad));
  }
  const cost = prepareDraft([], '2026-12-20 副业支出1.20元');
  assert.throws(() => prepareDraft([cost], '{"date":"2026-12-20","type":"cost","amount":1.2}'), /重复/);
  assert.equal(prepareDraft([], '2026-12-20 AI服务到账0元').amount, 0);
});

test('AI 结构化样例闭环，确认入账后仍须授权，撤回授权后不残留', async () => {
  const input = await readFile(new URL('./fixtures/ai-task.json', import.meta.url), 'utf8');
  const draft = prepareDraft([], input);
  const saved = confirmDraft([], draft, true);
  assert.equal(saved.length, 1);
  assert.throws(() => prepareDraft(saved, input), /重复/);
  const published = upsert(saved, { ...draft, visible: true, note: 'PRIVATE_AI' });
  const data = await progress(published, { today });
  assert.equal(data.months[0].minutes, 90);
  assert.equal(data.months[0].workDays[0].tasks[0].tools.length, 2);
  assert.doesNotMatch(JSON.stringify(data), /PRIVATE_AI/);
  const revoked = await progress(upsert(published, draft), { today });
  assert.deepEqual(revoked.months[0].workDays, []);
  assert.equal(revoked.months[0].minutes, null);
});

test('移到另一个月重新归组，未知工时不补零，等待不计入，未来任务不发布', async () => {
  const task = { ...edit, date: '2026-12-29', minutes: null };
  const data = await progress(upsert(rows, task), { today });
  assert.deepEqual(data.months.map(m => m.minutes), [0, 30]);
  assert.equal(data.months[0].workDays[0].minutes, null);
  assert.equal(data.months[0].workDays[0].tasks[0].waitMinutes, 40);
  assert.equal((await latest([{ ...edit, date: '2027-01-03' }])).workDays.length, 0);
});

test('多日公开任务按日期升序输出，供前端最近每日耗时轮播倒序展示', async () => {
  const days = ['2026-12-28', '2026-12-25', '2026-12-27', '2026-12-26', '2026-12-29'].map((date, idx) => ({
    ...edit, id: `day-${idx}`, date, minutes: 30 + idx * 10
  }));
  const data = await progress(days, { today: '2026-12-30' });
  assert.deepEqual(
    data.months[0].workDays.map(d => d.date),
    ['2026-12-25', '2026-12-26', '2026-12-27', '2026-12-28', '2026-12-29']
  );
});
