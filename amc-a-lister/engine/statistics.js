import { formatRuntime } from './format.js';

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export { formatRuntime };

/** Sum runtimes for one month. Movies without runtime_min are counted, not added. */
export function monthScreenTime(watches) {
  let totalRuntimeMin = 0;
  let runtimeCount = 0;
  let missingRuntime = 0;
  for (const watch of watches || []) {
    if (Number(watch.runtime_min) > 0) {
      totalRuntimeMin += Number(watch.runtime_min);
      runtimeCount += 1;
    } else {
      missingRuntime += 1;
    }
  }
  return { totalRuntimeMin, runtimeCount, missingRuntime };
}

export function monthScreenTimeLabel(stats) {
  const { totalRuntimeMin = 0, runtimeCount = 0, missingRuntime = 0 } = stats || {};
  if (!runtimeCount && !missingRuntime) return '';
  const parts = [];
  if (runtimeCount) parts.push(`Screen time ${formatRuntime(totalRuntimeMin)}`);
  if (missingRuntime) parts.push(`(${missingRuntime} without runtime)`);
  return parts.join(' ');
}

export function combineMonthScreenTimes(list) {
  return (list || []).reduce(
    (acc, stats) => ({
      totalRuntimeMin: acc.totalRuntimeMin + Number(stats?.totalRuntimeMin || 0),
      runtimeCount: acc.runtimeCount + Number(stats?.runtimeCount || 0),
      missingRuntime: acc.missingRuntime + Number(stats?.missingRuntime || 0),
    }),
    { totalRuntimeMin: 0, runtimeCount: 0, missingRuntime: 0 },
  );
}

/** Map of charge-month (`YYYY-MM-01`) → screen-time stats for in-theater watches. */
export function buildMonthScreenTimes(watches) {
  const groups = new Map();
  for (const watch of watches || []) {
    const month = monthKey(watch.watched_on);
    if (!month) continue;
    if (!groups.has(month)) groups.set(month, []);
    groups.get(month).push(watch);
  }
  const out = new Map();
  for (const [month, list] of groups) {
    out.set(month, monthScreenTime(list));
  }
  return out;
}

function monthKey(value) {
  const match = /^(\d{4})-(\d{2})/.exec(String(value || ''));
  return match ? `${match[1]}-${match[2]}-01` : null;
}

export function buildTheaterStats(watches) {
  return groupedWatchStats(watches, {
    keyFor: (watch) => normalizeGroup(watch.location, 'Unknown theater'),
    labelFor: (watch) => cleanLabel(watch.location, 'Unknown theater'),
    exclude: (watch) => /N\/A/i.test(String(watch.location || '')),
  }).map((row) => ({ ...row, location: row.label }));
}

export function buildFormatStats(watches) {
  return groupedWatchStats(watches, {
    keyFor: (watch) => normalizeGroup(watch.format, 'Standard'),
    labelFor: (watch) => cleanLabel(watch.format, 'Standard'),
  }).map((row) => ({ ...row, format: row.label }));
}

export function buildDayStats(watches) {
  const rows = DAY_NAMES.map((day, dayIndex) => ({
    day,
    dayIndex,
    count: 0,
    ratingSum: 0,
    ratedCount: 0,
  }));

  for (const watch of watches) {
    const dayIndex = dayIndexFor(watch.watched_on);
    if (dayIndex == null) continue;
    const row = rows[dayIndex];
    row.count += 1;
    if (hasRating(watch)) {
      row.ratingSum += Number(watch.rating);
      row.ratedCount += 1;
    }
  }

  const total = rows.reduce((sum, row) => sum + row.count, 0);
  return rows
    .filter((row) => row.count > 0)
    .map((row) => ({
      day: row.day,
      dayIndex: row.dayIndex,
      count: row.count,
      share: total ? row.count / total : 0,
      avgRating: average(row.ratingSum, row.ratedCount),
    }))
    .sort((a, b) => b.count - a.count || a.dayIndex - b.dayIndex);
}

export function buildHabitStats(watches) {
  const uniqueTitles = new Set();
  let totalRuntimeMin = 0;
  let runtimeCount = 0;
  let soloCount = 0;
  let weekendCount = 0;

  for (const watch of watches) {
    uniqueTitles.add(movieKey(watch));
    if (Number(watch.runtime_min) > 0) {
      totalRuntimeMin += Number(watch.runtime_min);
      runtimeCount += 1;
    }
    if (watch.saw_alone) soloCount += 1;
    const day = dayIndexFor(watch.watched_on);
    if (day === 0 || day === 6) weekendCount += 1;
  }

  const total = watches.length;
  const repeatScreenings = Math.max(0, total - uniqueTitles.size);
  return {
    total,
    totalRuntimeMin,
    runtimeCount,
    soloCount,
    soloShare: total ? soloCount / total : 0,
    weekendCount,
    weekendShare: total ? weekendCount / total : 0,
    uniqueTitles: uniqueTitles.size,
    repeatScreenings,
    repeatShare: total ? repeatScreenings / total : 0,
  };
}

/** Latest unique posters from theater watches, newest first. */
export function recentWatchPosters(watches, limit = 3) {
  const cap = Math.max(0, Number(limit) || 0);
  const out = [];
  const seen = new Set();
  const sorted = [...(watches || [])]
    .filter((watch) => watch && watch.in_theaters !== false)
    .sort((a, b) => String(b.watched_on || '').localeCompare(String(a.watched_on || '')));
  for (const watch of sorted) {
    const path = watch.poster_path;
    if (!path || seen.has(path)) continue;
    seen.add(path);
    out.push({
      title: watch.title || '',
      tmdb_id: watch.tmdb_id || null,
      poster_path: path,
    });
    if (out.length >= cap) break;
  }
  return out;
}

export function buildValueStats(summary = {}) {
  const months = Array.isArray(summary.byMonth) ? summary.byMonth : [];
  const positiveMonths = months.filter((month) => Number(month.savings) > 0);
  const activeMonths = months.filter((month) => Number(month.movies) > 0);
  const bestMonth = months.reduce(
    (best, month) => (!best || Number(month.savings) > Number(best.savings) ? month : best),
    null,
  );

  return {
    positiveMonths: positiveMonths.length,
    monthCount: months.length,
    activeMonths: activeMonths.length,
    positiveMonthShare: months.length ? positiveMonths.length / months.length : 0,
    avgVisitsPerActiveMonth: activeMonths.length
      ? activeMonths.reduce((sum, month) => sum + Number(month.movies || 0), 0) / activeMonths.length
      : 0,
    bestMonth,
  };
}

function groupedWatchStats(watches, { keyFor, labelFor, exclude = () => false }) {
  const map = new Map();
  for (const watch of watches) {
    if (exclude(watch)) continue;
    const key = keyFor(watch);
    if (!map.has(key)) {
      map.set(key, {
        key,
        label: labelFor(watch),
        count: 0,
        charged: 0,
        pricedCount: 0,
        ratingSum: 0,
        ratedCount: 0,
      });
    }
    const row = map.get(key);
    row.count += 1;
    if (watch.ticket_cents != null && Number.isFinite(Number(watch.ticket_cents))) {
      row.charged += Number(watch.ticket_cents);
      row.pricedCount += 1;
    }
    if (hasRating(watch)) {
      row.ratingSum += Number(watch.rating);
      row.ratedCount += 1;
    }
  }

  const total = [...map.values()].reduce((sum, row) => sum + row.count, 0);
  return [...map.values()]
    .map((row) => ({
      key: row.key,
      label: row.label,
      count: row.count,
      share: total ? row.count / total : 0,
      charged: row.charged,
      pricedCount: row.pricedCount,
      avgTicket: row.pricedCount ? Math.round(row.charged / row.pricedCount) : null,
      ratedCount: row.ratedCount,
      avgRating: average(row.ratingSum, row.ratedCount),
    }))
    .sort((a, b) => b.count - a.count || b.charged - a.charged || a.label.localeCompare(b.label));
}

function cleanLabel(value, fallback) {
  return String(value || '').trim() || fallback;
}

function normalizeGroup(value, fallback) {
  return cleanLabel(value, fallback).toLowerCase().replace(/\s+/g, ' ');
}

function movieKey(watch) {
  if (watch.tmdb_id) return `tmdb:${watch.tmdb_id}`;
  return `title:${String(watch.title || '').trim().toLowerCase()}`;
}

function dayIndexFor(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value || ''));
  if (!match) return null;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
  return Number.isNaN(date.getTime()) ? null : date.getUTCDay();
}

function hasRating(watch) {
  return !watch.dnf && watch.rating != null && Number.isFinite(Number(watch.rating));
}

function average(sum, count) {
  return count ? Math.round((sum / count) * 10) / 10 : null;
}
