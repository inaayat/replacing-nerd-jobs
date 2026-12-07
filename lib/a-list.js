import { db, ensureSchema } from './db.js';
import { randomUUID } from 'node:crypto';
import { hydrateMovieRows, hydrateTvRows, resolveMovieTmdbId } from './a-list-posters.js';
export { publicDisplayName, isPublicProfile, normalizeUsername, firstNameHandle, inviteHandleOf } from './a-list-identity.js';
import { publicDisplayName, isPublicProfile, inviteHandleOf } from './a-list-identity.js';
import {
  computeSummary,
  chargeMonth,
  foldPromoIntoTiers,
  ratingDistribution,
  rewatchList,
  actorStats,
} from './a-list-billing.js';
import { recentWatchPosters } from '../amc-a-lister/engine/statistics.js';
import {
  watchesMatchForTogether,
  watchesMatchSameMovieNight,
  inviteFromRow,
  normalizeLocation,
  summarizeBulkInviteResults,
  normalizeSeenWithUsernames,
  missingWatchFieldsFromInvite,
} from './a-list-showing.js';
export {
  watchesMatchForTogether,
  watchesMatchSameMovieNight,
  inviteFromRow,
  normalizeLocation,
  summarizeBulkInviteResults,
  normalizeSeenWithUsernames,
  missingWatchFieldsFromInvite,
} from './a-list-showing.js';

export { watchlistItemMatchesLogged, sharedWatchlistItems } from '../amc-a-lister/engine/watchlist-match.js';
import { watchlistItemMatchesLogged, sharedWatchlistItems } from '../amc-a-lister/engine/watchlist-match.js';
import { normalizeWantRanks } from '../amc-a-lister/engine/want-order.js';

export async function upsertUser(auth) {
  await ensureSchema();
  await db()`
    INSERT INTO users (id, email, name)
    VALUES (${auth.sub}, ${auth.email || null}, ${auth.name || null})
    ON CONFLICT (id) DO UPDATE
      SET email = EXCLUDED.email, name = EXCLUDED.name, last_seen_at = now()
  `;
  return auth.sub;
}

export async function getMembership(userId) {
  const rows = await db()`
    SELECT user_id, promo_cents, standard_cents, current_cents,
           price_bump_on::text AS price_bump_on, price_tiers, display_name,
           username, public_profile, public_hide_theaters,
           rate_setup_complete, promo_folded, updated_at
    FROM alist_membership
    WHERE user_id = ${userId}
  `;
  if (rows.length) return migrateMembership(userId, rows[0]);

  const created = await db()`
    INSERT INTO alist_membership (
      user_id, price_tiers, current_cents, standard_cents,
      promo_cents, rate_setup_complete, promo_folded
    )
    VALUES (
      ${userId}, ${JSON.stringify([])}, ${2999}, ${2999},
      ${2999}, false, true
    )
    RETURNING user_id, promo_cents, standard_cents, current_cents,
              price_bump_on::text AS price_bump_on, price_tiers, display_name,
              username, public_profile, public_hide_theaters,
              rate_setup_complete, promo_folded, updated_at
  `;
  return created[0];
}


async function migrateMembership(userId, membership) {
  if (membership.promo_folded) return membership;

  const firstWatch = await db()`
    SELECT watched_on::text AS watched_on
    FROM alist_watches
    WHERE user_id = ${userId}
      AND in_theaters IS NOT FALSE
    ORDER BY watched_on ASC
    LIMIT 1
  `;
  const firstMonth = firstWatch[0] ? chargeMonth(firstWatch[0].watched_on) : null;
  const { tiers, changed } = foldPromoIntoTiers(membership, firstMonth);
  if (!changed && membership.promo_folded) return membership;

  const latest = tiers?.length ? tiers[tiers.length - 1] : null;
  const rows = await db()`
    UPDATE alist_membership SET
      price_tiers = ${JSON.stringify(tiers)},
      standard_cents = ${tiers?.[0]?.cents ?? membership.standard_cents},
      current_cents = ${latest?.cents ?? membership.current_cents},
      price_bump_on = ${latest?.effective_on ?? membership.price_bump_on},
      promo_folded = true,
      updated_at = now()
    WHERE user_id = ${userId}
    RETURNING user_id, promo_cents, standard_cents, current_cents,
              price_bump_on::text AS price_bump_on, price_tiers, display_name,
              username, public_profile, public_hide_theaters,
              rate_setup_complete, promo_folded, updated_at
  `;
  return rows[0] || { ...membership, price_tiers: tiers, promo_folded: true };
}

export async function listWatches(userId) {
  const rows = await db()`
    SELECT w.id, w.watched_on::text AS watched_on, w.title, w.tmdb_id, w.location, w.format,
           w.saw_alone, w.auditorium, w.seat, w.ticket_cents, w.rating::float AS rating,
           w.dnf, w.notes, w.in_theaters, w.created_at, w.updated_at, c.poster_path, c.runtime_min
    FROM alist_watches w
    LEFT JOIN alist_movie_cache c ON c.tmdb_id = w.tmdb_id
    WHERE w.user_id = ${userId}
    ORDER BY w.watched_on DESC, w.created_at DESC
  `;
  return hydrateMovieRows(await attachCompanions(userId, rows));
}

async function attachCompanions(userId, rows) {
  if (!rows.length) return rows.map((row) => ({ ...row, companions: [] }));

  const ids = rows.map((r) => r.id);
  const companionRows = await db()`
    SELECT
      c.watch_id,
      c.companion_user_id,
      c.companion_watch_id,
      m.username AS companion_username,
      u.name AS companion_name
    FROM alist_watch_companions c
    JOIN users u ON u.id = c.companion_user_id
    LEFT JOIN alist_membership m ON m.user_id = c.companion_user_id
    WHERE c.watch_id = ANY(${ids})
  `;

  const byWatch = new Map();
  for (const row of companionRows) {
    const list = byWatch.get(row.watch_id) || [];
    list.push({
      user_id: row.companion_user_id,
      watch_id: row.companion_watch_id || null,
      username: publicDisplayName(
        { username: row.companion_username, name: row.companion_name },
        { name: row.companion_name },
      ),
    });
    byWatch.set(row.watch_id, list);
  }

  return rows.map((row) => ({
    ...row,
    companions: byWatch.get(row.id) || [],
  }));
}

export function theaterWatches(watches) {
  return watches.filter((w) => w.in_theaters !== false);
}

export async function listWatchlist(userId) {
  const rows = await db()`
    SELECT
      w.id, w.title, w.tmdb_id, w.notes, w.watch_at_home_override, w.priority,
      w.created_at, w.updated_at,
      c.poster_path, c.year, c.release_date,
      COALESCE(c.release_date::text, c.raw->>'release_date') AS release_date_raw,
      (c.raw->>'pp_v')::int AS cache_pp_v
    FROM alist_watchlist w
    LEFT JOIN alist_movie_cache c ON c.tmdb_id = w.tmdb_id
    WHERE w.user_id = ${userId}
    ORDER BY w.created_at DESC
  `;
  return hydrateMovieRows(rows);
}


function watchForSummary(row) {
  if (row.in_theaters === false) return null;
  return {
    watched_on: row.watched_on,
    title: row.title,
    tmdb_id: row.tmdb_id,
    location: row.location,
    format: row.format || '',
    saw_alone: !!row.saw_alone,
    ticket_cents: row.ticket_cents,
    runtime_min: row.runtime_min != null ? Number(row.runtime_min) : null,
    rating: row.rating != null ? Number(row.rating) : null,
    dnf: !!row.dnf,
    poster_path: row.poster_path || null,
  };
}

function membershipForBilling(membership, watches) {
  if (membership?.promo_folded) return membership;
  const sorted = [...watches].sort((a, b) => String(a.watched_on).localeCompare(String(b.watched_on)));
  const firstMonth = sorted[0] ? chargeMonth(sorted[0].watched_on) : null;
  const { tiers } = foldPromoIntoTiers(membership, firstMonth);
  return { ...membership, price_tiers: tiers, promo_folded: true };
}

function defaultMembership(userId) {
  return {
    user_id: userId,
    promo_cents: 2999,
    standard_cents: 2495,
    current_cents: 2999,
    price_bump_on: null,
    price_tiers: [],
    display_name: null,
    username: null,
    public_profile: false,
    public_hide_theaters: false,
    rate_setup_complete: false,
    promo_folded: true,
  };
}

function movieKey(row) {
  if (row.tmdb_id) return `tmdb:${row.tmdb_id}`;
  return `title:${String(row.title || '').toLowerCase().trim()}`;
}

function averageRating(ratings) {
  if (!ratings.length) return null;
  return Math.round((ratings.reduce((sum, rating) => sum + rating, 0) / ratings.length) * 10) / 10;
}

function aggregateMovies(watchRows) {
  const map = new Map();
  for (const row of watchRows) {
    const key = movieKey(row);
    if (!map.has(key)) {
      map.set(key, {
        title: row.title,
        tmdb_id: row.tmdb_id,
        poster_path: row.poster_path || null,
        ratings: [],
      });
    }
    const movie = map.get(key);
    if (row.poster_path && !movie.poster_path) movie.poster_path = row.poster_path;
    if (row.tmdb_id && !movie.tmdb_id) movie.tmdb_id = row.tmdb_id;
    if (!row.dnf && row.rating != null) movie.ratings.push(Number(row.rating));
  }
  return map;
}

function movieFromAggregate(entry, ratings) {
  return {
    title: entry.title,
    tmdb_id: entry.tmdb_id,
    poster_path: entry.poster_path,
    rating: averageRating(ratings),
  };
}

/**
 * @param {boolean} requirePublic false only for the signed-in requester's own
 *   side of a comparison — they may always see themselves.
 */
async function getUserProfile(userId, { requirePublic = true } = {}) {
  const rows = await db()`
    SELECT u.id, u.name, m.username, m.public_profile
    FROM users u
    LEFT JOIN alist_membership m ON m.user_id = u.id
    WHERE u.id = ${userId}
  `;
  if (!rows.length) return null;
  if (requirePublic && !isPublicProfile(rows[0])) return null;
  return {
    userId: rows[0].id,
    displayName: publicDisplayName(rows[0], rows[0]),
  };
}

export async function compareUsers(youId, themId) {
  await ensureSchema();
  if (youId === themId) {
    throw new Error('Pick someone else to compare with.');
  }

  const [youProfile, themProfile, yourRows, theirRows, yourWant, theirWant] = await Promise.all([
    // youId always comes from the caller's own session token.
    getUserProfile(youId, { requirePublic: false }),
    getUserProfile(themId),
    listWatches(youId),
    listWatches(themId),
    listWatchlist(youId),
    listWatchlist(themId),
  ]);

  if (!youProfile || !themProfile) {
    throw new Error('User not found.');
  }

  const yourMovies = aggregateMovies(theaterWatches(yourRows));
  const theirMovies = aggregateMovies(theaterWatches(theirRows));
  const allKeys = new Set([...yourMovies.keys(), ...theirMovies.keys()]);

  const bothSeen = [];
  const onlyYou = [];
  const onlyThem = [];
  const disagreed = [];
  const bothLoved = [];

  for (const key of allKeys) {
    const yours = yourMovies.get(key);
    const theirs = theirMovies.get(key);
    const base = yours || theirs;
    const yourRating = yours ? averageRating(yours.ratings) : null;
    const theirRating = theirs ? averageRating(theirs.ratings) : null;
    const movie = {
      title: base.title,
      tmdb_id: base.tmdb_id,
      poster_path: base.poster_path,
      yourRating,
      theirRating,
    };

    if (yours && theirs) {
      bothSeen.push(movie);
      if (yourRating != null && theirRating != null) {
        const ratingDiff = Math.abs(yourRating - theirRating);
        if (ratingDiff >= 1) {
          disagreed.push({ ...movie, ratingDiff });
        }
        if (yourRating >= 4 && theirRating >= 4) {
          bothLoved.push(movie);
        }
      }
    } else if (yours) {
      onlyYou.push(movieFromAggregate(yours, yours.ratings));
    } else if (theirs) {
      onlyThem.push(movieFromAggregate(theirs, theirs.ratings));
    }
  }

  const byTitle = (a, b) => a.title.localeCompare(b.title);
  const byRatingDiff = (a, b) => b.ratingDiff - a.ratingDiff || byTitle(a, b);

  bothSeen.sort(byTitle);
  onlyYou.sort(byTitle);
  onlyThem.sort(byTitle);
  disagreed.sort(byRatingDiff);
  bothLoved.sort(byTitle);

  return {
    you: youProfile,
    them: themProfile,
    bothSeen,
    onlyYou,
    onlyThem,
    disagreed,
    bothLoved,
    bothWant: sharedWatchlistItems(yourWant, theirWant),
  };
}

/**
 * Public shape of a watch. `seat` and `auditorium` are never included at any
 * privacy setting — seat + auditorium + timestamp is a physical-location trail
 * and has no purpose on a leaderboard.
 */
export function publicWatchFromRow(row, { hideTheaters = false } = {}) {
  return {
    id: row.id,
    watched_on: row.watched_on,
    title: row.title,
    tmdb_id: row.tmdb_id,
    poster_path: row.poster_path || null,
    location: hideTheaters ? null : row.location,
    format: row.format || '',
    ticket_cents: row.ticket_cents,
    rating: row.rating != null ? Number(row.rating) : null,
    dnf: !!row.dnf,
    in_theaters: row.in_theaters !== false,
  };
}

/** Your own profile, readable whether or not you're opted in. */
export function getOwnProfile(userId) {
  return getUserPublicProfile(userId, { requirePublic: false });
}

export async function getUserPublicProfile(userId, { requirePublic = true } = {}) {
  await ensureSchema();

  const rows = await db()`
    SELECT u.id, u.name,
           m.promo_cents, m.standard_cents, m.current_cents,
           m.price_bump_on::text AS price_bump_on, m.price_tiers, m.display_name,
           m.username, m.public_profile, m.public_hide_theaters,
           m.rate_setup_complete, m.promo_folded
    FROM users u
    LEFT JOIN alist_membership m ON m.user_id = u.id
    WHERE u.id = ${userId}
  `;
  if (!rows.length) return null;

  const user = rows[0];
  // Indistinguishable from a nonexistent id, so opt-out status isn't probeable.
  if (requirePublic && !isPublicProfile(user)) return null;
  const membership = user.promo_cents != null
    ? {
      user_id: user.id,
      promo_cents: user.promo_cents,
      standard_cents: user.standard_cents,
      current_cents: user.current_cents,
      price_bump_on: user.price_bump_on,
      price_tiers: user.price_tiers,
      display_name: user.display_name,
      username: user.username,
      public_profile: user.public_profile,
      public_hide_theaters: user.public_hide_theaters,
      rate_setup_complete: user.rate_setup_complete !== false,
      promo_folded: !!user.promo_folded,
    }
    : defaultMembership(user.id);

  const watchRows = await listWatches(userId);
  const theaterRows = theaterWatches(watchRows);
  const summaryWatches = theaterRows.map((row) => ({
    watched_on: row.watched_on,
    title: row.title,
    tmdb_id: row.tmdb_id,
    location: row.location,
    format: row.format || '',
    saw_alone: !!row.saw_alone,
    ticket_cents: row.ticket_cents,
    runtime_min: row.runtime_min != null ? Number(row.runtime_min) : null,
    rating: row.rating != null ? Number(row.rating) : null,
    dnf: !!row.dnf,
  }));

  const summary = computeSummary(summaryWatches, membershipForBilling(membership, summaryWatches));
  const rated = summaryWatches.filter((w) => !w.dnf && w.rating != null);
  const dnfCount = summaryWatches.filter((w) => w.dnf).length;
  const avgRating = rated.length
    ? Math.round((rated.reduce((sum, w) => sum + w.rating, 0) / rated.length) * 10) / 10
    : null;

  const hideTheaters = membership.public_hide_theaters === true;

  const [rankRows, watchlistRows] = await Promise.all([
    db()`
      SELECT r.tmdb_id, r.position, r.title, r.year,
             COALESCE(NULLIF(r.poster_path, ''), c.poster_path) AS poster_path
      FROM alist_movie_ranks r
      LEFT JOIN alist_movie_cache c ON c.tmdb_id = r.tmdb_id
      WHERE r.user_id = ${userId}
      ORDER BY r.position ASC
    `,
    listWatchlist(userId),
  ]);

  const insightWatches = summaryWatches.map((watch) => ({
    ...watch,
    location: hideTheaters ? null : watch.location,
  }));
  const tmdbIds = [...new Set(
    insightWatches.map((watch) => Number(watch.tmdb_id)).filter((id) => Number.isInteger(id) && id > 0),
  )];
  const castByTmdbId = await loadCachedCastMap(tmdbIds);

  return {
    userId: user.id,
    displayName: publicDisplayName(membership, user),
    isPublic: isPublicProfile(membership),
    hideTheaters,
    stats: {
      totalSeen: summary.totalSeen,
      totalSavings: summary.totalSavings,
      totalCharged: summary.totalCharged,
      totalBilled: summary.totalBilled,
      costPerMovie: summary.costPerMovie,
      avgTicket: summary.avgTicket,
      avgRuntimeMin: summary.avgRuntimeMin,
      avgRating,
      dnfCount,
      periodMovies: summary.currentPeriod.movies,
      periodSavings: summary.currentPeriod.savings,
      periodMonth: summary.currentPeriod.month,
    },
    insights: {
      summary,
      ratings: ratingDistribution(insightWatches),
      actors: actorStats(insightWatches, castByTmdbId),
      rewatches: rewatchList(insightWatches),
      watches: insightWatches,
    },
    // Public logs are theater-only; your own profile includes home watches so
    // the log toolbar can mirror the main watch log filters.
    watches: (requirePublic ? theaterRows : watchRows)
      .map((row) => publicWatchFromRow(row, { hideTheaters })),
    // Same visibility as the public log: opted-in profiles (and your own).
    ranks: rankRows.map((row) => ({
      tmdb_id: Number(row.tmdb_id),
      position: Number(row.position),
      title: row.title,
      year: row.year != null ? Number(row.year) : null,
      poster_path: row.poster_path || null,
    })),
    watchlist: watchlistRows.map((row) => ({
      id: row.id,
      title: row.title,
      tmdb_id: row.tmdb_id || null,
      poster_path: row.poster_path || null,
      year: row.year != null ? Number(row.year) : null,
      release_date: row.release_date || row.release_date_raw || null,
      watch_at_home_override: row.watch_at_home_override === true,
      priority: row.priority != null ? Number(row.priority) : null,
    })),
  };
}

async function loadCachedCastMap(tmdbIds) {
  const uniqueIds = [...new Set((tmdbIds || []).map(Number).filter((id) => Number.isInteger(id) && id > 0))];
  const map = new Map();
  if (!uniqueIds.length) return map;
  const rows = await db()`
    SELECT tmdb_id, raw
    FROM alist_movie_cache
    WHERE tmdb_id = ANY(${uniqueIds})
  `;
  for (const row of rows) {
    const raw = row.raw && typeof row.raw === 'object' ? row.raw : {};
    if (raw.cast?.length) map.set(Number(row.tmdb_id), raw.cast);
  }
  return map;
}

export async function getLeaderboard() {
  await ensureSchema();

  // Opted-in members only — which also keeps this from loading every watch row
  // of every account into memory on each request.
  const [users, memberships, watchRows] = await Promise.all([
    db()`
      SELECT u.id, u.name
      FROM users u
      JOIN alist_membership m ON m.user_id = u.id
      WHERE m.public_profile = true
      ORDER BY u.created_at ASC
    `,
    db()`
      SELECT user_id, promo_cents, standard_cents, current_cents,
             price_bump_on::text AS price_bump_on, price_tiers, display_name,
             username, public_profile, public_hide_theaters,
             rate_setup_complete, promo_folded
      FROM alist_membership
      WHERE public_profile = true
    `,
    db()`
      SELECT w.user_id, w.watched_on::text AS watched_on, w.title, w.tmdb_id, w.location,
             w.format, w.saw_alone, w.ticket_cents, w.rating::float AS rating, w.dnf,
             w.in_theaters, c.runtime_min, c.poster_path
      FROM alist_watches w
      JOIN alist_membership m ON m.user_id = w.user_id
      LEFT JOIN alist_movie_cache c ON c.tmdb_id = w.tmdb_id
      WHERE m.public_profile = true
    `,
  ]);

  const membershipByUser = new Map(memberships.map((m) => [m.user_id, m]));
  const watchesByUser = new Map();
  for (const row of watchRows) {
    const watch = watchForSummary(row);
    if (!watch) continue;
    if (!watchesByUser.has(row.user_id)) watchesByUser.set(row.user_id, []);
    watchesByUser.get(row.user_id).push(watch);
  }

  return users.map((user) => {
    const membership = membershipByUser.get(user.id);
    if (!membership) return null;
    const watches = watchesByUser.get(user.id) || [];
    const summary = computeSummary(watches, membershipForBilling(membership, watches));
    const rated = watches.filter((w) => !w.dnf && w.rating != null);
    const dnfCount = watches.filter((w) => w.dnf).length;
    const avgRating = rated.length
      ? Math.round((rated.reduce((sum, w) => sum + w.rating, 0) / rated.length) * 10) / 10
      : null;

    return {
      userId: user.id,
      displayName: publicDisplayName(membership, user),
      totalSeen: summary.totalSeen,
      totalSavings: summary.totalSavings,
      totalCharged: summary.totalCharged,
      totalBilled: summary.totalBilled,
      costPerMovie: summary.costPerMovie,
      avgTicket: summary.avgTicket,
      avgRuntimeMin: summary.avgRuntimeMin,
      avgRating,
      dnfCount,
      periodMovies: summary.currentPeriod.movies,
      periodSavings: summary.currentPeriod.savings,
      recentPosters: recentWatchPosters(watches, 3),
    };
  }).filter(Boolean);
}

export function watchFromRow(row) {
  return {
    id: row.id,
    watched_on: row.watched_on,
    title: row.title,
    tmdb_id: row.tmdb_id,
    poster_path: row.poster_path || null,
    runtime_min: row.runtime_min != null ? Number(row.runtime_min) : null,
    location: row.location,
    format: row.format || '',
    saw_alone: !!row.saw_alone,
    auditorium: row.auditorium,
    seat: row.seat,
    ticket_cents: row.ticket_cents,
    rating: row.rating != null ? Number(row.rating) : null,
    dnf: !!row.dnf,
    notes: row.notes,
    in_theaters: row.in_theaters !== false,
    companions: Array.isArray(row.companions) ? row.companions : [],
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

async function findUserByUsername(username) {
  const normalized = String(username || '').trim().toLowerCase();
  if (!normalized) return null;
  const byHandle = await db()`
    SELECT m.user_id, m.username, m.display_name, m.public_profile, u.name
    FROM alist_membership m
    JOIN users u ON u.id = m.user_id
    WHERE lower(m.username) = ${normalized}
    LIMIT 1
  `;
  if (byHandle[0]) return byHandle[0];

  // Public members with no username still show on the leaderboard as their
  // first name. Let Seen with resolve that same handle uniquely.
  const byPublicName = await db()`
    SELECT m.user_id, m.username, m.display_name, m.public_profile, u.name
    FROM alist_membership m
    JOIN users u ON u.id = m.user_id
    WHERE m.public_profile = true
      AND m.username IS NULL
      AND u.name IS NOT NULL
      AND position('@' in u.name) = 0
      AND lower(split_part(trim(u.name), ' ', 1)) = ${normalized}
  `;
  if (byPublicName.length === 1) return byPublicName[0];
  if (byPublicName.length > 1) {
    return {
      error: 'That name matches more than one public profile. Ask them for their username.',
      status: 409,
    };
  }
  return null;
}

/**
 * Username autocomplete for "seen with" / invite flows.
 * An empty query lists every other member (people you've already watched with
 * first) so the first log can offer them before anyone has been tagged.
 * A typed query stays a short ranked match list.
 */
export async function searchAlistUsers(query, { excludeUserId = null, limit = 8 } = {}) {
  await ensureSchema();
  const needle = String(query || '').trim().toLowerCase();
  const cap = Math.min(Math.max(Number(limit) || 8, 1), 20);
  // Practical "everyone" for the empty picker. Typed search stays at `cap`.
  const browseCap = 500;

  if (!needle) {
    const rows = excludeUserId
      ? await db()`
          SELECT
            m.user_id,
            m.username,
            m.public_profile,
            u.name,
            EXISTS (
              SELECT 1
              FROM alist_watch_companions c
              JOIN alist_watches w ON w.id = c.watch_id
              WHERE w.user_id = ${excludeUserId}
                AND c.companion_user_id = m.user_id
            ) AS prior_companion
          FROM alist_membership m
          JOIN users u ON u.id = m.user_id
          WHERE (m.username IS NOT NULL OR m.public_profile = true)
            AND m.user_id <> ${excludeUserId}
          ORDER BY prior_companion DESC, lower(COALESCE(m.username, split_part(trim(u.name), ' ', 1))) ASC
          LIMIT ${browseCap}
        `
      : await db()`
          SELECT m.user_id, m.username, m.public_profile, u.name, false AS prior_companion
          FROM alist_membership m
          JOIN users u ON u.id = m.user_id
          WHERE m.username IS NOT NULL OR m.public_profile = true
          ORDER BY lower(COALESCE(m.username, split_part(trim(u.name), ' ', 1))) ASC
          LIMIT ${browseCap}
        `;
    return rows.map(searchHit).filter(Boolean);
  }

  const pattern = `%${needle}%`;
  const prefix = `${needle}%`;
  const rows = excludeUserId
    ? await db()`
        SELECT
          m.user_id,
          m.username,
          m.public_profile,
          u.name,
          EXISTS (
            SELECT 1
            FROM alist_watch_companions c
            JOIN alist_watches w ON w.id = c.watch_id
            WHERE w.user_id = ${excludeUserId}
              AND c.companion_user_id = m.user_id
          ) AS prior_companion
        FROM alist_membership m
        JOIN users u ON u.id = m.user_id
        WHERE m.user_id <> ${excludeUserId}
          AND (
            (m.username IS NOT NULL AND lower(m.username) LIKE ${pattern})
            OR (
              m.public_profile = true
              AND m.username IS NULL
              AND u.name IS NOT NULL
              AND position('@' in u.name) = 0
              AND lower(split_part(trim(u.name), ' ', 1)) LIKE ${pattern}
            )
          )
        ORDER BY
          prior_companion DESC,
          CASE WHEN lower(COALESCE(m.username, split_part(trim(u.name), ' ', 1))) LIKE ${prefix} THEN 0 ELSE 1 END,
          COALESCE(m.username, split_part(trim(u.name), ' ', 1)) ASC
        LIMIT ${cap}
      `
    : await db()`
        SELECT m.user_id, m.username, m.public_profile, u.name, false AS prior_companion
        FROM alist_membership m
        JOIN users u ON u.id = m.user_id
        WHERE
          (m.username IS NOT NULL AND lower(m.username) LIKE ${pattern})
          OR (
            m.public_profile = true
            AND m.username IS NULL
            AND u.name IS NOT NULL
            AND position('@' in u.name) = 0
            AND lower(split_part(trim(u.name), ' ', 1)) LIKE ${pattern}
          )
        ORDER BY
          CASE WHEN lower(COALESCE(m.username, split_part(trim(u.name), ' ', 1))) LIKE ${prefix} THEN 0 ELSE 1 END,
          COALESCE(m.username, split_part(trim(u.name), ' ', 1)) ASC
        LIMIT ${cap}
      `;

  return rows.map(searchHit).filter(Boolean);
}

function searchHit(row) {
  const username = inviteHandleOf(row, row);
  if (!username) return null;
  return {
    user_id: row.user_id,
    username,
    display_name: publicDisplayName(row, row),
    prior_companion: !!row.prior_companion,
  };
}

/** Invite / tag each username onto an existing watch; continues past per-user errors. */
export async function applySeenWith(fromUserId, watchId, usernames) {
  const handles = normalizeSeenWithUsernames(usernames);
  const results = [];
  for (const username of handles) {
    const result = await inviteToShowing(fromUserId, { watchId, username });
    if (result.error) {
      results.push({
        username,
        error: result.error,
        already_pending: /already pending/i.test(result.error || ''),
      });
      continue;
    }
    if (result.linked) {
      results.push({
        username: result.companion?.username || username,
        linked: true,
        already: !!result.already,
      });
      continue;
    }
    results.push({
      username: result.invite?.to_username || username,
      invited: true,
      invite_id: result.invite?.id || null,
    });
  }
  return {
    results,
    summary: summarizeBulkInviteResults(results),
  };
}

async function findMatchingWatchForUser(userId, snapshot) {
  const rows = await db()`
    SELECT id, watched_on::text AS watched_on, title, tmdb_id, location, format,
           saw_alone, auditorium, seat, ticket_cents, in_theaters
    FROM alist_watches
    WHERE user_id = ${userId}
      AND watched_on = ${snapshot.watched_on}
      AND in_theaters IS NOT FALSE
  `;
  // Prefer an exact theater match when one exists, otherwise any same-movie
  // same-date row — accepting must never invent a duplicate outing.
  const exact = rows.find((row) => watchesMatchForTogether(row, snapshot));
  if (exact) return exact;
  return rows.find((row) => watchesMatchSameMovieNight(row, snapshot)) || null;
}

/** Backfill blank theater/ticket/format/auditorium/seat/tmdb on an existing watch from a richer source. */
async function fillMissingWatchDetails(userId, existing, source) {
  const patch = missingWatchFieldsFromInvite(existing, source);
  if (!patch) return null;
  const nextLocation = patch.location ?? existing.location;
  const nextTicket = patch.ticket_cents !== undefined ? patch.ticket_cents : existing.ticket_cents;
  const nextFormat = patch.format ?? existing.format ?? '';
  const nextAuditorium = patch.auditorium !== undefined ? patch.auditorium : existing.auditorium;
  const nextSeat = patch.seat !== undefined ? patch.seat : existing.seat;
  const nextTmdb = patch.tmdb_id !== undefined ? patch.tmdb_id : existing.tmdb_id;
  await db()`
    UPDATE alist_watches SET
      location = ${nextLocation},
      ticket_cents = ${nextTicket},
      format = ${nextFormat},
      auditorium = ${nextAuditorium},
      seat = ${nextSeat},
      tmdb_id = ${nextTmdb},
      saw_alone = false,
      updated_at = now()
    WHERE id = ${existing.id} AND user_id = ${userId}
  `;
  return Object.keys(patch);
}

async function linkWatchesTogether(watchA, userA, watchB, userB) {
  await db()`
    INSERT INTO alist_watch_companions (watch_id, companion_user_id, companion_watch_id)
    VALUES (${watchA}, ${userB}, ${watchB})
    ON CONFLICT (watch_id, companion_user_id) DO UPDATE
      SET companion_watch_id = EXCLUDED.companion_watch_id
  `;
  await db()`
    INSERT INTO alist_watch_companions (watch_id, companion_user_id, companion_watch_id)
    VALUES (${watchB}, ${userA}, ${watchA})
    ON CONFLICT (watch_id, companion_user_id) DO UPDATE
      SET companion_watch_id = EXCLUDED.companion_watch_id
  `;
  await db()`
    UPDATE alist_watches
    SET saw_alone = false, updated_at = now()
    WHERE id = ANY(${[watchA, watchB]})
  `;
}

/**
 * Add another A-Lister to a theater showing.
 *
 * If they already logged the same movie/theater/date, tag both watches as
 * watched together immediately. Otherwise create a pending invite they can
 * accept (copies movie/theater/ticket/format/auditorium/seat into their log) or deny.
 */
export async function inviteToShowing(fromUserId, { watchId, username }) {
  await ensureSchema();

  const sourceRows = await db()`
    SELECT id, watched_on::text AS watched_on, title, tmdb_id, location, format,
           auditorium, seat, ticket_cents, in_theaters, saw_alone
    FROM alist_watches
    WHERE id = ${watchId} AND user_id = ${fromUserId}
    LIMIT 1
  `;
  const source = sourceRows[0];
  if (!source) return { error: 'Watch not found.', status: 404 };
  if (source.in_theaters === false) {
    return { error: 'Only theater screenings can be shared.', status: 400 };
  }
  if (!normalizeLocation(source.location)) {
    return { error: 'Add a theater before inviting someone.', status: 400 };
  }

  const target = await findUserByUsername(username);
  if (target?.error) return target;
  if (!target) return { error: 'No A-Lister found with that username.', status: 404 };
  if (target.user_id === fromUserId) {
    return { error: 'You cannot add yourself to a showing.', status: 400 };
  }

  const existingCompanion = await db()`
    SELECT watch_id FROM alist_watch_companions
    WHERE watch_id = ${source.id} AND companion_user_id = ${target.user_id}
    LIMIT 1
  `;
  if (existingCompanion.length) {
    return {
      linked: true,
      already: true,
      companion: {
        user_id: target.user_id,
        username: publicDisplayName(target, target),
      },
    };
  }

  const match = await findMatchingWatchForUser(target.user_id, source);
  if (match) {
    const filled_fields = await fillMissingWatchDetails(target.user_id, match, source);
    await linkWatchesTogether(source.id, fromUserId, match.id, target.user_id);
    return {
      linked: true,
      filled_fields,
      companion: {
        user_id: target.user_id,
        username: publicDisplayName(target, target),
        watch_id: match.id,
      },
    };
  }

  const pending = await db()`
    SELECT id FROM alist_watch_invites
    WHERE from_user_id = ${fromUserId}
      AND to_user_id = ${target.user_id}
      AND source_watch_id = ${source.id}
      AND status = 'pending'
    LIMIT 1
  `;
  if (pending.length) {
    return { error: 'That invite is already pending.', status: 409 };
  }

  const id = randomUUID();
  const rows = await db()`
    INSERT INTO alist_watch_invites (
      id, from_user_id, to_user_id, source_watch_id, status,
      watched_on, title, tmdb_id, location, format, auditorium, seat,
      ticket_cents, in_theaters
    ) VALUES (
      ${id}, ${fromUserId}, ${target.user_id}, ${source.id}, 'pending',
      ${source.watched_on}, ${source.title}, ${source.tmdb_id},
      ${source.location}, ${source.format || ''},
      ${source.auditorium || null}, ${source.seat || null},
      ${source.ticket_cents}, true
    )
    RETURNING id, from_user_id, to_user_id, source_watch_id, status,
              watched_on::text AS watched_on, title, tmdb_id, location, format,
              auditorium, seat, ticket_cents, in_theaters, created_watch_id,
              created_at, updated_at
  `;

  return {
    invite: inviteFromRow({
      ...rows[0],
      from_username: null,
      to_username: target.username,
    }),
  };
}

const BULK_INVITE_LIMIT = 100;

/**
 * Add one username to many theater screenings. Continues past per-watch
 * failures so a single bad row doesn't abort the rest of the batch.
 */
export async function inviteToShowingBulk(fromUserId, { username, watchIds }) {
  await ensureSchema();

  const ids = [...new Set(
    (Array.isArray(watchIds) ? watchIds : [])
      .map((id) => String(id || '').trim())
      .filter(Boolean),
  )];
  if (!ids.length) return { error: 'watch_ids is required.', status: 400 };
  if (ids.length > BULK_INVITE_LIMIT) {
    return { error: `Select at most ${BULK_INVITE_LIMIT} screenings.`, status: 400 };
  }

  const handle = String(username || '').trim();
  if (!handle) return { error: 'username is required.', status: 400 };

  const target = await findUserByUsername(handle);
  if (target?.error) return target;
  if (!target) return { error: 'No A-Lister found with that username.', status: 404 };
  if (target.user_id === fromUserId) {
    return { error: 'You cannot add yourself to a showing.', status: 400 };
  }

  const results = [];
  for (const watchId of ids) {
    const result = await inviteToShowing(fromUserId, { watchId, username: handle });
    if (result.error) {
      results.push({
        watch_id: watchId,
        error: result.error,
        already_pending: /already pending/i.test(result.error || ''),
      });
      continue;
    }
    if (result.linked) {
      results.push({
        watch_id: watchId,
        linked: true,
        already: !!result.already,
      });
      continue;
    }
    results.push({
      watch_id: watchId,
      invited: true,
      invite_id: result.invite?.id || null,
    });
  }

  return {
    username: publicDisplayName(target, target),
    results,
    summary: summarizeBulkInviteResults(results),
  };
}

function cryptoRandomId() {
  return randomUUID();
}

export async function listShowingInvites(userId) {
  await ensureSchema();
  await purgeOrphanShowingInvites();
  const rows = await db()`
    SELECT
      i.id, i.from_user_id, i.to_user_id, i.source_watch_id, i.status,
      i.watched_on::text AS watched_on, i.title, i.tmdb_id, i.location, i.format,
      i.auditorium, i.seat, i.ticket_cents, i.in_theaters, i.created_watch_id,
      i.created_at, i.updated_at,
      fm.username AS from_username, fu.name AS from_name,
      tm.username AS to_username, tu.name AS to_name,
      c.poster_path
    FROM alist_watch_invites i
    JOIN users fu ON fu.id = i.from_user_id
    JOIN users tu ON tu.id = i.to_user_id
    LEFT JOIN alist_membership fm ON fm.user_id = i.from_user_id
    LEFT JOIN alist_membership tm ON tm.user_id = i.to_user_id
    LEFT JOIN alist_movie_cache c ON c.tmdb_id = i.tmdb_id
    WHERE i.status = 'pending'
      AND (i.to_user_id = ${userId} OR i.from_user_id = ${userId})
    ORDER BY i.created_at DESC
  `;

  const incoming = [];
  const outgoing = [];
  for (const row of rows) {
    const invite = inviteFromRow({
      ...row,
      from_username: publicDisplayName(
        { username: row.from_username, name: row.from_name },
        { name: row.from_name },
      ),
      to_username: publicDisplayName(
        { username: row.to_username, name: row.to_name },
        { name: row.to_name },
      ),
    });
    if (row.to_user_id === userId) incoming.push(invite);
    else outgoing.push(invite);
  }
  return { incoming, outgoing };
}

/**
 * Drop invites whose sender or recipient no longer has a Neon Auth account.
 * App `users` rows can linger after Auth deletion; CASCADE only runs when the
 * app user row is deleted via /api/me.
 */
export async function purgeOrphanShowingInvites() {
  try {
    await db()`
      DELETE FROM alist_watch_invites i
      WHERE NOT EXISTS (
          SELECT 1 FROM neon_auth."user" au WHERE au.id::text = i.from_user_id
        )
        OR NOT EXISTS (
          SELECT 1 FROM neon_auth."user" au WHERE au.id::text = i.to_user_id
        )
    `;
  } catch (err) {
    const msg = String(err?.message || err);
    if (/neon_auth/i.test(msg) || /does not exist/i.test(msg)) return;
    throw err;
  }
}

/** Sender cancels a pending outgoing invite. */
export async function cancelShowingInvite(userId, inviteId) {
  await ensureSchema();
  const id = String(inviteId || '').trim();
  if (!id) return { error: 'id is required.', status: 400 };

  const rows = await db()`
    SELECT id, status
    FROM alist_watch_invites
    WHERE id = ${id} AND from_user_id = ${userId}
    LIMIT 1
  `;
  const invite = rows[0];
  if (!invite) return { error: 'Invite not found.', status: 404 };
  if (invite.status !== 'pending') {
    return { error: 'That invite is no longer pending.', status: 409 };
  }

  await db()`
    DELETE FROM alist_watch_invites
    WHERE id = ${invite.id} AND from_user_id = ${userId}
  `;
  return { cancelled: true, id: invite.id };
}

export async function respondToShowingInvite(userId, { inviteId, action }) {
  await ensureSchema();
  const act = String(action || '').trim().toLowerCase();
  if (act !== 'accept' && act !== 'deny') {
    return { error: 'action must be accept or deny.', status: 400 };
  }

  const rows = await db()`
    SELECT id, from_user_id, to_user_id, source_watch_id, status,
           watched_on::text AS watched_on, title, tmdb_id, location, format,
           auditorium, seat, ticket_cents, in_theaters, created_watch_id
    FROM alist_watch_invites
    WHERE id = ${inviteId} AND to_user_id = ${userId}
    LIMIT 1
  `;
  const invite = rows[0];
  if (!invite) return { error: 'Invite not found.', status: 404 };
  if (invite.status !== 'pending') {
    return { error: 'That invite is no longer pending.', status: 409 };
  }

  if (act === 'deny') {
    await db()`
      UPDATE alist_watch_invites
      SET status = 'denied', updated_at = now()
      WHERE id = ${invite.id}
    `;
    return { denied: true, id: invite.id };
  }

  // Accepting: if they already logged this movie on this date, tag that row
  // instead of creating a duplicate.
  const match = await findMatchingWatchForUser(userId, invite);
  let createdWatch = null;
  let watchId = match?.id || null;
  let filled_fields = null;

  if (watchId && match) {
    filled_fields = await fillMissingWatchDetails(userId, match, invite);
  } else if (!watchId) {
    const id = cryptoRandomId();
    const tmdbId = await resolveMovieTmdbId({
      title: invite.title,
      tmdbId: invite.tmdb_id,
      watchedOn: invite.watched_on,
    }) || invite.tmdb_id || null;
    const inserted = await db()`
      INSERT INTO alist_watches (
        id, user_id, watched_on, title, tmdb_id, location, format,
        saw_alone, auditorium, seat, ticket_cents, rating, dnf, notes, in_theaters
      ) VALUES (
        ${id}, ${userId}, ${invite.watched_on}, ${invite.title}, ${tmdbId},
        ${invite.location}, ${invite.format || ''}, false,
        ${invite.auditorium || null}, ${invite.seat || null},
        ${invite.ticket_cents}, null, false, null, true
      )
      RETURNING id, watched_on::text AS watched_on, title, tmdb_id, location, format,
                saw_alone, auditorium, seat, ticket_cents, rating::float AS rating,
                dnf, notes, in_theaters, created_at, updated_at
    `;
    createdWatch = watchFromRow({ ...inserted[0], companions: [] });
    watchId = createdWatch.id;
  }

  if (invite.source_watch_id && watchId) {
    await linkWatchesTogether(invite.source_watch_id, invite.from_user_id, watchId, userId);
  }

  await db()`
    UPDATE alist_watch_invites
    SET status = 'accepted',
        created_watch_id = ${watchId},
        updated_at = now()
    WHERE id = ${invite.id}
  `;

  return {
    accepted: true,
    linked: Boolean(match),
    reused_existing: Boolean(match),
    filled_fields,
    watch: createdWatch,
    watch_id: watchId,
  };
}


export function watchlistFromRow(row) {
  const releaseDate = normalizeReleaseDate(row.release_date || row.release_date_raw || null);
  return {
    id: row.id,
    title: row.title,
    tmdb_id: row.tmdb_id,
    poster_path: row.poster_path || null,
    year: row.year != null ? Number(row.year) : null,
    release_date: releaseDate,
    notes: row.notes,
    watch_at_home_override: row.watch_at_home_override === true,
    priority: row.priority != null ? Number(row.priority) : null,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

export async function saveWatchlistRanks(userId, rawRanks) {
  await ensureSchema();
  const ranks = normalizeWantRanks(rawRanks);
  if (!ranks.length) return [];
  const ids = ranks.map((row) => row.id);
  const owned = await db()`
    SELECT id FROM alist_watchlist
    WHERE user_id = ${userId} AND id = ANY(${ids})
  `;
  const allowed = new Set(owned.map((row) => String(row.id)));
  const applied = ranks.filter((row) => allowed.has(row.id));
  for (const row of applied) {
    await db()`
      UPDATE alist_watchlist
      SET priority = ${row.priority}, updated_at = now()
      WHERE id = ${row.id} AND user_id = ${userId}
    `;
  }
  return applied;
}

export async function saveTvWatchlistRanks(userId, rawRanks) {
  await ensureSchema();
  const ranks = normalizeWantRanks(rawRanks);
  if (!ranks.length) return [];
  const ids = ranks.map((row) => row.id);
  const owned = await db()`
    SELECT id FROM alist_tv_watchlist
    WHERE user_id = ${userId} AND id = ANY(${ids})
  `;
  const allowed = new Set(owned.map((row) => String(row.id)));
  const applied = ranks.filter((row) => allowed.has(row.id));
  for (const row of applied) {
    await db()`
      UPDATE alist_tv_watchlist
      SET priority = ${row.priority}, updated_at = now()
      WHERE id = ${row.id} AND user_id = ${userId}
    `;
  }
  return applied;
}

/**
 * Drop matching want-to-watch rows after a title is added to the watch log.
 * Matches by TMDB id and/or exact title (case-insensitive).
 */
export async function clearWatchlistForLoggedMovie(userId, { tmdbId = null, title = null } = {}) {
  await ensureSchema();
  const tid = tmdbId != null && Number.isFinite(Number(tmdbId)) ? Number(tmdbId) : null;
  const normalizedTitle = title != null ? String(title).trim() : '';
  if (tid == null && !normalizedTitle) return [];

  return db()`
    DELETE FROM alist_watchlist
    WHERE user_id = ${userId}
      AND (
        (${tid}::int IS NOT NULL AND tmdb_id = ${tid})
        OR (
          ${normalizedTitle} <> ''
          AND lower(trim(title)) = lower(${normalizedTitle})
        )
      )
    RETURNING id, title, tmdb_id
  `;
}

function normalizeReleaseDate(value) {
  if (!value) return null;
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toISOString().slice(0, 10);
  }
  const s = String(value).slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
}

export async function listTvWatches(userId) {
  // TV watches are intentionally excluded from A-List billing, insights,
  // leaderboard, and sidebar stats — only alist_watches feeds those.
  const rows = await db()`
    SELECT w.id, w.watched_on::text AS watched_on, w.title, w.tmdb_id,
           w.season, w.episode, w.rating::float AS rating, w.dnf, w.notes,
           w.created_at, w.updated_at, c.poster_path
    FROM alist_tv_watches w
    LEFT JOIN alist_tv_cache c ON c.tmdb_id = w.tmdb_id
    WHERE w.user_id = ${userId}
    ORDER BY w.watched_on DESC, w.created_at DESC
  `;
  return hydrateTvRows(rows);
}

export async function listTvWatchlist(userId) {
  const rows = await db()`
    SELECT
      w.id, w.title, w.tmdb_id, w.notes, w.priority, w.created_at, w.updated_at,
      c.poster_path, c.year, c.first_air_date,
      COALESCE(c.first_air_date::text, c.raw->>'first_air_date') AS first_air_date_raw
    FROM alist_tv_watchlist w
    LEFT JOIN alist_tv_cache c ON c.tmdb_id = w.tmdb_id
    WHERE w.user_id = ${userId}
    ORDER BY w.created_at DESC
  `;
  return hydrateTvRows(rows);
}

export function tvWatchFromRow(row) {
  return {
    id: row.id,
    watched_on: row.watched_on,
    title: row.title,
    tmdb_id: row.tmdb_id,
    poster_path: row.poster_path || null,
    season: row.season != null ? Number(row.season) : null,
    episode: row.episode != null ? Number(row.episode) : null,
    rating: row.rating != null ? Number(row.rating) : null,
    dnf: !!row.dnf,
    notes: row.notes,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

export function tvWatchlistFromRow(row) {
  const firstAirDate = normalizeReleaseDate(row.first_air_date || row.first_air_date_raw || null);
  return {
    id: row.id,
    title: row.title,
    tmdb_id: row.tmdb_id,
    poster_path: row.poster_path || null,
    year: row.year != null ? Number(row.year) : null,
    first_air_date: firstAirDate,
    release_date: firstAirDate,
    notes: row.notes,
    priority: row.priority != null ? Number(row.priority) : null,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}
