export const channels = ['平台激励', 'AI工具商单', '会员收费', '其他杂项'];
export const categories = {
  income: '副业收入', posts: '发布内容', tools: '开源工具', followers: '粉丝记录', health: '健康打卡'
};

export function shanghaiDay(date = new Date()) {
  return date.toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' });
}

export function weekend(day) {
  return [0, 6].includes(new Date(day).getUTCDay());
}

function check(ok, message) {
  if (!ok) throw new Error(message);
}

export function repositoryPath(value) {
  const match = /^https:\/\/github\.com\/([\w-]+\/[\w.-]+?)\/?$/i.exec(value);
  check(match, '请填写 GitHub 仓库主页地址');
  const path = match[1].replace(/\.git$/i, '').toLowerCase();
  check(!['', '.', '..'].includes(path.split('/')[1]), '仓库名无效');
  return path;
}

function link(value) {
  check(typeof value === 'string' && URL.canParse(value), '请填写有效链接');
  const parsed = new URL(value);
  check(parsed.protocol === 'https:' && !parsed.username && !parsed.password, '请使用不含账号密码的 HTTPS 链接');
  return parsed.href;
}

function text(value, max = 160) {
  check(typeof value === 'string' && value.trim() && value.length <= max, '请检查文字内容及长度');
  return value.trim();
}

function numeric(value, max, scale = 1) {
  check(Number.isFinite(value) && value >= 0 && value <= max &&
    Math.abs(value * scale - Math.round(value * scale)) < 0.00001, '请检查数值范围和小数位数');
  return value;
}

export function validate(row) {
  const { type, date, id } = row;
  check(Object.hasOwn(categories, type) && typeof id === 'string' && id.length, '记录格式不正确');
  check(typeof date === 'string' && /^\d{4}-\d\d-\d\d$/.test(date) && Number.isFinite(Date.parse(date)) &&
    new Date(date).toISOString().slice(0, 10) === date, '请选择有效日期');
  if (type === 'income') {
    check(channels.includes(row.channel), '请选择收入来源');
    numeric(row.amount, 99999999, 100);
    check(row.amount > 0, '收入金额需要大于零');
  }
  if (type === 'followers') {
    text(row.platform, 40);
    numeric(row.count, 1e10);
  }
  if (type === 'health') {
    check(row.hours != null || row.kcal != null || row.family != null || row.weight != null, '请至少填写一项打卡数据');
    if (row.hours != null) numeric(row.hours, 24, 100);
    if (row.kcal != null) numeric(row.kcal, 50000);
    if (row.weight != null) {
      check(Number.isFinite(row.weight) && Math.round(row.weight * 10) / 10 === row.weight, '体重最多保留一位小数');
      check(row.weight >= 20 && row.weight <= 300, '体重需在 20 至 300 kg 之间');
    }
    if (row.family != null) check(weekend(date) && typeof row.family === 'boolean', '周末才能记录陪娃');
  }
  if (type === 'posts' || type === 'tools') {
    text(row.name);
    if (row.desc) text(row.desc, 500);
    if (row.url || (type === 'posts' && row.visible === true)) link(row.url);
    if (type === 'tools' && (row.repository || row.visible === true)) repositoryPath(link(row.repository));
  }
}

export function upsert(rows, row) {
  validate(row);
  const duplicate = rows.some(entry => entry.id !== row.id && entry.type === row.type &&
    entry.date === row.date && (row.type === 'health' ||
      (row.type === 'followers' && entry.platform === row.platform)));
  check(!duplicate, '当天已有记录，请编辑原记录');
  return rows.filter(entry => entry.id !== row.id).concat(row);
}
