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

  // Theme management: default follows prefers-color-scheme, manual toggle persists in localStorage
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

  const savedTheme = localStorage.getItem('sc-theme');
  const initialDark = savedTheme === 'dark' ? true : savedTheme === 'light' ? false : colorSchemeMedia.matches;
  applyTheme(initialDark);

  colorSchemeMedia.addEventListener?.('change', (e) => {
    const stored = localStorage.getItem('sc-theme');
    if (stored !== 'dark' && stored !== 'light') {
      applyTheme(e.matches);
    }
  });

  $('btn-theme')?.addEventListener('click', () => {
    const nextDark = document.documentElement.dataset.theme !== 'dark';
    applyTheme(nextDark);
    localStorage.setItem('sc-theme', nextDark ? 'dark' : 'light');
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
  const setCaptureMode = (on) => {
    document.body.classList.toggle('capture-mode', on);
    $('btn-exit-capture')?.classList.toggle('hidden', !on);
  };
  $('btn-capture')?.addEventListener('click', () => setCaptureMode(true));
  $('btn-exit-capture')?.addEventListener('click', () => setCaptureMode(false));

  // Load progress data
  let data;
  try {
    const res = await fetch('./data/progress.json', { cache: 'no-store' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    data = await res.json();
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

  const { meta, goals, openSourceAssets, months } = data;
  const currency = goals.currency || '¥';
  const expenseItems = Array.isArray(goals.expenseItems) ? goals.expenseItems : [];
  const monthlyBase =
    expenseItems.length > 0
      ? expenseItems.reduce((sum, item) => sum + (Number(item.amount) || 0), 0)
      : Number(goals.monthlyBaseTarget) || 10000;

  const fmtMoney = (n) => `${currency}${Math.round(Number(n) || 0).toLocaleString('zh-CN')}`;
  const fmtPct = (v) => {
    const rounded = Math.round((Number(v) || 0) * 10) / 10;
    return Number.isInteger(rounded) ? `${rounded}%` : `${rounded.toFixed(1)}%`;
  };
  const fmtCompact = (v, prefix = '') => {
    const n = Number(v) || 0;
    if (n === 0) return '0';
    if (n >= 10000) {
      const w = Math.round((n / 10000) * 10) / 10;
      return `${prefix}${Number.isInteger(w) ? w : w.toFixed(1)}万`;
    }
    if (n >= 1000) {
      const k = Math.round((n / 1000) * 10) / 10;
      return `${prefix}${Number.isInteger(k) ? k : k.toFixed(1)}千`;
    }
    return `${prefix}${Math.round(n)}`;
  };

  const getMonthAmount = (m) => {
    if (typeof m.cashflowAmount === 'number' && !Number.isNaN(m.cashflowAmount)) {
      return Math.max(0, m.cashflowAmount);
    }
    if (Array.isArray(m.channels) && m.channels.some((c) => typeof c.amount === 'number')) {
      return Math.max(
        0,
        m.channels.reduce((sum, c) => sum + (Number(c.amount) || 0), 0)
      );
    }
    return Math.max(0, ((Number(m.coveragePct) || 0) / 100) * monthlyBase);
  };

  const getMonthPct = (m) => {
    if (monthlyBase <= 0) return 0;
    return Math.round((getMonthAmount(m) / monthlyBase) * 1000) / 10;
  };

  // Local preview never changes recorded amounts or the public dashboard.
  const sample = new URLSearchParams(location.search).get('demo');
  const demo = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)
    && sample !== null && sample.trim() !== '' && Number.isFinite(Number(sample)) && Number(sample) >= 0;
  if (demo) {
    document.body.classList.add('demo');
    $('demo-notice')?.classList.remove('hidden');
  }

  $('author').textContent = meta.author;
  $('site-title').textContent = meta.title.replace(meta.author, '').replace(/^\s*·\s*/, '');
  $('site-subtitle').textContent = meta.subtitle;
  $('privacy-note').textContent = meta.privacyNote;
  $('updated-at').textContent = `更新于 ${meta.updatedAt}`;
  $('city').textContent = goals.city || '';
  $('cashflow-formula').textContent = goals.cashflowFormula;
  $('footer-tagline').textContent = `${meta.author} · ${meta.tagline}`;
  if (goals.cashflowTitle) {
    $('hero-title').textContent = goals.cashflowTitle;
  }

  const footerLinks = $('footer-links');
  footerLinks.replaceChildren();
  if (meta.links?.insureGuide) {
    footerLinks.append(el('a', {
      href: meta.links.insureGuide,
      target: '_blank',
      rel: 'noopener',
      textContent: 'EP01 开源保险指南 ↗'
    }));
  }
  if (meta.links?.github) {
    footerLinks.append(el('a', {
      href: meta.links.github,
      target: '_blank',
      rel: 'noopener',
      textContent: 'GitHub 开源模板 ↗'
    }));
  }
  footerLinks.append(el('a', { href: './admin/', textContent: '记录管理' }));

  // Month picker
  const picker = $('month-picker');
  const trigger = $('month-select');
  const menu = $('month-menu');
  let selectedMonth = months[months.length - 1].month;

  function setMenuOpen(open) {
    menu.hidden = !open;
    trigger.setAttribute('aria-expanded', String(open));
    if (open) menu.querySelector('[aria-pressed="true"]')?.focus();
  }

  $('month-count').textContent = `已记录 ${months.length} 个月`;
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
  const hasFollowersData = months.some(
    (m) => typeof m.impact?.totalFollowers === 'number' && Number.isFinite(m.impact.totalFollowers)
  );
  const hasStarsData = months.some(
    (m) => typeof m.impact?.totalStars === 'number' && Number.isFinite(m.impact.totalStars)
  );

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
  const renderTrend = () => {
    const activeMonth = months.find((x) => x.month === selectedMonth) || months[months.length - 1];

    const metricConfig = {
      cashflow: {
        label: '月度新增非工资现金流',
        unit: '/ 月',
        color: 'var(--c-steps)',
        target: monthlyBase,
        targetLabel: `目标 ${fmtMoney(monthlyBase)}`,
        getValue: (m) => getMonthAmount(m),
        formatHeadline: (v) => fmtMoney(v),
        formatTick: (v) => fmtCompact(v, currency),
        formatBar: (v) => fmtMoney(v),
        note: `已记录 ${months.length} 个月 · 本月覆盖率 ${fmtPct(getMonthPct(activeMonth))}`
      },
      followers: {
        label: '全平台累计粉丝数',
        unit: '粉丝',
        color: 'var(--c-sleep)',
        target: null,
        targetLabel: '',
        getValue: (m) => (typeof m.impact?.totalFollowers === 'number' ? Math.max(0, m.impact.totalFollowers) : 0),
        formatHeadline: (v) => Math.round(v).toLocaleString('zh-CN'),
        formatTick: (v) => fmtCompact(v),
        formatBar: (v) => fmtCompact(v),
        note: `全平台累计 · 已记录 ${months.length} 个月`
      },
      stars: {
        label: '开源工具累计 Star',
        unit: 'Star',
        color: 'var(--c-workout)',
        target: null,
        targetLabel: '',
        getValue: (m) => (typeof m.impact?.totalStars === 'number' ? Math.max(0, m.impact.totalStars) : 0),
        formatHeadline: (v) => Math.round(v).toLocaleString('zh-CN'),
        formatTick: (v) => fmtCompact(v),
        formatBar: (v) => Math.round(v).toLocaleString('zh-CN'),
        note: `历史月份取快照 · 已记录 ${months.length} 个月`
      }
    };

    const cfg = metricConfig[activeTrendMetric] || metricConfig.cashflow;
    const values = months.map((m) => cfg.getValue(m));
    const activeVal = cfg.getValue(activeMonth);

    $('trend-value').textContent = cfg.formatHeadline(activeVal);
    $('trend-unit').textContent = cfg.unit;
    $('trend-note').textContent = cfg.note;

    const h = 172;
    const padL = 48;
    const padR = 16;
    const padT = 22;
    const padB = 28;
    const containerW = chart.clientWidth || 460;
    const w = Math.max(containerW, padL + padR + months.length * 56);
    const plotW = w - padL - padR;
    const plotH = h - padT - padB;

    const rawMax = Math.max(cfg.target || 0, ...values, 1);
    const ceilMax = activeTrendMetric === 'cashflow'
      ? Math.max(monthlyBase * 1.2, Math.ceil(rawMax / 2000) * 2000)
      : Math.ceil((rawMax * 1.2) / 10) * 10;

    const svg = svgEl('svg', {
      width: w,
      height: h,
      role: 'img',
      'aria-label': `${cfg.label}月度柱状图，当前月 ${cfg.formatHeadline(activeVal)}`
    });

    // Gridlines
    [0, 0.5, 1].forEach((f) => {
      const y = padT + plotH * (1 - f);
      const tickVal = Math.round(ceilMax * f);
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
          textContent: cfg.formatTick(tickVal)
        })
      );
    });

    // Target dashed line for cashflow
    if (cfg.target && cfg.target > 0) {
      const ty = padT + plotH * (1 - cfg.target / ceilMax);
      svg.append(
        svgEl('line', {
          x1: padL,
          y1: ty,
          x2: w - padR,
          y2: ty,
          stroke: 'var(--text-3)',
          'stroke-width': 1,
          'stroke-dasharray': '4 4',
          opacity: 0.7
        }),
        svgEl('text', {
          x: w - padR,
          y: ty - 5,
          'text-anchor': 'end',
          'font-size': 11,
          'font-weight': 600,
          fill: 'var(--text-2)',
          textContent: cfg.targetLabel
        })
      );
    }

    // Bars
    const step = plotW / months.length;
    const activeIndex = months.findIndex((m) => m.month === selectedMonth);
    const barW = Math.min(34, Math.max(12, step * 0.44));

    months.forEach((m, idx) => {
      const val = values[idx];
      const cx = padL + step * (idx + 0.5);
      const barH = val > 0 ? Math.max(6, (val / ceilMax) * plotH) : 4;
      const y = padT + plotH - barH;
      const isActive = idx === activeIndex;

      const g = svgEl('g', {}, [
        svgEl('rect', {
          x: cx - barW / 2,
          y,
          width: barW,
          height: barH,
          rx: Math.min(8, barW / 2),
          fill: cfg.color,
          opacity: isActive ? 1 : 0.45
        }),
        svgEl('text', {
          x: cx,
          y: y - 6,
          'text-anchor': 'middle',
          'font-size': 11.5,
          'font-weight': isActive ? 700 : 500,
          fill: isActive ? 'var(--text)' : 'var(--text-3)',
          textContent: cfg.formatBar(val)
        }),
        svgEl('text', {
          x: cx,
          y: h - 8,
          'text-anchor': 'middle',
          'font-size': 11.5,
          fill: isActive ? 'var(--text)' : 'var(--text-3)',
          'font-weight': isActive ? 600 : 400,
          textContent: m.month.slice(2)
        })
      ]);
      svg.append(g);
    });

    chart.replaceChildren(svg);
    if (w > containerW && activeIndex >= 0) {
      chart.scrollLeft = padL + (activeIndex + 0.5) * step - containerW / 2;
    }
  };

  if (typeof ResizeObserver !== 'undefined') {
    new ResizeObserver(renderTrend).observe(chart);
  }

  // Hero Ring animation
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const ringProgress = $('ring-progress');
  let ringAnim;
  reduceMotion.addEventListener?.('change', () => ringAnim?.cancel());

  function renderHero(m, amount, pct, paidCount) {
    const capped = Math.min(100, Math.max(0, pct));
    $('cashflow-amount').textContent = fmtMoney(amount);
    $('cashflow-target').textContent = fmtMoney(monthlyBase);
    $('cashflow-pct').textContent = fmtPct(pct);

    const surplus = amount > monthlyBase ? `，结余 ${fmtMoney(amount - monthlyBase)}` : '';
    $('next-goal').textContent = amount >= monthlyBase
      ? `已覆盖 ${fmtMoney(monthlyBase)} 刚性底盘${surplus}`
      : `距 ${fmtMoney(monthlyBase)} 底盘还差 ${fmtMoney(monthlyBase - amount)}`;

    const activeChannels = Array.isArray(m.channels)
      ? m.channels.filter((c) => (Number(c.amount) || 0) > 0).length
      : 0;
    $('active-channels').textContent = demo ? '模拟' : String(activeChannels);
    $('lit-bills').textContent = `${paidCount}/${expenseItems.length}`;

    $('ring-svg').setAttribute(
      'aria-label',
      `家庭刚性月开销覆盖率 ${fmtPct(pct)}，当前 ${fmtMoney(amount)}，目标 ${fmtMoney(monthlyBase)}`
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

  // 8-Step Rigid Expenses Ladder
  const expenseIcons = {
    utilities: 'lightning-fill',
    groceries: 'carrot',
    daily: 'basket',
    commute: 'car',
    child: 'backpack',
    medical: 'first-aid-kit',
    social_security: 'shield-check',
    insurance: 'umbrella'
  };

  function renderExpenses(amount) {
    let cumulative = 0;
    let paidCount = 0;
    let foundCurrent = false;
    const list = $('expense-list');
    list.replaceChildren();

    expenseItems.forEach((item) => {
      const cost = Number(item.amount) || 0;
      const covered = Math.min(cost, Math.max(0, amount - cumulative));
      cumulative += cost;
      const done = cost > 0 && covered >= cost;
      const current = !done && !foundCurrent;
      if (done) paidCount++;
      if (current) foundCurrent = true;

      const ratioPct = cost > 0 ? Math.min(100, Math.round((covered / cost) * 100)) : 0;
      const badgeText = done ? '已点亮' : current ? (covered > 0 ? `进行中 ${ratioPct}%` : '下一项') : '待点亮';

      const li = el('li', {
        className: `expense-item${done ? ' paid' : current ? ' current' : ''}`
      });

      const stepIcon = el('span', { className: 'expense-step-ico', 'aria-hidden': 'true' }, [
        useIcon(done ? 'check-bold' : (expenseIcons[item.id] || 'receipt'))
      ]);

      const nameWrap = el('span', { className: 'expense-name' }, [
        item.name,
        el('span', { className: 'expense-badge', textContent: badgeText })
      ]);

      const row = el('div', { className: 'expense-row' }, [
        stepIcon,
        nameWrap,
        el('strong', { className: 'expense-amt num', textContent: fmtMoney(cost) })
      ]);

      const bar = el('div', { className: 'expense-bar', 'aria-hidden': 'true' }, [
        el('div', { className: 'expense-bar-fill', style: { width: `${ratioPct}%` } })
      ]);

      const summary = el('summary', {}, [row, bar]);

      const detail = el('div', { className: 'expense-detail' }, [
        item.desc ? el('p', { textContent: item.desc }) : null,
        el('p', {
          textContent: `已覆盖 ${fmtMoney(covered)} · 累计目标 ${fmtMoney(cumulative)}（${fmtPct((cumulative / monthlyBase) * 100)}）`
        })
      ]);

      li.append(el('details', {}, [summary, detail]));
      list.append(li);
    });

    $('expense-head-status').textContent = `已点亮 ${paidCount} / ${expenseItems.length} 项`;
    return { paidCount };
  }

  // Income Sources Breakdown
  const channelColors = ['var(--c-steps)', 'var(--c-sleep)', 'var(--c-oxygen)', 'var(--c-body)'];

  function renderIncome(m, amount) {
    const coveredDays = monthlyBase > 0 ? Math.round((amount / monthlyBase) * 300) / 10 : 0;
    $('cashflow-days').textContent = m.coveredDaysText || `按当前进度可覆盖约 ${coveredDays} 天家庭开销`;

    const channels = Array.isArray(m.channels) ? m.channels : [];
    const totalChannelAmt = channels.reduce((s, c) => s + (Number(c.amount) || 0), 0);

    const stack = $('income-stack');
    stack.replaceChildren();
    const mix = $('channel-mix');
    mix.replaceChildren();

    const summaryParts = [];

    channels.forEach((ch, idx) => {
      const color = channelColors[idx % channelColors.length];
      const hasAmount = typeof ch.amount === 'number';
      const sharePct = hasAmount
        ? totalChannelAmt > 0
          ? Math.round((ch.amount / totalChannelAmt) * 100)
          : 0
        : Number(ch.pct) || 0;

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
          el('b', { className: 'num', textContent: hasAmount ? fmtMoney(ch.amount) : `${sharePct}%` }),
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
    // weight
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
    const period = healthPeriod(m.month);
    $('health-period').textContent = period.current ? '达标天数 / 已过天数（含今天）' : '达标天数 / 已过天数';

    const grid = $('sla-grid');
    grid.replaceChildren();
    const failedItems = [];

    (m.sla || []).forEach((item) => {
      const weekendOnly = item.key === 'family';
      const elapsed = weekendOnly ? period.weekends : period.elapsed;
      const st = evalSlaStatus(item, period.complete);
      if (st.code === 'fail') failedItems.push(item.name);

      const color = slaColorMap[item.key] || 'var(--accent)';
      const monthlySeries = months.map((mo) => {
        const entry = (mo.sla || []).find((s) => s.key === item.key);
        return entry ? entry.actual : null;
      });
      const spark = buildMonthlySparkline(monthlySeries, color, item.name);

      const card = el('article', {
        className: `card metric sla-${st.code}`,
        style: { '--c': color }
      }, [
        el('div', { className: 'metric-head' }, [
          el('span', { className: 'metric-title' }, [
            el('span', { className: 'metric-ico' }, [healthStrokeIcon(item.key)]),
            item.name
          ]),
          el('span', { className: statusChipClass(st.code), textContent: st.label })
        ]),
        el('div', { className: 'metric-body' }, [
          el('div', { className: 'metric-val' }, [
            el('b', { className: 'num', textContent: item.actual ?? '--' }),
            el('span', { textContent: `/ ${elapsed} ${item.unit}` })
          ]),
          spark
        ]),
        el('p', {
          className: 'metric-foot',
          textContent: `月目标 ${item.target} ${item.unit}${weekendOnly ? ' · 仅计周六和周日' : ''}`
        })
      ]);
      grid.append(card);
    });

    // 4th card: Weight
    const weight = m.weight || { latest: null, average: null, change: null, changeFrom: null, days: 0 };
    const hasWeight = typeof weight.latest === 'number' && Number.isFinite(weight.latest);
    const weightDays = Number.isInteger(weight.days) && weight.days >= 1 ? weight.days : 1;
    const weightCode = hasWeight ? 'tracked' : 'pending';
    const weightTag = hasWeight ? `已记录 ${weightDays} 天` : '待记录';
    const changeText = formatWeightChange(weight);
    const weightDetails = hasWeight
      ? [
          typeof weight.average === 'number' && Number.isFinite(weight.average)
            ? `月均 ${weight.average.toFixed(1)} kg`
            : '',
          changeText
        ].filter(Boolean).join(' · ') || '当月最新体重'
      : '当月最新体重 · 暂未打卡';

    const weightSeries = months.map((mo) => mo.weight?.latest ?? null);
    const weightSpark = buildMonthlySparkline(weightSeries, slaColorMap.weight, '月度体重');

    const weightCard = el('article', {
      className: `card metric sla-${weightCode}`,
      style: { '--c': slaColorMap.weight }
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
      el('p', { className: 'metric-foot', textContent: weightDetails })
    ]);
    grid.append(weightCard);

    const banner = $('circuit-banner');
    if (failedItems.length > 0) {
      $('circuit-banner-text').textContent = `本月「${failedItems.join('、')}」低于底线，下月减少内容产出。`;
      banner.classList.remove('hidden');
    } else {
      banner.classList.add('hidden');
    }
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
      if (entry.url) {
        row.append(el('a', { href: entry.url, target: '_blank', rel: 'noopener', textContent: entry.name }));
      } else {
        row.append(el('strong', { textContent: entry.name }));
      }
      if (!compact && entry.desc) {
        row.append(el('p', { textContent: entry.desc }));
      }
      if (!compact && entry.repository) {
        row.append(el('a', {
          href: entry.repository,
          target: '_blank',
          rel: 'noopener',
          textContent: 'GitHub 仓库'
        }));
      }
      list.append(row);
    }
  }

  function renderImpact(month) {
    const impact = month.impact || {};
    const newestFirst = (a, b) => b.date.localeCompare(a.date);
    const posts = months
      .filter((m) => m.month <= month.month)
      .flatMap((m) => (m.impact?.posts || []).map((post) => ({
        ...post, date: post.publishedAt || m.month
      })))
      .reverse().sort(newestFirst);
    const tools = openSourceAssets
      .filter((tool) => tool.status === 'live' && (!tool.launchedAt || tool.launchedAt.slice(0, 7) <= month.month))
      .map((tool) => ({ ...tool, date: tool.launchedAt || '' }))
      .reverse().sort(newestFirst);

    $('total-posts').textContent = posts.length.toLocaleString('zh-CN');
    $('total-followers').textContent = impact.totalFollowers?.toLocaleString('zh-CN') ?? '—';
    $('followers-badge').title = impact.followersNote || '全平台累计';
    $('oss-count').textContent = String(tools.length);
    $('total-stars').textContent = impact.totalStars?.toLocaleString('zh-CN') ?? '—';

    const previewSize = 3;
    renderList($('recent-posts'), posts.slice(0, previewSize), '暂无已发布内容', true);
    renderList($('recent-tools'), tools.slice(0, previewSize), '暂无已上线工具', true);
    renderList($('post-list'), posts, '暂无已发布内容');
    renderList($('tool-list'), tools, '暂无已上线工具');
  }

  const renderMonth = (monthKey) => {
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

    const stage = m.stage || m.label || '';
    $('month-stage').textContent = stage;
    $('month-stage-sep').hidden = !stage;

    const amount = demo ? (monthlyBase * Number(sample)) / 100 : getMonthAmount(m);
    const pct = demo ? Number(sample) : getMonthPct(m);

    const { paidCount } = renderExpenses(amount);
    renderHero(m, amount, pct, paidCount);
    renderIncome(m, amount);
    renderImpact(m);
    renderHealth(m);
    renderTrend();
  };

  renderMonth(selectedMonth);
  if (['#posts', '#tools', '#impact', '#health', '#income', '#expenses', '#trend'].includes(location.hash)) {
    $(location.hash.slice(1))?.scrollIntoView();
  }
})();
