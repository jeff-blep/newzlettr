import type { MediaRef, PlatformStat } from "../../../shared/types.js";
import type { DB } from "../db/index.js";
import type { HistoryRow, TautulliUser } from "../integrations/tautulli.js";
import { logger } from "../logging.js";
import { tautulliClient } from "../services.js";
import { effectiveTimezone, getSection } from "../settings.js";
import { fetchShares } from "./plexAccess.js";
import { freshenRefs } from "./freshen.js";
import { movieRef, platformStat, rows, showRef } from "./stats.js";

const log = logger("individual-stats");

/** Below this share of a title watched, it counts as unfinished. */
export const UNFINISHED_BELOW = 75;
/** Windows this long or longer show the busiest month; shorter ones the busiest weekday. */
const MONTH_VIEW_DAYS = 60;

export interface IndividualStats {
  days: number;
  seconds: number;
  plays: number;
  moviePlays: number;
  episodePlays: number;
  topMovies: MediaRef[];
  topShows: MediaRef[];
  favoritePlatform: PlatformStat | null;
  /** "March" / "Saturday", or null with no plays. */
  busiest: { kind: "month" | "day"; label: string } | null;
  /** "Top N%" (1–100) by hours watched, or null when there's nobody to compare against. */
  topPercent: number | null;
  unfinished: number;
  /** Epoch seconds they joined, "host" for the server owner, null when unknown. */
  memberSince: number | "host" | null;
}

export interface Person {
  email: string;
  plexUserId: string | null;
}

/** What every person's card shares: fetched once per send, not once per person. */
export interface IndividualContext {
  days: number;
  users: TautulliUser[];
  /** Tautulli user id → seconds watched in the window. */
  watched: Map<number, number>;
  /** Plex user id → epoch seconds they accepted the share. */
  joined: Map<string, number>;
  excludeHost: boolean;
}

export async function loadIndividualContext(db: DB, days: number): Promise<IndividualContext> {
  const taut = tautulliClient(db);
  const [users, top, shares] = await Promise.all([
    taut.users(),
    taut.call<{ stat_id: string; rows: { user_id: number; total_duration: number }[] }[]>("get_home_stats", {
      time_range: days,
      stats_type: "duration",
      stat_id: "top_users",
      stats_count: 1000,
    }),
    fetchShares(db).catch((e) => {
      log.warn({ err: (e as Error).message }, "couldn't read Plex shares; member-since dates unavailable");
      return [];
    }),
  ]);
  const watched = new Map<number, number>();
  for (const r of (Array.isArray(top) ? top : [top]).flatMap((s) => s?.rows ?? [])) watched.set(Number(r.user_id), Number(r.total_duration) || 0);
  const joined = new Map<string, number>();
  for (const s of shares) if (s.userId && s.acceptedAt) joined.set(s.userId, s.acceptedAt);
  return { days, users, watched, joined, excludeHost: getSection(db, "content").statsExcludeHost };
}

/** The Tautulli user behind a recipient: their Plex user id first, else their email. */
export function tautulliUserFor(ctx: Pick<IndividualContext, "users">, p: Person): TautulliUser | null {
  if (p.plexUserId) {
    const byId = ctx.users.find((u) => String(u.user_id) === p.plexUserId);
    if (byId) return byId;
  }
  const email = p.email.trim().toLowerCase();
  return ctx.users.find((u) => (u.email ?? "").trim().toLowerCase() === email) ?? null;
}

/**
 * "Top N%" by seconds watched among everyone the server is shared with (active Tautulli users,
 * plus anyone who watched in the window), zeros included. The host can be left out of the
 * comparison, except when it's the host's own card.
 */
export function topPercent(ctx: Pick<IndividualContext, "users" | "watched" | "excludeHost">, userId: number | null): number | null {
  const pool = new Set<number>();
  for (const u of ctx.users) if (u.is_active && Number(u.user_id) !== 0) pool.add(Number(u.user_id));
  for (const id of ctx.watched.keys()) if (id !== 0) pool.add(id);
  if (ctx.excludeHost) for (const u of ctx.users) if (u.is_admin && Number(u.user_id) !== userId) pool.delete(Number(u.user_id));
  if (userId !== null) pool.add(userId);
  const mine = userId === null ? 0 : (ctx.watched.get(userId) ?? 0);
  const others = [...pool].filter((id) => id !== userId);
  if (!others.length) return null;
  const ahead = others.filter((id) => (ctx.watched.get(id) ?? 0) > mine).length;
  // Without a Tautulli account they still count as one more person with zero hours.
  const size = others.length + 1;
  return Math.min(100, Math.max(1, Math.ceil(((ahead + 1) / size) * 100)));
}

/** Titles started in the window but never watched to UNFINISHED_BELOW percent. */
export function unfinishedCount(history: HistoryRow[]): number {
  const best = new Map<string, number>();
  for (const h of history) {
    if (h.rating_key == null) continue;
    const k = String(h.rating_key);
    const pct = h.watched_status === 1 ? 100 : Number(h.percent_complete) || 0;
    best.set(k, Math.max(best.get(k) ?? 0, pct));
  }
  return [...best.values()].filter((p) => p < UNFINISHED_BELOW).length;
}

/**
 * Plays split by type, plus the busiest month (long windows) or weekday (short ones), all from
 * the same history rows - so movies + episodes always add up to the play count.
 */
export function summarizeHistory(history: HistoryRow[], days: number, timeZone: string) {
  let movies = 0;
  let episodes = 0;
  const buckets = new Map<string, number>();
  const kind: "month" | "day" = days >= MONTH_VIEW_DAYS ? "month" : "day";
  const fmt = new Intl.DateTimeFormat("en-US", kind === "month" ? { month: "long", year: "numeric", timeZone } : { weekday: "long", timeZone });
  for (const h of history) {
    if (h.media_type === "movie") movies++;
    else if (h.media_type === "episode") episodes++;
    const at = Number(h.date);
    if (at > 0) {
      const k = fmt.format(new Date(at * 1000));
      buckets.set(k, (buckets.get(k) ?? 0) + 1);
    }
  }
  let busiest: IndividualStats["busiest"] = null;
  let max = 0;
  for (const [label, n] of buckets) if (n > max) [max, busiest] = [n, { kind, label }];
  return { plays: history.length, movies, episodes, busiest };
}

const zeros = (days: number, memberSince: IndividualStats["memberSince"], percent: number | null): IndividualStats => ({
  days,
  seconds: 0,
  plays: 0,
  moviePlays: 0,
  episodePlays: 0,
  topMovies: [],
  topShows: [],
  favoritePlatform: null,
  busiest: null,
  topPercent: percent,
  unfinished: 0,
  memberSince,
});

/** One person's card data. Someone Tautulli doesn't know still gets a card - all zeros. */
export async function individualStats(db: DB, ctx: IndividualContext, p: Person, now = new Date()): Promise<IndividualStats> {
  const u = tautulliUserFor(ctx, p);
  if (!u) return zeros(ctx.days, null, topPercent(ctx, null));
  const id = Number(u.user_id);
  const memberSince: IndividualStats["memberSince"] = u.is_admin ? "host" : (ctx.joined.get(String(id)) ?? (p.plexUserId ? (ctx.joined.get(p.plexUserId) ?? null) : null));
  const taut = tautulliClient(db);
  const days = ctx.days;
  const since = now.getTime() - days * 86400_000;
  const [time, home, rows_] = await Promise.all([
    taut.userWatchTime(id, days),
    taut.homeStats(days, 10, id),
    taut.userHistory(id, new Date(since).toISOString().slice(0, 10)),
  ]);
  // `after` is a whole day; trim to the exact window.
  const history = rows_.filter((h) => !(Number(h.date) > 0) || Number(h.date) * 1000 >= since);
  const sum = summarizeHistory(history, days, effectiveTimezone(db));
  return {
    days,
    seconds: time.seconds,
    plays: sum.plays,
    moviePlays: sum.movies,
    episodePlays: sum.episodes,
    topMovies: (await freshenRefs(db, rows(home, "top_movies").map(movieRef), "movie", "plays")).slice(0, 5),
    topShows: (await freshenRefs(db, rows(home, "top_tv").map(showRef), "show", "plays")).slice(0, 5),
    favoritePlatform: rows(home, "top_platforms").map(platformStat)[0] ?? null,
    busiest: sum.busiest,
    topPercent: topPercent(ctx, id),
    unfinished: unfinishedCount(history),
    memberSince,
  };
}
