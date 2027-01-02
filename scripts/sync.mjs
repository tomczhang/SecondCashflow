import { appendFile, copyFile, lstat, mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { progress } from './progress.mjs';
import template from '../data/progress.json' with { type: 'json' };

const assets = ['index.html', 'styles.css', 'app.js', 'icons.svg', 'admin/index.html',
  'admin/admin.css', 'admin/admin.js', 'admin/model.js', 'admin/draft.js', 'admin/github.js'];
const payload = 'data/progress.json';

const nonEmpty = value => (typeof value === 'string' && value.trim() ? value.trim() : null);

export function parseSyncArgs(argv = process.argv.slice(2), env = process.env) {
  let ledgerPath = null;
  let previousPath = null;
  let outDir = null;
  let skipFlag = false;
  const seen = new Set();

  for (let i = 0; i < argv.length; i++) {
    const raw = argv[i];
    if (typeof raw !== 'string' || !raw.startsWith('--')) {
      throw new Error('参数无效：' + raw);
    }
    const eqIndex = raw.indexOf('=');
    const flag = eqIndex === -1 ? raw : raw.slice(0, eqIndex);
    if (seen.has(flag)) throw new Error('参数重复：' + flag);
    seen.add(flag);

    if (flag === '--skip-unchanged') {
      if (eqIndex !== -1) throw new Error('参数无效：' + raw);
      skipFlag = true;
      continue;
    }

    if (flag !== '--ledger' && flag !== '--previous' && flag !== '--out') {
      throw new Error('参数无效：' + flag);
    }

    let value;
    if (eqIndex !== -1) {
      value = raw.slice(eqIndex + 1);
    } else {
      if (i + 1 >= argv.length || argv[i + 1].startsWith('--')) {
        throw new Error('参数缺少取值：' + flag);
      }
      value = argv[++i];
    }
    const trimmed = nonEmpty(value);
    if (!trimmed) throw new Error('参数缺少取值：' + flag);

    if (flag === '--ledger') ledgerPath = trimmed;
    else if (flag === '--previous') previousPath = trimmed;
    else if (flag === '--out') outDir = trimmed;
  }

  return {
    ledgerPath: ledgerPath ?? nonEmpty(env.LEDGER_PATH) ?? '.ledger/records.json',
    previousPath: previousPath ?? nonEmpty(env.PREVIOUS_PATH) ?? null,
    outDir: outDir ?? nonEmpty(env.OUT_DIR) ?? '_site',
    skipUnchanged: skipFlag || env.GITHUB_EVENT_NAME === 'schedule',
    githubOutput: nonEmpty(env.GITHUB_OUTPUT)
  };
}

function validatePreviousSnapshot(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('历史快照结构无效');
  }
  if (!Array.isArray(data.months)) {
    throw new Error('历史快照结构无效：months 必须为数组');
  }
  for (const month of data.months) {
    if (!month || typeof month !== 'object' || Array.isArray(month) ||
      typeof month.month !== 'string' || !/^\d{4}-\d{2}$/.test(month.month) ||
      !month.impact || typeof month.impact !== 'object' || Array.isArray(month.impact)) {
      throw new Error('历史快照结构无效');
    }
    const stars = month.impact.totalStars;
    if (stars !== null && (!Number.isSafeInteger(stars) || stars < 0)) {
      throw new Error('历史快照结构无效：totalStars 非法');
    }
  }
  if (data.openSourceAssets !== undefined) {
    if (!Array.isArray(data.openSourceAssets)) {
      throw new Error('历史快照结构无效：openSourceAssets 必须为数组');
    }
    for (const asset of data.openSourceAssets) {
      if (!asset || typeof asset !== 'object' || Array.isArray(asset)) {
        throw new Error('历史快照结构无效');
      }
      if (asset.stars !== undefined && asset.stars !== null &&
        (!Number.isSafeInteger(asset.stars) || asset.stars < 0)) {
        throw new Error('历史快照结构无效：openSourceAssets.stars 非法');
      }
    }
  }
  return data;
}

export async function loadPrevious(previousPath) {
  const path = nonEmpty(previousPath);
  if (!path) return template;

  let stat;
  try {
    stat = await lstat(path);
  } catch (error) {
    if (error.code === 'ENOENT') return template;
    throw error;
  }
  if (!stat.isFile()) throw new Error('历史快照文件无效');

  let parsed;
  try {
    parsed = JSON.parse(await readFile(path, 'utf8'));
  } catch {
    throw new Error('历史快照 JSON 格式错误');
  }
  return validatePreviousSnapshot(parsed);
}

async function verifySite(dir) {
  const expected = new Set([...assets, payload]);
  const folders = new Set(['admin', 'data']);
  for (const entry of await readdir(dir, { recursive: true, withFileTypes: true })) {
    const path = relative(dir, join(entry.parentPath, entry.name)).split(sep).join('/');
    if (entry.isDirectory() && folders.delete(path)) continue;
    if (!entry.isFile() || !expected.delete(path)) throw new Error('构建目录包含未授权文件');
  }
  if (expected.size || folders.size) throw new Error('构建文件不完整');
}

// The destination is a dedicated output tree. Never copy into an existing tree or follow its links.
export async function buildSite(rows, dir, options = {}) {
  if (!Array.isArray(rows)) throw new Error('构建仅接受账本记录数组');
  const data = await progress(rows, options);
  const unchanged = options.skipUnchanged && JSON.stringify(data) === JSON.stringify(options.previous);
  const target = resolve(dir);
  const existing = await lstat(target).catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return null;
  });
  if (existing && !existing.isDirectory()) throw new Error('构建目标必须为真实目录');
  if (existing) {
    const destination = await realpath(target);
    const source = resolve(import.meta.dirname, '..');
    const protectedRoots = [process.cwd(), source, ...['admin', 'data', 'scripts', 'tests', '.git', '.ledger']
      .map(name => join(source, name))];
    if (dirname(destination) === destination || protectedRoots.some(path =>
      path === destination || path.startsWith(destination + sep))) {
      throw new Error('请指定独立的构建目录');
    }
  }
  if (unchanged && !existing) return null;

  await mkdir(dirname(target), { recursive: true });
  const workspace = await mkdtemp(join(dirname(target), '.' + basename(target) + '-build-'));
  const stage = join(workspace, 'site');
  const backup = join(workspace, 'previous');
  let needsRestore = false;
  try {
    await mkdir(join(stage, 'data'), { recursive: true });
    await mkdir(join(stage, 'admin'));
    for (const file of assets) await copyFile(new URL('../' + file, import.meta.url), join(stage, file));
    await writeFile(join(stage, payload), JSON.stringify(data, null, 2) + '\n');
    await verifySite(stage);

    // Rename on the same filesystem. Restore the last tree if installing the new one fails.
    if (existing) {
      await rename(target, backup);
      needsRestore = true;
    }
    await rename(stage, target);
    needsRestore = false;
  } finally {
    if (needsRestore) await rename(backup, target);
    await rm(workspace, { recursive: true, force: true });
  }
  return unchanged ? null : data;
}

export async function runSync({
  argv = process.argv.slice(2),
  env = process.env,
  progressOptions = {}
} = {}) {
  const { ledgerPath, previousPath, outDir, skipUnchanged, githubOutput } = parseSyncArgs(argv, env);
  const file = await lstat(ledgerPath);
  if (!file.isFile() || file.size > 1000000) throw new Error('账本文件无效');
  let rows;
  try {
    rows = JSON.parse(await readFile(ledgerPath, 'utf8'));
  } catch {
    // Do not include any part of the private JSON in logs.
    throw new Error('账本格式错误');
  }
  // Preserve closed months' last published Star counts, never infer them from today's numbers.
  const previous = await loadPrevious(previousPath);
  const data = await buildSite(rows, outDir, {
    ...progressOptions,
    previous,
    skipUnchanged
  });
  const updated = Boolean(data);
  if (githubOutput) {
    await appendFile(githubOutput, 'publish=' + updated + '\n');
  }
  return { outDir: resolve(outDir), updated, data };
}

if (import.meta.main) {
  const result = await runSync();
  console.log(`构建完成：${result.outDir}（${result.updated ? '已更新' : '无变化，已跳过'}）`);
}
