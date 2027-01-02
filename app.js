(async function () {
  const $ = (id) => document.getElementById(id);
  const SVG_NS = 'http://www.w3.org/2000/svg';

  const el = (tag, attrs = {}, children = []) => {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v === undefined || v === null) continue;
      if (k === 'className') node.className = v;
      else if (k === 'textContent') node.textContent = v;
      else if (k === 'style' && typeof v === 'object') Object.assign(node.style, v);
      else node.setAttribute(k, String(v));
    }
    for (const child of children) {
      if (child === undefined || child === null || child === false) continue;
      node.append(typeof child === 'string' ? document.createTextNode(child) : child);
    }
    return node;
  };

  const svgEl = (tag, attrs = {}, children = []) => {
    const node = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v === undefined || v === null) continue;
      if (k === 'textContent') node.textContent = v;
      else node.setAttribute(k, String(v));
    }
    for (const child of children) {
      if (child === undefined || child === null || child === false) continue;
      node.append(child);
    }
    return node;
  };

  const useIcon = (symbolId, cls = '') =>
    svgEl('svg', { class: cls || undefined, 'aria-hidden': 'true' }, [
      svgEl('use', { href: `icons.svg#${symbolId}` })
    ]);

  const safeHttpsUrl = (raw) => {
    if (typeof raw !== 'string' || !raw.trim()) return null;
    try {
      const parsed = new URL(raw.trim());
      return parsed.protocol === 'https:' ? parsed.href : null;
    } catch {
      return null;
    }
  };

  const finiteNum = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  const parseNumericField = (v) => {
    if (typeof v === 'number') return Number.isFinite(v) ? v : null;
    if (typeof v === 'string' && v.trim() !== '') {
      const n = Number(v);
      return Number.isFinite(n) ? n : null;
    }
    return null;
  };
  const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
  const toCents = (v) => Math.round((finiteNum(v) ?? 0) * 100);
  const fromCents = (c) => c / 100;

  // Theme management: default follows prefers-color-scheme, manual toggle persists safely
  let memoryTheme = null;
  const readStoredTheme = () => {
    try {
      const v = localStorage.getItem('sc-theme');
      return v === 'dark' || v === 'light' ? v : memoryTheme;
    } catch {
      return memoryTheme;
    }
  };
  const writeStoredTheme = (mode) => {
    memoryTheme = mode;
    try {
      localStorage.setItem('sc-theme', mode);
    } catch {
      // Storage disabled or blocked; fall back to in-memory preference.
    }
  };

  const colorSchemeMedia = window.matchMedia('(prefers-color-scheme: dark)');
  const applyTheme = (dark) => {
    const mode = dark ? 'dark' : 'light';
    document.documentElement.dataset.theme = mode;
    const icon = $('theme-icon');
    if (icon) icon.setAttribute('href', dark ? 'icons.svg#sun' : 'icons.svg#moon');
    const btn = $('btn-theme');
    if (btn) {
      btn.setAttribute('aria-label', dark ? '切换浅色主题' : '切换深色主题');
      btn.setAttribute('aria-pressed', String(dark));
    }
  };

  const savedTheme = readStoredTheme();
  const initialDark = savedTheme === 'dark' ? true : savedTheme === 'light' ? false : colorSchemeMedia.matches;
  applyTheme(initialDark);

  colorSchemeMedia.addEventListener?.('change', (e) => {
    const stored = readStoredTheme();
    if (stored !== 'dark' && stored !== 'light') {
      applyTheme(e.matches);
    }
  });

  $('btn-theme')?.addEventListener('click', () => {
    const nextDark = document.documentElement.dataset.theme !== 'dark';
    applyTheme(nextDark);
    writeStoredTheme(nextDark ? 'dark' : 'light');
  });

  // Top nav pill active state
  const navLinks = Array.from(document.querySelectorAll('.nav-dock a'));
  navLinks.forEach((link) => {
    link.addEventListener('click', () => {
      navLinks.forEach((item) => {
        if (item === link) item.setAttribute('aria-current', 'true');
        else item.removeAttribute('aria-current');
      });
    });
  });

  // Video capture mode toggle
  let closeHealthModal = () => {};
  let closeWorkModal = () => {};
  let syncDailyCarouselAuto = () => {};
  let renderDailyTimePage = () => {};
  const setCaptureMode = (on) => {
    if (on) {
      closeHealthModal();
      closeWorkModal();
      $('work-filter')?.children[0]?.click();
    }
    if (window.history && location.href) {
      const url = new URL(location.href);
      if (on) url.searchParams.set('recording', '1');
      else url.searchParams.delete('recording');
      window.history.replaceState(null, '', url);
    }
    document.body.classList.toggle('capture-mode', on);
    $('btn-exit-capture')?.classList.toggle('hidden', !on);
    renderDailyTimePage();
    syncDailyCarouselAuto();
  };
  $('btn-capture')?.addEventListener('click', () => {
    setCaptureMode(true);
    window.scrollTo?.(0, 0);
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && document.body.classList.contains('capture-mode')) setCaptureMode(false);
  });
  $('btn-exit-capture')?.addEventListener('click', () => setCaptureMode(false));

  const publicText = value => typeof value === 'string' ? value.trim() : '';
  const listOf = value => Array.isArray(value) ? value : [];
  const minutesOf = n => Number.isInteger(n) && n >= 0 && n <= 1440 ? n : null;

  function normalizeWork(m) {
    const review = m.review?.approved === true ? m.review : {};
    const workDays = [];
    for (const day of listOf(m.workDays)) {
      if (typeof day?.date !== 'string' || day.date.slice(0, 7) !== m.month ||
          !/^\d{4}-\d\d-\d\d$/.test(day.date) || !Number.isFinite(Date.parse(day.date)) ||
          new Date(day.date).toISOString().slice(0, 10) !== day.date) continue;
      const tasks = [];
      for (const task of listOf(day.tasks)) {
        if (task?.approved !== true || !publicText(task.summary)) continue;
        const pit = task.pitfall;
        tasks.push({
          stage: publicText(task.stage) || '其他', summary: publicText(task.summary),
          minutes: minutesOf(task.minutes), waitMinutes: minutesOf(task.waitMinutes),
          tools: listOf(task.tools).filter(t => publicText(t?.name) && publicText(t?.use)).map(t => ({
            name: publicText(t.name), use: publicText(t.use), result: publicText(t.result)
          })),
          pitfall: publicText(pit?.problem) && typeof pit.resolved === 'boolean' ? {
            problem: publicText(pit.problem), tried: publicText(pit.tried),
            avoid: publicText(pit.avoid), resolved: pit.resolved
          } : null
        });
      }
      if (tasks.length) workDays.push({ date: day.date, tasks });
    }
    const cost = finiteNum(m.costAmount);
    return { workDays, cost: cost !== null && cost >= 0 ? cost : null,
      summary: publicText(review.summary), next: publicText(review.next) };
  }

  function challengeStage(month) {
    if (!meta.challengeStart) return '挑战起点待定';
    const index = key => Number(key.slice(0, 4)) * 12 + Number(key.slice(5));
    const n = index(month) - index(meta.challengeStart) + 1;
    if (n <= 0) return '历史记账 · 挑战前';
    return n <= 12 ? `挑战第 ${n} / 12 月` : '一年挑战结束后';
  }

  function duration(n) {
    if (n == null) return '未记录';
    if (n < 60) return n + ' 分钟';
    return Math.floor(n / 60) + ' 小时' + (n % 60 ? ' ' + n % 60 + ' 分' : '');
  }

  function taskTime(tasks) {
    const values = tasks.map(t => t.minutes).filter(Number.isInteger);
    if (!values.length) return '未记录';
    return duration(values.reduce((sum, n) => sum + n, 0)) + (values.length < tasks.length ? '（部分）' : '');
  }

  function taskDetail(task) {
    const pit = task.pitfall;
    const details = el('details', { className: 'task' }, [
      el('summary', {}, [
        el('span', { className: 'stage', textContent: task.stage }),
        el('span', { className: 'task-title' }, [
          task.summary,
          pit ? el('small', { className: pit.resolved ? 'resolved' : 'pending', textContent: pit.resolved ? '已解决' : '待解决' }) : null
        ]),
        el('b', { className: 'num', textContent: duration(task.minutes) })
      ])
    ]);
    const body = el('div', { className: 'task-body' });
    const line = (label, value) => body.append(el('p', {}, [
      el('b', { textContent: label }), el('span', { textContent: value || '未记录' })
    ]));
    if (task.waitMinutes !== null) line('另计等待', duration(task.waitMinutes) + '，不计入主动投入');
    for (const tool of task.tools) line(tool.name, tool.use + (tool.result ? ' → ' + tool.result : ''));
    if (pit) {
      line(pit.resolved ? '已解决' : '未解决', pit.problem);
      line('处理尝试', pit.tried);
      line('下次避免', pit.avoid);
    }
    if (!body.children.length) line('主动投入', task.minutes === null ? null : task.minutes + ' 分钟');
    details.append(body);
    return details;
  }

  function renderWork(m, amount) {
    const days = m?.workDays || [];
    const tasks = days.flatMap(day => day.tasks);
    const tools = [...new Set(tasks.flatMap(t => t.tools.map(tool => tool.name)))];
    const pits = tasks.map(t => t.pitfall).filter(Boolean);
    const pending = pits.filter(p => !p.resolved);
    const pit = pending[0] || pits[0];
    const net = amount == null || m?.cost == null ? null : toCents(amount) - toCents(m.cost);
    $('month-cost').textContent = m?.cost == null ? '未记录' : fmtMoney(m.cost);
    $('month-net').textContent = net === null ? '未记录' : (net < 0 ? '−' : '') + fmtMoneyCents(Math.abs(net));
    $('month-net').classList.toggle('loss', net < 0);
    $('month-minutes').textContent = taskTime(tasks);
    $('task-count').textContent = tasks.length ? `${days.length} 天 · ${tasks.length} 项任务` : '暂无公开任务';
    $('month-summary').textContent = m?.summary || tasks.at(-1)?.summary || '未记录';
    $('month-tools').textContent = tools.join('、') || '未记录';
    $('month-pitfall').replaceChildren();
    if (pit) {
      $('month-pitfall').append(el('small', { className: pit.resolved ? 'resolved' : 'pending',
        textContent: pit.resolved ? '已解决' : '待解决' }), pit.problem);
    } else $('month-pitfall').textContent = '未记录';
    $('month-next').textContent = m?.next || '未记录';

    const list = $('work-list');
    const filters = $('work-filter');
    filters.replaceChildren();
    const stages = [...new Set(tasks.map(t => t.stage))];
    const breakdown = stages.map(stage => stage + ' ' + taskTime(tasks.filter(t => t.stage === stage)));
    $('work-totals').textContent = [...breakdown, '不计 AI 等待与渲染'].join(' · ');

    function show(button, match) {
      for (const item of filters.children) item.setAttribute('aria-pressed', String(button === item));
      list.replaceChildren();
      for (const day of days.slice().reverse()) {
        const results = day.tasks.filter(match);
        if (!results.length) continue;
        list.append(el('div', { className: 'day-label', 'data-date': day.date, tabindex: '-1' }, [
          el('time', { datetime: day.date, textContent: day.date }),
          el('b', { textContent: '全日合计 ' + taskTime(day.tasks) })
        ]));
        for (const task of results) {
          const detail = taskDetail(task);
          detail.open = button !== filters.children[0];
          list.append(detail);
        }
      }
      if (!list.children.length) list.append(el('p', { className: 'empty-list', textContent: tasks.length ? '没有匹配的任务' : '本月暂无公开任务' }));
    }
    function filter(label, match) {
      const button = el('button', { type: 'button', textContent: label });
      button.addEventListener('click', () => show(button, match));
      filters.append(button);
    }
    filter('全部任务', () => true);
    filter('待解决 ' + pending.length, t => t.pitfall?.resolved === false);
    filter('已解决 ' + (pits.length - pending.length), t => t.pitfall?.resolved === true);
    for (const name of tools) filter(name, t => t.tools.some(tool => tool.name === name));
    show(filters.children[0], () => true);
    renderDailyTime(days, tasks.length);
  }

  // Normalize public progress JSON so malformed or partial fields never crash rendering
  function normalizeData(raw) {
    const root = raw && typeof raw === 'object' ? raw : {};
    const rawMeta = root.meta && typeof root.meta === 'object' ? root.meta : {};
    const rawLinks = rawMeta.links && typeof rawMeta.links === 'object' ? rawMeta.links : {};
    const meta = {
      sample: rawMeta.sample === true,
      challengeStart: typeof rawMeta.challengeStart === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(rawMeta.challengeStart) ? rawMeta.challengeStart : null,
      author: typeof rawMeta.author === 'string' && rawMeta.author.trim() ? rawMeta.author : '汤姆喵',
      title: typeof rawMeta.title === 'string' ? rawMeta.title : '',
      subtitle: typeof rawMeta.subtitle === 'string' ? rawMeta.subtitle : '',
      tagline: typeof rawMeta.tagline === 'string' ? rawMeta.tagline : '',
      privacyNote: typeof rawMeta.privacyNote === 'string' ? rawMeta.privacyNote : '',
      updatedAt: typeof rawMeta.updatedAt === 'string' ? rawMeta.updatedAt : '',
      links: {
        insureGuide: typeof rawLinks.insureGuide === 'string' ? rawLinks.insureGuide : '',
        github: typeof rawLinks.github === 'string' ? rawLinks.github : ''
      }
    };

    const rawGoals = root.goals && typeof root.goals === 'object' ? root.goals : {};
    const parsedBaseTarget = parseNumericField(rawGoals.monthlyBaseTarget);
    const goals = {
      currency: typeof rawGoals.currency === 'string' && rawGoals.currency ? rawGoals.currency : '¥',
      monthlyBaseTarget: parsedBaseTarget !== null && parsedBaseTarget > 0
        ? parsedBaseTarget
        : 10000,
      cashflowFormula: typeof rawGoals.cashflowFormula === 'string' ? rawGoals.cashflowFormula : ''
    };

    const openSourceAssets = (Array.isArray(root.openSourceAssets) ? root.openSourceAssets : [])
      .filter((tool) => tool && typeof tool === 'object')
      .map((tool) => ({
        name: typeof tool.name === 'string' ? tool.name : '未命名工具',
        desc: typeof tool.desc === 'string' ? tool.desc : '',
        status: typeof tool.status === 'string' ? tool.status : '',
        url: typeof tool.url === 'string' ? tool.url : '',
        repository: typeof tool.repository === 'string' ? tool.repository : '',
        launchedAt: typeof tool.launchedAt === 'string' ? tool.launchedAt : ''
      }));

    const months = (Array.isArray(root.months) ? root.months : [])
      .filter((m) => m && typeof m === 'object' && typeof m.month === 'string' && /^\d{4}-\d{2}$/.test(m.month))
      .map((m) => {
        const channels = (Array.isArray(m.channels) ? m.channels : [])
          .filter((ch) => ch && typeof ch === 'object')
          .map((ch) => {
            const name = typeof ch.name === 'string' && ch.name ? ch.name : '未命名渠道';
            const amt = finiteNum(ch.amount);
            if (amt !== null) {
              return { name, amount: Math.max(0, amt) };
            }
            const pct = finiteNum(ch.pct);
            if (pct !== null) {
              return { name, pct: clamp(pct, 0, 100) };
            }
            return null;
          }).filter(Boolean);

        const rawImpact = m.impact && typeof m.impact === 'object' ? m.impact : {};
        const posts = (Array.isArray(rawImpact.posts) ? rawImpact.posts : [])
          .filter((p) => p && typeof p === 'object')
          .map((p) => ({
            name: typeof p.name === 'string' ? p.name : '未命名内容',
            desc: typeof p.desc === 'string' ? p.desc : '',
            url: typeof p.url === 'string' ? p.url : '',
            publishedAt: typeof p.publishedAt === 'string' ? p.publishedAt : ''
          }));

        const followersVal = finiteNum(rawImpact.totalFollowers);
        const starsVal = finiteNum(rawImpact.totalStars);

        const sla = (Array.isArray(m.sla) ? m.sla : [])
          .filter((item) => item && typeof item === 'object')
          .map((item) => {
            const actualVal = finiteNum(item.actual);
            const targetVal = finiteNum(item.target);
            const warnVal = finiteNum(item.warnRatio);
            const failVal = finiteNum(item.failRatio);
            return {
              key: typeof item.key === 'string' ? item.key : '',
              name: typeof item.name === 'string' ? item.name : '健康指标',
              actual: actualVal !== null && actualVal >= 0 ? actualVal : null,
              target: targetVal !== null && targetVal >= 0 ? targetVal : 0,
              unit: typeof item.unit === 'string' && item.unit ? item.unit : '天',
              warnRatio: warnVal !== null ? clamp(warnVal, 0, 1) : 0.75,
              failRatio: failVal !== null ? clamp(failVal, 0, 1) : 0.5,
              pending: Boolean(item.pending)
            };
          });

        const rawWeight = m.weight && typeof m.weight === 'object' ? m.weight : {};
        const wLatest = finiteNum(rawWeight.latest);
        const wAvg = finiteNum(rawWeight.average);
        const wChange = finiteNum(rawWeight.change);
        const wDays = Number.isInteger(rawWeight.days) && rawWeight.days >= 0 ? rawWeight.days : 0;

        const dailyMap = new Map();
        const rawDaily = Array.isArray(m.healthDaily) ? m.healthDaily : [];
        for (const item of rawDaily) {
          if (!item || typeof item !== 'object' || typeof item.date !== 'string') continue;
          if (!/^\d{4}-\d{2}-\d{2}$/.test(item.date)) continue;
          const parsedDate = new Date(`${item.date}T00:00:00Z`);
          if (!Number.isFinite(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== item.date) continue;
          if (item.date.slice(0, 7) !== m.month) continue;
          const h = finiteNum(item.hours);
          const k = finiteNum(item.kcal);
          const w = finiteNum(item.weight);
          const hours = h !== null && h >= 0 && h <= 24 ? Math.round(h * 100) / 100 : null;
          const kcal = k !== null && k >= 0 && k <= 50000 ? Math.round(k) : null;
          const weight = w !== null && w >= 20 && w <= 300 ? Math.round(w * 10) / 10 : null;
          if (hours === null && kcal === null && weight === null) continue;
          const prev = dailyMap.get(item.date) || { date: item.date, hours: null, kcal: null, weight: null };
          if (hours !== null) prev.hours = hours;
          if (kcal !== null) prev.kcal = kcal;
          if (weight !== null) prev.weight = weight;
          dailyMap.set(item.date, prev);
        }
        const healthDaily = Array.from(dailyMap.values()).sort((a, b) => a.date.localeCompare(b.date));

        const cashflowAmt = finiteNum(m.cashflowAmount);
        const covPct = finiteNum(m.coveragePct);

        return {
          month: m.month,
          ...normalizeWork(m),
          missingIncome: m.cashflowAmount === null,
          label: typeof m.label === 'string' ? m.label : '',
          coveredDaysText: typeof m.coveredDaysText === 'string' ? m.coveredDaysText : '',
          cashflowAmount: cashflowAmt !== null ? Math.max(0, cashflowAmt) : null,
          coveragePct: covPct !== null ? Math.max(0, covPct) : null,
          channels,
          impact: {
            posts,
            totalFollowers: followersVal !== null ? Math.max(0, followersVal) : null,
            totalStars: starsVal !== null ? Math.max(0, starsVal) : null,
            followersNote: typeof rawImpact.followersNote === 'string' ? rawImpact.followersNote : ''
          },
          sla,
          weight: {
            latest: wLatest !== null && wLatest > 0 ? wLatest : null,
            average: wAvg !== null && wAvg > 0 ? wAvg : null,
            change: wChange,
            changeFrom: rawWeight.changeFrom === 'prevMonth' || rawWeight.changeFrom === 'monthStart'
              ? rawWeight.changeFrom
              : null,
            days: wDays
          },
          healthDaily
        };
      });

    return { meta, goals, openSourceAssets, months };
  }

  // Load progress data
  let rawData;
  try {
    const res = await fetch('./data/progress.json', { cache: 'no-store' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    rawData = await res.json();
  } catch (err) {
    const box = el('div', {
      style: { maxWidth: '600px', margin: '60px auto', padding: '24px', fontFamily: 'sans-serif' }
    }, [
      el('h2', { textContent: '无法加载 data/progress.json' }),
      el('p', {
        style: { marginTop: '8px', color: '#666' },
        textContent: '请通过本地静态服务器或 GitHub Pages 访问本页面（直接双击 file:// 会触发浏览器同源限制）。'
      })
    ]);
    document.body.replaceChildren(box);
    return;
  }

  const { meta, goals, openSourceAssets, months } = normalizeData(rawData);
  const currency = goals.currency;
  const monthlyBaseCents = toCents(goals.monthlyBaseTarget);
  const monthlyBase = fromCents(monthlyBaseCents);

  const fmtMoneyCents = (cents) => {
    const safe = Number.isFinite(cents) ? Math.round(cents) : 0;
    if (safe % 100 === 0) {
      return `${currency}${Math.round(safe / 100).toLocaleString('zh-CN')}`;
    }
    return `${currency}${(safe / 100).toLocaleString('zh-CN', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    })}`;
  };
  const fmtMoney = (n) => fmtMoneyCents(toCents(n));
  const fmtPct = (v) => {
    const safe = finiteNum(v) ?? 0;
    const rounded = Math.round(safe * 10) / 10;
    return Number.isInteger(rounded) ? `${rounded}%` : `${rounded.toFixed(1)}%`;
  };
  const calcPctFromCents = (amountCents, baseCents) => {
    if (baseCents <= 0) return 0;
    if (amountCents < baseCents) {
      return Math.min(99.9, Math.floor((amountCents * 1000) / baseCents) / 10);
    }
    return Math.round((amountCents * 1000) / baseCents) / 10;
  };
  const fmtTrimmed = (n) => {
    const r = Math.round(n * 10) / 10;
    return Number.isInteger(r) ? r.toLocaleString('zh-CN') : r.toLocaleString('zh-CN', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  };
  const fmtCompact = (v, prefix = '') => {
    const n = finiteNum(v) ?? 0;
    if (n === 0) return prefix ? `${prefix}0` : '0';
    if (n >= 1e8) return `${prefix}${fmtTrimmed(n / 1e8)}亿`;
    if (n >= 1e4) return `${prefix}${fmtTrimmed(n / 1e4)}万`;
    if (prefix) return fmtMoney(n);
    return Number.isInteger(n) ? n.toLocaleString('zh-CN') : fmtTrimmed(n);
  };
  const fmtTick = (v, prefix = '') => {
    const n = finiteNum(v) ?? 0;
    if (n === 0) return '0';
    if (n >= 1e8) return `${prefix}${fmtTrimmed(n / 1e8)}亿`;
    if (n >= 1e4) return `${prefix}${fmtTrimmed(n / 1e4)}万`;
    if (n >= 1e3) return `${prefix}${fmtTrimmed(n / 1e3)}千`;
    return `${prefix}${Number.isInteger(n) ? n.toLocaleString('zh-CN') : fmtTrimmed(n)}`;
  };
  // Compute clean Y-axis ticks using nice step sizes (1, 2, 5 × 10^n for integer counts; 1, 2, 2.5, 5 × 10^n for currency)
  const niceAxis = (rawMax, { integerOnly = false } = {}) => {
    const target = Math.max(1, rawMax * 1.12);
    const roughStep = target / 3;
    const exp = Math.floor(Math.log10(Math.max(roughStep, 1e-6)));
    const base = 10 ** exp;
    const niceMultipliers = integerOnly ? [1, 2, 5, 10] : [1, 2, 2.5, 5, 10];
    let step = null;
    for (const m of niceMultipliers) {
      const cand = Number((m * base).toPrecision(12));
      if (integerOnly && (!Number.isInteger(cand) || cand < 1)) continue;
      if (cand >= roughStep) {
        step = cand;
        break;
      }
    }
    if (step === null) step = Math.max(1, Math.ceil(roughStep));
    const count = Math.max(2, Math.ceil(target / step));
    const max = Number((step * count).toPrecision(12));
    const ticks = Array.from({ length: count + 1 }, (_, i) => Number((i * step).toPrecision(12)));
    return { step, max, ticks };
  };
  const estimateTextWidth = (str, fontSize = 11.5) => {
    let w = 0;
    for (const ch of String(str)) {
      w += ch.charCodeAt(0) > 127 ? fontSize : fontSize * 0.62;
    }
    return w;
  };

  const getMonthAmount = (m) => {
    if (m.missingIncome) return null;
    if (typeof m.cashflowAmount === 'number') {
      return Math.max(0, m.cashflowAmount);
    }
    if (Array.isArray(m.channels) && m.channels.some((c) => typeof c.amount === 'number')) {
      return fromCents(
        Math.max(0, m.channels.reduce((sum, c) => sum + toCents(c.amount), 0))
      );
    }
    if (m.coveragePct === null) return null;
    return fromCents(Math.max(0, Math.round((((finiteNum(m.coveragePct) ?? 0) / 100) * monthlyBaseCents))));
  };

  const getMonthPct = (m) => calcPctFromCents(toCents(getMonthAmount(m)), monthlyBaseCents);

  // Local preview never changes recorded amounts or the public dashboard.
  const sample = new URLSearchParams(location.search).get('demo');
  const demo = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)
    && sample !== null && sample.trim() !== '' && Number.isFinite(Number(sample)) && Number(sample) >= 0;
  if (demo) {
    document.body.classList.add('demo');
    $('demo-notice')?.classList.remove('hidden');
  }

  $('author').textContent = meta.author;
  const cleanedTitle = meta.title.replace(meta.author, '').replace(/^\s*·\s*/, '');
  $('site-title').textContent = cleanedTitle || '副业现金流进度仪表盘';
  $('site-subtitle').textContent = meta.subtitle;
  $('privacy-note').textContent = meta.privacyNote;
  $('updated-at').textContent = meta.updatedAt ? `更新于 ${meta.updatedAt}` : '暂无更新日期';
  $('sample-label').hidden = $('work-sample').hidden = !meta.sample;
  $('cashflow-formula').textContent = goals.cashflowFormula;
  $('footer-tagline').textContent = meta.tagline ? `${meta.author} · ${meta.tagline}` : meta.author;
  $('hero-title').textContent = '本月实际副业到账';

  const appendSafeExternalLink = (container, rawUrl, label) => {
    if (!rawUrl) return;
    const safe = safeHttpsUrl(rawUrl);
    if (safe) {
      container.append(el('a', {
        href: safe,
        target: '_blank',
        rel: 'noopener',
        textContent: label
      }));
    } else {
      container.append(el('span', { textContent: label.replace(/\s*↗$/, '') }));
    }
  };

  const footerLinks = $('footer-links');
  footerLinks.replaceChildren();
  appendSafeExternalLink(footerLinks, meta.links.insureGuide, '开源保险指南 ↗');
  appendSafeExternalLink(footerLinks, meta.links.github, 'GitHub 开源模板 ↗');
  footerLinks.append(el('a', { href: './admin/', textContent: '记录管理' }));

  // Month picker
  const picker = $('month-picker');
  const trigger = $('month-select');
  const menu = $('month-menu');
  let selectedMonth = months.length > 0 ? months[months.length - 1].month : null;

  function setMenuOpen(open) {
    menu.hidden = !open;
    trigger.setAttribute('aria-expanded', String(open));
    if (open) menu.querySelector('[aria-pressed="true"]')?.focus();
  }

  $('month-count').textContent = `共 ${months.length} 个月`;
  const monthButtons = months.slice().reverse().map(({ month }) => {
    const [year, number] = month.split('-');
    const label = `${year}年${Number(number)}月`;
    const button = el('button', { type: 'button', value: month }, [
      label,
      useIcon('check-bold')
    ]);
    button.addEventListener('click', () => {
      setMenuOpen(false);
      trigger.focus();
      if (month !== selectedMonth) renderMonth(month);
    });
    menu.append(button);
    return button;
  });

  if (months.length === 0) {
    $('current-month').textContent = '暂无月份';
    trigger.setAttribute('disabled', 'true');
    trigger.setAttribute('aria-label', '暂无可选月份');
  } else {
    trigger.addEventListener('click', () => setMenuOpen(menu.hidden));
    picker.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && !menu.hidden) {
        setMenuOpen(false);
        trigger.focus();
      } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        if (menu.hidden) return setMenuOpen(true);
        const offset = event.key === 'ArrowDown' ? 1 : -1;
        const index = monthButtons.indexOf(event.target);
        monthButtons[(index + offset + monthButtons.length) % monthButtons.length].focus();
      }
    });
    const closeOutsidePicker = (event) => {
      if (!menu.hidden && !picker.contains(event.target)) setMenuOpen(false);
    };
    document.addEventListener('pointerdown', closeOutsidePicker);
    document.addEventListener('focusin', closeOutsidePicker);
  }

  const shanghaiDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' });

  function healthPeriod(month, today = shanghaiDate.format(new Date())) {
    const [year, monthNumber] = month.split('-').map(Number);
    const days = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
    const currentMonth = today.slice(0, 7);
    const current = month === currentMonth;
    const elapsed = current ? Number(today.slice(8)) : month < currentMonth ? days : 0;
    let weekends = 0;
    for (let day = 1; day <= elapsed; day++) {
      const weekday = new Date(Date.UTC(year, monthNumber - 1, day)).getUTCDay();
      if (weekday === 0 || weekday === 6) weekends++;
    }
    return { elapsed, weekends, current, complete: elapsed === days };
  }

  const evalSlaStatus = (item, complete) => {
    if (item.pending || item.actual === null || item.actual === undefined) {
      return { code: 'pending', label: '待记录' };
    }
    if (item.actual >= item.target) return { code: 'ok', label: '已达标' };
    if (!complete) return { code: 'pending', label: '进行中' };
    const ratio = item.target > 0 ? item.actual / item.target : 1;
    if (ratio < item.failRatio) return { code: 'fail', label: '低于底线' };
    if (ratio < item.warnRatio) return { code: 'warn', label: '需关注' };
    return { code: 'ok', label: '正常' };
  };

  // Trend metric tabs (only show followers / stars when public summary data exists)
  const hasFollowersData = months.some((m) => m.impact.totalFollowers !== null);
  const hasStarsData = months.some((m) => m.impact.totalStars !== null);

  let activeTrendMetric = 'cashflow';
  const trendTabButtons = Array.from(document.querySelectorAll('#trend-tabs button'));
  trendTabButtons.forEach((btn) => {
    const metric = btn.dataset.metric;
    if (metric === 'followers') btn.hidden = !hasFollowersData;
    if (metric === 'stars') btn.hidden = !hasStarsData;
    btn.addEventListener('click', () => {
      if (btn.hidden || metric === activeTrendMetric) return;
      activeTrendMetric = metric;
      trendTabButtons.forEach((b) => b.setAttribute('aria-pressed', String(b === btn)));
      renderTrend();
    });
  });

  const chart = $('trend-chart');
  const trendLegend = $('trend-legend');

  const renderTrend = () => {
    if (months.length === 0) {
      $('trend-value').textContent = '—';
      $('trend-unit').textContent = '';
      $('trend-note').textContent = '暂无月度公开数据';
      if (trendLegend) {
        trendLegend.hidden = true;
        trendLegend.replaceChildren();
      }
      chart.replaceChildren(el('div', { className: 'chart-empty', textContent: '暂无月度趋势数据' }));
      return;
    }

    const activeMonth = months.find((x) => x.month === selectedMonth) || months[months.length - 1];

    const metricConfig = {
      cashflow: {
        label: '月度副业到账',
        unit: '/ 月',
        color: 'var(--c-steps)',
        target: monthlyBase,
        targetLabel: `目标 ${fmtMoney(monthlyBase)}`,
        getValue: (m) => getMonthAmount(m),
        formatHeadline: (v) => (v === null ? '—' : fmtMoney(v)),
        formatFull: (v) => (v === null ? '暂无数据' : fmtMoney(v)),
        formatTick: (v) => fmtTick(v, currency),
        formatBar: (v) => fmtCompact(v, currency),
        note: getMonthAmount(activeMonth) === null ? '到账未记录' : `共 ${months.length} 个月 · 本月进度 ${fmtPct(getMonthPct(activeMonth))}`
      },
      followers: {
        label: '公开平台合计粉丝数',
        unit: '粉丝',
        color: 'var(--c-sleep)',
        target: null,
        targetLabel: '',
        getValue: (m) => m.impact.totalFollowers,
        formatHeadline: (v) => (v === null ? '—' : Math.round(v).toLocaleString('zh-CN')),
        formatFull: (v) => (v === null ? '暂无数据' : `${Math.round(v).toLocaleString('zh-CN')} 粉丝`),
        formatTick: (v) => fmtTick(v),
        formatBar: (v) => fmtCompact(v),
        note: `公开平台合计 · 共 ${months.length} 个月`
      },
      stars: {
        label: '开源工具累计 Star',
        unit: 'Star',
        color: 'var(--c-workout)',
        target: null,
        targetLabel: '',
        getValue: (m) => m.impact.totalStars,
        formatHeadline: (v) => (v === null ? '—' : Math.round(v).toLocaleString('zh-CN')),
        formatFull: (v) => (v === null ? '暂无数据' : `${Math.round(v).toLocaleString('zh-CN')} Star`),
        formatTick: (v) => fmtTick(v),
        formatBar: (v) => fmtCompact(v),
        note: `历史月份取快照 · 共 ${months.length} 个月`
      }
    };

    const cfg = metricConfig[activeTrendMetric] || metricConfig.cashflow;
    const values = months.map((m) => cfg.getValue(m));
    const numericValues = values.filter((v) => v !== null);
    const activeVal = cfg.getValue(activeMonth);

    $('trend-value').textContent = cfg.formatHeadline(activeVal);
    $('trend-unit').textContent = activeVal === null ? '' : cfg.unit;
    $('trend-note').textContent = activeVal === null ? `${cfg.note} · 当月暂无数据` : cfg.note;

    // Dedicated legend row outside plot area so target text never collides with bar labels
    if (trendLegend) {
      if (cfg.target && cfg.target > 0) {
        trendLegend.hidden = false;
        trendLegend.replaceChildren(
          el('span', { className: 'chart-legend-line', 'aria-hidden': 'true' }),
          el('span', { textContent: cfg.targetLabel })
        );
      } else {
        trendLegend.hidden = true;
        trendLegend.replaceChildren();
      }
    }

    const rawMax = Math.max(cfg.target || 0, ...numericValues, 1);
    const axis = niceAxis(rawMax, { integerOnly: activeTrendMetric !== 'cashflow' });
    const ceilMax = axis.max;
    const tickLabels = axis.ticks.map((v) => cfg.formatTick(v));
    const maxTickW = Math.max(...tickLabels.map((t) => estimateTextWidth(t, 11)));

    const h = 176;
    const padL = Math.max(48, Math.ceil(maxTickW) + 14);
    const padR = 16;
    const padT = 24;
    const padB = 28;
    const containerW = chart.clientWidth || 460;
    const w = Math.max(containerW, padL + padR + months.length * 56);
    const plotW = w - padL - padR;
    const plotH = h - padT - padB;

    const svg = svgEl('svg', {
      width: w,
      height: h,
      role: 'img',
      'aria-label': `${cfg.label}月度柱状图，当前月 ${cfg.formatFull(activeVal)}`
    });

    // Horizontal gridlines & Y-axis ticks
    axis.ticks.forEach((tickVal, i) => {
      const f = ceilMax > 0 ? tickVal / ceilMax : 0;
      const y = padT + plotH * (1 - f);
      svg.append(
        svgEl('line', {
          x1: padL,
          y1: y,
          x2: w - padR,
          y2: y,
          stroke: 'var(--line)',
          'stroke-width': 1
        }),
        svgEl('text', {
          x: padL - 8,
          y: y + 4,
          'text-anchor': 'end',
          'font-size': 11,
          fill: 'var(--text-3)',
          textContent: tickLabels[i]
        })
      );
    });

    // Target dashed line only (label sits cleanly in .chart-legend above the chart)
    if (cfg.target && cfg.target > 0) {
      const ty = padT + plotH * (1 - cfg.target / ceilMax);
      svg.append(
        svgEl('line', {
          x1: padL,
          y1: ty,
          x2: w - padR,
          y2: ty,
          stroke: 'var(--text-3)',
          'stroke-width': 1.2,
          'stroke-dasharray': '4 4',
          opacity: 0.72
        })
      );
    }

    // Determine bar-top label visibility to avoid adjacent overlaps
    const step = plotW / months.length;
    const activeIndex = months.findIndex((m) => m.month === selectedMonth);
    const barW = Math.min(34, Math.max(12, step * 0.44));

    const barMeta = months.map((m, idx) => {
      const val = values[idx];
      const cx = padL + step * (idx + 0.5);
      const label = val === null ? '—' : cfg.formatBar(val);
      const labelW = estimateTextWidth(label, 11.5);
      return { idx, m, val, cx, label, labelW };
    });

    let hasOverlap = false;
    for (let i = 1; i < barMeta.length; i++) {
      const prev = barMeta[i - 1];
      const curr = barMeta[i];
      if (prev.cx + prev.labelW / 2 + 6 > curr.cx - curr.labelW / 2) {
        hasOverlap = true;
        break;
      }
    }

    const visibleLabelIndices = new Set();
    if (!hasOverlap) {
      barMeta.forEach((b) => visibleLabelIndices.add(b.idx));
    } else {
      const nonNull = barMeta.filter((b) => b.val !== null);
      if (nonNull.length > 0) {
        const first = nonNull[0];
        const last = nonNull[nonNull.length - 1];
        let maxBar = nonNull[0];
        for (const b of nonNull) {
          if (b.val > maxBar.val) maxBar = b;
        }
        visibleLabelIndices.add(maxBar.idx);
        const fitsWith = (candidate, existingIdx) => {
          const ex = barMeta[existingIdx];
          return Math.abs(candidate.cx - ex.cx) >= (candidate.labelW + ex.labelW) / 2 + 6;
        };
        if (fitsWith(first, maxBar.idx)) visibleLabelIndices.add(first.idx);
        if (
          last.idx !== first.idx
          && fitsWith(last, maxBar.idx)
          && (!visibleLabelIndices.has(first.idx) || fitsWith(last, first.idx))
        ) {
          visibleLabelIndices.add(last.idx);
        }
      }
      // Keep missing-month dash markers visible if they don't collide with kept numeric labels
      barMeta.filter((b) => b.val === null).forEach((b) => {
        const collides = Array.from(visibleLabelIndices).some((idx) => {
          const ex = barMeta[idx];
          return Math.abs(b.cx - ex.cx) < (b.labelW + ex.labelW) / 2 + 4;
        });
        if (!collides) visibleLabelIndices.add(b.idx);
      });
    }

    barMeta.forEach(({ idx, m, val, cx, label }) => {
      const isActive = idx === activeIndex;
      const [yr, mo] = m.month.split('-');
      const monthCn = `${yr}年${Number(mo)}月`;
      const barAriaLabel = `${monthCn}：${cfg.formatFull(val)}`;
      const children = [
        svgEl('title', { textContent: barAriaLabel })
      ];

      if (val === null) {
        // Missing month: no bar rect, render muted dash above baseline
        if (visibleLabelIndices.has(idx)) {
          children.push(
            svgEl('text', {
              x: cx,
              y: padT + plotH - 8,
              'text-anchor': 'middle',
              'font-size': 12,
              fill: 'var(--text-3)',
              textContent: '—'
            })
          );
        }
      } else {
        const barH = val > 0 ? Math.max(6, (val / ceilMax) * plotH) : 4;
        const y = padT + plotH - barH;
        children.push(
          svgEl('rect', {
            x: cx - barW / 2,
            y,
            width: barW,
            height: barH,
            rx: Math.min(8, barW / 2),
            fill: cfg.color,
            opacity: isActive ? 1 : 0.45
          })
        );
        if (visibleLabelIndices.has(idx)) {
          children.push(
            svgEl('text', {
              x: cx,
              y: y - 6,
              'text-anchor': 'middle',
              'font-size': 11.5,
              'font-weight': isActive ? 700 : 500,
              fill: isActive ? 'var(--text)' : 'var(--text-3)',
              textContent: label
            })
          );
        }
      }

      children.push(
        svgEl('text', {
          x: cx,
          y: h - 8,
          'text-anchor': 'middle',
          'font-size': 11.5,
          fill: isActive ? 'var(--text)' : 'var(--text-3)',
          'font-weight': isActive ? 600 : 400,
          textContent: m.month.slice(2)
        })
      );

      svg.append(svgEl('g', { role: 'img', 'aria-label': barAriaLabel }, children));
    });

    chart.replaceChildren(svg);
    if (w > containerW && activeIndex >= 0) {
      chart.scrollLeft = padL + (activeIndex + 0.5) * step - containerW / 2;
    }
  };

  if (typeof ResizeObserver !== 'undefined') {
    new ResizeObserver(renderTrend).observe(chart);
  }

  // Hero Ring animation & adaptive sizing
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const ringProgress = $('ring-progress');
  let ringAnim;
  reduceMotion.addEventListener?.('change', () => {
    ringAnim?.cancel();
    syncDailyCarouselAuto();
  });

  function renderHero(m, amount, pct) {
    const amountCents = Math.max(0, toCents(amount));
    const capped = Math.min(100, Math.max(0, pct));
    const amountText = amount === null ? '未记录' : fmtMoneyCents(amountCents);
    const targetText = fmtMoneyCents(monthlyBaseCents);
    const pctText = amount === null ? '—' : fmtPct(pct);

    const amtEl = $('cashflow-amount');
    amtEl.textContent = amountText;
    $('cashflow-target').textContent = targetText;

    // Adaptive sizing for large amounts & stacked hero layout when amount is very wide
    const heroCard = $('hero-card');
    const heroTotal = $('hero-total');
    if (heroCard) heroCard.classList.toggle('hero-wide', amountText.length >= 10);
    if (heroTotal) {
      heroTotal.classList.toggle('total-md', amountText.length >= 7 && amountText.length <= 9);
      heroTotal.classList.toggle('total-lg', amountText.length >= 10 && amountText.length <= 12);
      heroTotal.classList.toggle('total-xl', amountText.length >= 13);
    }

    const pctEl = $('cashflow-pct');
    pctEl.textContent = pctText;
    pctEl.classList.toggle('pct-md', pctText.length >= 5 && pctText.length <= 6);
    pctEl.classList.toggle('pct-sm', pctText.length >= 7 && pctText.length <= 8);
    pctEl.classList.toggle('pct-xs', pctText.length >= 9);

    const coveredAll = monthlyBaseCents > 0 && amountCents >= monthlyBaseCents;
    const surplusCents = Math.max(0, amountCents - monthlyBaseCents);
    const gapCents = Math.max(0, monthlyBaseCents - amountCents);
    const surplus = surplusCents > 0 ? `，超出 ${fmtMoneyCents(surplusCents)}` : '';
    $('next-goal').textContent = !m
      ? '暂无月度公开记录'
      : amount === null ? '本月尚无已公开的到账记录'
      : coveredAll
        ? `已达成 ${targetText} 目标${surplus}`
        : `距 ${targetText} 目标还差 ${fmtMoneyCents(gapCents)}`;

    const activeChannels = m && Array.isArray(m.channels)
      ? m.channels.filter((c) => toCents(c.amount) > 0).length
      : 0;
    $('active-channels').textContent = demo ? '模拟' : amount === null ? '—' : String(activeChannels);

    $('ring-svg').setAttribute(
      'aria-label',
      `到账进度 ${pctText}，当前 ${amountText}，目标 ${targetText}`
    );

    ringAnim?.cancel();
    const targetDash = `${capped} 100`;
    ringProgress.setAttribute('stroke-dasharray', targetDash);
    ringProgress.setAttribute('stroke-opacity', capped > 0 ? '1' : '0');
    if (capped > 0 && !reduceMotion.matches && typeof ringProgress.animate === 'function') {
      ringAnim = ringProgress.animate(
        [{ strokeDasharray: '0 100' }, { strokeDasharray: targetDash }],
        { duration: 760, easing: 'cubic-bezier(.22, .8, .24, 1)' }
      );
    }
  }

  // Recent Daily Time Carousel (Module 1 Right) & All Work Modal
  const DAILY_TIME_MAX_DAYS = 7;
  const DAILY_TIME_PAGE_SIZE = 3;
  const DAILY_TIME_AUTO_MS = 5000;

  const dailyTimeCard = $('daily-time-card');
  const dailyTimeList = $('daily-time-list');
  const dailyTimeMeta = $('daily-time-meta');
  const dailyTimeControls = $('daily-time-controls');
  const dailyTimePrev = $('daily-time-prev');
  const dailyTimeNext = $('daily-time-next');
  const dailyTimeDots = $('daily-time-dots');
  const btnAllWork = $('btn-all-work');
  const workModal = $('work-modal');
  const workModalDialog = workModal?.querySelector?.('.modal-dialog') || null;
  const workModalClose = $('work-modal-close');

  let dailyCarouselDays = [];
  let dailyCarouselPage = 0;
  let dailyCarouselTimer = null;
  let dailyCarouselHovered = false;
  let dailyCarouselFocused = false;
  let workModalTrigger = null;

  function stopDailyCarouselTimer() {
    if (dailyCarouselTimer !== null) {
      clearInterval(dailyCarouselTimer);
      dailyCarouselTimer = null;
    }
  }

  function shouldAutoRotateDailyCarousel() {
    return dailyCarouselDays.length > DAILY_TIME_PAGE_SIZE
      && !demo
      && !document.body.classList.contains('demo')
      && !dailyCarouselHovered
      && !dailyCarouselFocused
      && !document.body.classList.contains('capture-mode')
      && !reduceMotion.matches
      && (!workModal || workModal.hidden)
      && (!healthModal || healthModal.hidden)
      && typeof setInterval === 'function';
  }

  syncDailyCarouselAuto = () => {
    stopDailyCarouselTimer();
    if (!shouldAutoRotateDailyCarousel()) return;
    const totalPages = Math.ceil(dailyCarouselDays.length / DAILY_TIME_PAGE_SIZE);
    dailyCarouselTimer = setInterval(() => {
      if (!shouldAutoRotateDailyCarousel()) {
        stopDailyCarouselTimer();
        return;
      }
      dailyCarouselPage = (dailyCarouselPage + 1) % totalPages;
      renderDailyTimePage();
    }, DAILY_TIME_AUTO_MS);
  };

  renderDailyTimePage = () => {
    if (!dailyTimeList) return;
    dailyTimeList.replaceChildren();

    const totalDays = dailyCarouselDays.length;
    const needsCarousel = totalDays > DAILY_TIME_PAGE_SIZE;
    const totalPages = Math.max(1, Math.ceil(totalDays / DAILY_TIME_PAGE_SIZE));
    if (dailyCarouselPage >= totalPages) dailyCarouselPage = 0;
    const inCapture = document.body.classList.contains('capture-mode');

    dailyTimeList.classList.toggle('is-carousel', needsCarousel);

    if (totalDays === 0) {
      dailyTimeList.append(
        el('div', { className: 'daily-time-empty' }, [
          el('strong', { textContent: '本月暂无公开每日耗时' }),
          inCapture ? null : el('p', { textContent: '点击右上角「查看全部耗时」可查看本月对账摘要。' })
        ])
      );
      if (dailyTimeControls) dailyTimeControls.hidden = true;
      dailyTimeDots?.replaceChildren();
      return;
    }

    const start = dailyCarouselPage * DAILY_TIME_PAGE_SIZE;
    const pageDays = dailyCarouselDays.slice(start, start + DAILY_TIME_PAGE_SIZE);

    for (const day of pageDays) {
      const stages = [...new Set(day.tasks.map((t) => t.stage))].slice(0, 2);
      const summaryText = day.tasks.map((t) => t.summary).join(' · ');
      const pendingCount = day.tasks.filter((t) => t.pitfall?.resolved === false).length;
      const dayTotal = taskTime(day.tasks);

      const itemBtn = el('button', {
        type: 'button',
        className: 'daily-time-item',
        'data-date': day.date,
        'aria-label': inCapture
          ? `${day.date}，主动耗时 ${dayTotal}，${day.tasks.length} 项任务`
          : `${day.date}，主动耗时 ${dayTotal}，${day.tasks.length} 项任务，点击查看全部耗时`
      }, [
        el('div', { className: 'daily-time-row-top' }, [
          el('time', { datetime: day.date, className: 'daily-time-date num', textContent: day.date }),
          el('div', { className: 'daily-time-tags' }, [
            ...stages.map((s) => el('span', { className: 'stage daily-time-stage', textContent: s })),
            pendingCount > 0 ? el('small', { className: 'pending', textContent: `待解决 ${pendingCount}` }) : null
          ]),
          el('div', { className: 'daily-time-dur' }, [
            el('b', { className: 'num', textContent: dayTotal }),
            el('span', { textContent: `${day.tasks.length} 项` })
          ])
        ]),
        el('p', { className: 'daily-time-summary', textContent: summaryText })
      ]);
      if (inCapture) {
        itemBtn.disabled = true;
        itemBtn.setAttribute('aria-disabled', 'true');
        itemBtn.setAttribute('tabindex', '-1');
      }
      itemBtn.addEventListener('click', () => {
        if (document.body.classList.contains('capture-mode')) return;
        openWorkModal(itemBtn, day.date);
      });
      dailyTimeList.append(itemBtn);
    }

    if (dailyTimeControls) {
      dailyTimeControls.hidden = !needsCarousel;
    }
    if (dailyTimeDots) {
      if (!needsCarousel) {
        dailyTimeDots.replaceChildren();
      } else {
        // Reuse existing dot buttons when page count is unchanged so keyboard focus is preserved
        if (dailyTimeDots.children.length !== totalPages) {
          dailyTimeDots.replaceChildren();
          for (let i = 0; i < totalPages; i++) {
            const dot = el('button', {
              type: 'button',
              className: 'carousel-dot',
              'aria-label': `第 ${i + 1} 页`
            });
            dot.addEventListener('click', () => {
              if (i === dailyCarouselPage) return;
              dailyCarouselPage = i;
              renderDailyTimePage();
              syncDailyCarouselAuto();
            });
            dailyTimeDots.append(dot);
          }
        }
        for (let i = 0; i < dailyTimeDots.children.length; i++) {
          const dot = dailyTimeDots.children[i];
          const active = i === dailyCarouselPage;
          dot.setAttribute('aria-pressed', String(active));
          if (active) dot.setAttribute('aria-current', 'true');
          else dot.removeAttribute('aria-current');
        }
      }
    }
  };

  function renderDailyTime(days, totalTasks) {
    stopDailyCarouselTimer();
    dailyCarouselPage = 0;
    dailyCarouselDays = days.slice().reverse().slice(0, DAILY_TIME_MAX_DAYS);
    if (dailyTimeMeta) {
      if (days.length === 0) {
        dailyTimeMeta.textContent = '本月暂无公开耗时';
      } else if (days.length > DAILY_TIME_MAX_DAYS) {
        dailyTimeMeta.textContent = `展示最近 ${DAILY_TIME_MAX_DAYS} 天 · 本月共 ${days.length} 天 ${totalTasks} 项任务`;
      } else {
        dailyTimeMeta.textContent = `本月共 ${days.length} 天 · ${totalTasks} 项任务`;
      }
    }
    renderDailyTimePage();
    syncDailyCarouselAuto();
  }

  dailyTimePrev?.addEventListener('click', () => {
    if (dailyCarouselDays.length <= DAILY_TIME_PAGE_SIZE) return;
    const totalPages = Math.ceil(dailyCarouselDays.length / DAILY_TIME_PAGE_SIZE);
    dailyCarouselPage = (dailyCarouselPage - 1 + totalPages) % totalPages;
    renderDailyTimePage();
    syncDailyCarouselAuto();
  });

  dailyTimeNext?.addEventListener('click', () => {
    if (dailyCarouselDays.length <= DAILY_TIME_PAGE_SIZE) return;
    const totalPages = Math.ceil(dailyCarouselDays.length / DAILY_TIME_PAGE_SIZE);
    dailyCarouselPage = (dailyCarouselPage + 1) % totalPages;
    renderDailyTimePage();
    syncDailyCarouselAuto();
  });

  const pauseHover = () => {
    dailyCarouselHovered = true;
    syncDailyCarouselAuto();
  };
  const resumeHover = () => {
    dailyCarouselHovered = false;
    syncDailyCarouselAuto();
  };
  dailyTimeCard?.addEventListener('mouseenter', pauseHover);
  dailyTimeCard?.addEventListener('pointerenter', pauseHover);
  dailyTimeCard?.addEventListener('mouseleave', resumeHover);
  dailyTimeCard?.addEventListener('pointerleave', resumeHover);
  dailyTimeCard?.addEventListener('focusin', () => {
    dailyCarouselFocused = true;
    syncDailyCarouselAuto();
  });
  dailyTimeCard?.addEventListener('focusout', (event) => {
    if (event.relatedTarget && dailyTimeCard.contains?.(event.relatedTarget)) return;
    dailyCarouselFocused = false;
    syncDailyCarouselAuto();
  });

  // Income Sources Breakdown
  const channelColors = ['var(--c-steps)', 'var(--c-sleep)', 'var(--c-oxygen)', 'var(--c-body)'];

  function renderIncome(m, amount) {
    const stack = $('income-stack');
    const mix = $('channel-mix');
    stack.replaceChildren();
    mix.replaceChildren();

    if (!m || amount === null) {
      $('cashflow-days').textContent = '暂无收入来源记录';
      stack.setAttribute('aria-label', '暂无收入来源数据');
      mix.append(el('p', { className: 'empty-list', textContent: '暂无月度收入来源记录' }));
      return;
    }

    const coveredDays = monthlyBase > 0 ? Math.round((amount / monthlyBase) * 300) / 10 : 0;
    $('cashflow-days').textContent = m.coveredDaysText || `按当前进度可覆盖约 ${coveredDays} 天家庭开销`;

    const channels = m.channels;
    if (channels.length === 0) {
      stack.setAttribute('aria-label', '暂无收入来源数据');
      mix.append(el('p', { className: 'empty-list', textContent: '本月暂无渠道明细' }));
      return;
    }

    const totalChannelAmt = channels.reduce((s, c) => s + (typeof c.amount === 'number' ? Math.max(0, c.amount) : 0), 0);
    const summaryParts = [];

    channels.forEach((ch, idx) => {
      const color = channelColors[idx % channelColors.length];
      const hasAmount = typeof ch.amount === 'number';
      const safeAmt = hasAmount ? Math.max(0, ch.amount) : 0;
      const sharePct = hasAmount
        ? totalChannelAmt > 0
          ? clamp(Math.round((safeAmt / totalChannelAmt) * 100), 0, 100)
          : 0
        : clamp(Math.round(Number(ch.pct) || 0), 0, 100);

      summaryParts.push(`${ch.name} ${sharePct}%`);

      if (sharePct > 0) {
        stack.append(el('i', {
          className: 'income-stack-seg',
          style: { width: `${sharePct}%`, background: color }
        }));
      }

      const chip = el('div', { className: 'channel-chip' }, [
        el('div', { className: 'ch-head' }, [
          el('span', { className: 'ch-dot', style: { background: color }, 'aria-hidden': 'true' }),
          el('span', { textContent: ch.name })
        ]),
        el('div', { className: 'ch-val' }, [
          el('b', { className: 'num', textContent: hasAmount ? fmtMoney(safeAmt) : `${sharePct}%` }),
          hasAmount ? el('span', { className: 'ch-share num', textContent: `${sharePct}%` }) : null
        ])
      ]);
      mix.append(chip);
    });

    stack.setAttribute('aria-label', summaryParts.length ? `收入来源占比：${summaryParts.join('，')}` : '暂无收入来源数据');
  }

  // Mini SVG sparkline for health cards — ONLY uses public monthly summary values, NEVER daily data.
  // Never renders when fewer than 2 monthly summary points exist.
  function buildMonthlySparkline(monthlyValues, colorVar, label) {
    const points = monthlyValues.filter((v) => typeof v === 'number' && Number.isFinite(v));
    if (points.length < 2) return null;

    const w = 104;
    const h = 34;
    const pad = 4;
    const min = Math.min(...points);
    const max = Math.max(...points);
    const span = max - min || 1;

    const coords = points.map((v, i) => {
      const x = pad + (i / (points.length - 1)) * (w - pad * 2);
      const y = h - pad - ((v - min) / span) * (h - pad * 2);
      return [x, y];
    });

    const d = coords.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(1)} ${y.toFixed(1)}`).join(' ');
    const [lastX, lastY] = coords[coords.length - 1];

    return svgEl('svg', {
      class: 'metric-spark',
      viewBox: `0 0 ${w} ${h}`,
      role: 'img',
      'aria-label': `${label}近 ${points.length} 个月汇总趋势`
    }, [
      svgEl('path', {
        d,
        fill: 'none',
        stroke: colorVar,
        'stroke-width': 2.2,
        'stroke-linecap': 'round',
        'stroke-linejoin': 'round'
      }),
      svgEl('circle', {
        cx: lastX.toFixed(1),
        cy: lastY.toFixed(1),
        r: 3,
        fill: colorVar
      })
    ]);
  }

  // Clean inline stroke icons for the 4 health & family cards
  function healthStrokeIcon(key) {
    const attrs = {
      viewBox: '0 0 24 24',
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': 2,
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      'aria-hidden': 'true'
    };
    if (key === 'sleep') {
      return svgEl('svg', attrs, [
        svgEl('path', { d: 'M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z' })
      ]);
    }
    if (key === 'exercise') {
      return svgEl('svg', attrs, [
        svgEl('path', { d: 'M12 2c.5 3.5-2 5.5-2 8.5a4 4 0 0 0 8 0c0-3-2-5-2-8.5' }),
        svgEl('path', { d: 'M8.5 14.5A4.5 4.5 0 0 0 12 22a6 6 0 0 0 6-6c0-2-1-3.5-2-5' })
      ]);
    }
    if (key === 'family') {
      return svgEl('svg', attrs, [
        svgEl('path', { d: 'M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z' })
      ]);
    }
    return svgEl('svg', attrs, [
      svgEl('rect', { x: 3, y: 4, width: 18, height: 16, rx: 4 }),
      svgEl('path', { d: 'M8 10a4 4 0 0 1 8 0' }),
      svgEl('path', { d: 'M12 10l2-2' })
    ]);
  }

  const slaColorMap = {
    sleep: 'var(--c-sleep)',
    exercise: 'var(--c-heart)',
    family: 'var(--c-stress)',
    weight: 'var(--c-body)'
  };

  const statusChipClass = (code) => {
    if (code === 'ok') return 'chip chip-up';
    if (code === 'warn') return 'chip chip-warn';
    if (code === 'fail') return 'chip chip-down';
    if (code === 'tracked') return 'chip chip-tracked';
    return 'chip';
  };

  const formatWeightChange = (w) => {
    if (typeof w.change !== 'number' || !Number.isFinite(w.change)) return '';
    if (w.changeFrom !== 'prevMonth' && (Number(w.days) || 0) <= 1) return '';
    const prefix = w.changeFrom === 'prevMonth' ? '较上月' : '较月初';
    if (w.change === 0) return `${prefix} 持平`;
    const sign = w.change > 0 ? '+' : '';
    return `${prefix} ${sign}${w.change.toFixed(1)} kg`;
  };

  function renderHealth(m) {
    const grid = $('sla-grid');
    grid.replaceChildren();

    if (!m) {
      $('health-period').textContent = '暂无月度记录';
      grid.append(el('article', { className: 'card metric' }, [
        el('p', { className: 'metric-foot', textContent: '暂无健康与陪伴记录' })
      ]));
      $('circuit-banner').classList.add('hidden');
      return;
    }

    const period = healthPeriod(m.month);
    $('health-period').textContent = period.current ? '达标天数 / 已过天数（含今天）' : '达标天数 / 已过天数';

    const failedItems = [];

    m.sla.forEach((item) => {
      const weekendOnly = item.key === 'family';
      const elapsed = weekendOnly ? period.weekends : period.elapsed;
      const st = evalSlaStatus(item, period.complete);
      if (st.code === 'fail') failedItems.push(item.name);

      const color = slaColorMap[item.key] || 'var(--accent)';
      const monthlySeries = months.map((mo) => {
        const entry = mo.sla.find((s) => s.key === item.key);
        return entry ? entry.actual : null;
      });
      const spark = buildMonthlySparkline(monthlySeries, color, item.name);
      const isChartable = item.key === 'sleep' || item.key === 'exercise';
      const footText = `月目标 ${item.target} ${item.unit}${weekendOnly ? ' · 仅计周六和周日' : ''}`;

      const cardAttrs = {
        className: `card metric${isChartable ? ' metric-interactive' : ''} sla-${st.code}`,
        style: { '--c': color }
      };
      if (isChartable) {
        const valSummary = item.actual !== null ? `${item.actual} / ${elapsed} ${item.unit}` : '待记录';
        cardAttrs.role = 'button';
        cardAttrs.tabindex = '0';
        cardAttrs['aria-haspopup'] = 'dialog';
        cardAttrs['data-health-metric'] = item.key;
        cardAttrs['aria-label'] = `${item.name}，${valSummary}，${st.label}，${footText}，点击查看历史折线图`;
      }

      const footNode = isChartable
        ? el('div', { className: 'metric-foot-row' }, [
            el('p', { className: 'metric-foot', textContent: footText }),
            el('span', { className: 'metric-action-hint', 'aria-hidden': 'true' }, [
              '折线图',
              useIcon('arrow-right')
            ])
          ])
        : el('p', { className: 'metric-foot', textContent: footText });

      const card = el('article', cardAttrs, [
        el('div', { className: 'metric-head' }, [
          el('span', { className: 'metric-title' }, [
            el('span', { className: 'metric-ico' }, [healthStrokeIcon(item.key)]),
            item.name
          ]),
          el('span', { className: statusChipClass(st.code), textContent: st.label })
        ]),
        el('div', { className: 'metric-body' }, [
          el('div', { className: 'metric-val' }, [
            el('b', { className: 'num', textContent: item.actual !== null ? String(item.actual) : '--' }),
            el('span', { textContent: `/ ${elapsed} ${item.unit}` })
          ]),
          spark
        ]),
        footNode
      ]);

      if (isChartable) {
        card.addEventListener('click', () => openHealthModal(item.key, card));
        card.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            openHealthModal(item.key, card);
          }
        });
      }
      grid.append(card);
    });

    // 4th card: Weight
    const weight = m.weight;
    const hasWeight = weight.latest !== null;
    const weightDays = weight.days >= 1 ? weight.days : 1;
    const weightCode = hasWeight ? 'tracked' : 'pending';
    const weightTag = hasWeight ? `已记录 ${weightDays} 天` : '待记录';
    const changeText = formatWeightChange(weight);
    const weightDetails = hasWeight
      ? [
          weight.average !== null ? `月均 ${weight.average.toFixed(1)} kg` : '',
          changeText
        ].filter(Boolean).join(' · ') || '当月最新体重'
      : '当月最新体重 · 暂未打卡';

    const weightSeries = months.map((mo) => mo.weight.latest);
    const weightSpark = buildMonthlySparkline(weightSeries, slaColorMap.weight, '月度体重');

    const weightCard = el('article', {
      className: `card metric metric-interactive sla-${weightCode}`,
      style: { '--c': slaColorMap.weight },
      role: 'button',
      tabindex: '0',
      'aria-haspopup': 'dialog',
      'data-health-metric': 'weight',
      'aria-label': `本月体重，${hasWeight ? `${weight.latest.toFixed(1)} kg，${weightTag}，${weightDetails}` : '待记录'}，点击查看历史折线图`
    }, [
      el('div', { className: 'metric-head' }, [
        el('span', { className: 'metric-title' }, [
          el('span', { className: 'metric-ico' }, [healthStrokeIcon('weight')]),
          '本月体重'
        ]),
        el('span', { className: statusChipClass(weightCode), textContent: weightTag })
      ]),
      el('div', { className: 'metric-body' }, [
        el('div', { className: 'metric-val' }, [
          el('b', { className: 'num', textContent: hasWeight ? weight.latest.toFixed(1) : '--' }),
          el('span', { textContent: 'kg' })
        ]),
        weightSpark
      ]),
      el('div', { className: 'metric-foot-row' }, [
        el('p', { className: 'metric-foot', textContent: weightDetails }),
        el('span', { className: 'metric-action-hint', 'aria-hidden': 'true' }, [
          '折线图',
          useIcon('arrow-right')
        ])
      ])
    ]);
    weightCard.addEventListener('click', () => openHealthModal('weight', weightCard));
    weightCard.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        openHealthModal('weight', weightCard);
      }
    });
    grid.append(weightCard);

    const banner = $('circuit-banner');
    if (failedItems.length > 0) {
      $('circuit-banner-text').textContent = `本月「${failedItems.join('、')}」低于底线，下月减少内容产出。`;
      banner.classList.remove('hidden');
    } else {
      banner.classList.add('hidden');
    }
  }

  // Health Daily Trend Line Chart Modal
  const fmtHours = (v) => {
    const r = Math.round(v * 100) / 100;
    return String(r);
  };

  const healthMetricConfig = {
    sleep: {
      key: 'sleep',
      field: 'hours',
      title: '睡眠时长趋势',
      unit: '小时',
      color: 'var(--c-sleep)',
      target: 7,
      targetLabel: '目标线 > 7 小时',
      zeroBased: false,
      integerOnly: false,
      minSpan: 1,
      formatValue: (v) => `${fmtHours(v)} 小时`,
      formatShort: (v) => `${fmtHours(v)}h`,
      formatTick: (v) => `${Number.isInteger(v) ? v : Number(v.toFixed(1))}h`,
      isPass: (v) => v > 7
    },
    exercise: {
      key: 'exercise',
      field: 'kcal',
      title: '活动消耗趋势',
      unit: '千卡',
      color: 'var(--c-heart)',
      target: 600,
      targetLabel: '目标线 > 600 千卡',
      zeroBased: true,
      integerOnly: true,
      minSpan: 200,
      formatValue: (v) => `${Math.round(v).toLocaleString('zh-CN')} 千卡`,
      formatShort: (v) => `${Math.round(v).toLocaleString('zh-CN')}`,
      formatTick: (v) => fmtTick(v),
      isPass: (v) => v > 600
    },
    weight: {
      key: 'weight',
      field: 'weight',
      title: '体重趋势',
      unit: 'kg',
      color: 'var(--c-body)',
      target: null,
      targetLabel: '',
      zeroBased: false,
      integerOnly: false,
      minSpan: 1,
      formatValue: (v) => `${v.toFixed(1)} kg`,
      formatShort: (v) => `${v.toFixed(1)}`,
      formatTick: (v) => (Number.isInteger(v) ? String(v) : v.toFixed(1)),
      isPass: null
    }
  };

  function niceRangeAxis(values, { target = null, zeroBased = false, integerOnly = false, minSpan = 1 } = {}) {
    const all = target !== null ? [...values, target] : [...values];
    let rawMin = Math.min(...all);
    let rawMax = Math.max(...all);
    if (zeroBased) rawMin = Math.min(0, rawMin);
    const span = Math.max(rawMax - rawMin, minSpan);
    const pad = span * 0.16;
    const lo = zeroBased ? 0 : Math.max(0, rawMin - pad);
    const hi = rawMax + pad;
    const roughStep = Math.max(hi - lo, minSpan) / 4;
    const exp = Math.floor(Math.log10(Math.max(roughStep, 1e-6)));
    const base = 10 ** exp;
    const mults = [1, 2, 5, 10];
    let step = null;
    for (const m of mults) {
      const cand = Number((m * base).toPrecision(12));
      if (integerOnly && (!Number.isInteger(cand) || cand < 1)) continue;
      if (cand >= roughStep) {
        step = cand;
        break;
      }
    }
    if (step === null) step = Math.max(1, Math.ceil(roughStep));
    const min = zeroBased ? 0 : Math.max(0, Number((Math.floor(lo / step) * step).toPrecision(12)));
    let max = Number((Math.ceil(hi / step) * step).toPrecision(12));
    if (max <= min) max = Number((min + step * 2).toPrecision(12));
    const count = Math.max(2, Math.round((max - min) / step));
    const ticks = Array.from({ length: count + 1 }, (_, i) => Number((min + i * step).toPrecision(12)));
    return { min, max: ticks[ticks.length - 1], step, ticks };
  }

  function getHealthSeries(metricKey, scope) {
    const cfg = healthMetricConfig[metricKey];
    if (!cfg) return [];
    const targetMonths = scope === 'month'
      ? months.filter((m) => m.month === selectedMonth)
      : months.filter((m) => !selectedMonth || m.month <= selectedMonth);
    const byDate = new Map();
    for (const m of targetMonths) {
      for (const row of m.healthDaily || []) {
        const val = row[cfg.field];
        if (typeof val === 'number' && Number.isFinite(val)) {
          byDate.set(row.date, val);
        }
      }
    }
    return Array.from(byDate.entries())
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([date, value]) => ({ date, value }));
  }

  const healthModal = $('health-modal');
  const healthModalDialog = healthModal?.querySelector?.('.modal-dialog') || null;
  const healthModalClose = $('health-modal-close');
  const healthLineWrap = $('health-line-chart');
  const healthModalTabButtons = Array.from(document.querySelectorAll('#health-modal-tabs button'));
  const healthModalScopeWrap = $('health-modal-scope');
  const healthModalScopeButtons = Array.from(document.querySelectorAll('#health-modal-scope button'));

  let activeHealthMetric = 'weight';
  let activeHealthScope = 'all';
  let activeHealthDate = null;
  let healthModalTrigger = null;

  function updateReadout(cfg, point) {
    const readout = $('health-point-readout');
    if (!readout) return;
    if (!point) {
      readout.replaceChildren();
      return;
    }
    const parts = [
      el('span', { className: 'health-point-date', textContent: point.date }),
      el('span', { className: 'health-point-val num', style: { '--c': cfg.color }, textContent: cfg.formatValue(point.value) })
    ];
    if (cfg.isPass) {
      const passed = cfg.isPass(point.value);
      parts.push(el('span', {
        className: passed ? 'chip chip-up' : 'chip chip-warn',
        textContent: passed ? '已达标' : '未达标'
      }));
    }
    readout.replaceChildren(...parts);
  }

  function renderHealthModal() {
    if (!healthModal || healthModal.hidden) return;
    const cfg = healthMetricConfig[activeHealthMetric] || healthMetricConfig.weight;
    const points = getHealthSeries(cfg.key, activeHealthScope);

    const icoWrap = $('health-modal-ico');
    if (icoWrap) {
      icoWrap.style.setProperty('--c', cfg.color);
      icoWrap.replaceChildren(healthStrokeIcon(cfg.key));
    }
    const titleEl = $('health-modal-title');
    if (titleEl) titleEl.textContent = cfg.title;

    const subEl = $('health-modal-sub');
    if (subEl) {
      const rangeText = points.length >= 2
        ? `${points[0].date} 至 ${points[points.length - 1].date} · 有效记录 ${points.length} 天`
        : points.length === 1
          ? `${points[0].date} · 有效记录 1 天`
          : '暂无有效打卡记录';
      subEl.textContent = rangeText;
    }

    healthModalTabButtons.forEach((btn) => {
      btn.setAttribute('aria-pressed', String(btn.dataset.healthMetric === cfg.key));
    });

    if (healthModalScopeWrap) {
      const hasMultiMonths = months.length > 1;
      healthModalScopeWrap.hidden = !hasMultiMonths;
      if (!hasMultiMonths) activeHealthScope = 'all';
      healthModalScopeButtons.forEach((btn) => {
        btn.setAttribute('aria-pressed', String(btn.dataset.healthScope === activeHealthScope));
      });
    }

    // Summary stat boxes
    const statsWrap = $('health-modal-stats');
    if (statsWrap) {
      if (points.length === 0) {
        statsWrap.replaceChildren(
          ...[
            ['最新值', '—'],
            ['平均值', '—'],
            ['最高', '—'],
            ['最低', '—']
          ].map(([label, val]) =>
            el('div', { className: 'health-stat-box' }, [
              el('span', { textContent: label }),
              el('b', { className: 'num', textContent: val })
            ])
          )
        );
      } else {
        const vals = points.map((p) => p.value);
        const latest = vals[vals.length - 1];
        const avg = cfg.key === 'weight'
          ? Math.round(vals.reduce((s, n) => s + Math.round(n * 10), 0) / vals.length) / 10
          : cfg.key === 'sleep'
            ? Math.round(vals.reduce((s, n) => s + Math.round(n * 100), 0) / (vals.length * 10)) / 10
            : vals.reduce((s, n) => s + n, 0) / vals.length;
        const maxVal = Math.max(...vals);
        const minVal = Math.min(...vals);
        const fmtStat = (v) => (cfg.key === 'weight'
          ? `${v.toFixed(1)} kg`
          : cfg.key === 'exercise'
            ? `${Math.round(v).toLocaleString('zh-CN')} 千卡`
            : `${(Math.round(v * 10) / 10).toString()} 小时`);
        statsWrap.replaceChildren(
          ...[
            ['最新值', cfg.formatValue(latest)],
            ['平均值', fmtStat(avg)],
            ['最高', cfg.formatValue(maxVal)],
            ['最低', cfg.formatValue(minVal)]
          ].map(([label, val]) =>
            el('div', { className: 'health-stat-box' }, [
              el('span', { textContent: label }),
              el('b', { className: 'num', textContent: val })
            ])
          )
        );
      }
    }

    // Target reference line legend
    const legendEl = $('health-modal-legend');
    if (legendEl) {
      if (cfg.target !== null) {
        legendEl.hidden = false;
        legendEl.replaceChildren(
          el('span', { className: 'chart-legend-line', 'aria-hidden': 'true' }),
          el('span', { textContent: cfg.targetLabel })
        );
      } else {
        legendEl.hidden = true;
        legendEl.replaceChildren();
      }
    }

    const noteEl = $('health-modal-note');
    if (!healthLineWrap) return;

    if (points.length === 0) {
      updateReadout(cfg, null);
      if (noteEl) {
        noteEl.hidden = true;
        noteEl.textContent = '';
      }
      healthLineWrap.replaceChildren(
        el('div', { className: 'health-line-empty' }, [
          el('strong', { textContent: `暂无${cfg.title.replace('趋势', '')}记录` }),
          el('p', { textContent: '在记录管理中填写健康打卡并同步后，这里会自动展示按日期升序的历史折线图。' })
        ])
      );
      return;
    }

    const values = points.map((p) => p.value);
    const axis = niceRangeAxis(values, {
      target: cfg.target,
      zeroBased: cfg.zeroBased,
      integerOnly: cfg.integerOnly,
      minSpan: cfg.minSpan
    });
    const tickLabels = axis.ticks.map((v) => cfg.formatTick(v));
    const maxTickW = Math.max(...tickLabels.map((t) => estimateTextWidth(t, 11)));

    const h = 216;
    const multiYear = points[0].date.slice(0, 4) !== points[points.length - 1].date.slice(0, 4);
    const padL = Math.max(46, Math.ceil(maxTickW) + 14);
    const padR = multiYear ? 30 : 24;
    const padT = 22;
    const padB = 30;
    const containerW = healthLineWrap.clientWidth ? healthLineWrap.clientWidth - 18 : 580;
    const minPointGap = 36;
    const w = Math.max(containerW, padL + padR + Math.max(0, points.length - 1) * minPointGap);
    const plotW = w - padL - padR;
    const plotH = h - padT - padB;
    const ySpan = axis.max - axis.min || 1;
    const yOf = (v) => padT + plotH * (1 - (v - axis.min) / ySpan);

    const fmtDateAxis = (d) => (multiYear ? d.slice(2).replaceAll('-', '/') : d.slice(5).replace('-', '/'));

    const coords = points.map((p, idx) => {
      const cx = points.length === 1
        ? padL + plotW / 2
        : padL + (idx / (points.length - 1)) * plotW;
      const cy = yOf(p.value);
      return { idx, date: p.date, value: p.value, cx, cy };
    });

    const gradId = `health-area-grad-${cfg.key}`;
    const svg = svgEl('svg', {
      width: w,
      height: h,
      role: 'group',
      'aria-label': `${cfg.title}折线图，共 ${points.length} 条有效记录，最新 ${points[points.length - 1].date} 为 ${cfg.formatValue(points[points.length - 1].value)}`
    });

    svg.append(
      svgEl('defs', {}, [
        svgEl('linearGradient', { id: gradId, x1: '0', y1: '0', x2: '0', y2: '1' }, [
          svgEl('stop', { offset: '0%', 'stop-color': cfg.color, 'stop-opacity': '0.24' }),
          svgEl('stop', { offset: '100%', 'stop-color': cfg.color, 'stop-opacity': '0.01' })
        ])
      ])
    );

    // Horizontal gridlines & Y-axis ticks
    axis.ticks.forEach((tickVal, i) => {
      const y = yOf(tickVal);
      svg.append(
        svgEl('line', {
          x1: padL,
          y1: y,
          x2: w - padR,
          y2: y,
          stroke: 'var(--line)',
          'stroke-width': 1
        }),
        svgEl('text', {
          x: padL - 8,
          y: y + 4,
          'text-anchor': 'end',
          'font-size': 11,
          fill: 'var(--text-3)',
          textContent: tickLabels[i]
        })
      );
    });

    // Target dashed reference line (sleep 7h / exercise 600 kcal)
    if (cfg.target !== null && cfg.target >= axis.min && cfg.target <= axis.max) {
      const ty = yOf(cfg.target);
      svg.append(
        svgEl('line', {
          class: 'health-target-line',
          x1: padL,
          y1: ty,
          x2: w - padR,
          y2: ty,
          stroke: 'var(--text-3)',
          'stroke-width': 1.25,
          'stroke-dasharray': '4 4',
          opacity: 0.72
        })
      );
    }

    // Active vertical guide hairline
    const lastCoord = coords[coords.length - 1];
    const guideLine = svgEl('line', {
      class: 'health-guide-line',
      x1: lastCoord.cx.toFixed(1),
      y1: padT,
      x2: lastCoord.cx.toFixed(1),
      y2: padT + plotH,
      stroke: cfg.color,
      'stroke-width': 1,
      'stroke-dasharray': '3 3',
      opacity: 0.45
    });
    svg.append(guideLine);

    // Line & soft area fill when 2+ valid points exist
    if (coords.length >= 2) {
      const lineD = coords
        .map((pt, i) => `${i === 0 ? 'M' : 'L'}${pt.cx.toFixed(1)} ${pt.cy.toFixed(1)}`)
        .join(' ');
      const baseY = (padT + plotH).toFixed(1);
      const areaD = `${lineD} L${coords[coords.length - 1].cx.toFixed(1)} ${baseY} L${coords[0].cx.toFixed(1)} ${baseY} Z`;
      svg.append(
        svgEl('path', {
          class: 'health-area-path',
          d: areaD,
          fill: `url(#${gradId})`
        }),
        svgEl('path', {
          class: 'health-line-path',
          d: lineD,
          fill: 'none',
          stroke: cfg.color,
          'stroke-width': 2.5,
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round'
        })
      );
    }

    // X-axis date labels (collision-free)
    let lastLabelX = -Infinity;
    const minLabelGap = multiYear ? 64 : 50;
    const lastPt = coords[coords.length - 1];
    coords.forEach((pt, idx) => {
      const isFirst = idx === 0;
      const isLast = idx === coords.length - 1;
      const farFromPrev = pt.cx - lastLabelX >= minLabelGap;
      const farFromLast = isLast || (lastPt.cx - pt.cx >= minLabelGap);
      if (isFirst || isLast || (farFromPrev && farFromLast)) {
        lastLabelX = pt.cx;
        svg.append(
          svgEl('text', {
            x: pt.cx.toFixed(1),
            y: h - 9,
            'text-anchor': 'middle',
            'font-size': 11,
            fill: 'var(--text-3)',
            textContent: fmtDateAxis(pt.date)
          })
        );
      }
    });

    // Preserve keyboard focus target date if user was focused on a point before resize re-render
    const focusedPointDate = document.activeElement
      && healthLineWrap.contains?.(document.activeElement)
      && document.activeElement.getAttribute?.('data-date')
      ? document.activeElement.getAttribute('data-date')
      : null;

    // Interactive data point nodes
    const dotNodes = [];
    const ringNodes = [];
    const groupNodes = [];
    const setActivePoint = (idx) => {
      const pt = coords[idx];
      if (!pt) return;
      activeHealthDate = pt.date;
      guideLine.setAttribute('x1', pt.cx.toFixed(1));
      guideLine.setAttribute('x2', pt.cx.toFixed(1));
      dotNodes.forEach((dot, i) => {
        dot.setAttribute('r', i === idx ? '5.5' : '3.8');
      });
      ringNodes.forEach((ring, i) => {
        ring.setAttribute('opacity', i === idx ? '0.26' : '0');
      });
      updateReadout(cfg, pt);
    };

    coords.forEach((pt, idx) => {
      const ariaLabel = `${pt.date}：${cfg.formatValue(pt.value)}`;
      const halo = svgEl('circle', {
        cx: pt.cx.toFixed(1),
        cy: pt.cy.toFixed(1),
        r: 10,
        fill: cfg.color,
        opacity: 0
      });
      const dot = svgEl('circle', {
        class: 'health-point-dot',
        cx: pt.cx.toFixed(1),
        cy: pt.cy.toFixed(1),
        r: 3.8,
        fill: cfg.color,
        stroke: 'var(--surface)',
        'stroke-width': 2
      });
      const hit = svgEl('circle', {
        cx: pt.cx.toFixed(1),
        cy: pt.cy.toFixed(1),
        r: 14,
        fill: 'transparent'
      });
      ringNodes.push(halo);
      dotNodes.push(dot);

      const nodeChildren = [
        svgEl('title', { textContent: ariaLabel }),
        halo,
        dot,
        hit
      ];
      if (coords.length === 1) {
        nodeChildren.push(
          svgEl('text', {
            x: pt.cx.toFixed(1),
            y: Math.max(padT + 10, pt.cy - 12).toFixed(1),
            'text-anchor': 'middle',
            'font-size': 12,
            'font-weight': 700,
            fill: 'var(--text)',
            textContent: cfg.formatValue(pt.value)
          })
        );
      }

      const group = svgEl('g', {
        class: 'health-point-node',
        role: 'button',
        tabindex: '0',
        'data-date': pt.date,
        'aria-label': ariaLabel
      }, nodeChildren);
      group.addEventListener('pointerenter', () => setActivePoint(idx));
      group.addEventListener('click', () => setActivePoint(idx));
      group.addEventListener('focus', () => setActivePoint(idx));
      group.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          setActivePoint(idx);
        }
      });
      groupNodes.push(group);
      svg.append(group);
    });

    const preservedIdx = activeHealthDate
      ? coords.findIndex((pt) => pt.date === activeHealthDate)
      : -1;
    const initialIdx = preservedIdx >= 0 ? preservedIdx : coords.length - 1;
    healthLineWrap.replaceChildren(svg);
    if (focusedPointDate) {
      const focusIdx = coords.findIndex((pt) => pt.date === focusedPointDate);
      if (focusIdx >= 0) groupNodes[focusIdx]?.focus?.({ preventScroll: true });
    }
    setActivePoint(initialIdx);
    if (w > containerW) {
      if (preservedIdx >= 0) {
        const targetCx = coords[initialIdx].cx;
        healthLineWrap.scrollLeft = clamp(targetCx - containerW / 2, 0, w - containerW);
      } else {
        healthLineWrap.scrollLeft = w - containerW;
      }
    }

    if (noteEl) {
      if (points.length === 1) {
        noteEl.hidden = false;
        noteEl.textContent = '目前仅有 1 条有效记录，继续记录后将自动连成趋势折线。';
      } else {
        noteEl.hidden = false;
        noteEl.textContent = '提示：仅绘制有记录的日期，缺失日期自动跳过且不计为 0；悬停或点击节点可查看精确数值。';
      }
    }
  }

  const appRoot = document.querySelector?.('.app') || null;

  function getDialogFocusables(dialog) {
    if (!dialog || typeof dialog.querySelectorAll !== 'function') return [];
    return Array.from(dialog.querySelectorAll('button, summary, a[href], [tabindex]')).filter((node) => {
      if (node.disabled || node.hidden || node.getAttribute?.('tabindex') === '-1') return false;
      let cur = node;
      while (cur && cur !== dialog) {
        if (cur.hidden) return false;
        cur = cur.parentNode;
      }
      return true;
    });
  }

  function trapModalTab(event, dialog) {
    const focusables = getDialogFocusables(dialog);
    if (focusables.length === 0) {
      event.preventDefault?.();
      dialog?.focus?.();
      return;
    }
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    const active = document.activeElement;
    if (event.shiftKey) {
      if (active === first || !dialog.contains(active)) {
        event.preventDefault?.();
        last.focus();
      }
    } else if (active === last || !dialog.contains(active)) {
      event.preventDefault?.();
      first.focus();
    }
  }

  function setModalBackgroundLocked(locked) {
    document.body.classList.toggle('modal-open', locked);
    if (appRoot) {
      appRoot.inert = locked;
      if (locked) appRoot.setAttribute?.('aria-hidden', 'true');
      else appRoot.removeAttribute?.('aria-hidden');
    }
  }

  function openHealthModal(metricKey, triggerEl = null) {
    if (!healthModal || !healthMetricConfig[metricKey]) return;
    if (workModal && !workModal.hidden) closeWorkModal();
    activeHealthMetric = metricKey;
    activeHealthDate = null;
    healthModalTrigger = triggerEl;
    healthModal.hidden = false;
    setModalBackgroundLocked(true);
    syncDailyCarouselAuto();
    renderHealthModal();
    (healthModalClose || healthModalDialog)?.focus?.();
  }

  closeHealthModal = () => {
    if (!healthModal || healthModal.hidden) return;
    healthModal.hidden = true;
    if (!workModal || workModal.hidden) setModalBackgroundLocked(false);
    healthModalTrigger?.focus?.();
    healthModalTrigger = null;
    syncDailyCarouselAuto();
  };

  function openWorkModal(triggerEl = null, focusDate = null) {
    if (!workModal || document.body.classList.contains('capture-mode')) return;
    if (healthModal && !healthModal.hidden) closeHealthModal();
    if (focusDate) {
      $('work-filter')?.children[0]?.click();
    }
    workModalTrigger = triggerEl;
    workModal.hidden = false;
    setModalBackgroundLocked(true);
    syncDailyCarouselAuto();
    let targetDay = null;
    if ($('work-list')) {
      for (const node of Array.from($('work-list').children || [])) {
        node.classList?.remove('is-target');
      }
      if (focusDate) {
        targetDay = Array.from($('work-list').children || []).find(
          (node) => node.getAttribute?.('data-date') === focusDate
        ) || null;
        if (targetDay) {
          targetDay.classList?.add('is-target');
          targetDay.scrollIntoView?.({ block: 'start' });
          targetDay.focus?.({ preventScroll: true });
        }
      }
    }
    if (!targetDay) {
      (workModalClose || workModalDialog)?.focus?.();
    }
  }

  closeWorkModal = () => {
    if (!workModal || workModal.hidden) return;
    workModal.hidden = true;
    if (!healthModal || healthModal.hidden) setModalBackgroundLocked(false);
    workModalTrigger?.focus?.();
    workModalTrigger = null;
    syncDailyCarouselAuto();
  };

  btnAllWork?.addEventListener('click', () => openWorkModal(btnAllWork));
  workModalClose?.addEventListener('click', closeWorkModal);
  workModal?.addEventListener('click', (event) => {
    if (event.target === workModal) closeWorkModal();
  });

  healthModalClose?.addEventListener('click', closeHealthModal);
  healthModal?.addEventListener('click', (event) => {
    if (event.target === healthModal) closeHealthModal();
  });
  document.addEventListener('keydown', (event) => {
    const activeModal = healthModal && !healthModal.hidden
      ? { close: closeHealthModal, dialog: healthModalDialog }
      : workModal && !workModal.hidden
        ? { close: closeWorkModal, dialog: workModalDialog }
        : null;
    if (!activeModal) return;
    if (event.key === 'Escape') {
      activeModal.close();
      return;
    }
    if (event.key === 'Tab') {
      trapModalTab(event, activeModal.dialog);
    }
  });

  healthModalTabButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      const next = btn.dataset.healthMetric;
      if (!next || next === activeHealthMetric) return;
      activeHealthMetric = next;
      activeHealthDate = null;
      renderHealthModal();
    });
  });

  healthModalScopeButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      const next = btn.dataset.healthScope;
      if (!next || next === activeHealthScope) return;
      activeHealthScope = next;
      activeHealthDate = null;
      renderHealthModal();
    });
  });

  if (typeof ResizeObserver !== 'undefined' && healthLineWrap) {
    new ResizeObserver(() => {
      if (healthModal && !healthModal.hidden) renderHealthModal();
    }).observe(healthLineWrap);
  }

  // Content & Open Source
  function renderList(list, entries, emptyText, compact = false) {
    list.replaceChildren();
    if (!entries.length) {
      list.append(el('li', { className: 'empty-list', textContent: emptyText }));
      return;
    }

    for (const entry of entries) {
      const row = el('li');
      if (entry.date) {
        row.append(el('time', { datetime: entry.date, textContent: entry.date.replaceAll('-', '.') }));
      }
      const safeUrl = safeHttpsUrl(entry.url);
      if (safeUrl) {
        row.append(el('a', { href: safeUrl, target: '_blank', rel: 'noopener', textContent: entry.name }));
      } else {
        row.append(el('strong', { textContent: entry.name }));
      }
      if (!compact && entry.desc) {
        row.append(el('p', { textContent: entry.desc }));
      }
      if (!compact && entry.repository) {
        const safeRepo = safeHttpsUrl(entry.repository);
        if (safeRepo) {
          row.append(el('a', {
            href: safeRepo,
            target: '_blank',
            rel: 'noopener',
            textContent: 'GitHub 仓库'
          }));
        } else {
          row.append(el('span', { textContent: 'GitHub 仓库' }));
        }
      }
      list.append(row);
    }
  }

  function renderImpact(month) {
    const impact = month ? month.impact : { totalFollowers: null, totalStars: null, followersNote: '' };
    const newestFirst = (a, b) => b.date.localeCompare(a.date);
    const posts = month
      ? months
          .filter((m) => m.month <= month.month)
          .flatMap((m) => m.impact.posts.map((post) => ({
            ...post, date: post.publishedAt || m.month
          })))
          .reverse().sort(newestFirst)
      : [];
    const tools = openSourceAssets
      .filter((tool) => tool.status === 'live' && (!month || !tool.launchedAt || tool.launchedAt.slice(0, 7) <= month.month))
      .map((tool) => ({ ...tool, date: tool.launchedAt || '' }))
      .reverse().sort(newestFirst);

    $('total-posts').textContent = posts.length.toLocaleString('zh-CN');
    $('total-followers').textContent = impact.totalFollowers !== null ? impact.totalFollowers.toLocaleString('zh-CN') : '—';
    $('followers-badge').title = impact.followersNote || '公开平台合计';
    $('oss-count').textContent = String(tools.length);
    $('total-stars').textContent = impact.totalStars !== null ? impact.totalStars.toLocaleString('zh-CN') : '—';

    const previewSize = 3;
    renderList($('recent-posts'), posts.slice(0, previewSize), '暂无已发布内容', true);
    renderList($('recent-tools'), tools.slice(0, previewSize), '暂无已上线工具', true);
    renderList($('post-list'), posts, '暂无已发布内容');
    renderList($('tool-list'), tools, '暂无已上线工具');
  }

  const renderMonth = (monthKey) => {
    const demoAmountCents = demo ? Math.max(0, Math.round((monthlyBaseCents * Number(sample)) / 100)) : 0;

    if (months.length === 0) {
      $('month-stage').textContent = '';
      renderWork(null, null);
      const amount = demo ? fromCents(demoAmountCents) : null;
      const pct = demo ? calcPctFromCents(demoAmountCents, monthlyBaseCents) : 0;
      renderHero(null, amount, pct);
      renderIncome(null, amount);
      renderImpact(null);
      renderHealth(null);
      renderTrend();
      return;
    }

    const m = months.find((x) => x.month === monthKey) || months[months.length - 1];
    selectedMonth = m.month;

    for (const button of monthButtons) {
      const current = button.value === selectedMonth;
      button.setAttribute('aria-pressed', String(current));
      if (current) {
        $('current-month').textContent = button.textContent;
        trigger.setAttribute('aria-label', `选择月份，当前为 ${button.textContent}`);
      }
    }

    $('period-label').textContent = $('current-month').textContent;
    $('month-stage').textContent = challengeStage(m.month);
    renderWork(m, getMonthAmount(m));

    const amount = demo ? fromCents(demoAmountCents) : getMonthAmount(m);
    const pct = demo ? calcPctFromCents(demoAmountCents, monthlyBaseCents) : getMonthPct(m);

    renderHero(m, amount, pct);
    renderIncome(m, amount);
    renderImpact(m);
    renderHealth(m);
    renderTrend();
  };

  renderMonth(selectedMonth);
  if (!demo && new URLSearchParams(location.search).get('recording') === '1') setCaptureMode(true);
  if (['#overview', '#health', '#impact', '#posts', '#tools', '#cashflow-trend', '#income', '#trend'].includes(location.hash)) {
    $(location.hash.slice(1))?.scrollIntoView();
  }
})();
