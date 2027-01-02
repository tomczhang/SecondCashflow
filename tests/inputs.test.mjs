import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { prepareDraft } from '../admin/draft.js';
import { buildSite } from '../scripts/sync.mjs';

async function temporary(t) {
  const dir = await mkdtemp(join(tmpdir(), 'cashflow-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

// Run the actual command in an isolated copy so the developer's local sandbox is never read or changed.
async function cli(t) {
  const cwd = await temporary(t);
  for (const folder of ['admin', 'scripts']) await mkdir(join(cwd, folder));
  for (const file of ['admin/model.js', 'admin/draft.js', 'scripts/draft.mjs']) {
    await copyFile(new URL('../' + file, import.meta.url), join(cwd, file));
  }
  return {
    run: (...args) => spawnSync(process.execPath, ['scripts/draft.mjs', ...args], { cwd, encoding: 'utf8' }),
    ledger: join(cwd, 'tmp/draft-sandbox/records.json'),
    cwd
  };
}

test('P1-2 多段时间、等待重复、顺序或单位含糊时拒绝解析，CLI 确认也不入账', async t => {
  const prefix = '2026-12-20 剪辑 剪片';
  const ambiguous = [
    '，主动投入10分钟，等待40分钟，主动投入20分钟',
    '，主动投入10分钟，主动投入20分钟',
    '，主动投入10分钟，等待40分钟，等待10分钟',
    '，等待40分钟，主动投入20分钟',
    ' 主动投入10分钟，主动投入20分钟',
    '，主动投入1小时',
    '，主动投入10分钟，等待20'
  ];
  for (const tail of ambiguous) assert.throws(() => prepareDraft([], prefix + tail), /拆分任务.*JSON/);
  const { run, ledger } = await cli(t);
  const result = run(prefix + ambiguous[0], '--confirm');
  assert.equal(result.status, 1);
  assert.match(result.stderr, /拆分任务.*JSON/);
  await assert.rejects(readFile(ledger), { code: 'ENOENT' });
  const ok = prepareDraft([], prefix + '，主动投入0分钟，等待40分钟');
  assert.deepEqual([ok.minutes, ok.waitMinutes], [0, 40]);
});

test('P2-1 非空目录整树替换，旧文件、隐藏目录和符号链接不进入新站点', async t => {
  const root = await temporary(t);
  const target = join(root, 'site');
  const options = { today: '2026-12-31' };
  await mkdir(join(target, 'data/.old'), { recursive: true });
  await writeFile(join(target, 'data/.old/rows.json'), 'PRIVATE_ROWS');
  await writeFile(join(target, 'old.html'), 'PRIVATE_PAGE');
  const marker = join(root, 'untouched');
  await writeFile(marker, 'PRIVATE_FILE');
  await symlink(marker, join(target, 'index.html'));
  const previous = await buildSite([], target, options);
  const expected = ['admin', 'admin/admin.css', 'admin/admin.js', 'admin/draft.js', 'admin/github.js',
    'admin/index.html', 'admin/model.js', 'app.js', 'data', 'data/progress.json', 'icons.svg', 'index.html', 'styles.css'];
  assert.deepEqual((await readdir(target, { recursive: true })).sort(), expected);
  assert.equal(await readFile(marker, 'utf8'), 'PRIVATE_FILE');
  assert.doesNotMatch(await readFile(join(target, 'index.html'), 'utf8'), /PRIVATE/);
  await writeFile(join(target, 'admin/.leftover'), 'PRIVATE_NOTE');
  assert.equal(await buildSite([], target, { ...options, previous, skipUnchanged: true }), null);
  assert.deepEqual((await readdir(target, { recursive: true })).sort(), expected);
  await assert.rejects(buildSite([{}], target, options));
  assert.deepEqual(JSON.parse(await readFile(join(target, 'data/progress.json'))), previous);
  assert.deepEqual((await readdir(root)).sort(), ['site', 'untouched']);
  await symlink(target, join(root, 'link'));
  await assert.rejects(buildSite([], join(root, 'link'), options), /真实目录/);
});

test('P2-2 CLI 拒绝未知、冲突、重复与多余参数，已有账本内容不变', async t => {
  const { run, ledger, cwd } = await cli(t);
  const input = '2026-12-20 商单到账20元';
  for (const args of [['--confirm', '--dry-run'], ['--confirm', '--confirm'], ['--dry-run'],
    ['--confirm', 'extra'], [''], ['--confirm', '']]) {
    const result = run(input, ...args);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /参数无效/);
  }
  await assert.rejects(readdir(join(cwd, 'tmp')), { code: 'ENOENT' });
  assert.equal(run(input).status, 0);
  await assert.rejects(readFile(ledger), { code: 'ENOENT' });
  assert.equal(run(input, '--confirm').status, 0);
  const saved = await readFile(ledger, 'utf8');
  assert.equal(JSON.parse(saved).length, 1);
  assert.equal(run('2026-12-20 商单到账30元', '--confirm', '--dry-run').status, 1);
  assert.equal(await readFile(ledger, 'utf8'), saved);
});

test('摘要残留中英文时长时拒绝解析，三个复测句式即使确认也不写账', async t => {
  const { run, ledger } = await cli(t);
  const prefix = '2026-12-20 剪辑 ';
  for (const text of [
    '剪片先做30分又做20分，主动投入20分钟',
    '剪片已等了10分，主动投入20分钟，等待5分钟',
    '录音主动 30min + 剪片，主动投入20分钟'
  ]) {
    assert.throws(() => prepareDraft([], prefix + text), /拆分任务.*JSON/);
    const result = run(prefix + text, '--confirm');
    assert.equal(result.status, 1);
    assert.match(result.stderr, /拆分任务.*JSON/);
  }
  await assert.rejects(readFile(ledger), { code: 'ENOENT' });
  for (const span of ['1h', '2 HR', '0.5 hrs', '３５ｍｉｎ', '15 MINS', '30 分', '十分钟', '一小时', '1:30']) {
    assert.throws(() => prepareDraft([], prefix + '录音' + span + '再剪片，主动投入20分钟'), /拆分任务.*JSON/);
  }
  assert.equal(prepareDraft([], prefix + '剪第3期4K样片，主动投入20分钟').minutes, 20);
});

test('剪辑摘要中的画幅、分镜和刷新率不计作时长', () => {
  for (const summary of [
    '导出9:16竖屏视频', '校对第3分镜', '调整60Hz画面',
    '导出16：9横屏视频', '校对第2分数', '检查第3分组', '校对第2分段', '调整4分屏', '选择第2分辨率'
  ]) {
    const draft = prepareDraft([], '2026-12-20 剪辑 ' + summary + '，主动投入20分钟');
    assert.deepEqual([draft.summary, draft.minutes, draft.waitMinutes], [summary, 20, null]);
  }
});

test('口语时长、角分符号和画幅旁的残余时长仍拒绝入账', async t => {
  const { run, ledger } = await cli(t);
  for (const text of [
    '录音主动半个钟头 + 剪片，主动投入20分钟',
    '剪片已等了半个钟头，主动投入20分钟，等待5分钟',
    '录音主动30′ + 剪片，主动投入20分钟',
    "录音主动30' + 剪片，主动投入20分钟",
    '剪片一个钟头，主动投入20分钟',
    '录音半小时，主动投入20分钟',
    '录音半h，主动投入20分钟',
    '导出9:16竖屏视频等了一刻钟，主动投入20分钟',
    '录音9:16再剪片，主动投入20分钟',
    '调整60Hz画面用了2hrs，主动投入20分钟'
  ]) {
    const input = '2026-12-20 剪辑 ' + text;
    assert.throws(() => prepareDraft([], input), /拆分任务.*JSON/);
    const result = run(input, '--confirm');
    assert.equal(result.status, 1);
    assert.match(result.stderr, /拆分任务.*JSON/);
  }
  await assert.rejects(readFile(ledger), { code: 'ENOENT' });
});

test('区分剪辑分屏与后接屏幕等名词的等待时长', async t => {
  const input = '2026-12-20 剪辑 导出等了10分屏幕才有反应，主动投入20分钟，等待5分钟';
  for (const noun of ['屏幕', '镜头', '数据', '组件', '段落']) {
    assert.throws(() => prepareDraft([], input.replace('屏幕', noun)), /拆分任务.*JSON/);
  }
  assert.throws(() => prepareDraft([], '2026-12-20 剪辑 导出10分屏幕才亮，主动投入20分钟'), /拆分任务.*JSON/);
  const { run, ledger } = await cli(t);
  const result = run(input, '--confirm');
  assert.equal(result.status, 1);
  assert.match(result.stderr, /拆分任务.*JSON/);
  await assert.rejects(readFile(ledger), { code: 'ENOENT' });

  for (const summary of ['2分屏', '调整2分屏布局', '校对第3分镜头']) {
    const draft = prepareDraft([], '2026-12-20 剪辑 ' + summary + '，主动投入20分钟，等待5分钟');
    assert.deepEqual([draft.summary, draft.minutes, draft.waitMinutes], [summary, 20, 5]);
  }
});
