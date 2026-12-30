import { channels, repositoryPath, validate, weekend, shanghaiDay } from '../admin/model.js';
import template from '../data/progress.json' with { type: 'json' };

export async function starCount(path) {
  const response = await fetch('https://api.github.com/repos/' + path, {
    headers: { 'User-Agent': 'SecondCashflow' }, signal: AbortSignal.timeout(15000)
  });
  if (!response.ok) throw new Error('无法读取 GitHub 仓库，请检查公开仓库地址');
  const repo = await response.json();
  if (repo.private !== false || !Number.isSafeInteger(repo.stargazers_count)) throw new Error('Star 数无效');
  return repo.stargazers_count;
}

const sum = values => [...values].reduce((total, n) => total + n, 0);

// Only the fields explicitly copied here may enter the public dashboard.
export async function progress(rows, { today = shanghaiDay(), previous = template, stars = starCount } = {}) {
  const { meta, goals } = template;
  const current = today.slice(0, 7);
  if (current < meta.startDate) throw new Error('起始月份晚于当前月份');
  const months = [];
  const openSourceAssets = [];
  const repos = new Set();
  const followers = new Map();
  let prevWeightTenths = null;
  const history = new Map(previous.months.map(m => [m.month, m.impact.totalStars]));
  const byMonth = new Map();
  for (const row of rows) {
    validate(row);
    if (row.date > today || (['posts', 'tools'].includes(row.type) && row.visible !== true)) continue;
    const key = row.date.slice(0, 7);
    if (key < meta.startDate && ['income', 'health'].includes(row.type)) throw new Error('日期早于记账起始月份');
    const month = key < meta.startDate ? meta.startDate : key;
    if (!byMonth.has(month)) byMonth.set(month, []);
    byMonth.get(month).push(row);
  }

  for (let date = new Date(meta.startDate + '-01'); date.toISOString().slice(0, 7) <= current; date.setUTCMonth(date.getUTCMonth() + 1)) {
    const month = date.toISOString().slice(0, 7);
    const posts = [];
    const cents = new Map(channels.map(name => [name, 0]));
    const days = { sleep: new Map(), exercise: new Map(), family: new Map() };
    const weights = new Map();
    const dailyHealth = new Map();
    const entries = byMonth.get(month) || [];
    for (const row of entries.sort((a, b) => a.date.localeCompare(b.date))) {
      const { type, date: day } = row;
      switch (type) {
        case 'income':
          cents.set(row.channel, cents.get(row.channel) + Math.round(row.amount * 100));
          break;
        case 'posts':
          posts.push({ name: row.name, publishedAt: day, url: row.url, desc: row.desc || '' });
          break;
        case 'tools':
          repos.add(repositoryPath(row.repository));
          openSourceAssets.push({ name: row.name, desc: row.desc || '', status: 'live',
            launchedAt: row.monthOnly ? day.slice(0, 7) : day,
            url: row.url || row.repository, repository: row.repository });
          break;
        case 'followers':
          followers.set(row.platform.trim(), row.count);
          break;
        case 'health': {
          const hours = row.hours != null ? Math.round(row.hours * 100) / 100 : null;
          const kcal = row.kcal != null ? Math.round(row.kcal) : null;
          const weightTenths = row.weight != null ? Math.round(row.weight * 10) : null;
          if (hours != null) days.sleep.set(day, hours > 7);
          if (kcal != null) days.exercise.set(day, kcal > 600);
          if (weightTenths != null) weights.set(day, weightTenths);
          if (row.family != null && weekend(day)) days.family.set(day, Boolean(row.family));
          if (hours != null || kcal != null || weightTenths != null) {
            const point = dailyHealth.get(day) || { date: day };
            if (hours != null) point.hours = hours;
            if (kcal != null) point.kcal = kcal;
            if (weightTenths != null) point.weight = weightTenths / 10;
            dailyHealth.set(day, point);
          }
          break;
        }
      }
    }
    const healthDaily = [...dailyHealth.values()].sort((a, b) => a.date.localeCompare(b.date));
    const totalStars = month === current
      ? sum(await Promise.all([...repos].map(stars)))
      : history.get(month) ?? null;
    const sla = template.months[0].sla.map(item => {
      const values = days[item.key];
      return { ...item, actual: values.size ? [...values.values()].filter(Boolean).length : null };
    });
    let weight = { latest: null, average: null, change: null, changeFrom: null, days: 0 };
    if (weights.size) {
      const values = [...weights.values()];
      const firstTenths = values[0];
      const latestTenths = values[values.length - 1];
      const average = Math.round(sum(values) / values.length) / 10;
      let change = null;
      let changeFrom = null;
      if (prevWeightTenths != null) {
        change = (latestTenths - prevWeightTenths) / 10;
        changeFrom = 'prevMonth';
      } else if (values.length >= 2) {
        change = (latestTenths - firstTenths) / 10;
        changeFrom = 'monthStart';
      }
      weight = { latest: latestTenths / 10, average, change, changeFrom, days: values.length };
      prevWeightTenths = latestTenths;
    } else {
      prevWeightTenths = null;
    }
    months.push({
      month, cashflowAmount: sum(cents.values()) / 100,
      channels: [...cents].map(([name, amount]) => ({ name, amount: amount / 100 })),
      impact: { posts, totalStars, totalFollowers: followers.size ? sum(followers.values()) : null },
      sla,
      weight,
      healthDaily
    });
  }
  const links = { ...meta.links };
  if (!openSourceAssets.some(t => t.url === links.insureGuide)) delete links.insureGuide;
  return { meta: { ...meta, links, updatedAt: today }, goals, openSourceAssets, months };
}
