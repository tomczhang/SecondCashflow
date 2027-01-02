export const channels = ['平台激励', 'AI工具商单', '会员收费', '其他杂项', '商单', 'AI服务', '产品'];
export const categories = {
  task: '每日任务', income: '副业收入', cost: '副业成本', review: '月度复盘',
  posts: '发布内容', tools: '开源工具', followers: '粉丝记录', health: '健康打卡'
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
  check(row && typeof row === 'object', '记录格式不正确');
  const { type, date, id } = row;
  check(typeof type === 'string' && (row.visible === undefined || typeof row.visible === 'boolean'), '请检查类型与公开授权');
  check(Object.hasOwn(categories, type) && typeof id === 'string' && id.length, '记录格式不正确');
  check(typeof date === 'string' && /^\d{4}-\d\d-\d\d$/.test(date) && Number.isFinite(Date.parse(date)) &&
    new Date(date).toISOString().slice(0, 10) === date, '请选择有效日期');
  if (['income', 'cost', 'task', 'review', 'health'].includes(type)) {
    check(date >= '2026-12-01', '日期早于记账起始月份');
  }
  if (type === 'income' || type === 'cost') {
    if (type === 'income') check(channels.includes(row.channel), '请选择收入来源');
    check(Number.isFinite(row.amount) && row.amount >= 0 && row.amount <= 99999999 &&
      Math.round(row.amount * 100) / 100 === row.amount, '请检查金额数值，最多两位小数');
  }
  if (type === 'task') {
    text(row.summary);
    if (row.stage != null) text(row.stage, 24);
    for (const n of [row.minutes, row.waitMinutes]) {
      if (n != null) check(Number.isInteger(n) && n >= 0 && n <= 1440, '分钟须为 0 到 1440 之间的整数');
    }
    check(row.tools == null || Array.isArray(row.tools), '工具需为列表');
    for (const tool of row.tools ?? []) {
      text(tool?.name, 48);
      text(tool.use);
      if (tool.result != null) text(tool.result);
    }
    const pit = row.pitfall;
    if (pit != null) {
      text(pit.problem);
      if (pit.tried != null) text(pit.tried);
      if (pit.avoid != null) text(pit.avoid);
      check(typeof pit.resolved === 'boolean', '请确认踩坑解决状态');
    }
  }
  if (type === 'review') {
    check(row.summary != null || row.next != null, '请填写复盘或下月调整');
    if (row.summary != null) text(row.summary);
    if (row.next != null) text(row.next);
  }
  if (type === 'followers') {
    text(row.platform, 40);
    numeric(row.count, 1e10);
  }
  if (type === 'health') {
    check(row.publishDaily === undefined || typeof row.publishDaily === 'boolean', '请确认趋势授权');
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
    if (row.desc != null && row.desc !== '') text(row.desc, 500);
    if (row.url || (type === 'posts' && row.visible === true)) link(row.url);
    if (type === 'tools' && (row.repository || row.visible === true)) repositoryPath(link(row.repository));
  }
}

// Match HTML single-line controls, including records saved before normalization.
export function singleLine(value) {
  return typeof value === 'string' ? value.replace(/[\r\n\u2028\u2029]/g, '').trim() : value;
}

function normalizeFields(object, keys) {
  const copy = { ...object };
  for (const key of keys) if (typeof copy[key] === 'string') copy[key] = singleLine(copy[key]);
  return copy;
}

function normalizeRecord(row) {
  validate(row);
  let result = row;
  if (row.type === 'task') {
    result = normalizeFields(row, ['summary', 'stage']);
    if (row.tools) result.tools = row.tools.map(tool => normalizeFields(tool, ['name', 'use', 'result']));
    if (row.pitfall) result.pitfall = normalizeFields(row.pitfall, ['problem', 'tried', 'avoid']);
  } else if (row.type === 'review') {
    result = normalizeFields(row, ['summary', 'next']);
  } else if (row.type === 'health' && row.visible !== true) {
    result = { ...row, publishDaily: false };
  }
  return result;
}

export function upsert(rows, row) {
  row = normalizeRecord(row);
  const duplicate = rows.some(entry => entry.id !== row.id && entry.type === row.type &&
    entry.date === row.date && (row.type === 'health' ||
      (row.type === 'followers' && entry.platform === row.platform)));
  check(!duplicate, '当天已有记录，请编辑原记录');
  const index = rows.findIndex(entry => entry.id === row.id);
  if (index < 0 && row.type === 'task') {
    const repeated = rows.some(entry => entry.type === 'task' && entry.date === row.date &&
      singleLine(entry.stage ?? '') === (row.stage ?? '') && singleLine(entry.summary) === row.summary);
    check(!repeated, '任务重复，当天已有相同环节和摘要的记录，请编辑原记录');
  }
  const next = rows.slice();
  next[index < 0 ? next.length : index] = row;
  validateWork(next);
  return next;
}

// Count a task once, regardless of how many tools it uses.
export function validateWork(rows) {
  const minutes = new Map();
  const months = new Set();
  const ids = new Set();
  for (const row of rows) {
    if (row.type === 'task') {
      check(!ids.has(row.id), '任务编号重复');
      ids.add(row.id);
      const total = (minutes.get(row.date) ?? 0) + (row.minutes ?? 0);
      check(total <= 1440, '同日主动投入超过 1440 分钟');
      minutes.set(row.date, total);
    }
    if (row.type === 'review') {
      const month = row.date.slice(0, 7);
      check(!months.has(month), '本月已有复盘，请编辑原记录');
      months.add(month);
    }
  }
}

export function totalMinutes(tasks) {
  const values = tasks.map(task => task.minutes).filter(Number.isInteger);
  return values.length ? values.reduce((a, b) => a + b, 0) : null;
}
