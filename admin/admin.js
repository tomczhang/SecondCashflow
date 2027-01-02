import { categories, channels, singleLine, shanghaiDay, upsert, weekend, totalMinutes } from './model.js';
import { prepareDraft, confirmDraft } from './draft.js';
import { login } from './github.js';

const $ = id => document.getElementById(id);
const hints = {
  task: '主动分钟只计本人实际操作。留空表示未记录，0 表示确认没有投入。公开范围包含日期、环节、摘要、两项时间、工具用途与产出、踩坑详情。请先脱敏。',
  income: '按实际到账日记副业收入，不含工资、应收款和成本抵扣。可填 0。只发布月合计及渠道汇总。',
  cost: '按实际支付日记副业支出，可填 0。只发布月合计。净额为到账减成本，缺一项则不计算。',
  review: '每月一份。只写已脱敏的月度总结和下月调整。',
  health: '睡眠超过 7 小时、消耗超过 600 千卡才计入达标；勾选公开会展示月度达标天数和体重汇总，逐日数值需额外授权。未记录的项目请留空。',
  posts: '同一期跨平台只记一次。勾选公开后，标题、简介、日期和链接会显示在官网。',
  tools: '公开后展示名称、日期、简介和链接，自动汇总公开仓库的 Star 数。',
  followers: '填写该平台当天的粉丝总数。官网汇总各平台最近的记录，跨月沿用。'
};
let book;
let type = 'task';
let pending;
const sandbox = ['127.0.0.1', 'localhost'].includes(location.hostname) && location.search === '?local=1';
// Keep private tool metadata attached to its own editor even when an earlier tool is removed.
const originalTools = new WeakMap();
let editing;
let busy = false;

function element(tag, text) {
  const el = document.createElement(tag);
  el.textContent = text;
  return el;
}

function message(text, error = false) {
  $('status').textContent = text;
  $('status').classList.toggle('error', error);
}

function field(name, title, options = {}) {
  const { choices, parent = $('fields'), initial, ...props } = options;
  const value = Object.hasOwn(options, 'initial') ? initial : editing?.[name];
  const input = document.createElement(choices ? 'select' : ['desc', 'note'].includes(name) ? 'textarea' : 'input');
  Object.assign(input, { name, ...props });
  if (choices) {
    for (const option of choices) input.add(new Option(option || '未记录', option));
  }
  const label = element('label', title);
  if (input.type === 'checkbox') {
    input.checked = value === true;
    label.className = 'check';
    label.prepend(input);
  } else {
    if (value != null) input.value = name === 'family' ? (value ? '是' : '否')
      : input.type === 'text' ? singleLine(value) : value;
    label.append(input);
  }
  parent.append(label);
  return input;
}

function toolFields(tool = {}) {
  const parent = element('fieldset', '');
  originalTools.set(parent, tool);
  parent.className = 'tool-fields';
  parent.append(element('legend', 'Skill / 工具'));
  for (const [key, title] of [['name', '名称'], ['use', '用它做了什么'], ['result', '产出（选填）']]) {
    field(key, title, { parent, initial: tool[key], maxLength: key === 'name' ? 48 : 160, required: key !== 'result' });
  }
  const remove = element('button', '移除工具');
  remove.type = 'button';
  remove.onclick = () => {
    parent.remove();
    $('usage').dispatchEvent(new Event('input', { bubbles: true }));
  };
  parent.append(remove);
  $('usage').append(parent);
}

function taskFields(row) {
  field('summary', '任务摘要 / 当日日志', { required: true, maxLength: 160 });
  field('stage', '环节（可自填）', { maxLength: 24, placeholder: '例如 选题、录制、剪辑' }).setAttribute('list', 'stages');
  const stages = element('datalist', '');
  stages.id = 'stages';
  for (const label of ['选题', '脚本', '录制', '剪辑', '发布', '开发']) stages.append(new Option(label, label));
  const pair = element('div', '');
  pair.className = 'minutes';
  $('fields').append(stages, pair);
  for (const [name, title] of [['minutes', '本人主动投入（分钟）'], ['waitMinutes', 'AI / 渲染等待（分钟）']]) {
    field(name, title, { parent: pair, type: 'number', min: 0, max: 1440, placeholder: '未记录' });
  }
  const usage = element('div', '');
  usage.id = 'usage';
  const add = element('button', '＋ 添加 Skill / 工具');
  add.type = 'button';
  add.onclick = () => toolFields();
  $('fields').append(usage, add);
  for (const tool of row?.tools ?? []) toolFields(tool);

  const pit = element('details', '');
  pit.id = 'pitfall';
  pit.open = !!row?.pitfall;
  pit.append(element('summary', '记录踩坑（选填）'));
  $('fields').append(pit);
  for (const [key, title] of [['problem', '具体问题'], ['tried', '处理办法 / 已尝试'], ['avoid', '下次怎么避免']]) {
    field(key, title, { parent: pit, initial: row?.pitfall?.[key], maxLength: 160 });
  }
  field('resolved', '状态', { parent: pit, choices: ['未解决', '已解决'], initial: row?.pitfall?.resolved ? '已解决' : '未解决' });
}

const confirmLabel = $('confirm-draft').textContent;
function renderSubmitLabels() {
  $('save').textContent = busy ? '正在保存中…' : editing ? '保存修改' : '保存记录';
  $('confirm-draft').textContent = busy ? '正在保存中…' : confirmLabel;
}

function form(row) {
  editing = row;
  const title = categories[type];
  $('editor-title').textContent = (row ? '编辑' : '新增') + title;
  $('cancel').hidden = !row;
  renderSubmitLabels();
  $('fields').replaceChildren();
  const date = field('date', '日期', { type: 'date', value: shanghaiDay(), required: true,
    min: ['income', 'cost', 'task', 'review', 'health'].includes(type) ? '2026-12-01' : '1900-01-01', max: shanghaiDay() });
  if (type === 'task') {
    taskFields(row);
  } else if (type === 'review') {
    field('summary', '本月做了什么', { maxLength: 160 });
    field('next', '下月调整', { maxLength: 160 });
  } else if (type === 'income' || type === 'cost') {
    if (type === 'income') field('channel', '收入来源', { choices: channels });
    field('amount', type === 'income' ? '实际到账（元）' : '实际支出（元）', { type: 'number', min: 0, step: .01, required: true });
  } else if (type === 'health') {
    field('hours', '睡眠时长（小时）', { type: 'number', min: 0, max: 24, step: .01, placeholder: '例如 7.5' });
    field('kcal', '活动消耗（千卡）', { type: 'number', min: 0, max: 50000 });
    field('weight', '体重（kg）', { type: 'number', min: 20, max: 300, step: .1, placeholder: '例如 72.5' });
    const family = field('family', '周末陪娃', { choices: ['', '是', '否'] });
    function toggle() {
      family.disabled = !weekend(date.value);
      family.parentElement.hidden = family.disabled;
    }
    date.onchange = toggle;
    toggle();
  } else if (type === 'followers') {
    const platform = field('platform', '平台', { required: true, placeholder: '例如 公众号', maxLength: 40 });
    const names = new Set(book.rows.filter(r => r.type === type).map(r => r.platform));
    const list = document.createElement('datalist');
    list.id = 'platforms';
    for (const name of names) list.append(new Option(name, name));
    platform.setAttribute('list', list.id);
    $('fields').append(list);
    field('count', '粉丝总数', { type: 'number', required: true, min: 0 });
  } else {
    field('name', type === 'posts' ? '内容标题' : '工具名称', { required: true, maxLength: 160 });
    const url = field('url', type === 'posts' ? '内容链接' : '访问链接（可留空）', { type: 'url', placeholder: 'https://' });
    const source = type === 'tools' ? field('repository', 'GitHub 仓库', { type: 'url', placeholder: 'https://github.com/…' }) : url;
    field('desc', '简介（选填）', { maxLength: 500, rows: 2 });
    const visible = field('visible', '在官网公开这条记录', { type: 'checkbox' });
    visible.onchange = () => { source.required = visible.checked; };
    visible.onchange();
  }
  if (!['posts', 'tools'].includes(type)) {
    field('note', '私人备注（永不公开）', { maxLength: 160 });
    const visible = field('visible', '已核对脱敏范围，允许公开摘要', { type: 'checkbox' });
    if (type === 'health') {
      const daily = field('publishDaily', '同时公开每日睡眠、消耗、体重数值', { type: 'checkbox' });
      visible.onchange = () => {
        daily.disabled = !visible.checked;
        if (daily.disabled) daily.checked = false;
      };
      visible.onchange();
    }
  }
  // A changed summary needs fresh approval, even when its previous version was public.
  $('fields').oninput = event => {
    if (['note', 'visible', 'publishDaily'].includes(event.target.name)) return;
    const visible = $('fields').querySelector('[name=visible]');
    const wasPublic = visible.checked;
    visible.checked = false;
    visible.onchange?.();
    if (wasPublic) message('内容已变更，请重新核对公开范围。');
  };
  $('hint').textContent = hints[type];
  message('');
}

function describe(row) {
  if (row.type === 'task') return [row.summary, [row.stage, row.minutes == null ? '未记录' : row.minutes + ' 分钟',
    ...(row.tools || []).map(t => t.name), row.pitfall && (row.pitfall.resolved ? '已解决' : '待解决')].filter(Boolean).join(' · ')];
  if (row.type === 'review') return [row.summary || row.next, row.summary && row.next];
  if (row.type === 'cost') return ['支出 · ¥' + row.amount.toFixed(2), row.note];
  if (row.type === 'income') return [row.channel + ' · ¥' + row.amount.toFixed(2), row.note];
  if (row.type === 'followers') return [row.platform + ' · ' + row.count.toLocaleString('zh-CN') + ' 人'];
  if (row.type === 'health') return [[
    row.hours != null && row.hours + ' 小时', row.kcal != null && row.kcal + ' 千卡',
    row.weight != null && row.weight.toFixed(1) + ' kg',
    row.family != null && (row.family ? '已陪娃' : '未陪娃')
  ].filter(Boolean).join(' · ')];
  return [row.name];
}

function timeLabel(rows) {
  const minutes = totalMinutes(rows);
  if (minutes == null) return '未记录';
  return minutes + ' 分钟' + (rows.some(r => r.minutes == null) ? '（部分）' : '');
}

function historyList() {
  const rows = book.rows.filter(row => row.type === type).reverse().sort((a, b) => b.date.localeCompare(a.date));
  const previous = $('filter').value;
  $('filter').replaceChildren(new Option('全部月份', ''));
  for (const month of new Set(rows.map(r => r.date.slice(0, 7)))) $('filter').add(new Option(month, month));
  $('filter').value = previous;
  if ($('filter').selectedIndex < 0) $('filter').selectedIndex = 0;
  const shown = rows.filter(r => r.date.startsWith($('filter').value));
  let summary = shown.length ? '共 ' + shown.length + ' 条' : '还没有记录，保存后会出现在这里。';
  $('task-filters').hidden = type !== 'task' || !shown.length;
  let matches = shown;
  if (type === 'task' && shown.length) {
    const picker = $('tool-filter');
    const tool = picker.value;
    const names = new Set(shown.flatMap(r => (r.tools ?? []).map(t => t.name.trim())));
    picker.replaceChildren(new Option('全部工具', ''));
    for (const name of names) picker.add(new Option(name, name));
    if (names.has(tool)) picker.value = tool;
    const status = $('pit-filter').value;
    matches = shown.filter(r =>
      (!picker.value || r.tools?.some(t => t.name.trim() === picker.value)) &&
      (!status || String(r.pitfall?.resolved) === status));
    summary += ' · 主动投入 ' + timeLabel(shown);
    if (matches.length !== shown.length) summary += ' · 匹配 ' + matches.length + ' 条';
  } else if (shown.length && ['income', 'cost'].includes(type)) {
    const cents = shown.reduce((sum, r) => sum + Math.round(r.amount * 100), 0);
    summary += ' · 合计 ¥' + (cents / 100).toFixed(2);
  }
  $('summary').textContent = summary;
  $('list').replaceChildren();
  let day;
  const groups = type === 'task' ? Map.groupBy(shown, r => r.date) : null;
  for (const row of matches) {
    if (groups && row.date !== day) {
      day = row.date;
      $('list').append(element('li', day + ' · 全日合计 ' + timeLabel(groups.get(day))));
    }
    const item = element('li', '');
    item.className = 'record';
    const copy = element('div', '');
    const [title, note] = describe(row);
    copy.append(element('strong', title), element('p', [row.monthOnly ? row.date.slice(0, 7) : row.date, row.visible === true ? '公开摘要' : '仅自己', note].filter(Boolean).join(' · ')));
    const edit = element('button', '编辑');
    edit.onclick = () => {
      if (busy) return;
      form(row);
      $('editor-title').scrollIntoView({ block: 'center' });
    };
    const remove = element('button', '删除');
    remove.className = 'remove';
    remove.onclick = () => {
      if (!busy && confirm('确认删除「' + title + '」？官网汇总也会更新。')) save(book.rows.filter(r => r.id !== row.id), '已删除');
    };
    item.append(copy, edit, remove);
    $('list').append(item);
  }
}

function switchTo(key) {
  if (busy) return;
  type = key;
  for (const button of $('categories').children) button.setAttribute('aria-pressed', String(button.value === key));
  $('filter').value = $('pit-filter').value = $('tool-filter').value = '';
  form();
  historyList();
}

async function save(rows, action, source = 'editor') {
  if (busy) return;
  busy = true;
  const draft = source === 'draft';
  const controls = new Set([$('save'), $('prepare'), $('confirm-draft'),
    ...(draft ? [$('draft')] : $('editor').elements)]);
  const active = [...controls].filter(el => !el.disabled);
  renderSubmitLabels();
  for (const el of active) el.disabled = true;
  const report = draft ? text => { $('preview').textContent = text; } : message;
  report('正在保存中，请稍候…');
  try {
    await book.save(rows);
    if (draft) {
      $('draft').value = '';
      $('draft').oninput();
    } else {
      $('pit-filter').value = $('tool-filter').value = '';
      form();
    }
    historyList();
    report(action + (sandbox ? '，本地测试，刷新清空。' : draft ? '。' : '，公开摘要将在下次同步后更新。'));
  } catch (error) {
    report(error.message, true);
  } finally {
    busy = false;
    renderSubmitLabels();
    for (const el of active) el.disabled = false;
  }
}

$('editor').onsubmit = event => {
  event.preventDefault();
  if (busy) return;
  const row = { ...editing, id: editing?.id || crypto.randomUUID(), type };
  for (const input of $('editor').elements) {
    if (!input.name || input.disabled || input.closest('.tool-fields, #pitfall')) continue;
    // Textareas normalize line endings. Keep the original private text if untouched.
    if (input.name === 'note' && editing && input.value === String(editing.note ?? '').replace(/\r\n?/g, '\n')) continue;
    row[input.name] = input.type === 'checkbox' ? input.checked
      : !input.value ? null : input.type === 'number' ? input.valueAsNumber
      : input.name === 'family' ? input.value === '是' : input.value.trim();
  }
  if (type === 'health') {
    if (!weekend(row.date)) row.family = null;
    const daily = $('fields').querySelector('[name=publishDaily]');
    row.publishDaily = row.visible === true && !daily.disabled && daily.checked;
  }
  if (type === 'task') {
    const values = group => Object.fromEntries([...group.querySelectorAll('input, select')].map(input =>
      [input.name, input.value.trim() || null]));
    row.tools = [...$('usage').children].map(group => ({ ...originalTools.get(group), ...values(group) }));
    const pit = values($('pitfall'));
    pit.resolved = pit.resolved === '已解决';
    row.pitfall = Object.values(pit).some(Boolean) ? { ...editing?.pitfall, ...pit } : null;
  }
  if (editing && row.date !== editing.date) delete row.monthOnly;
  try {
    save(upsert(book.rows, row), '已保存');
  } catch (error) {
    message(error.message, true);
  }
};

for (const [key, title] of Object.entries(categories)) {
  const button = element('button', title);
  button.value = key;
  button.onclick = () => switchTo(key);
  $('categories').append(button);
}

$('filter').onchange = $('tool-filter').onchange = $('pit-filter').onchange = historyList;
$('cancel').onclick = () => form();
$('auth').onsubmit = async event => {
  event.preventDefault();
  const submit = $('auth').querySelector('button');
  submit.disabled = true;
  submit.textContent = '正在验证…';
  $('auth-error').textContent = '';
  try {
    const auth = login($('token').value.trim());
    $('token').value = '';
    book = await auth;
    $('today').textContent = '北京时间 · ' + shanghaiDay();
    switchTo('task');
    $('login').hidden = true;
    $('workspace').hidden = $('logout').hidden = false;
  } catch (error) {
    $('auth-error').textContent = error.message;
  } finally {
    submit.textContent = '登录';
    submit.disabled = false;
  }
};
$('logout').onclick = () => location.reload();
window.addEventListener('pageshow', e => { if (e.persisted) location.reload(); });


$('draft').oninput = () => {
  pending = null;
  $('preview').textContent = '';
  $('confirm-draft').hidden = true;
};
$('prepare').onclick = () => {
  if (busy) return;
  $('draft').oninput();
  try {
    pending = prepareDraft(book.rows, $('draft').value);
    const { id, ...preview } = pending;
    $('preview').textContent = JSON.stringify(preview, null, 2);
    $('confirm-draft').hidden = false;
  } catch (error) {
    $('preview').textContent = error.message;
  }
};
$('confirm-draft').onclick = () => {
  if (!pending || busy) return;
  try {
    const next = confirmDraft(book.rows, pending, true);
    save(next, categories[pending.type] + '已私有入账', 'draft');
  } catch (error) {
    $('preview').textContent = error.message;
  }
};

if (sandbox) {
  book = { rows: [], async save(rows) { this.rows = rows; } };
  $('login').remove();
  $('workspace').hidden = false;
  $('book-label').textContent = '脱敏测试样例';
  $('today').textContent = '本机内存演练，刷新即清空';
  switchTo('task');
}
