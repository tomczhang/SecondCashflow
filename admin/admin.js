import { categories, channels, shanghaiDay, upsert, weekend } from './model.js';
import { login } from './github.js';

const $ = id => document.getElementById(id);
const hints = {
  income: '只公开每月合计和渠道金额。备注仅自己可见。',
  health: '睡眠超过 7 小时、消耗超过 600 千卡才计入达标；体重仅公开当月最新值、均值、变化量和记录天数，不公开具体称重日期。未记录的项目请留空。',
  posts: '同一期跨平台只记一次。勾选公开后，标题、简介、日期和链接会显示在官网。',
  tools: '公开后展示名称、日期、简介和链接，自动汇总公开仓库的 Star 数。',
  followers: '填写该平台当天的粉丝总数。官网汇总各平台最近的记录，跨月沿用。'
};
let book;
let type = 'income';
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
  const { choices, ...props } = options;
  const input = document.createElement(choices ? 'select' : name === 'desc' ? 'textarea' : 'input');
  Object.assign(input, { name, ...props });
  if (choices) {
    for (const option of choices) input.add(new Option(option || '未记录', option));
  }
  const label = element('label', title);
  if (input.type === 'checkbox') {
    input.checked = editing?.visible === true;
    label.className = 'check';
    label.prepend(input);
  } else {
    const value = editing?.[name];
    if (value != null) input.value = name === 'family' ? (value ? '是' : '否') : value;
    label.append(input);
  }
  $('fields').append(label);
  return input;
}

function form(row) {
  editing = row;
  const title = type === 'health' ? '健康打卡' : categories[type];
  $('editor-title').textContent = (row ? '编辑' : '新增') + title;
  $('cancel').hidden = !row;
  $('save').textContent = row ? '保存修改' : '保存记录';
  $('fields').replaceChildren();
  const date = field('date', '日期', { type: 'date', value: shanghaiDay(), required: true,
    min: ['income', 'health'].includes(type) ? '2026-12-01' : '1900-01-01', max: shanghaiDay() });
  if (type === 'income') {
    field('channel', '收入来源', { choices: channels });
    field('amount', '到账金额（元）', { type: 'number', min: .01, step: .01, required: true, placeholder: '0.00' });
    field('note', '私人备注（选填）', { maxLength: 160 });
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
  $('hint').textContent = hints[type];
  message('');
}

function describe(row) {
  if (row.type === 'income') return [row.channel + ' · ¥' + row.amount.toFixed(2), row.note];
  if (row.type === 'followers') return [row.platform + ' · ' + row.count.toLocaleString('zh-CN') + ' 人'];
  if (row.type === 'health') return [[
    row.hours != null && row.hours + ' 小时', row.kcal != null && row.kcal + ' 千卡',
    row.weight != null && row.weight.toFixed(1) + ' kg',
    row.family != null && (row.family ? '已陪娃' : '未陪娃')
  ].filter(Boolean).join(' · ')];
  return [row.name, row.visible ? '已设为公开' : '草稿'];
}

function historyList() {
  const rows = book.rows.filter(row => row.type === type).reverse().sort((a, b) => b.date.localeCompare(a.date));
  const previous = $('filter').value;
  $('filter').replaceChildren(new Option('全部月份', ''));
  for (const month of new Set(rows.map(r => r.date.slice(0, 7)))) $('filter').add(new Option(month, month));
  $('filter').value = previous;
  if ($('filter').selectedIndex < 0) $('filter').selectedIndex = 0;
  const shown = rows.filter(r => r.date.startsWith($('filter').value));
  $('summary').textContent = shown.length ? '共 ' + shown.length + ' 条' +
    (type === 'income' ? ' · 合计 ¥' + shown.reduce((sum, r) => sum + r.amount, 0).toFixed(2) : '') : '还没有记录，保存后会出现在这里。';
  $('list').replaceChildren();
  for (const row of shown) {
    const item = element('li', '');
    item.className = 'record';
    const copy = element('div', '');
    const [title, note] = describe(row);
    copy.append(element('strong', title), element('p', [row.monthOnly ? row.date.slice(0, 7) : row.date, note].filter(Boolean).join(' · ')));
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
  $('filter').value = '';
  form();
  historyList();
}

async function save(rows, action) {
  if (busy) return;
  busy = true;
  const active = [...$('editor').elements].filter(el => !el.disabled);
  for (const el of active) el.disabled = true;
  message('正在保存到私有账本…');
  try {
    await book.save(rows);
    $('filter').value = '';
    form();
    historyList();
    message(action + '，官网将在下次同步后更新。');
  } catch (error) {
    message(error.message, true);
  } finally {
    for (const el of active) el.disabled = false;
    busy = false;
  }
}

$('editor').onsubmit = event => {
  event.preventDefault();
  const row = { id: editing?.id || crypto.randomUUID(), type };
  for (const input of $('editor').elements) {
    if (!input.name || input.disabled) continue;
    row[input.name] = input.type === 'checkbox' ? input.checked
      : !input.value ? null : input.type === 'number' ? input.valueAsNumber
      : input.name === 'family' ? input.value === '是' : input.value.trim();
  }
  if (editing?.monthOnly && row.date === editing.date) row.monthOnly = true;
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

$('filter').onchange = historyList;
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
    switchTo('income');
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
