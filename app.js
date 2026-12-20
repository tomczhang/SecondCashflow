(async function () {
  const $ = (id) => document.getElementById(id);

  // Theme init
  const savedTheme = localStorage.getItem('sc-theme');
  if (savedTheme) {
    document.documentElement.setAttribute('data-theme', savedTheme);
  } else if (window.matchMedia('(prefers-color-scheme: dark)').matches) {
    document.documentElement.setAttribute('data-theme', 'dark');
  }

  $('btn-theme').addEventListener('click', () => {
    const cur = document.documentElement.getAttribute('data-theme');
    const next = cur === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    localStorage.setItem('sc-theme', next);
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
  $('site-title').textContent = meta.title;
  $('site-subtitle').textContent = meta.subtitle;
  $('privacy-note').textContent = meta.privacyNote;
  $('updated-at').textContent = `更新于 ${meta.updatedAt}`;
  $('cashflow-title').textContent = goals.cashflowTitle;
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

  // Month selector (latest first)
  const select = $('month-select');
  months
    .slice()
    .reverse()
    .forEach((m) => {
      const opt = document.createElement('option');
      opt.value = m.month;
      opt.textContent = m.label || m.month;
      select.appendChild(opt);
    });

  const evalSlaStatus = (item) => {
    if (item.pending || item.actual === null || item.actual === undefined) {
      return { code: 'pending', label: '月底结算' };
    }
    const ratio = item.target > 0 ? item.actual / item.target : 1;
    if (ratio < item.failRatio) return { code: 'fail', label: '熔断红灯' };
    if (ratio < item.warnRatio) return { code: 'warn', label: '预警黄灯' };
    return { code: 'ok', label: '健康正常' };
  };

  const renderTrendChart = (allMonths, activeMonthKey) => {
    const wrap = $('trend-chart');
    const w = 440;
    const h = 200;
    const padL = 38;
    const padR = 18;
    const padT = 22;
    const padB = 34;
    const plotW = w - padL - padR;
    const plotH = h - padT - padB;
    const maxVal = Math.max(20, ...allMonths.map((m) => m.coveragePct || 0));
    const ceilMax = Math.ceil(maxVal / 10) * 10;

    const gridLines = [0, 0.5, 1]
      .map((f) => {
        const y = padT + plotH * (1 - f);
        const val = Math.round(ceilMax * f);
        return `
          <line x1="${padL}" y1="${y}" x2="${w - padR}" y2="${y}" stroke="var(--border)" stroke-dasharray="${f === 0 ? '' : '3,3'}" />
          <text x="${padL - 8}" y="${y + 4}" text-anchor="end" font-size="10.5" fill="var(--text-muted)">${val}%</text>
        `;
      })
      .join('');

    const count = allMonths.length;
    const barW = Math.min(46, Math.max(20, plotW / Math.max(count * 1.8, 3)));
    const step = count === 1 ? 0 : plotW / count;

    const bars = allMonths
      .map((m, idx) => {
        const cx = count === 1 ? padL + plotW / 2 : padL + step * idx + step / 2;
        const pct = Math.max(0, m.coveragePct || 0);
        const barH = Math.max(4, (pct / ceilMax) * plotH);
        const y = padT + plotH - barH;
        const isActive = m.month === activeMonthKey;
        const fill = isActive ? 'var(--primary)' : 'var(--accent)';
        const opacity = isActive ? '1' : '0.55';
        return `
          <g>
            <rect x="${cx - barW / 2}" y="${y}" width="${barW}" height="${barH}" rx="5" fill="${fill}" opacity="${opacity}" />
            <text x="${cx}" y="${y - 6}" text-anchor="middle" font-size="11" font-weight="600" fill="var(--text)">${pct}%</text>
            <text x="${cx}" y="${h - 12}" text-anchor="middle" font-size="11" fill="var(--text-muted)">${m.month.slice(2)}</text>
          </g>
        `;
      })
      .join('');

    const hint =
      count === 1
        ? `<text x="${padL + plotW / 2}" y="${padT + 14}" text-anchor="middle" font-size="11" fill="var(--text-muted)">每月底新增 1 条月度记录，自动连成长期曲线</text>`
        : '';

    wrap.innerHTML = `
      <svg viewBox="0 0 ${w} ${h}" width="100%" height="${h}" role="img" aria-label="月度开销覆盖率趋势图">
        ${gridLines}
        ${bars}
        ${hint}
      </svg>
    `;
  };

  const renderMonth = (monthKey) => {
    const m = months.find((x) => x.month === monthKey) || months[months.length - 1];
    $('stage-badge').textContent = m.stage || 'Build in Public';

    // 1. Primary progress bar
    const pct = Math.max(0, Math.min(100, Number(m.coveragePct) || 0));
    $('cashflow-pct').textContent = `${pct}%`;
    $('cashflow-days').textContent = m.coveredDaysText || '';
    $('cashflow-fill').style.width = `${pct}%`;

    $('cashflow-ticks').innerHTML = goals.cashflowMilestones
      .filter((ms) => ms.pct > 0 && ms.pct < 100)
      .map((ms) => `<span class="progress-tick" style="left:${ms.pct}%"></span>`)
      .join('');

    $('cashflow-milestones').innerHTML = goals.cashflowMilestones
      .map(
        (ms) =>
          `<span class="milestone-item ${pct >= ms.pct && (pct > 0 || ms.pct === 0) ? 'reached' : ''}">${ms.pct}% ${ms.label}</span>`
      )
      .join('');

    $('channel-mix').innerHTML = (m.channels || [])
      .map(
        (ch) => `
        <div class="channel-chip">
          <div class="ch-name">${ch.name}</div>
          <div class="ch-val">${ch.pct}%</div>
        </div>
      `
      )
      .join('');

    // 2. Open-source progress
    const liveCount = m.impact?.openSourceLive ?? openSourceAssets.filter((a) => a.status === 'live').length;
    const ossTarget = goals.openSourceTarget || 10;
    const ossPct = Math.min(100, Math.round((liveCount / ossTarget) * 100));
    $('oss-count').textContent = `${liveCount} / ${ossTarget}`;
    $('oss-pct').textContent = `${ossPct}%`;
    $('oss-fill').style.width = `${ossPct}%`;

    $('impact-kpis').innerHTML = `
      <div class="kpi-box">
        <div class="kpi-label">已上线开源手册/工具</div>
        <div class="kpi-val">${liveCount} 个</div>
        <div class="kpi-sub">目标 ${ossTarget} 个免费实用资产</div>
      </div>
      <div class="kpi-box">
        <div class="kpi-label">本月公开内容产出</div>
        <div class="kpi-val">${m.impact?.monthlyPosts ?? 0} 期</div>
        <div class="kpi-sub">坚持 80 分小满原则，不卷日更</div>
      </div>
      <div class="kpi-box">
        <div class="kpi-label">全网累计读者</div>
        <div class="kpi-val">${(m.impact?.totalFollowers ?? 0).toLocaleString()}</div>
        <div class="kpi-sub">${m.impact?.followersNote || ''}</div>
      </div>
    `;

    const statusMap = {
      live: { cls: 'status-live', text: '已上线' },
      building: { cls: 'status-building', text: '打磨中' },
      planned: { cls: 'status-planned', text: '规划中' }
    };

    $('asset-list').innerHTML = openSourceAssets
      .map((a) => {
        const st = statusMap[a.status] || statusMap.planned;
        const inner = `
          <div class="asset-top">
            <span class="asset-id">${a.id}</span>
            <span class="status-pill ${st.cls}">${st.text}</span>
          </div>
          <div class="asset-name">${a.name}${a.url ? ' ↗' : ''}</div>
          <div class="asset-desc">${a.desc}</div>
        `;
        return a.url
          ? `<a class="asset-item" href="${a.url}" target="_blank" rel="noopener">${inner}</a>`
          : `<div class="asset-item">${inner}</div>`;
      })
      .join('');

    // 3. SLA circuit-breaker lights
    const failedItems = [];
    $('sla-grid').innerHTML = (m.sla || [])
      .map((item) => {
        const st = evalSlaStatus(item);
        if (st.code === 'fail') failedItems.push(item.name);
        return `
          <div class="sla-card sla-${st.code}">
            <div class="sla-head">
              <span class="sla-title">
                <i class="sla-dot ${st.code}"></i>
                ${item.priority} ${item.name}
              </span>
              <span class="sla-tag ${st.code}">${st.label}</span>
            </div>
            <div class="sla-value">${item.actual ?? '--'} / ${item.target} ${item.unit}</div>
            <div class="sla-rule">${item.rule}</div>
            ${item.note ? `<div class="sla-note">${item.note}</div>` : ''}
          </div>
        `;
      })
      .join('');

    const banner = $('circuit-banner');
    if (failedItems.length > 0) {
      $('circuit-banner-text').textContent = `本月「${failedItems.join('、')}」跌破红线，下月强制减产修底盘。`;
      banner.classList.remove('hidden');
    } else {
      banner.classList.add('hidden');
    }

    // 4. Trend & Review
    renderTrendChart(months, m.month);
    $('review-title').textContent = `${m.label || m.month} · 复盘`;
    $('review-summary').textContent = m.review?.summary || '';
    $('review-done').innerHTML = (m.review?.done || []).map((t) => `<li>${t}</li>`).join('');
    $('review-next').innerHTML = (m.review?.next || []).map((t) => `<li>${t}</li>`).join('');
  };

  select.addEventListener('change', (e) => renderMonth(e.target.value));
  renderMonth(months[months.length - 1].month);
})();
