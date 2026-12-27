(async function () {
  const $ = (id) => document.getElementById(id);

  const setTheme = (dark) => {
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    $('theme-icon').setAttribute('href', dark ? 'icons.svg#sun' : 'icons.svg#moon');
    $('btn-theme').setAttribute('aria-label', dark ? '切换浅色主题' : '切换深色主题');
  };
  setTheme(localStorage.getItem('sc-theme') === 'dark');
  $('btn-theme').addEventListener('click', () => {
    setTheme(document.documentElement.dataset.theme !== 'dark');
    localStorage.setItem('sc-theme', document.documentElement.dataset.theme);
  });

  // Video capture mode toggle
  const setCaptureMode = (on) => {
    document.body.classList.toggle('capture-mode', on);
    $('btn-exit-capture').classList.toggle('hidden', !on);
  };
  $('btn-capture').addEventListener('click', () => setCaptureMode(true));
  $('btn-exit-capture').addEventListener('click', () => setCaptureMode(false));

  // Load progress data
  let data;
  try {
    const res = await fetch('./data/progress.json', { cache: 'no-store' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    data = await res.json();
  } catch (err) {
    document.body.innerHTML =
      '<div style="max-width:600px;margin:60px auto;padding:20px;font-family:sans-serif">' +
      '<h2>无法加载 data/progress.json</h2>' +
      '<p style="margin-top:8px;color:#666">请通过本地静态服务器或 GitHub Pages 访问本页面（直接双击 file:// 会触发浏览器同源限制）。</p>' +
      '</div>';
    return;
  }

  // Render static meta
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
    $('demo-notice').classList.remove('hidden');
  }

  $('author').textContent = meta.author;
  $('site-title').textContent = meta.title.replace(meta.author, '').replace(/^\s*·\s*/, '');
  $('site-subtitle').textContent = meta.subtitle;
  $('privacy-note').textContent = meta.privacyNote;
  $('updated-at').textContent = `更新于 ${meta.updatedAt}`;
  $('city').textContent = goals.city || '';
  $('cashflow-formula').textContent = goals.cashflowFormula;
  $('footer-tagline').textContent = `${meta.author} · ${meta.tagline}`;

  const footerLinks = $('footer-links');
  footerLinks.innerHTML = '';
  if (meta.links?.insureGuide) {
    footerLinks.innerHTML += `<a href="${meta.links.insureGuide}" target="_blank" rel="noopener">EP01 开源保险指南 ↗</a>`;
  }
  if (meta.links?.github) {
    footerLinks.innerHTML += `<a href="${meta.links.github}" target="_blank" rel="noopener">GitHub 开源模板 ↗</a>`;
  }

  const admin = document.createElement('a');
  admin.href = './admin/';
  admin.textContent = '记录管理';
  footerLinks.append(admin);

  const picker = $('month-picker');
  const trigger = $('month-select');
  const menu = $('month-menu');
  let selectedMonth = months[months.length - 1].month;

  function setMenuOpen(open) {
    menu.hidden = !open;
    trigger.setAttribute('aria-expanded', String(open));
    if (open) menu.querySelector('[aria-pressed="true"]').focus();
  }

  $('month-count').textContent = `已记录 ${months.length} 个月`;
  const monthButtons = months.slice().reverse().map(({ month }) => {
    const button = document.createElement('button');
    const [year, number] = month.split('-');
    button.type = 'button';
    button.value = month;
    button.innerHTML = '<svg aria-hidden="true"><use href="icons.svg#check-bold"/></svg>';
    button.prepend(`${year}年${Number(number)}月`);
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

  const chart = $('trend-chart');
  const renderTrendChart = () => {
    const h = 200;
    const padL = 48;
    const padR = 18;
    const padT = 22;
    const padB = 34;
    // Match the plot to its container without stretching text on wide screens.
    const w = Math.max(chart.clientWidth, padL + padR + months.length * 60);
    const plotW = w - padL - padR;
    const plotH = h - padT - padB;
    const maxVal = Math.max(20, ...months.map(getMonthPct));
    const ceilMax = Math.ceil(maxVal / 10) * 10;

    const gridLines = [0, 0.5, 1]
      .map((f) => {
        const y = padT + plotH * (1 - f);
        const val = Math.round(ceilMax * f);
        return `
          <line x1="${padL}" y1="${y}" x2="${w - padR}" y2="${y}" stroke="var(--border)" stroke-dasharray="${f === 0 ? '' : '3,3'}" />
          <text x="${padL - 8}" y="${y + 4}" text-anchor="end" font-size="13" fill="var(--text-muted)">${val}%</text>
        `;
      })
      .join('');

    const step = plotW / months.length;
    const activeIndex = months.findIndex((m) => m.month === selectedMonth);
    const barW = Math.min(46, step / 1.8);
    const bars = months
      .map((m, idx) => {
        const cx = padL + step * (idx + 0.5);
        const pct = Math.max(0, getMonthPct(m));
        const barH = Math.max(4, (pct / ceilMax) * plotH);
        const y = padT + plotH - barH;
        const isActive = idx === activeIndex;
        const fill = isActive ? 'var(--primary)' : 'var(--accent)';
        const opacity = isActive ? '1' : '0.55';
        return `
          <g>
            <rect x="${cx - barW / 2}" y="${y}" width="${barW}" height="${barH}" rx="5" fill="${fill}" opacity="${opacity}" />
            <text x="${cx}" y="${y - 6}" text-anchor="middle" font-size="14" font-weight="600" fill="var(--text)">${fmtPct(pct)}</text>
            <text x="${cx}" y="${h - 12}" text-anchor="middle" font-size="14" fill="var(--text-muted)">${m.month.slice(2)}</text>
          </g>
        `;
      })
      .join('');

    chart.innerHTML = `
      <svg width="${w}" height="${h}" role="img" aria-label="月度开销覆盖率趋势图">
        ${gridLines}
        ${bars}
      </svg>
    `;
    if (w > chart.clientWidth && activeIndex >= 0) {
      chart.scrollLeft = padL + (activeIndex + 0.5) * step - chart.clientWidth / 2;
    }
  };

  new ResizeObserver(renderTrendChart).observe(chart);

  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const water = $('water');
  let rise;
  reduceMotion.addEventListener('change', () => rise?.cancel());

  function renderGauge(amount, pct) {
    const level = Math.min(100, Math.max(0, pct));
    const reading = fmtPct(pct).slice(0, -1);
    $('cashflow-pct').textContent = reading;
    $('gauge').classList.toggle('compact', reading.length > 3);
    $('cashflow-amount').textContent = fmtMoney(amount);
    $('cashflow-target').textContent = fmtMoney(monthlyBase);

    // The steady waterline is the centre of the waves, measured from the bottom.
    rise?.cancel();
    water.style.setProperty('--level', level + '%');
    water.classList.toggle('still', level === 0);
    if (level > 0 && !reduceMotion.matches) {
      // Animate the level itself so the ripples flatten at the bottom and top.
      const frames = 'registerProperty' in CSS
        ? [{ '--level': '0%' }, { '--level': level + '%' }]
        : [{ transform: 'translateY(0)' }, { transform: `translateY(-${level}%)` }];
      rise = water.animate(frames, { duration: 1750, easing: 'cubic-bezier(.32, 0, .18, 1)' });
      if (level === 100) rise.onfinish = () => water.classList.add('still');
    }
  }

  const icons = {
    utilities: 'lightning-fill', groceries: 'carrot', daily: 'basket', commute: 'car',
    child: 'backpack', medical: 'first-aid-kit', social_security: 'shield-check', insurance: 'umbrella'
  };

  function renderExpenses(amount) {
    let cumulative = 0;
    let count = 0;
    let next = '';
    $('expense-list').innerHTML = expenseItems.map((item) => {
      const cost = Number(item.amount) || 0;
      const covered = Math.min(cost, Math.max(0, amount - cumulative));
      cumulative += cost;
      const done = covered >= cost;
      const current = !done && !next;
      if (done) count++;
      if (current) {
        const target = amount === 0 ? '第一笔账单' : item.name;
        next = `还差 ${fmtMoney(cost - covered)}，就能覆盖${target}`;
      }
      const progress = covered ? `已覆盖 ${Math.floor(covered / cost * 100)}%` : '下一项';
      return `
        <li class="${done ? 'paid' : current ? 'current' : ''}">
          <details>
            <summary>
              <span class="marker" aria-hidden="true">${done ? '<svg><use href="icons.svg#check-bold"/></svg>' : ''}</span>
              <svg class="bill-icon" aria-hidden="true"><use href="icons.svg#${icons[item.id] || 'receipt'}"/></svg>
              <span class="bill-label">${item.name}${current ? `<small>${progress}</small>` : ''}</span>
              <strong>${fmtMoney(cost)}</strong>
            </summary>
            <p>${item.desc || ''}</p>
            <p>已覆盖 ${fmtMoney(covered)} · 累计目标 ${fmtMoney(cumulative)}（${fmtPct(cumulative / monthlyBase * 100)}）</p>
          </details>
        </li>`;
    }).join('');
    $('expense-head-status').textContent = `已覆盖 ${count} / ${expenseItems.length} 项`;
    const surplus = amount > monthlyBase ? `，结余 ${fmtMoney(amount - monthlyBase)}` : '';
    $('next-goal').textContent = next || (amount >= monthlyBase
      ? `本月家庭账单已全部覆盖${surplus}`
      : `距离月目标还差 ${fmtMoney(monthlyBase - amount)}`);
  }

  function renderList(list, entries, emptyText, compact = false) {
    list.replaceChildren();
    if (!entries.length) {
      const empty = document.createElement('li');
      empty.className = 'empty-list';
      empty.textContent = emptyText;
      list.append(empty);
      return;
    }

    for (const entry of entries) {
      const row = document.createElement('li');
      if (entry.date) {
        const date = document.createElement('time');
        date.dateTime = entry.date;
        date.textContent = entry.date.replaceAll('-', '.');
        row.append(date);
      }
      const title = document.createElement(entry.url ? 'a' : 'strong');
      title.textContent = entry.name;
      if (entry.url) title.href = entry.url;
      row.append(title);
      if (!compact && entry.desc) {
        const description = document.createElement('p');
        description.textContent = entry.desc;
        row.append(description);
      }
      if (!compact && entry.repository) {
        const source = document.createElement('a');
        source.href = entry.repository;
        source.textContent = 'GitHub 仓库';
        row.append(source);
      }
      list.append(row);
    }
  }

  function renderImpact(month) {
    const impact = month.impact || {};
    // For entries sharing a month without exact dates, show the last addition first.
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
    $('oss-count').textContent = tools.length;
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
    const amount = demo ? monthlyBase * Number(sample) / 100 : getMonthAmount(m);
    const pct = demo ? Number(sample) : getMonthPct(m);
    renderGauge(amount, pct);
    renderExpenses(amount);
    const coveredDays = monthlyBase > 0 ? Math.round((amount / monthlyBase) * 300) / 10 : 0;
    $('cashflow-days').textContent = m.coveredDaysText || `可覆盖约 ${coveredDays} 天`;

    const totalChannelAmt = (m.channels || []).reduce((s, c) => s + (Number(c.amount) || 0), 0);
    $('channel-mix').innerHTML = (m.channels || [])
      .map((ch) => {
        const hasAmount = typeof ch.amount === 'number';
        const sharePct = hasAmount
          ? totalChannelAmt > 0
            ? Math.round((ch.amount / totalChannelAmt) * 100)
            : 0
          : Number(ch.pct) || 0;
        return `
        <div class="channel-chip">
          <div class="ch-name">${ch.name}</div>
          <div class="ch-val">
            ${hasAmount ? fmtMoney(ch.amount) : `${sharePct}%`}
            ${hasAmount ? `<span class="ch-share">${sharePct}%</span>` : ''}
          </div>
        </div>
      `;
      })
      .join('');

    renderImpact(m);

    const formatWeightChange = (w) => {
      if (typeof w.change !== 'number' || !Number.isFinite(w.change)) return '';
      const prefix = w.changeFrom === 'prevMonth' ? '较上月' : '较月初';
      if (w.change === 0) return `${prefix} 持平`;
      const sign = w.change > 0 ? '+' : '';
      return `${prefix} ${sign}${w.change.toFixed(1)} kg`;
    };

    const weight = m.weight || { latest: null, average: null, change: null, changeFrom: null, days: 0 };
    const hasWeight = typeof weight.latest === 'number' && Number.isFinite(weight.latest);
    const weightDays = Number.isInteger(weight.days) && weight.days >= 1 ? weight.days : 1;
    const weightCode = hasWeight ? 'tracked' : 'pending';
    const weightTag = hasWeight ? `已记录 ${weightDays} 天` : '待记录';
    const weightDetails = hasWeight
      ? [
          typeof weight.average === 'number' && Number.isFinite(weight.average) ? `月均 ${weight.average.toFixed(1)} kg` : '',
          formatWeightChange(weight)
        ].filter(Boolean).join(' · ') || '当月最新体重'
      : '当月最新体重 · 暂未打卡';

    // 3. SLA circuit-breaker lights
    const period = healthPeriod(m.month);
    $('health-period').textContent = period.current ? '达标天数 / 已过天数（含今天）' : '达标天数 / 已过天数';
    const failedItems = [];
    const slaCards = (m.sla || [])
      .map((item) => {
        const weekendOnly = item.key === 'family';
        const elapsed = weekendOnly ? period.weekends : period.elapsed;
        const st = evalSlaStatus(item, period.complete);
        if (st.code === 'fail') failedItems.push(item.name);
        return `
          <div class="sla-card sla-${st.code}">
            <div class="sla-head">
              <span class="sla-title">
                <i class="sla-dot ${st.code}"></i>
                ${item.name}
              </span>
              <span class="sla-tag ${st.code}">${st.label}</span>
            </div>
            <div class="sla-value">${item.actual ?? '--'}<span> / ${elapsed} ${item.unit}</span></div>
            <div class="sla-rule">月目标 ${item.target} ${item.unit}${weekendOnly ? ' · 仅计周六和周日' : ''}</div>
          </div>
        `;
      })
      .join('');
    const weightCard = document.createElement('div');
    weightCard.className = `sla-card sla-${weightCode}`;
    const weightHead = document.createElement('div');
    weightHead.className = 'sla-head';
    const weightTitle = document.createElement('span');
    weightTitle.className = 'sla-title';
    const weightDot = document.createElement('i');
    weightDot.className = `sla-dot ${weightCode}`;
    weightTitle.append(weightDot, '本月体重');
    const weightTagEl = document.createElement('span');
    weightTagEl.className = `sla-tag ${weightCode}`;
    weightTagEl.textContent = weightTag;
    weightHead.append(weightTitle, weightTagEl);
    const weightValueEl = document.createElement('div');
    weightValueEl.className = 'sla-value';
    const weightUnitEl = document.createElement('span');
    weightUnitEl.textContent = ' kg';
    weightValueEl.append(hasWeight ? weight.latest.toFixed(1) : '--', weightUnitEl);
    const weightRuleEl = document.createElement('div');
    weightRuleEl.className = 'sla-rule';
    weightRuleEl.textContent = weightDetails;
    weightCard.append(weightHead, weightValueEl, weightRuleEl);
    $('sla-grid').innerHTML = slaCards;
    $('sla-grid').append(weightCard);

    const banner = $('circuit-banner');
    if (failedItems.length > 0) {
      $('circuit-banner-text').textContent = `本月「${failedItems.join('、')}」低于底线，下月减少内容产出。`;
      banner.classList.remove('hidden');
    } else {
      banner.classList.add('hidden');
    }

    renderTrendChart();
  };

  renderMonth(selectedMonth);
  // Restore the anchor after the asynchronous data load changes the layout.
  if (['#posts', '#tools', '#impact', '#health', '#income', '#trend'].includes(location.hash)) {
    $(location.hash.slice(1)).scrollIntoView();
  }
})();
