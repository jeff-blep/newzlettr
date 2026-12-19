import type { MediaRef } from "../../../shared/types.js";
import type { DB } from "../db/index.js";
import type { PlexItem } from "../integrations/plex.js";
import { logger } from "../logging.js";
import { plexClient } from "../services.js";

const log = logger("freshen");
const TTL = 10 * 60_000;
type Current = { ratingKey: string; thumb?: string } | null;
const cache = new Map<string, { at: number; value: Current }>();

export function clearFreshenCache(): void {
  cache.clear();
}

const norm = (s: string) => s.trim().toLowerCase();

/** The library item a ranked title refers to *now*: same id if it still exists, else found by title + year. */
async function current(db: DB, ref: MediaRef, kind: "movie" | "show"): Promise<Current> {
  const key = `${kind}:${ref.ratingKey ?? ""}:${norm(ref.title)}:${ref.year ?? ""}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL) return hit.value;
  const plex = plexClient(db);
  let value: Current = null;
  const still = ref.ratingKey ? await plex.metadata(ref.ratingKey) : null;
  if (still && still.type === kind) value = { ratingKey: still.ratingKey, thumb: still.thumb };
  else {
    // Replaced or upgraded files get a new id in Plex; Tautulli's history keeps the old one.
    const found = (await plex.search(ref.title, 20)).filter((m: PlexItem) => m.type === kind && norm(m.title) === norm(ref.title));
    const best = found.find((m) => !ref.year || m.year === ref.year) ?? found.find((m) => ref.year && m.year && Math.abs(m.year - ref.year) <= 1);
    if (best) {
      value = { ratingKey: best.ratingKey, thumb: best.thumb };
      log.debug({ title: ref.title, from: ref.ratingKey, to: best.ratingKey }, "ranked title moved in Plex");
    }
  }
  cache.set(key, { at: Date.now(), value });
  return value;
}

/**
 * Points ranked titles from Tautulli at what's in Plex today (current id, poster and link),
 * merges rows that turn out to be the same title (plays split between an old and a new copy),
 * and re-ranks by `metric`. A title that's gone entirely loses its poster (placeholder box)
 * instead of showing a broken image. If Plex can't be reached the list is returned unchanged.
 */
export async function freshenRefs(db: DB, refs: MediaRef[], kind: "movie" | "show", metric: "plays" | "users"): Promise<MediaRef[]> {
  if (!refs.length || !plexClient(db).configured) return refs;
  let resolved: MediaRef[];
  try {
    resolved = await Promise.all(
      refs.map(async (r) => {
        const now = await current(db, r, kind);
        return now ? { ...r, ratingKey: now.ratingKey, thumb: now.thumb ?? r.thumb } : { ...r, thumb: undefined };
      }),
    );
  } catch (e) {
    log.warn({ err: (e as Error).message }, "couldn't check ranked titles against Plex");
    return refs;
  }
  const merged: MediaRef[] = [];
  const byKey = new Map<string, MediaRef>();
  for (const r of resolved) {
    const same = r.ratingKey ? byKey.get(r.ratingKey) : undefined;
    if (!same) {
      merged.push(r);
      if (r.ratingKey) byKey.set(r.ratingKey, r);
      continue;
    }
    same.plays = (same.plays ?? 0) + (r.plays ?? 0);
    same.seconds = (same.seconds ?? 0) + (r.seconds ?? 0) || undefined;
    same.users = Math.max(same.users ?? 0, r.users ?? 0) || undefined;
  }
  return merged.sort((a, b) => (b[metric] ?? 0) - (a[metric] ?? 0));
}
