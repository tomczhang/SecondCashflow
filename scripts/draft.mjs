import { mkdir, open, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { confirmDraft, prepareDraft } from '../admin/draft.js';

const dir = new URL('../tmp/draft-sandbox/', import.meta.url);
const url = name => new URL(name, dir);
const [input, flag] = process.argv.slice(2);
if (!input || (flag && flag !== '--confirm')) throw new Error('用法 node scripts/draft.mjs "草稿" [--confirm]');
await mkdir(dir, { recursive: true });
const lock = await open(url('lock'), 'wx');
try {
  const rows = JSON.parse(await readFile(url('records.json'), 'utf8').catch(error => {
    if (error.code === 'ENOENT') return '[]';
    throw error;
  }));
  const draft = prepareDraft(rows, input);
  console.log('本地测试草稿', draft);
  if (flag === '--confirm') {
    const next = confirmDraft(rows, draft, true);
    await writeFile(url('next.json'), JSON.stringify(next, null, 2), { flag: 'wx' });
    await rename(url('next.json'), url('records.json'));
    console.log('已确认写入本地测试账本，共', next.length, '条');
  } else console.log('未写入。核对后用相同输入追加 --confirm');
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  await lock.close();
  await unlink(url('lock'));
}
