import { validate } from './model.js';

const owner = 'tomczhang';
const base = '/repos/' + owner + '/SecondCashflow-data';
const file = base + '/contents/records.json';

function encode(rows) {
  const bytes = new TextEncoder().encode(JSON.stringify(rows, null, 2) + '\n');
  if (bytes.length > 1000000) throw new Error('账本接近 GitHub 单文件读取上限，需按年份拆分后再保存');
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

export async function login(token) {
  if (!token.startsWith('github_pat_')) throw new Error('请使用仅限私有账本的 GitHub 细粒度令牌');
  async function request(path, body) {
    let response;
    try {
      response = await fetch('https://api.github.com' + path, {
        headers: { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json', 'Content-Type': 'application/json' },
        method: body ? 'PUT' : 'GET', body: body && JSON.stringify(body),
        credentials: 'omit', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(20000)
      });
    } catch {
      throw new Error(body ? '未能确认保存结果，请重新登录核对记录，避免重复提交' : '无法访问 GitHub API，请检查网络');
    }
    if (response.status === 409 || response.status === 422) throw new Error('账本已有更新，请重新登录获取最新记录后再编辑');
    if (response.status === 401) throw new Error('令牌无效或已过期，请重新登录');
    if (!response.ok) throw new Error('访问失败，请检查私有仓库及 Contents 读写权限（' + response.status + '）');
    return response.json();
  }

  const user = await request('/user');
  if (user.login !== owner) throw new Error('仅允许账本所有者登录');
  async function checkRepo() {
    const repo = await request(base);
    if (!repo.private || repo.owner.login !== owner || !repo.permissions?.push) throw new Error('请检查账本的私有状态和写入权限');
  }
  await checkRepo();
  const data = await request(file + '?ref=main');
  if (data.encoding !== 'base64' || !data.sha) throw new Error('无法读取私有账本');
  const rows = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(data.content), c => c.charCodeAt(0))));
  rows.forEach(validate);
  return {
    rows,
    async save(next) {
      next.forEach(validate);
      await checkRepo();
      const result = await request(file, {
        message: 'Update private dashboard records', branch: 'main', sha: data.sha, content: encode(next)
      });
      data.sha = result.content.sha;
      this.rows = next;
    }
  };
}
