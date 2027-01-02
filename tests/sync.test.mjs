import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawnSync } from 'node:child_process';
import { link, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { progress, starCount } from '../scripts/progress.mjs';
import { assertSafeLedgerPaths, formatSyncStatus, loadPrevious, maxPreviousBytes, parseSyncArgs, runSync } from '../scripts/sync.mjs';
import template from '../data/progress.json' with { type: 'json' };

async function temporary(t) {
  const dir = await mkdtemp(join(tmpdir(), 'cashflow-sync-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

const toolA = {
  id: 'tool-a',
  type: 'tools',
  date: '2026-12-12',
  name: '工具A',
  repository: 'https://github.com/Owner/RepoA.git',
  visible: true
};

const toolB = {
  id: 'tool-b',
  type: 'tools',
  date: '2027-01-02',
  name: '工具B',
  repository: 'https://github.com/owner/repo-b/',
  visible: true
};

test('parseSyncArgs：支持 CLI 参数、环境变量回退、优先级及非法参数拦截', () => {
  assert.deepEqual(parseSyncArgs([], {}), {
    ledgerPath: '.ledger/records.json',
    previousPath: join('_site', 'data/progress.json'),
    outDir: '_site',
    skipUnchanged: false,
    githubOutput: null
  });

  // 省略 --previous 与 PREVIOUS_PATH 时默认指向 <out>/data/progress.json
  assert.deepEqual(parseSyncArgs(['--out', '/var/www/site'], {}), {
    ledgerPath: '.ledger/records.json',
    previousPath: join('/var/www/site', 'data/progress.json'),
    outDir: '/var/www/site',
    skipUnchanged: false,
    githubOutput: null
  });

  assert.deepEqual(parseSyncArgs([], {
    LEDGER_PATH: ' /srv/ledger.json ',
    PREVIOUS_PATH: '/srv/site/data/progress.json',
    OUT_DIR: '/srv/site',
    GITHUB_EVENT_NAME: 'schedule',
    GITHUB_OUTPUT: '/tmp/gh-out'
  }), {
    ledgerPath: '/srv/ledger.json',
    previousPath: '/srv/site/data/progress.json',
    outDir: '/srv/site',
    skipUnchanged: true,
    githubOutput: '/tmp/gh-out'
  });

  // 空白环境变量回退到默认值
  assert.deepEqual(parseSyncArgs([], {
    LEDGER_PATH: '   ',
    PREVIOUS_PATH: '',
    OUT_DIR: '  ',
    GITHUB_OUTPUT: '   '
  }), {
    ledgerPath: '.ledger/records.json',
    previousPath: join('_site', 'data/progress.json'),
    outDir: '_site',
    skipUnchanged: false,
    githubOutput: null
  });

  // CLI 参数优先于环境变量，同时支持 --flag value 与 --flag=value
  assert.deepEqual(parseSyncArgs([
    '--ledger', '/cli/ledger.json',
    '--previous=/cli/prev.json',
    '--out', '/cli/site',
    '--skip-unchanged'
  ], {
    LEDGER_PATH: '/env/ledger.json',
    PREVIOUS_PATH: '/env/prev.json',
    OUT_DIR: '/env/site'
  }), {
    ledgerPath: '/cli/ledger.json',
    previousPath: '/cli/prev.json',
    outDir: '/cli/site',
    skipUnchanged: true,
    githubOutput: null
  });

  for (const bad of [
    ['--unknown'],
    ['positional'],
    ['--ledger'],
    ['--ledger', '--out', 'site'],
    ['--previous='],
    ['--out', '   '],
    ['--skip-unchanged=true'],
    ['--out', 'a', '--out', 'b']
  ]) {
    assert.throws(() => parseSyncArgs(bad, {}), /参数/);
  }
});

test('loadPrevious：未传或 ENOENT 回退内置模板，有效文件正常读取，损坏/非法结构明确抛错', async t => {
  const root = await temporary(t);

  assert.deepEqual(await loadPrevious(null), template);
  assert.deepEqual(await loadPrevious(''), template);
  assert.deepEqual(await loadPrevious(join(root, 'missing.json')), template);

  const valid = {
    months: [{ month: '2026-12', impact: { totalStars: 12 } }],
    openSourceAssets: [{ repository: 'https://github.com/owner/repo-a', stars: 12 }]
  };
  const validPath = join(root, 'valid.json');
  await writeFile(validPath, JSON.stringify(valid));
  assert.deepEqual(await loadPrevious(validPath), valid);

  // 目录与符号链接拒绝
  const subDir = join(root, 'dir');
  await mkdir(subDir);
  await assert.rejects(loadPrevious(subDir), /无效/);
  const linkPath = join(root, 'link.json');
  await symlink(validPath, linkPath);
  await assert.rejects(loadPrevious(linkPath), /无效/);

  // JSON 语法损坏
  const brokenPath = join(root, 'broken.json');
  await writeFile(brokenPath, '{broken');
  await assert.rejects(loadPrevious(brokenPath), /JSON/);

  // 非法结构（含 P2-2 收紧规则：月份 01-12、月份去重、repository 校验、同仓 stars 一致性）
  const invalidPayloads = [
    '[]',
    'null',
    '{}',
    '{"months":"bad"}',
    '{"months":[{"month":"2026-12","impact":{"totalStars":-1}}]}',
    '{"months":[{"month":"2026-12","impact":{"totalStars":1.5}}]}',
    '{"months":[{"month":"2026-12","impact":{"totalStars":"5"}}]}',
    '{"months":[{"month":"invalid","impact":{"totalStars":1}}]}',
    '{"months":[{"month":"2026-00","impact":{"totalStars":1}}]}',
    '{"months":[{"month":"2026-13","impact":{"totalStars":1}}]}',
    '{"months":[{"month":"2026-12","impact":{"totalStars":1}},{"month":"2026-12","impact":{"totalStars":2}}]}',
    '{"months":[],"openSourceAssets":"bad"}',
    '{"months":[],"openSourceAssets":[{}]}',
    '{"months":[],"openSourceAssets":[{"name":"无仓库"}]}',
    '{"months":[],"openSourceAssets":[{"repository":"https://github.com/owner/repo-a","stars":-2}]}',
    '{"months":[],"openSourceAssets":[{"stars":5}]}',
    '{"months":[],"openSourceAssets":[{"repository":"https://example.com/not-github"}]}',
    '{"months":[],"openSourceAssets":[{"repository":"https://github.com/Owner/RepoA.git","stars":10},{"repository":"https://github.com/owner/repoa/","stars":12}]}'
  ];
  for (let i = 0; i < invalidPayloads.length; i++) {
    const file = join(root, `invalid-${i}.json`);
    await writeFile(file, invalidPayloads[i]);
    await assert.rejects(loadPrevious(file), /历史快照结构无效/);
  }

  // 同一仓库重复出现且 stars 一致、旧格式无 stars 字段均允许
  const dupSamePath = join(root, 'dup-same.json');
  const dupSame = {
    months: [{ month: '2026-12', impact: { totalStars: 10 } }],
    openSourceAssets: [
      { repository: 'https://github.com/Owner/RepoA.git', stars: 10 },
      { repository: 'https://github.com/owner/repoa/', stars: 10 }
    ]
  };
  await writeFile(dupSamePath, JSON.stringify(dupSame));
  assert.deepEqual(await loadPrevious(dupSamePath), dupSame);

  // P2-1：恰好 5 MiB 的合法快照可通过，超出 1 字节拒绝读取
  const exactPath = join(root, 'exact-5mib.json');
  const exactBase = '{"months":[{"month":"2026-12","impact":{"totalStars":7}}]}';
  const exactContent = exactBase + ' '.repeat(maxPreviousBytes - Buffer.byteLength(exactBase, 'utf8'));
  assert.equal(Buffer.byteLength(exactContent, 'utf8'), maxPreviousBytes);
  await writeFile(exactPath, exactContent);
  assert.deepEqual(await loadPrevious(exactPath), {
    months: [{ month: '2026-12', impact: { totalStars: 7 } }]
  });

  const hugePath = join(root, 'huge.json');
  await writeFile(hugePath, ' '.repeat(maxPreviousBytes + 1));
  await assert.rejects(loadPrevious(hugePath), /历史快照文件无效/);
});

test('runSync 与 CLI：支持本地 --ledger/--previous/--out/--skip-unchanged、无/有 GITHUB_OUTPUT 及私账防泄露', async t => {
  const root = await temporary(t);
  const ledgerPath = join(root, 'records.json');
  const outDir = join(root, 'site');
  const ghOutput = join(root, 'gh-output.txt');

  const records = [
    { id: 'inc1', type: 'income', date: '2027-01-02', amount: 120.5, channel: 'AI服务', visible: true, note: 'SECRET_NOTE_999' }
  ];
  await writeFile(ledgerPath, JSON.stringify(records));

  // 1) 无 GITHUB_OUTPUT、无 previous（自动回退内置模板）正常构建
  const first = await runSync({
    argv: ['--ledger', ledgerPath, '--out', outDir],
    env: {},
    progressOptions: { today: '2027-01-03' }
  });
  assert.equal(first.outDir, resolve(outDir));
  assert.equal(first.updated, true);
  assert.equal(first.data.months.at(-1).cashflowAmount, 120.5);
  const published = JSON.parse(await readFile(join(outDir, 'data/progress.json'), 'utf8'));
  assert.deepEqual(published, first.data);

  // 2) 传入本地 --previous 与 --skip-unchanged 且内容未变 -> 跳过更新，并写入 GITHUB_OUTPUT=publish=false
  const second = await runSync({
    argv: ['--ledger', ledgerPath, '--previous', join(outDir, 'data/progress.json'), '--out', outDir, '--skip-unchanged'],
    env: { GITHUB_OUTPUT: ghOutput },
    progressOptions: { today: '2027-01-03' }
  });
  assert.equal(second.updated, false);
  assert.equal(second.data, null);
  assert.equal(await readFile(ghOutput, 'utf8'), 'publish=false\n');

  // 3) 未开启 --skip-unchanged 时重建并写入 publish=true
  const third = await runSync({
    argv: ['--ledger', ledgerPath, '--previous', join(outDir, 'data/progress.json'), '--out', outDir],
    env: { GITHUB_OUTPUT: ghOutput },
    progressOptions: { today: '2027-01-03' }
  });
  assert.equal(third.updated, true);
  assert.equal(await readFile(ghOutput, 'utf8'), 'publish=false\npublish=true\n');

  // 4) 损坏的私账 JSON 报错不得泄露原文
  const badLedger = join(root, 'bad-ledger.json');
  await writeFile(badLedger, '{"secret":"TOP_SECRET_LEAK"');
  await assert.rejects(
    runSync({ argv: ['--ledger', badLedger, '--out', outDir], env: {} }),
    err => /账本格式错误/.test(err.message) && !err.message.includes('TOP_SECRET_LEAK')
  );

  // 5) 真实 CLI 子进程运行：无 GITHUB_OUTPUT 不报错，stdout 输出简洁状态且不含私有内容
  const cliOut = join(root, 'cli-site');
  const cliRes = spawnSync(process.execPath, [
    'scripts/sync.mjs',
    '--ledger', ledgerPath,
    '--previous', join(root, 'not-exist.json'),
    '--out', cliOut
  ], {
    cwd: resolve(import.meta.dirname, '..'),
    env: { PATH: process.env.PATH },
    encoding: 'utf8'
  });
  assert.equal(cliRes.status, 0, cliRes.stderr);
  assert.match(cliRes.stdout, /构建完成/);
  assert.match(cliRes.stdout, /已更新/);
  assert.doesNotMatch(cliRes.stdout, /SECRET_NOTE_999/);
  const cliData = JSON.parse(await readFile(join(cliOut, 'data/progress.json'), 'utf8'));
  assert.equal(cliData.months.find(m => m.month === '2027-01').cashflowAmount, 120.5);
});

test('starCount：有/无 GITHUB_TOKEN 时的请求头与超时控制', async t => {
  const prevToken = process.env.GITHUB_TOKEN;
  t.after(() => {
    if (prevToken === undefined) delete process.env.GITHUB_TOKEN;
    else process.env.GITHUB_TOKEN = prevToken;
  });

  const captured = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    captured.push({ url, options });
    return Response.json({ private: false, stargazers_count: 42 });
  });

  // 无 token
  delete process.env.GITHUB_TOKEN;
  assert.equal(await starCount('owner/repo'), 42);
  assert.equal(captured[0].url, 'https://api.github.com/repos/owner/repo');
  assert.equal(captured[0].options.headers['User-Agent'], 'SecondCashflow');
  assert.equal('Authorization' in captured[0].options.headers, false);
  assert.ok(captured[0].options.signal instanceof AbortSignal);

  // 仅空白 token 不带 Authorization
  process.env.GITHUB_TOKEN = '   ';
  assert.equal(await starCount('owner/repo'), 42);
  assert.equal('Authorization' in captured[1].options.headers, false);

  // 有 token 时去首尾空白并带 Bearer
  process.env.GITHUB_TOKEN = '  ghp_secret_123  ';
  assert.equal(await starCount('owner/repo'), 42);
  assert.equal(captured[2].options.headers['User-Agent'], 'SecondCashflow');
  assert.equal(captured[2].options.headers.Authorization, 'Bearer ghp_secret_123');
});

test('progress：GitHub API 失败时按单仓库历史 Star 平滑回退，部分失败与全部失败均保持准确', async () => {
  const today = '2027-01-03';
  // 先正常生成一次快照（记录每个仓库的 stars）
  const baseline = await progress([toolA, toolB], {
    today,
    stars: async path => (path === 'owner/repoa' ? 10 : 25)
  });
  assert.equal(baseline.months.at(-1).impact.totalStars, 35);
  assert.deepEqual(baseline.openSourceAssets.map(a => a.stars), [10, 25]);

  // 部分失败：RepoA 成功更新为 14，RepoB 遭遇 429 限流 -> 回退到历史 25，合计 39
  const partialFallback = await progress([toolA, toolB], {
    today,
    previous: baseline,
    stars: async path => {
      if (path === 'owner/repoa') return 14;
      throw new Error('429 rate limit');
    }
  });
  assert.equal(partialFallback.months.at(-1).impact.totalStars, 39);
  assert.deepEqual(partialFallback.openSourceAssets.map(a => a.stars), [14, 25]);

  // 全部失败（如网络超时） -> 全部回退到历史值
  const fullFallback = await progress([toolA, toolB], {
    today,
    previous: partialFallback,
    stars: async () => { throw new Error('ETIMEDOUT'); }
  });
  assert.equal(fullFallback.months.at(-1).impact.totalStars, 39);
  assert.deepEqual(fullFallback.openSourceAssets.map(a => a.stars), [14, 25]);
});

test('progress：兼容旧格式 previous（无单仓库 stars），仓库集合未变时平滑回退，新增仓库或无历史值时抛错', async () => {
  const today = '2027-01-03';

  // 旧格式：openSourceAssets 无 stars 字段，但上月有 totalStars 且仓库集合一致
  const legacyPrevious = {
    openSourceAssets: [{ name: '工具A', repository: toolA.repository }],
    months: [
      { month: '2026-12', impact: { posts: [], totalStars: 18, totalFollowers: null } },
      { month: '2027-01', impact: { posts: [], totalStars: null, totalFollowers: null } }
    ]
  };
  const recovered = await progress([toolA], {
    today,
    previous: legacyPrevious,
    stars: async () => { throw new Error('403 Forbidden'); }
  });
  assert.equal(recovered.months.at(-1).impact.totalStars, 18);
  assert.equal(recovered.openSourceAssets[0].stars, 18);

  // 真实 0 Star 的旧格式快照也能回退为 0
  const zeroLegacy = {
    openSourceAssets: [{ name: '工具A', repository: toolA.repository }],
    months: [{ month: '2027-01', impact: { posts: [], totalStars: 0, totalFollowers: null } }]
  };
  const recoveredZero = await progress([toolA], {
    today,
    previous: zeroLegacy,
    stars: async () => { throw new Error('503 Service Unavailable'); }
  });
  assert.equal(recoveredZero.months.at(-1).impact.totalStars, 0);

  // 新增了 toolB，仓库集合已变化且 toolB 无历史值 -> 不得静默回退，必须抛错
  await assert.rejects(
    progress([toolA, toolB], {
      today,
      previous: legacyPrevious,
      stars: async path => {
        if (path === 'owner/repoa') return 18;
        throw new Error('403 new repo failed');
      }
    }),
    /403 new repo failed/
  );

  // 无任何历史 Star（totalStars 为 null） -> 抛错
  const nullPrevious = {
    openSourceAssets: [{ name: '工具A', repository: toolA.repository }],
    months: [{ month: '2026-12', impact: { posts: [], totalStars: null, totalFollowers: null } }]
  };
  await assert.rejects(
    progress([toolA], {
      today,
      previous: nullPrevious,
      stars: async () => { throw new Error('network down'); }
    }),
    /network down/
  );
});

test('progress 默认 starCount 路径：fetch 返回 403/429 或超时异常时有历史值回退、无历史值抛错', async t => {
  const today = '2027-01-03';
  const previousWithStars = {
    openSourceAssets: [{ name: '工具A', repository: toolA.repository, stars: 33 }],
    months: [{ month: '2026-12', impact: { posts: [], totalStars: 30, totalFollowers: null } }]
  };

  let mode = '403';
  t.mock.method(globalThis, 'fetch', async () => {
    if (mode === '403') return new Response('rate limit', { status: 403 });
    if (mode === '429') return new Response('too many requests', { status: 429 });
    throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
  });

  for (const nextMode of ['403', '429', 'timeout']) {
    mode = nextMode;
    const ok = await progress([toolA], { today, previous: previousWithStars });
    assert.equal(ok.months.at(-1).impact.totalStars, 33);
    assert.equal(ok.openSourceAssets[0].stars, 33);

    await assert.rejects(progress([toolA], { today }));
  }
});

test('P1-1 回归：输出目录等于或包含私账文件（含符号链接路径）时拒绝构建并保全原始私账', async t => {
  const root = await temporary(t);
  const dataDir = join(root, 'cashflow');
  const nestedDir = join(dataDir, 'sub');
  await mkdir(nestedDir, { recursive: true });
  const ledgerContent = JSON.stringify([{ id: 'keep-me', type: 'income', date: '2027-01-02', amount: 10, channel: 'AI服务', visible: true }]);
  const directLedger = join(dataDir, 'records.json');
  const nestedLedger = join(nestedDir, 'records.json');
  await writeFile(directLedger, ledgerContent);
  await writeFile(nestedLedger, ledgerContent);

  // 1) --out 直接指向私账所在目录
  await assert.rejects(
    runSync({ argv: ['--ledger', directLedger, '--out', dataDir], env: {}, progressOptions: { today: '2027-01-03' } }),
    /输出目录不能等于或包含账本文件/
  );
  assert.equal(await readFile(directLedger, 'utf8'), ledgerContent);

  // 2) --out 指向私账的祖先目录
  await assert.rejects(
    runSync({ argv: ['--ledger', nestedLedger, '--out', dataDir], env: {}, progressOptions: { today: '2027-01-03' } }),
    /输出目录不能等于或包含账本文件/
  );
  assert.equal(await readFile(nestedLedger, 'utf8'), ledgerContent);

  // 3) --out 是指向私账父目录的符号链接
  const outAlias = join(root, 'out-link');
  await symlink(dataDir, outAlias);
  await assert.rejects(
    runSync({ argv: ['--ledger', directLedger, '--out', outAlias], env: {}, progressOptions: { today: '2027-01-03' } }),
    /输出目录不能等于或包含账本文件/
  );
  assert.equal(await readFile(directLedger, 'utf8'), ledgerContent);

  // 4) --ledger 通过符号链接父目录传入，且指向 --out 内部
  await assert.rejects(
    runSync({ argv: ['--ledger', join(outAlias, 'records.json'), '--out', dataDir], env: {}, progressOptions: { today: '2027-01-03' } }),
    /输出目录不能等于或包含账本文件/
  );
  assert.equal(await readFile(directLedger, 'utf8'), ledgerContent);
});

test('P1-2 回归：旧格式多仓库部分失败回退 totalStars 时不写入矛盾的部分单仓 stars', async () => {
  const today = '2027-01-03';
  const legacyMulti = {
    openSourceAssets: [
      { name: '工具A', repository: toolA.repository },
      { name: '工具B', repository: toolB.repository }
    ],
    months: [
      { month: '2026-12', impact: { posts: [], totalStars: 35, totalFollowers: null } }
    ]
  };

  // A 成功返回 40（大于历史总计 35），B 失败 -> 整体回退 totalStars=35，且不写入矛盾的单仓 stars=40
  const fallback = await progress([toolA, toolB], {
    today,
    previous: legacyMulti,
    stars: async path => {
      if (path === 'owner/repoa') return 40;
      throw new Error('429 rate limit');
    }
  });
  assert.equal(fallback.months.at(-1).impact.totalStars, 35);
  assert.deepEqual(fallback.openSourceAssets.map(a => 'stars' in a), [false, false]);

  // 下一轮以本轮输出作为 previous，全部失败仍干净回退 35，不被污染
  const nextRound = await progress([toolA, toolB], {
    today,
    previous: fallback,
    stars: async () => { throw new Error('503'); }
  });
  assert.equal(nextRound.months.at(-1).impact.totalStars, 35);
  assert.deepEqual(nextRound.openSourceAssets.map(a => 'stars' in a), [false, false]);
});

test('P1-3 与 P2-3 回归：省略 --previous 自动读取 <out>/data/progress.json 保留跨月历史并支持回退，日志文案准确', async t => {
  const root = await temporary(t);
  const ledgerPath = join(root, 'records.json');
  const outDir = join(root, 'site');
  await writeFile(ledgerPath, JSON.stringify([toolA]));

  // 第 1 次构建（2026-12）：输出目录尚不存在，自动回退模板
  const dec = await runSync({
    argv: ['--ledger', ledgerPath, '--out', outDir],
    env: {},
    progressOptions: { today: '2026-12-31', stars: async () => 15 }
  });
  assert.equal(dec.updated, true);
  assert.equal(dec.rebuilt, true);
  assert.match(formatSyncStatus(dec), /已更新/);

  // 第 2 次构建（2027-01）：省略 --previous，自动加载 <out>/data/progress.json 保留 2026-12 历史 Star=15
  const jan = await runSync({
    argv: ['--ledger', ledgerPath, '--out', outDir],
    env: {},
    progressOptions: { today: '2027-01-03', stars: async () => 22 }
  });
  assert.deepEqual(jan.data.months.map(m => [m.month, m.impact.totalStars]), [['2026-12', 15], ['2027-01', 22]]);

  // 第 3 次构建（2027-01）：省略 --previous 且 API 失败，自动从 <out>/data/progress.json 回退 22
  const apiDown = await runSync({
    argv: ['--ledger', ledgerPath, '--out', outDir, '--skip-unchanged'],
    env: {},
    progressOptions: { today: '2027-01-03', stars: async () => { throw new Error('403'); } }
  });
  assert.equal(apiDown.updated, false);
  assert.equal(apiDown.rebuilt, true);
  assert.match(formatSyncStatus(apiDown), /数据无变化，已校验并重建输出目录/);
  const saved = JSON.parse(await readFile(join(outDir, 'data/progress.json'), 'utf8'));
  assert.deepEqual(saved.months.map(m => [m.month, m.impact.totalStars]), [['2026-12', 15], ['2027-01', 22]]);

  // P2-3：输出目录不存在且 --skip-unchanged 命中未变化时，真正跳过并准确输出日志
  const freshOut = join(root, 'fresh-site');
  const skipped = await runSync({
    argv: ['--ledger', ledgerPath, '--previous', join(outDir, 'data/progress.json'), '--out', freshOut, '--skip-unchanged'],
    env: {},
    progressOptions: { today: '2027-01-03', stars: async () => 22 }
  });
  assert.equal(skipped.updated, false);
  assert.equal(skipped.rebuilt, false);
  assert.match(formatSyncStatus(skipped), /数据无变化，已跳过/);

  // <out>/data/progress.json 损坏时，省略 --previous 仍明确报错，不得静默丢历史
  await writeFile(join(outDir, 'data/progress.json'), '{corrupted');
  await assert.rejects(
    runSync({
      argv: ['--ledger', ledgerPath, '--out', outDir],
      env: {},
      progressOptions: { today: '2027-01-03', stars: async () => 22 }
    }),
    /历史快照 JSON 格式错误/
  );
});

test('P2-2 回归：progress() 直接调用也拦截非法月份、重复月份、缺失或非法仓库与冲突 stars', async () => {
  const today = '2027-01-03';
  const badSnapshots = [
    { months: [{ month: '2026-13', impact: { totalStars: 1 } }] },
    { months: [{ month: '2026-12', impact: { totalStars: 1 } }, { month: '2026-12', impact: { totalStars: 1 } }] },
    { months: [], openSourceAssets: [{}] },
    { months: [], openSourceAssets: [{ name: '无仓库' }] },
    { months: [], openSourceAssets: [{ repository: 'https://evil.com/a/b', stars: 1 }] },
    { months: [], openSourceAssets: [{ stars: 1 }] },
    {
      months: [],
      openSourceAssets: [
        { repository: toolA.repository, stars: 10 },
        { repository: 'https://github.com/owner/repoa/', stars: 11 }
      ]
    }
  ];
  for (const previous of badSnapshots) {
    await assert.rejects(progress([], { today, previous }), /历史 Star 快照格式错误/);
  }
});

test('第2轮 P1-1 回归：挂载别名（相同 dev+ino）、输出等于私账及不存在路径段保护', async t => {
  const root = await temporary(t);
  const dataDir = join(root, 'cashflow');
  await mkdir(dataDir, { recursive: true });
  const ledgerPath = join(dataDir, 'records.json');
  const ledgerContent = JSON.stringify([{ id: 'keep', type: 'income', date: '2027-01-02', amount: 1, channel: 'AI服务', visible: true }]);
  await writeFile(ledgerPath, ledgerContent);

  // 1) 模拟 Linux bind mount：/mnt/data/cashflow/records.json 与 /srv/data/cashflow 路径不同但共享 dev+ino
  const fakeStats = new Map([
    ['/mnt/data/cashflow/records.json', { dev: 42n, ino: 1003n }],
    ['/mnt/data/cashflow', { dev: 42n, ino: 1002n }],
    ['/mnt/data', { dev: 42n, ino: 1001n }],
    ['/mnt', { dev: 42n, ino: 1000n }],
    ['/', { dev: 42n, ino: 1n }],
    ['/srv/data/cashflow', { dev: 42n, ino: 1002n }]
  ]);
  const fakeStat = async p => {
    const hit = fakeStats.get(p);
    if (!hit) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
    return hit;
  };
  const fakeRealpath = async p => {
    if (!fakeStats.has(p)) throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' });
    return p;
  };

  await assert.rejects(
    assertSafeLedgerPaths('/mnt/data/cashflow/records.json', '/srv/data/cashflow', null, {
      statFn: fakeStat,
      realpathFn: fakeRealpath
    }),
    /输出目录不能等于或包含账本文件/
  );

  // 2) 输出路径等于私账文件（含硬链接别名）
  const hardlinkOut = join(root, 'ledger-hardlink');
  await link(ledgerPath, hardlinkOut);
  await assert.rejects(
    runSync({ argv: ['--ledger', ledgerPath, '--out', ledgerPath], env: {}, progressOptions: { today: '2027-01-03' } }),
    /输出目录不能等于或包含账本文件/
  );
  await assert.rejects(
    runSync({ argv: ['--ledger', ledgerPath, '--out', hardlinkOut], env: {}, progressOptions: { today: '2027-01-03' } }),
    /输出目录不能等于或包含账本文件/
  );
  assert.equal(await readFile(ledgerPath, 'utf8'), ledgerContent);

  // 3) 含不存在路径段的独立输出目录正常放行
  await assert.doesNotReject(
    assertSafeLedgerPaths('/mnt/data/cashflow/records.json', '/srv/new/nested/site', null, {
      statFn: fakeStat,
      realpathFn: fakeRealpath
    })
  );
});

test('第2轮 P2-3 回归：GITHUB_OUTPUT 指向私账文件（含符号链接和硬链接）时拒绝写入并保全私账', async t => {
  const root = await temporary(t);
  const ledgerPath = join(root, 'records.json');
  const outDir = join(root, 'site');
  const ledgerContent = JSON.stringify([{ id: 'keep', type: 'income', date: '2027-01-02', amount: 1, channel: 'AI服务', visible: true }]);
  await writeFile(ledgerPath, ledgerContent);

  const symOutput = join(root, 'gh-out-symlink');
  await symlink(ledgerPath, symOutput);
  const hardOutput = join(root, 'gh-out-hardlink');
  await link(ledgerPath, hardOutput);

  for (const badOutput of [ledgerPath, symOutput, hardOutput]) {
    await assert.rejects(
      runSync({
        argv: ['--ledger', ledgerPath, '--out', outDir],
        env: { GITHUB_OUTPUT: badOutput },
        progressOptions: { today: '2027-01-03' }
      }),
      /GITHUB_OUTPUT 不能指向账本文件/
    );
    assert.equal(await readFile(ledgerPath, 'utf8'), ledgerContent);
  }
});
