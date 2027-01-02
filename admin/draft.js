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

// Deliberately small offline grammar. Never guess omitted dates, amounts or units.
function parseInput(input) {
  const line = input.trim();
  if (line.startsWith('{')) {
    try { return JSON.parse(line); } catch { throw new Error('JSON 草稿格式错误'); }
  }
  const task = /^(\d{4}-\d\d-\d\d)\s+(\S+)\s+(.+?)，主动投入(\d+)分钟(?:，等待(\d+)分钟)?$/u.exec(line);
  if (task) return { type: 'task', date: task[1], stage: task[2], summary: task[3],
    minutes: Number(task[4]), waitMinutes: task[5] == null ? null : Number(task[5]) };
  const cash = /^(\d{4}-\d\d-\d\d)\s+(?:(\S+)到账|副业支出)(\d+(?:\.\d{1,2})?)元$/u.exec(line);
  if (cash) return { date: cash[1], amount: Number(cash[3]),
    ...(cash[2] ? { type: 'income', channel: cash[2] } : { type: 'cost' }) };
  throw new Error('无法确定记录，请按示例输入或改用 JSON 草稿');
}

function sameEntry(a, b) {
  if (a.date !== b.date || a.type !== b.type) return false;
  if (a.type === 'task') return a.summary.trim() === b.summary.trim() && (a.stage ?? '').trim() === (b.stage ?? '').trim();
  return a.amount === b.amount && a.channel === b.channel;
}

function checkDraft(rows, row) {
  validate(row);
  if (row.date > shanghaiDay()) throw new Error('不能导入未来记录');
  if (rows.some(r => r.id === row.id || sameEntry(r, row))) throw new Error('疑似重复，请核对已有记录');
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
  const row = { ...raw, id: crypto.randomUUID(), visible: false };
  checkDraft(rows, row);
  return row;
}

export function confirmDraft(rows, draft, confirmed) {
  if (confirmed !== true) throw new Error('需人工确认后入账');
  if (draft.visible !== false) throw new Error('草稿只能私有入账，请另行确认公开');
  const { id, visible, ...raw } = draft;
  validateInput(raw);
  return checkDraft(rows, { ...raw, id, visible });
}
