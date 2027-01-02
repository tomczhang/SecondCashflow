import { appendFile, copyFile, lstat, mkdir, readFile, writeFile } from 'node:fs/promises';
import { progress } from './progress.mjs';

const previousURL = 'https://tomczhang.github.io/SecondCashflow/data/progress.json';

// Only a freshly projected ledger may reach the serializer. Do not accept arbitrary JSON.
export async function buildSite(rows, dir, options = {}) {
  if (!Array.isArray(rows)) throw new Error('构建仅接受账本记录数组');
  const data = await progress(rows, options);
  if (options.skipUnchanged && JSON.stringify(data) === JSON.stringify(options.previous)) return null;
  await mkdir(dir + '/data', { recursive: true });
  await mkdir(dir + '/admin', { recursive: true });
  for (const file of ['index.html', 'styles.css', 'app.js', 'icons.svg', 'admin/index.html',
    'admin/admin.css', 'admin/admin.js', 'admin/model.js', 'admin/draft.js', 'admin/github.js']) {
    await copyFile(file, dir + '/' + file);
  }
  await writeFile(dir + '/data/progress.json', JSON.stringify(data, null, 2) + '\n');
  return data;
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
