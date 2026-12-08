/**
 * Pure-function tests for A-Lister watched-together matching.
 * Run: node scripts/test-alist-showing.mjs
 */
import { readFileSync } from 'node:fs';
import { sentInvitesListHtml } from '../amc-a-lister/engine/sent-invites.js';
import { shortDate } from '../amc-a-lister/engine/format.js';
import {
  watchesMatchForTogether,
  watchesMatchSameMovieNight,
  normalizeLocation,
  normalizeMovieTitle,
  inviteFromRow,
  summarizeBulkInviteResults,
  normalizeSeenWithUsernames,
  missingWatchFieldsFromInvite,
} from '../lib/a-list-showing.js';
import { WATCH_FORMATS, renderWatchEditForm } from '../amc-a-lister/engine/watch-form.js';
import { renderQuickLogBar } from '../amc-a-lister/engine/quick-log.js';

let passed = 0;
let failed = 0;

function assert(cond, msg) {
  if (cond) passed += 1;
  else {
    failed += 1;
    console.error(`FAIL: ${msg}`);
  }
}

function assertDeep(actual, expected, msg) {
  assert(
    JSON.stringify(actual) === JSON.stringify(expected),
    `${msg}\n  expected ${JSON.stringify(expected)}\n  got      ${JSON.stringify(actual)}`,
  );
}

assert(normalizeLocation('  AMC Lincoln Square 13 ') === 'amc lincoln square 13', 'location normalizes');
assert(normalizeMovieTitle('The Odyssey') === 'odyssey', 'title drops article');

const base = {
  watched_on: '2026-08-10',
  title: 'Weapons',
  tmdb_id: 123,
  location: 'AMC Lincoln Square 13',
};

assert(
  watchesMatchForTogether(base, {
    ...base,
    location: 'amc lincoln square 13',
    title: 'Something Else',
  }),
  'same tmdb_id + date + theater matches even if titles differ',
);

assert(
  !watchesMatchForTogether(base, { ...base, watched_on: '2026-08-11' }),
  'different date does not match',
);

assert(
  !watchesMatchForTogether(base, { ...base, location: 'AMC Empire 25' }),
  'different theater does not match',
);

assert(
  watchesMatchForTogether(
    { watched_on: '2026-08-10', title: 'The Odyssey', location: 'AMC 34th Street 14' },
    { watched_on: '2026-08-10', title: 'Odyssey', location: 'amc 34th street 14' },
  ),
  'title fallback matches when neither side has tmdb_id',
);

assert(
  !watchesMatchForTogether(
    { watched_on: '2026-08-10', title: 'Weapons', tmdb_id: 1, location: 'AMC' },
    { watched_on: '2026-08-10', title: 'Weapons', tmdb_id: 2, location: 'AMC' },
  ),
  'conflicting tmdb ids do not match',
);

assert(
  !watchesMatchForTogether(
    { watched_on: '2026-08-10', title: 'Weapons', tmdb_id: 1, location: '' },
    { watched_on: '2026-08-10', title: 'Weapons', tmdb_id: 1, location: '' },
  ),
  'empty theater does not count as a shared outing',
);

assert(
  watchesMatchSameMovieNight(
    { watched_on: '2026-08-10', title: 'Weapons', tmdb_id: 1, location: 'AMC Empire 25' },
    { watched_on: '2026-08-10', title: 'Weapons', tmdb_id: 1, location: 'AMC Lincoln Square 13' },
  ),
  'same date+movie matches even when theaters differ',
);

assert(
  watchesMatchSameMovieNight(
    { watched_on: '2026-08-10', title: 'The Odyssey', location: '' },
    { watched_on: '2026-08-10', title: 'Odyssey', location: 'AMC' },
  ),
  'same date+title matches with missing theater',
);

assert(
  !watchesMatchSameMovieNight(
    { watched_on: '2026-08-10', title: 'Weapons', tmdb_id: 1 },
    { watched_on: '2026-08-11', title: 'Weapons', tmdb_id: 1 },
  ),
  'different date is not the same movie night',
);

assertDeep(
  missingWatchFieldsFromInvite(
    { location: null, ticket_cents: null, format: '', tmdb_id: null },
    { location: 'AMC Empire 25', ticket_cents: 2495, format: 'IMAX', tmdb_id: 55 },
  ),
  { location: 'AMC Empire 25', ticket_cents: 2495, format: 'IMAX', tmdb_id: 55 },
  'fills all missing fields from invite',
);

assertDeep(
  missingWatchFieldsFromInvite(
    { location: 'AMC Empire 25', ticket_cents: 1999, format: 'Dolby', tmdb_id: 55 },
    { location: 'Other', ticket_cents: 2495, format: 'IMAX', tmdb_id: 99 },
  ),
  null,
  'does not overwrite fields the invitee already has',
);

assertDeep(
  missingWatchFieldsFromInvite(
    { location: '', ticket_cents: null, format: 'IMAX', tmdb_id: 55 },
    { location: 'AMC Lincoln Square 13', ticket_cents: 2495, format: 'Dolby', tmdb_id: 55 },
  ),
  { location: 'AMC Lincoln Square 13', ticket_cents: 2495 },
  'only fills blank theater and ticket; keeps existing format/tmdb',
);

assertDeep(
  missingWatchFieldsFromInvite(
    { location: 'AMC Empire 25', ticket_cents: 1999, format: 'Dolby', auditorium: null, seat: '', tmdb_id: 55 },
    { location: 'Other', ticket_cents: 2495, format: 'IMAX', auditorium: '9', seat: 'G12', tmdb_id: 99 },
  ),
  { auditorium: '9', seat: 'G12' },
  'fills blank auditorium and seat without overwriting theater, price, or format',
);

assertDeep(
  missingWatchFieldsFromInvite(
    { location: 'AMC Empire 25', ticket_cents: 1999, format: 'Dolby', auditorium: '3', seat: 'J1', tmdb_id: 55 },
    { location: 'Other', ticket_cents: 2495, format: 'IMAX', auditorium: '9', seat: 'G12', tmdb_id: 99 },
  ),
  null,
  'does not overwrite auditorium or seat the invitee already has',
);

const invite = inviteFromRow({
  id: 'i1',
  from_user_id: 'a',
  to_user_id: 'b',
  source_watch_id: 'w1',
  status: 'pending',
  watched_on: '2026-08-10',
  title: 'Weapons',
  tmdb_id: '55',
  location: 'AMC',
  format: 'IMAX',
  auditorium: '9',
  seat: 'G12',
  ticket_cents: '2495',
  in_theaters: true,
  created_watch_id: null,
  from_username: 'inaayat',
  to_username: 'karan',
  poster_path: '/x.jpg',
  created_at: 't',
  updated_at: 't',
});
assert(invite.tmdb_id === 55 && invite.ticket_cents === 2495, 'inviteFromRow coerces numbers');
assert(invite.auditorium === '9' && invite.seat === 'G12', 'inviteFromRow keeps auditorium and seat');
assert(invite.from_username === 'inaayat', 'invite keeps usernames');

assertDeep(
  summarizeBulkInviteResults([
    { linked: true },
    { linked: true, already: true },
    { invited: true },
    { invited: true },
    { already_pending: true },
    { error: 'nope' },
  ]),
  { linked: 1, already: 2, invited: 2, failed: 1, total: 6 },
  'bulk summary counts outcomes',
);

assertDeep(
  normalizeSeenWithUsernames(['Karan', 'karan', 'Aditi!', 'ad_iti', 'ab', 'ok_user']),
  ['karan', 'ad_iti', 'ok_user'],
  'seen-with usernames normalize and dedupe',
);

assertDeep(
  normalizeSeenWithUsernames('karan, aditi  other_user'),
  ['karan', 'aditi', 'other_user'],
  'seen-with accepts comma/space strings',
);

assert(
  WATCH_FORMATS.includes('PRIME') && WATCH_FORMATS.includes('VistaVision'),
  'movie formats include PRIME and VistaVision',
);
assert(
  WATCH_FORMATS.indexOf('70MM') < WATCH_FORMATS.indexOf('PRIME')
    && WATCH_FORMATS.indexOf('PRIME') < WATCH_FORMATS.indexOf('VistaVision')
    && WATCH_FORMATS.indexOf('VistaVision') < WATCH_FORMATS.indexOf('Q&A'),
  'PRIME and VistaVision sit with the other projection formats',
);

const quickLogHtml = renderQuickLogBar();
const editHtml = renderWatchEditForm({
  id: 'w1',
  title: 'Test',
  watched_on: '2026-10-08',
  format: 'PRIME',
  in_theaters: true,
});
for (const [label, html] of [['quick log', quickLogHtml], ['edit form', editHtml]]) {
  assert(html.includes('value="PRIME"'), `${label} offers PRIME`);
  assert(html.includes('value="VistaVision"'), `${label} offers VistaVision`);
}
assert(editHtml.includes('value="PRIME" selected'), 'edit form keeps a saved PRIME screening selected');

const expandAt = quickLogHtml.indexOf('id="ql-expand"');
const submitAt = quickLogHtml.indexOf('id="ql-submit"');
assert(expandAt > -1 && submitAt > expandAt, 'Log it sits after extra fields in the form markup');
assert(quickLogHtml.includes('al-quicklog-form'), 'quick log wraps primary fields, extras, and submit');

const searchSource = readFileSync(new URL('../lib/a-list.js', import.meta.url), 'utf8');
const emptySearch = searchSource.slice(
  searchSource.indexOf('if (!needle)'),
  searchSource.indexOf('const pattern = `%${needle}%`'),
);
assert(emptySearch.includes('FROM alist_membership m'), 'empty seen-with search lists members, not only past companions');
assert(emptySearch.includes('prior_companion DESC'), 'people you have already watched with lead the full list');
assert(!emptySearch.includes('if (!excludeUserId) return []'), 'an empty query no longer returns nobody');

const css = readFileSync(new URL('../amc-a-lister/engine/app.css', import.meta.url), 'utf8');
const expandCss = css.slice(css.indexOf('.al-quicklog.is-expanded .al-quicklog-expand,'));
assert(
  expandCss.startsWith('.al-quicklog.is-expanded .al-quicklog-expand,')
    && expandCss.slice(0, 220).includes('overflow: visible'),
  'the open quick-log bar does not clip the Seen with menu',
);
const mobileQuickLog = css.slice(css.indexOf('@media (max-width: 720px)'));
const mobileFormRule = mobileQuickLog.slice(
  mobileQuickLog.indexOf('.al-quicklog-form {'),
  mobileQuickLog.indexOf('.al-quicklog-primary,'),
);
assert(
  mobileFormRule.includes('flex-direction: column')
    && mobileFormRule.includes('align-items: stretch'),
  'on phones the add-movie form stacks extras above Log it and stretches fields full width',
);
assert(
  mobileQuickLog.includes('.al-quicklog.has-title:not(.is-off-theater) .al-quicklog-primary')
    && mobileQuickLog.includes('grid-template-columns: 1fr'),
  'on phones a typed title does not keep the desktop four-column primary grid',
);
assert(
  /\.al-quicklog-form \{\s*display:\s*grid;\s*grid-template-columns:\s*minmax\(0, 1fr\) auto;/.test(css),
  'desktop still places Log it beside the primary row',
);
const desktopSubmit = css.slice(
  css.indexOf('.al-quicklog-field--submit {'),
  css.indexOf('@media (max-width: 720px)'),
);
assert(
  !desktopSubmit.includes('margin-top'),
  'desktop Log it stays end-aligned on the primary row without extra top margin',
);
assert(
  /\.al-quicklog-field--submit \{\s*width:\s*100%;\s*margin-top:\s*16px;/.test(mobileQuickLog),
  'on phones Log it keeps 16px of space above the button',
);

const aListSrc = readFileSync(new URL('../lib/a-list.js', import.meta.url), 'utf8');
assert(aListSrc.includes('auditorium, seat, ticket_cents'), 'showing invites persist auditorium and seat');
assert(aListSrc.includes('${invite.auditorium || null}, ${invite.seat || null}'), 'accepting an invite copies auditorium and seat onto a new log row');
const dbSrc = readFileSync(new URL('../lib/db.js', import.meta.url), 'utf8');
assert(dbSrc.includes('ADD COLUMN IF NOT EXISTS auditorium TEXT'), 'existing invite rows gain an auditorium column');
assert(dbSrc.includes('ADD COLUMN IF NOT EXISTS seat TEXT'), 'existing invite rows gain a seat column');

const sentHtml = sentInvitesListHtml([{
  id: 'inv-1',
  to_username: 'ani<script>',
  title: 'Digger',
  watched_on: '2026-10-08',
  location: 'AMC Lincoln Square 13',
}]);
assert(sentHtml.includes('ani&lt;script&gt;'), 'a sent invite escapes the recipient name');
assert(sentHtml.includes('Digger'), 'a sent invite shows the film');
assert(sentHtml.includes(shortDate('2026-10-08')), 'a sent invite shows the screening date');
assert(sentHtml.includes('AMC Lincoln Square 13'), 'a sent invite shows the theater');
assert(sentHtml.includes('data-invite-cancel="inv-1"'), 'a sent invite can be deleted');
assert(sentInvitesListHtml([]).includes('None waiting'), 'an empty sent list says none are waiting');

const settingsSource = readFileSync(new URL('../amc-a-lister/engine/settings.js', import.meta.url), 'utf8');
assert(settingsSource.includes('id="sent-invites"'), 'Settings has a sent-invites section');
assert(settingsSource.includes('wireSentInvites'), 'Settings loads invites you sent');
const logSource = readFileSync(new URL('../amc-a-lister/engine/log.js', import.meta.url), 'utf8');
assert(!logSource.includes('al-invites-outgoing'), 'the watch log does not list invites you sent');

console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
