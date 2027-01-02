import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { progress, starCount } from '../scripts/progress.mjs';
import { loadPrevious, parseSyncArgs, runSync } from '../scripts/sync.mjs';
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
    previousPath: null,
    outDir: '_site',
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
    previousPath: null,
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

  // 非法结构
  const invalidPayloads = [
    '[]',
    'null',
    '{}',
    '{"months":"bad"}',
    '{"months":[{"month":"2026-12","impact":{"totalStars":-1}}]}',
    '{"months":[{"month":"2026-12","impact":{"totalStars":1.5}}]}',
    '{"months":[{"month":"2026-12","impact":{"totalStars":"5"}}]}',
    '{"months":[{"month":"invalid","impact":{"totalStars":1}}]}',
    '{"months":[],"openSourceAssets":"bad"}',
    '{"months":[],"openSourceAssets":[{"stars":-2}]}'
  ];
  for (let i = 0; i < invalidPayloads.length; i++) {
    const file = join(root, `invalid-${i}.json`);
    await writeFile(file, invalidPayloads[i]);
    await assert.rejects(loadPrevious(file), /历史快照结构无效/);
  }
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
