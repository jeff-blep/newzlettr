import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { openDb } from "../src/db/index.js";
import { type CardCtx, hostPickCard, serverTotalsCard, windowLabel, platformsCard, rankedCard, recentMoviesCard, recentShowsCard } from "../src/render/cards.js";
import { themeFor } from "../src/render/html.js";
import { getSection, parsePatch, setSection } from "../src/settings.js";

const ctx = (cardText?: CardCtx["cardText"]): CardCtx => ({
  t: themeFor("#7c5cff", "light"),
  days: 7,
  itemsPerCard: 5,
  episodesPerShow: 3,
  showSummaries: false,
  watchLink: () => null,
  cardText,
});
const movie = { title: "Heat", year: 1995, ratingKey: "1", plays: 3 } as never;
const recent = (n: number) => Array.from({ length: n }, (_, i) => ({ title: `M${i}`, year: 2020, genres: [], ratingKey: String(i) })) as never[];
// The caption is the 20px line; the title is the uppercase accent line.
const caption = (html: string) => html.match(/font:600 20px[^>]*>([^<]*)</)?.[1] ?? null;
const title = (html: string) => html.match(/text-transform:uppercase[^>]*>([^<]*)</)?.[1] ?? null;

describe("card titles and captions", () => {
  it("fixed titles with the default captions", () => {
    const h = rankedCard(ctx(), "MOST_WATCHED_SHOWS", [movie], "plays");
    expect(title(h)).toBe("Most Watched TV Shows");
    expect(caption(h)).toBe("The most viewed TV shows");
    expect(caption(rankedCard(ctx(), "POPULAR_MOVIES", [movie], "users"))).toBe("Movies with the most viewers");
    expect(title(platformsCard(ctx(), []))).toBe("Popular Platforms");
    expect(caption(hostPickCard(ctx(), { item: { title: "Heat" } as never, note: "" }))).toBe("Your Plex Media Server host&#39;s recommendation");
  });

  it("New Movies / New Episodes titles carry the live count; captions stay fixed", () => {
    expect(title(recentMoviesCard(ctx(), recent(12)))).toBe("12 Recently Added Movies");
    expect(title(recentMoviesCard(ctx(), recent(1)))).toBe("1 Recently Added Movie");
    expect(title(recentMoviesCard(ctx(), []))).toBe("Recently Added Movies");
    expect(caption(recentMoviesCard(ctx(), recent(12)))).toBe("New movies added");
    const shows = [
      { title: "A", ratingKey: "a", episodes: [{ label: "S1E1" }, { label: "S1E2" }] },
      { title: "B", ratingKey: "b", episodes: [{ label: "S2E1" }] },
    ] as never[];
    const eps = recentShowsCard(ctx(), shows);
    expect(title(eps)).toBe("3 Recently Added Episodes");
    expect(caption(eps)).toBe("New TV show episodes added");
  });

  it("uses the host's caption (escaped) and can leave it off with no gap", () => {
    expect(caption(rankedCard(ctx({ MOST_WATCHED_MOVIES: { caption: "Crowd <favorites>" } }), "MOST_WATCHED_MOVIES", [movie], "plays"))).toBe(
      "Crowd &lt;favorites&gt;",
    );
    const none = rankedCard(ctx({ POPULAR_SHOWS: { caption: "" } }), "POPULAR_SHOWS", [movie], "users");
    expect(none).not.toContain("font:600 20px");
    expect(title(none)).toBe("Popular TV Shows");
  });

  it("is stored in Content settings and survives a partial save", () => {
    const db = openDb(path.join(fs.mkdtempSync(path.join(os.tmpdir(), "nz-captions-")), "t.db"));
    expect(getSection(db, "content").cardText).toEqual({});
    const p = parsePatch("content", { cardText: { HOST_PICK: { caption: "" }, POPULAR_PLATFORMS: { caption: "  Devices  " } } });
    expect(p.ok).toBe(true);
    if (p.ok) setSection(db, "content", p.patch);
    setSection(db, "content", { itemsPerCard: 7 });
    expect(getSection(db, "content").cardText).toEqual({ HOST_PICK: { caption: "" }, POPULAR_PLATFORMS: { caption: "Devices" } });
    db.close();
  });
});

describe("server totals", () => {
  it("adds what was added in the window, with new series counted apart from episodes", () => {
    const base = { library: { movies: 5695, shows: 1444, episodes: 87715 }, window: null, mostWatchedMovies: [], mostWatchedShows: [], popularMovies: [], popularShows: [], platforms: [], errors: [], excludedUsers: [] };
    const html = serverTotalsCard(ctx(), { ...base, days: 7, added: { movies: 8, shows: 1, episodes: 74 } } as never);
    expect(html).toContain("THIS WEEK");
    expect(html).not.toContain("ADDED");
    expect(html).toContain("movies added");
    expect(html).toContain("new TV show<");
    expect(html).toContain(">74<");
    const year = serverTotalsCard({ ...ctx(), days: 365 }, { ...base, days: 365, added: { movies: 391, shows: 170, episodes: 5669 } } as never);
    expect(year).toContain("THIS YEAR");
    expect(year).toContain(">5,669<");
    expect(serverTotalsCard(ctx(), { ...base, days: 7, added: null } as never)).not.toContain("movies added");
  });
});

describe("window labels", () => {
  it("names the common windows and counts days otherwise", () => {
    expect([1, 7, 14, 30, 365, 10, 90].map(windowLabel)).toEqual(["Today", "This Week", "Last 2 Weeks", "This Month", "This Year", "Last 10 Days", "Last 90 Days"]);
  });
});
