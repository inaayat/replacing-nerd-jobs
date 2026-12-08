import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  buildDayStats,
  buildFormatStats,
  buildHabitStats,
  buildTheaterStats,
  buildValueStats,
  recentWatchPosters,
  formatRuntime,
  monthScreenTime,
  monthScreenTimeLabel,
  combineMonthScreenTimes,
  buildMonthScreenTimes,
} from '../amc-a-lister/engine/statistics.js';
import { renderInsightsHtml } from '../amc-a-lister/engine/insights-view.js';

const watches = [
  {
    watched_on: '2026-08-15',
    title: 'One',
    tmdb_id: 1,
    location: 'AMC Lincoln Square 13',
    format: 'IMAX',
    ticket_cents: 2599,
    rating: 4.5,
    dnf: false,
    saw_alone: true,
    runtime_min: 120,
  },
  {
    watched_on: '2026-08-16',
    title: 'Two',
    tmdb_id: 2,
    location: 'amc lincoln  square 13',
    format: 'IMAX',
    ticket_cents: 3001,
    rating: 3.5,
    dnf: false,
    saw_alone: false,
    runtime_min: 90,
  },
  {
    watched_on: '2026-08-17',
    title: 'One',
    tmdb_id: 1,
    location: 'AMC Empire 25',
    format: '',
    ticket_cents: null,
    rating: null,
    dnf: true,
    saw_alone: false,
    runtime_min: null,
  },
  {
    watched_on: '2026-08-18',
    title: 'Home movie',
    location: 'N/A - Home',
    format: '',
    ticket_cents: 0,
    rating: 5,
    dnf: false,
    saw_alone: true,
    runtime_min: 60,
  },
];

const theaters = buildTheaterStats(watches);
assert.equal(theaters.length, 2);
assert.equal(theaters[0].count, 2);
assert.equal(theaters[0].avgTicket, 2800);
assert.equal(theaters[0].avgRating, 4);
assert.equal(theaters[1].avgTicket, null);

const formats = buildFormatStats(watches);
assert.equal(formats[0].format, 'IMAX');
assert.equal(formats[0].count, 2);
assert.equal(formats[0].share, 0.5);
assert.equal(formats[1].format, 'Standard');
assert.equal(formats[1].pricedCount, 1);

const days = buildDayStats(watches);
assert.equal(days.length, 4);
assert.equal(days.find((day) => day.day === 'Saturday').avgRating, 4.5);
assert.equal(days.find((day) => day.day === 'Monday').avgRating, null);

const habits = buildHabitStats(watches);
assert.equal(habits.totalRuntimeMin, 270);
assert.equal(habits.runtimeCount, 3);
assert.equal(habits.soloCount, 2);
assert.equal(habits.weekendCount, 2);
assert.equal(habits.uniqueTitles, 3);
assert.equal(habits.repeatScreenings, 1);

const value = buildValueStats({
  byMonth: [
    { month: '2026-08-01', movies: 3, savings: 4000 },
    { month: '2026-07-01', movies: 1, savings: -500 },
    { month: '2026-06-01', movies: 0, savings: -2999 },
  ],
});
assert.equal(value.positiveMonths, 1);
assert.equal(value.activeMonths, 2);
assert.equal(value.avgVisitsPerActiveMonth, 2);
assert.equal(value.bestMonth.month, '2026-08-01');

assert.equal(formatRuntime(45), '45m');
assert.equal(formatRuntime(60), '1h');
assert.equal(formatRuntime(754), '12h 34m');
assert.equal(formatRuntime(0), '0m');

assert.deepEqual(
  monthScreenTime([
    { runtime_min: 120 },
    { runtime_min: 90 },
    { runtime_min: null },
    { runtime_min: 0 },
  ]),
  { totalRuntimeMin: 210, runtimeCount: 2, missingRuntime: 2 },
);

assert.equal(
  monthScreenTimeLabel({ totalRuntimeMin: 754, runtimeCount: 6, missingRuntime: 2 }),
  '12h 34m',
);
assert.equal(
  monthScreenTimeLabel({ totalRuntimeMin: 120, runtimeCount: 1, missingRuntime: 0 }),
  '2h',
);
assert.equal(monthScreenTimeLabel({ totalRuntimeMin: 0, runtimeCount: 0, missingRuntime: 2 }), '');
assert.equal(monthScreenTimeLabel({ totalRuntimeMin: 0, runtimeCount: 0, missingRuntime: 0 }), '');

assert.deepEqual(
  combineMonthScreenTimes([
    { totalRuntimeMin: 120, runtimeCount: 1, missingRuntime: 1 },
    { totalRuntimeMin: 90, runtimeCount: 1, missingRuntime: 0 },
  ]),
  { totalRuntimeMin: 210, runtimeCount: 2, missingRuntime: 1 },
);

const screenByMonth = buildMonthScreenTimes([
  { watched_on: '2026-08-02', runtime_min: 120 },
  { watched_on: '2026-08-10', runtime_min: null },
  { watched_on: '2026-07-04', runtime_min: 90 },
]);
assert.deepEqual(screenByMonth.get('2026-08-01'), {
  totalRuntimeMin: 120,
  runtimeCount: 1,
  missingRuntime: 1,
});
assert.deepEqual(screenByMonth.get('2026-07-01'), {
  totalRuntimeMin: 90,
  runtimeCount: 1,
  missingRuntime: 0,
});

const statsCss = readFileSync(new URL('../amc-a-lister/engine/app.css', import.meta.url), 'utf8');
assert.match(statsCss, /\.al-stats-table col\.al-stats-col-name \{\s*width:\s*42%;/);
assert.match(statsCss, /\.al-stats-table col\.al-stats-col-rank \{\s*width:\s*2\.25rem;/);
assert.match(statsCss, /\.al-stats-table tr\.al-rank-row(?:,\s*\n\.al-card-table tr\.al-rank-row)? \{\s*display:\s*table-row;/);
assert.doesNotMatch(statsCss, /\.al-rank-row \{[^}]*display:\s*flex/);
assert.match(statsCss, /@media \(max-width: 899px\)/);
assert.match(statsCss, /\.al-insight \.al-card-table col \{\s*display:\s*none;/);
const nameCellRule = statsCss.slice(
  statsCss.indexOf('.al-stats-table:not(.al-stats-table--rewatch) .al-card-primary {'),
  statsCss.indexOf('.al-stats-table .al-card-primary {'),
);
assert.match(nameCellRule, /min-width:\s*8rem/);
assert.doesNotMatch(nameCellRule, /width:\s*100%/);
assert.doesNotMatch(nameCellRule, /width:\s*42%/);
assert.doesNotMatch(nameCellRule, /width:\s*auto/);

const primaryRule = statsCss.slice(
  statsCss.indexOf('.al-stats-table .al-card-primary {'),
  statsCss.indexOf('.al-stats-table .al-card-primary .al-hover-target'),
);
assert.match(primaryRule, /overflow-wrap:\s*break-word/);
assert.doesNotMatch(primaryRule, /overflow-wrap:\s*anywhere/);
assert.doesNotMatch(statsCss, /\.al-stats-table:not\(\.al-stats-table--rewatch\) \.al-card-primary \{[^}]*width:\s*100%/);

const hoverTargetRule = statsCss.slice(
  statsCss.indexOf('.al-stats-table .al-card-primary .al-hover-target {'),
  statsCss.indexOf('.al-stats-table .al-stat-col--count'),
);
assert.match(hoverTargetRule, /display:\s*block/);
assert.match(hoverTargetRule, /overflow-wrap:\s*break-word/);
assert.doesNotMatch(hoverTargetRule, /overflow-wrap:\s*anywhere/);

const spotValueRule = statsCss.slice(
  statsCss.indexOf('.al-insights-spot-value {'),
  statsCss.indexOf('.al-insights-spot-note {'),
);
assert.match(spotValueRule, /overflow-wrap:\s*break-word/);
assert.doesNotMatch(spotValueRule, /overflow-wrap:\s*anywhere/);
assert.match(spotValueRule, /word-break:\s*normal/);
assert.doesNotMatch(spotValueRule, /word-break:\s*break-word/);

const rewatchDates = statsCss.slice(
  statsCss.indexOf('.al-stats-table--rewatch th:nth-child(3)'),
  statsCss.indexOf('.al-insight .al-rank-table'),
);
assert.match(rewatchDates, /overflow-wrap:\s*break-word/);
assert.doesNotMatch(rewatchDates, /overflow-wrap:\s*anywhere/);

const insightsSource = readFileSync(new URL('../amc-a-lister/engine/insights-view.js', import.meta.url), 'utf8');
assert.match(insightsSource, /<colgroup>/);
assert.match(insightsSource, /statsColClass/);
assert.match(insightsSource, /al-stats-col-name/);
assert.match(insightsSource, /unitMoney\(summary\.costPerMovie\)/, 'effective cost / visit uses two-decimal USD');
assert.match(insightsSource, /unitMoney\(summary\.avgTicket\)/, 'avg ticket value uses two-decimal USD');
assert.match(insightsSource, /unitMoney\(theater\.avgTicket\)/, 'theater avg ticket uses two-decimal USD');
assert.match(insightsSource, /unitMoney\(format\.avgTicket\)/, 'format avg ticket uses two-decimal USD');
assert.match(insightsSource, /money\(summary\.totalBilled/, 'billed totals still use money()');

const pageSource = readFileSync(new URL('../amc-a-lister/engine/insights.js', import.meta.url), 'utf8');
assert.match(pageSource, /renderInsightsHtml/, 'Stats page reuses the shared insights view');

const posters = recentWatchPosters([
  { title: 'New', watched_on: '2026-10-02', poster_path: '/n.jpg', in_theaters: true },
  { title: 'New again', watched_on: '2026-10-01', poster_path: '/n.jpg', in_theaters: true },
  { title: 'Home', watched_on: '2026-10-03', poster_path: '/h.jpg', in_theaters: false },
  { title: 'Old', watched_on: '2026-09-01', poster_path: '/o.jpg', in_theaters: true },
  { title: 'No art', watched_on: '2026-10-04', poster_path: null, in_theaters: true },
], 3);
assert.equal(posters.length, 2);
assert.equal(posters[0].poster_path, '/n.jpg');
assert.equal(posters[1].poster_path, '/o.jpg');
assert.equal(recentWatchPosters([], 3).length, 0);

const hiddenTheaters = renderInsightsHtml({
  summary: { totalSeen: 1, totalSavings: 0, totalBilled: 0, totalCharged: 0, costPerMovie: 0, byMonth: [] },
  watches: [{ title: 'Dune', watched_on: '2026-10-01', location: 'Secret Theater', format: 'IMAX', in_theaters: true }],
  ratings: { buckets: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 }, rated: 0, dnf: 0, total: 1 },
  actors: [],
  rewatches: [],
  hideTheaters: true,
  voice: 'they',
});
assert.equal(hiddenTheaters.includes('Secret Theater'), false, 'hidden theaters are omitted from public stats');
assert.equal(hiddenTheaters.includes('Theater scorecard'), false, 'theater category is dropped when theaters are private');
assert.match(hiddenTheaters, /Format scorecard/);
assert.match(hiddenTheaters, /their tickets were worth/);

const repeatRatings = renderInsightsHtml({
  summary: { totalSeen: 2, totalSavings: 0, totalBilled: 0, totalCharged: 0, costPerMovie: 0, byMonth: [] },
  watches: [
    { title: 'Digger', tmdb_id: 8, watched_on: '2026-01-01', rating: 3, dnf: false, in_theaters: true },
    { title: 'Digger', tmdb_id: 8, watched_on: '2026-02-01', rating: 5, dnf: false, in_theaters: true },
  ],
  ratings: { buckets: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 1 }, rated: 1, dnf: 0, total: 1 },
  actors: [],
  rewatches: [],
});
assert.match(repeatRatings, /<strong>5★<\/strong>/, 'a repeat screening uses the higher rating in the average');
const fiveBar = repeatRatings.slice(repeatRatings.indexOf('>5★<'), repeatRatings.indexOf('>4★<'));
const threeBar = repeatRatings.slice(repeatRatings.indexOf('>3★<'), repeatRatings.indexOf('>2★<'));
assert.equal((fiveBar.match(/Digger/g) || []).length, 1, 'the higher rating is the only bar that lists the film');
assert.equal((threeBar.match(/Digger/g) || []).length, 0, 'the lower repeat rating does not list the film');
assert.match(repeatRatings, /Each movie counts once/);

const monthHtml = renderInsightsHtml({
  summary: {
    totalSeen: 3,
    totalSavings: 2001,
    totalBilled: 2999,
    totalCharged: 5000,
    costPerMovie: 1000,
    byMonth: [
      { month: '2026-08-01', movies: 3, charged: 5000, bill: 2999, savings: 2001 },
      { month: '2026-07-01', movies: 0, charged: 0, bill: 2999, savings: -2999 },
    ],
  },
  watches: [
    { title: 'One', watched_on: '2026-08-02', runtime_min: 120, in_theaters: true },
    { title: 'Two', watched_on: '2026-08-10', runtime_min: 90, in_theaters: true },
    { title: 'Three', watched_on: '2026-08-20', runtime_min: null, in_theaters: true },
  ],
  ratings: { buckets: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 }, rated: 0, dnf: 0, total: 3 },
  actors: [],
  rewatches: [],
});
const monthTable = monthHtml.slice(
  monthHtml.indexOf('class="al-table al-month-table"'),
  monthHtml.indexOf('</table>', monthHtml.indexOf('class="al-table al-month-table"')) + 8,
);
assert.match(monthTable, /<th class="num al-month-time">Time<\/th>/, 'monthly screen time is its own Time column');
assert.match(monthTable, /<td class="num al-month-time">3h 30m<\/td>/, 'August sums runtimes into the Time cell');
assert.match(monthTable, /<th class="num al-month-time">3h 30m<\/th>/, 'the Total row includes Time');
assert.doesNotMatch(monthTable, /without runtime/, 'missing runtimes are omitted');
assert.doesNotMatch(monthTable, /Screen time/, 'Time cells are compact durations, not a Screen time subtitle');
assert.match(monthHtml, />Watched</, 'the month table still has a Watched column');
assert.match(monthHtml, />Charged</, 'the month table still has a Charged column');
assert.match(monthHtml, />Billed</, 'the month table still has a Billed column');
assert.match(monthHtml, />Savings</, 'the month table still has a Savings column');
const julyCell = monthHtml.slice(monthHtml.indexOf('Jul 2026'), monthHtml.indexOf('Jul 2026') + 280);
assert.match(julyCell, /<td class="num al-month-time">—<\/td>/, 'a billed month with no movies shows an em dash for Time');
assert.doesNotMatch(statsCss, /\.al-month-screen-time \{/, 'screen time is no longer stacked under the month name');
assert.match(statsCss, /\.al-month-table \.al-month-time \{/, 'the Time column stays on one line');
assert.match(
  statsCss,
  /\.al-by-month \.al-month-table td:first-child \{[\s\S]*white-space:\s*nowrap;/,
  'phone month names stay one line',
);

console.log('A-Lister statistics tests passed');
