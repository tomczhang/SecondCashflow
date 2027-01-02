import { shanghaiDay, upsert, validate } from './model.js';

const fields = {
  income: ['channel', 'amount'],
  cost: ['amount'],
  task: ['summary', 'stage', 'minutes', 'waitMinutes', 'tools', 'pitfall'],
  review: ['summary', 'next']
};

function onlyKeys(value, allowed) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).some(key => !allowed.includes(key))) {
    throw new Error('草稿字段不符合模板，不能指定编号或公开授权');
  }
}

// Inspect only the title and stage, after separating the two permitted time fields.
function hasDuration(text) {
  // Remove only ratios explicitly describing video format. Keep checking the rest of the title.
  const value = text.normalize('NFKC').replace(
    /(?<![\d:])(?:9\s*:\s*16|16\s*:\s*9|4\s*:\s*3|3\s*:\s*4|1\s*:\s*1|21\s*:\s*9)(?=\s*(?:竖屏|横屏|画幅|宽高比|比例|视频))/gu, ' '
  );
  return /主动投入|等待|耗时|用时|分钟|小时|刻钟|钟头/u.test(value) ||
    // In “等了10分镜头…”, 分 ends the wait even when the next noun looks like an editing term.
    /等候?了?\s*[\p{Nd}零一二两三四五六七八九十百千半]+\s*分/u.test(value) ||
    /[\p{Nd}零一二两三四五六七八九十百千半]\s*(?:分(?!镜|数|组|段|屏(?!幕)|辨率)|时|秒|[′'’])/u.test(value) ||
    /[\p{Nd}零一二两三四五六七八九十百千半]\s*(?:h|hrs?|hours?|mins?|minutes?|secs?|seconds?|[ms])(?![a-z])/iu.test(value) ||
    /\p{Nd}\s*:\s*\p{Nd}/u.test(value);
}

// Deliberately small offline grammar. Never guess omitted dates, amounts or units.
function parseInput(input) {
  const line = input.trim();
  if (line.startsWith('{')) {
    try { return JSON.parse(line); } catch { throw new Error('JSON 草稿格式错误'); }
  }
  // Do not let an earlier time clause be consumed as part of the task title.
  const task = /^(\d{4}-\d\d-\d\d)[ \t]+([^\s，,；;]+)[ \t]+([^，,；;\r\n]+)，主动投入(\d+)分钟(?:，等待(\d+)分钟)?$/u.exec(line);
  if (task && !hasDuration(task[2] + ' ' + task[3])) {
    return { type: 'task', date: task[1], stage: task[2], summary: task[3],
      minutes: Number(task[4]), waitMinutes: task[5] == null ? null : Number(task[5]) };
  }
  if (hasDuration(line)) {
    throw new Error('时间字段重复或句式不明确，请拆分任务或使用结构化 JSON');
  }
  const cash = /^(\d{4}-\d\d-\d\d)\s+(?:(\S+)到账|副业支出)(\d+(?:\.\d{1,2})?)元$/u.exec(line);
  if (cash) return { date: cash[1], amount: Number(cash[3]),
    ...(cash[2] ? { type: 'income', channel: cash[2] } : { type: 'cost' }) };
  throw new Error('无法确定记录，请按示例输入或改用 JSON 草稿');
}

function checkDraft(rows, row) {
  validate(row);
  if (row.date > shanghaiDay()) throw new Error('不能导入未来记录');
  // Task deduplication lives in upsert. Only imported payments need the extra check here.
  const payment = row.type === 'income' || row.type === 'cost';
  if (rows.some(r => r.id === row.id || (payment && r.type === row.type && r.date === row.date &&
    r.amount === row.amount && r.channel === row.channel))) {
    throw new Error('疑似重复，请核对已有记录');
  }
  return upsert(rows, row);
}

function validateInput(raw) {
  if (typeof raw?.type !== 'string' || !Object.hasOwn(fields, raw.type)) throw new Error('不支持此草稿类型');
  onlyKeys(raw, ['date', 'type', 'note', ...fields[raw.type]]);
  if (raw.note != null && (typeof raw.note !== 'string' || raw.note.length > 160)) throw new Error('备注格式错误');
  if (Array.isArray(raw.tools)) for (const tool of raw.tools) onlyKeys(tool, ['name', 'use', 'result']);
  if (raw.pitfall != null) onlyKeys(raw.pitfall, ['problem', 'tried', 'resolved', 'avoid']);
}

export function prepareDraft(rows, input) {
  const raw = typeof input === 'string' ? parseInput(input) : input;
  validateInput(raw);
  // A new ID is required by checkDraft, so upsert appends the normalized draft.
  return checkDraft(rows, { ...raw, id: crypto.randomUUID(), visible: false }).at(-1);
}

export function confirmDraft(rows, draft, confirmed) {
  if (confirmed !== true) throw new Error('需人工确认后入账');
  if (draft.visible !== false) throw new Error('草稿只能私有入账，请另行确认公开');
  const { id, visible, ...raw } = draft;
  validateInput(raw);
  return checkDraft(rows, { ...raw, id, visible });
}
