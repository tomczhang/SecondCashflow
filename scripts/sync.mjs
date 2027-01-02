import { appendFile, copyFile, lstat, mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { progress } from './progress.mjs';

const previousURL = 'https://tomczhang.github.io/SecondCashflow/data/progress.json';
const assets = ['index.html', 'styles.css', 'app.js', 'icons.svg', 'admin/index.html',
  'admin/admin.css', 'admin/admin.js', 'admin/model.js', 'admin/draft.js', 'admin/github.js'];
const payload = 'data/progress.json';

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

if (import.meta.main) {
  const source = '.ledger/records.json';
  const file = await lstat(source);
  if (!file.isFile() || file.size > 1000000) throw new Error('账本文件无效');
  let rows;
  try {
    rows = JSON.parse(await readFile(source, 'utf8'));
  } catch {
    // Do not include any part of the private JSON in the public Actions logs.
    throw new Error('账本格式错误');
  }
  // Preserve closed months' last published Star counts, never infer them from today's numbers.
  const response = await fetch(previousURL + '?run=' + process.env.GITHUB_RUN_ID, {
    redirect: 'error', signal: AbortSignal.timeout(20000)
  });
  if (!response.ok) throw new Error('无法读取上次发布的快照');
  const previous = await response.json();
  const publish = !!await buildSite(rows, '_site', {
    previous, skipUnchanged: process.env.GITHUB_EVENT_NAME === 'schedule'
  });
  await appendFile(process.env.GITHUB_OUTPUT, 'publish=' + publish + '\n');
}
