import rows from '../tests/fixtures/sample.json' with { type: 'json' };
import { progress } from './progress.mjs';
import { buildSite } from './sync.mjs';

export async function sampleData(dir) {
  const options = {
    sample: true,
    today: '2027-01-02', challengeStart: '2027-01',
    stars: async () => { throw new Error('离线样例禁止查询 Star'); }
  };
  return dir ? buildSite(rows, dir, options) : progress(rows, options);
}

if (import.meta.main) {
  await sampleData('tmp/sample-site');
  console.log('脱敏测试样例已生成到 tmp/sample-site');
}
