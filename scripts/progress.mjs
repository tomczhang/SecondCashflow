import { channels, repositoryPath, validate, validateWork, totalMinutes, weekend, shanghaiDay } from '../admin/model.js';
import template from '../data/progress.json' with { type: 'json' };

export async function starCount(path) {
  const headers = { 'User-Agent': 'SecondCashflow' };
  const token = typeof process.env.GITHUB_TOKEN === 'string' ? process.env.GITHUB_TOKEN.trim() : '';
  if (token) headers.Authorization = 'Bearer ' + token;
  const response = await fetch('https://api.github.com/repos/' + path, {
    headers, signal: AbortSignal.timeout(15000)
  });
  if (!response.ok) throw new Error('无法读取 GitHub 仓库，请检查公开仓库地址');
  const repo = await response.json();
  if (repo.private !== false || !Number.isSafeInteger(repo.stargazers_count) || repo.stargazers_count < 0) {
    throw new Error('Star 数无效');
  }
  return repo.stargazers_count;
}

const sum = values => [...values].reduce((total, n) => total + n, 0);

async function resolveCurrentStars(repos, stars, { current, history, previousRepoStars, previousRepos }) {
  const repoList = [...repos];
  if (repoList.length === 0) return { totalStars: 0, repoStarMap: new Map() };

  const results = await Promise.allSettled(repoList.map(repo => Promise.resolve().then(() => stars(repo))));
  const repoStarMap = new Map();
  let firstError = null;
  let hasUnresolvedFailure = false;

  for (let i = 0; i < repoList.length; i++) {
    const repo = repoList[i];
    const result = results[i];
    if (result.status === 'fulfilled') {
      repoStarMap.set(repo, result.value);
    } else if (previousRepoStars.has(repo)) {
      repoStarMap.set(repo, previousRepoStars.get(repo));
    } else {
      hasUnresolvedFailure = true;
      if (!firstError) firstError = result.reason;
    }
  }

  if (!hasUnresolvedFailure) {
    return { totalStars: sum(repoStarMap.values()), repoStarMap };
  }

  const sameRepoSet = previousRepos !== null &&
    previousRepos.size === repos.size &&
    repoList.every(repo => previousRepos.has(repo));
  if (sameRepoSet) {
    let fallbackTotal = history.get(current) ?? null;
    if (fallbackTotal === null) {
      const candidateMonths = [...history.entries()]
        .filter(([month, value]) => month <= current && value !== null)
        .sort(([a], [b]) => b.localeCompare(a));
      if (candidateMonths.length > 0) fallbackTotal = candidateMonths[0][1];
    }
    if (fallbackTotal !== null) {
      // Legacy fallback only knows totalStars; for multi-repo sets, do not emit partial fresh per-repo stars.
      const fallbackMap = repoList.length === 1 ? new Map([[repoList[0], fallbackTotal]]) : new Map();
      return { totalStars: fallbackTotal, repoStarMap: fallbackMap };
    }
  }

  throw firstError;
}

// Only the fields explicitly copied here may enter the public dashboard.
export async function progress(rows, { today = shanghaiDay(), previous = template, stars = starCount,
  challengeStart = template.meta.challengeStart ?? null, sample = false } = {}) {
  const { meta, goals } = template;
  if (challengeStart !== null && (typeof challengeStart !== 'string' ||
    !/^\d{4}-(0[1-9]|1[0-2])$/.test(challengeStart) || challengeStart < meta.startDate)) {
    throw new Error('挑战起点应为不早于记账起点的 YYYY-MM');
  }
  rows.forEach(validate);
  validateWork(rows);
  const current = today.slice(0, 7);
  if (current < meta.startDate) throw new Error('起始月份晚于当前月份');
  const months = [];
  const openSourceAssets = [];
  const repos = new Set();
  const followers = new Map();
  let prevWeightTenths = null;
  if (!previous || typeof previous !== 'object' || Array.isArray(previous) || !Array.isArray(previous.months)) {
    throw new Error('历史 Star 快照格式错误');
  }
  const history = new Map();
  for (const m of previous.months) {
    if (!m || typeof m !== 'object' || Array.isArray(m) ||
      typeof m.month !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(m.month) ||
      history.has(m.month) ||
      !m.impact || typeof m.impact !== 'object' || Array.isArray(m.impact)) {
      throw new Error('历史 Star 快照格式错误');
    }
    const value = m.impact.totalStars;
    if (value !== null && (!Number.isSafeInteger(value) || value < 0)) throw new Error('历史 Star 快照格式错误');
    history.set(m.month, value);
  }
  const previousRepoStars = new Map();
  let previousRepos = null;
  if (previous.openSourceAssets !== undefined) {
    if (!Array.isArray(previous.openSourceAssets)) throw new Error('历史 Star 快照格式错误');
    previousRepos = new Set();
    for (const asset of previous.openSourceAssets) {
      if (!asset || typeof asset !== 'object' || Array.isArray(asset)) {
        throw new Error('历史 Star 快照格式错误');
      }
      let repoPath = null;
      if (asset.repository !== undefined) {
        if (typeof asset.repository !== 'string') throw new Error('历史 Star 快照格式错误');
        try {
          repoPath = repositoryPath(asset.repository);
        } catch {
          throw new Error('历史 Star 快照格式错误');
        }
        previousRepos.add(repoPath);
      }
      if (asset.stars !== undefined && asset.stars !== null) {
        if (!Number.isSafeInteger(asset.stars) || asset.stars < 0 || !repoPath) {
          throw new Error('历史 Star 快照格式错误');
        }
        if (previousRepoStars.has(repoPath) && previousRepoStars.get(repoPath) !== asset.stars) {
          throw new Error('历史 Star 快照格式错误');
        }
        previousRepoStars.set(repoPath, asset.stars);
      }
    }
  }
  const byMonth = new Map();
  for (const row of rows) {
    if (row.date > today || row.visible !== true) continue;
    const key = row.date.slice(0, 7);
    if (key < meta.startDate && ['income', 'health', 'task', 'cost', 'review'].includes(row.type)) throw new Error('日期早于记账起始月份');
    const month = key < meta.startDate ? meta.startDate : key;
    if (!byMonth.has(month)) byMonth.set(month, []);
    byMonth.get(month).push(row);
  }

  for (let date = new Date(meta.startDate + '-01'); date.toISOString().slice(0, 7) <= current; date.setUTCMonth(date.getUTCMonth() + 1)) {
    const month = date.toISOString().slice(0, 7);
    const posts = [];
    const cents = new Map();
    let costCents = null;
    const tasksByDate = new Map();
    let review = null;
    const days = { sleep: new Map(), exercise: new Map(), family: new Map() };
    const weights = new Map();
    const dailyHealth = new Map();
    const entries = byMonth.get(month) || [];
    for (const row of entries.sort((a, b) => a.date.localeCompare(b.date))) {
      const { type, date: day } = row;
      switch (type) {
        case 'income':
          cents.set(row.channel, (cents.get(row.channel) ?? 0) + Math.round(row.amount * 100));
          break;
        case 'cost':
          costCents = (costCents ?? 0) + Math.round(row.amount * 100);
          break;
        case 'review':
          review = { approved: true, summary: row.summary ?? null, next: row.next ?? null };
          break;
        case 'task': {
          if (!tasksByDate.has(day)) tasksByDate.set(day, []);
          const pit = row.pitfall;
          tasksByDate.get(day).push({
            approved: true, summary: row.summary.trim(), stage: row.stage?.trim() ?? '其他',
            minutes: row.minutes ?? null, waitMinutes: row.waitMinutes ?? null,
            tools: (row.tools ?? []).map(tool => ({
              name: tool.name.trim(), use: tool.use.trim(), result: tool.result ?? null
            })),
            pitfall: pit ? { problem: pit.problem, tried: pit.tried ?? null,
              resolved: pit.resolved, avoid: pit.avoid ?? null } : null
          });
          break;
        }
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
          if (row.publishDaily === true && (hours != null || kcal != null || weightTenths != null)) {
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
    let totalStars;
    if (month === current) {
      const resolved = await resolveCurrentStars(repos, stars, {
        current, history, previousRepoStars, previousRepos
      });
      totalStars = resolved.totalStars;
      for (const asset of openSourceAssets) {
        const repoPath = repositoryPath(asset.repository);
        if (resolved.repoStarMap.has(repoPath)) asset.stars = resolved.repoStarMap.get(repoPath);
      }
    } else {
      totalStars = history.get(month) ?? null;
    }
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
    const workDays = [...tasksByDate].map(([date, tasks]) => ({ date, tasks, minutes: totalMinutes(tasks) }));
    const incomeCents = cents.size ? sum(cents.values()) : null;
    months.push({
      month, cashflowAmount: incomeCents == null ? null : incomeCents / 100,
      costAmount: costCents == null ? null : costCents / 100,
      netAmount: incomeCents == null || costCents == null ? null : (incomeCents - costCents) / 100,
      channels: channels.filter(name => cents.has(name)).map(name => ({ name, amount: cents.get(name) / 100 })),
      minutes: totalMinutes(workDays), workDays, review,
      impact: { posts, totalStars, totalFollowers: followers.size ? sum(followers.values()) : null },
      sla,
      weight,
      healthDaily
    });
  }
  const links = { ...meta.links };
  if (!openSourceAssets.some(t => t.url === links.insureGuide)) delete links.insureGuide;
  return { meta: { ...meta, ...(sample === true ? { sample: true } : {}), challengeStart, links, updatedAt: today }, goals, openSourceAssets, months };
}
