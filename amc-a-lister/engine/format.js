export function money(cents) {
  if (cents == null || Number.isNaN(cents)) return '—';
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: cents % 100 === 0 ? 0 : 2,
  }).format(cents / 100);
}

const USD_TWO = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/** Per-movie cost and avg ticket (cents in): always `$7.20`, never `$7.2` or `$12`. */
export function unitMoney(cents) {
  if (cents == null || Number.isNaN(Number(cents))) return '—';
  return USD_TWO.format(Number(cents) / 100);
}

/** Same two-decimal USD for HUD count-up (dollars in, not cents). */
export function hudUnitMoney(dollars) {
  return USD_TWO.format(Number(dollars) || 0);
}

/** Compact dollar string for the five-stat phone header (dollars, not cents). */
export function hudMoney(dollars) {
  const n = Number(dollars) || 0;
  const sign = n < 0 ? '-' : '';
  const abs = Math.abs(n);
  if (abs >= 10000) {
    const k = abs / 1000;
    const rounded = k >= 100 ? Math.round(k) : Math.round(k * 10) / 10;
    return `${sign}$${rounded}k`;
  }
  if (abs >= 100) return `${sign}$${Math.round(abs).toLocaleString('en-US')}`;
  return `${sign}$${(Math.round(abs * 100) / 100).toLocaleString('en-US')}`;
}

export function shortDate(iso) {
  if (!iso) return '—';
  const d = new Date(`${iso.slice(0, 10)}T12:00:00`);
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

export function monthLabel(iso) {
  if (!iso) return '—';
  const d = new Date(`${iso.slice(0, 10)}T12:00:00`);
  return d.toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
}

/** Compact duration for stats: "12h 34m", "2h", or "45m". */
export function formatRuntime(minutes) {
  const rounded = Math.round(Number(minutes) || 0);
  if (rounded <= 0) return '0m';
  const hours = Math.floor(rounded / 60);
  const remainder = rounded % 60;
  if (!hours) return `${remainder}m`;
  return remainder ? `${hours}h ${remainder}m` : `${hours}h`;
}

export function ratingLabel(watch) {
  if (watch.dnf) return 'DNF';
  if (watch.rating == null) return '—';
  return `${watch.rating}★`;
}

export function escapeHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const TMDB_IMG_BASE = 'https://image.tmdb.org/t/p';

export function posterUrl(posterPath, size = 'w92') {
  if (!posterPath) return null;
  return `${TMDB_IMG_BASE}/${size}${posterPath}`;
}

export function posterHtml(watch, { size = 'w92', width = 28, height = 42, className = 'al-poster', fluid = false } = {}) {
  const url = posterUrl(watch.poster_path, size);
  if (url) {
    const dims = fluid ? '' : ` width="${width}" height="${height}"`;
    return `<img class="${className}" src="${url}" alt=""${dims} loading="lazy" draggable="false">`;
  }
  const style = fluid ? '' : ` style="width:${width}px;height:${height}px"`;
  return `<span class="${className} al-poster--empty"${style} aria-hidden="true"></span>`;
}

export function parseMoneyInput(value) {
  if (value == null || value === '') return null;
  const n = Number(String(value).replace(/[^0-9.]/g, ''));
  if (Number.isNaN(n)) return null;
  return Math.round(n * 100);
}
