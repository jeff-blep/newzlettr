import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { openDb } from "../src/db/index.js";
import { type CardCtx, platformsCard, rankedCard, recentMoviesCard, recentShowsCard } from "../src/render/cards.js";
import { themeFor } from "../src/render/html.js";
import { getSection, parsePatch, setSection } from "../src/settings.js";

const ctx = (cardText?: CardCtx["cardText"], days = 7): CardCtx => ({
  t: themeFor("#7c5cff", "light"),
  days,
  itemsPerCard: 5,
  episodesPerShow: 3,
  showSummaries: false,
  watchLink: () => null,
  cardText,
});
const movie = { title: "Heat", year: 1995, ratingKey: "1", plays: 3 } as never;
const recent = (n: number) => Array.from({ length: n }, (_, i) => ({ title: `M${i}`, year: 2020, genres: [], ratingKey: String(i) })) as never[];
// The caption is the 20px line; the eyebrow is the uppercase accent line.
const caption = (html: string) => html.match(/font:600 20px[^>]*>([^<]*)</)?.[1] ?? null;
const eyebrow = (html: string) => html.match(/text-transform:uppercase[^>]*>([^<]*)</)?.[1] ?? null;

describe("card headings", () => {
  it("keeps today's text when nothing is customized", () => {
    const h = rankedCard(ctx(), "MOST_WATCHED_MOVIES", [movie], "plays");
    expect(eyebrow(h)).toBe("Most watched");
    expect(caption(h)).toBe("Movies everyone played");
    expect(caption(recentMoviesCard(ctx(), recent(1)))).toBe("1 new movie");
    expect(caption(recentMoviesCard(ctx(), recent(12)))).toBe("12 new movies");
    expect(eyebrow(platformsCard(ctx(undefined, 30), []))).toBe("Last 30 days");
  });

  it("uses custom text and escapes it", () => {
    const h = rankedCard(ctx({ MOST_WATCHED_MOVIES: { eyebrow: "Top 5", caption: "Crowd <favorites>" } }), "MOST_WATCHED_MOVIES", [movie], "plays");
    expect(eyebrow(h)).toBe("Top 5");
    expect(caption(h)).toBe("Crowd &lt;favorites&gt;");
  });

  it("a blank caption or eyebrow leaves the line out entirely", () => {
    const noCaption = rankedCard(ctx({ POPULAR_SHOWS: { caption: "" } }), "POPULAR_SHOWS", [movie], "users");
    expect(caption(noCaption)).toBeNull();
    expect(noCaption).not.toContain("font:600 20px");
    expect(eyebrow(noCaption)).toBe("Popular");
    const bare = rankedCard(ctx({ POPULAR_SHOWS: { eyebrow: "", caption: "" } }), "POPULAR_SHOWS", [movie], "users");
    expect(eyebrow(bare)).toBeNull();
    expect(caption(bare)).toBeNull();
  });

  it("fills {count}, {shows} and {window}", () => {
    expect(caption(recentMoviesCard(ctx({ RECENT_MOVIES: { caption: "{count} fresh arrivals ({window})" } }), recent(4)))).toBe("4 fresh arrivals (This week)");
    const shows = [
      { title: "A", ratingKey: "a", episodes: [{ label: "S1E1" }, { label: "S1E2" }] },
      { title: "B", ratingKey: "b", episodes: [{ label: "S2E1" }] },
    ] as never[];
    expect(caption(recentShowsCard(ctx({ RECENT_EPISODES: { caption: "{count} eps, {shows} shows, {nope}" } }), shows))).toBe("3 eps, 2 shows, {nope}");
  });

  it("is stored in Content settings and survives a partial save", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nz-headings-"));
    const db = openDb(path.join(dir, "t.db"));
    expect(getSection(db, "content").cardText).toEqual({});
    const p = parsePatch("content", { cardText: { HOST_PICK: { caption: "" }, POPULAR_PLATFORMS: { eyebrow: "  Devices  " } } });
    expect(p.ok).toBe(true);
    if (p.ok) setSection(db, "content", p.patch);
    setSection(db, "content", { itemsPerCard: 7 });
    expect(getSection(db, "content").cardText).toEqual({ HOST_PICK: { caption: "" }, POPULAR_PLATFORMS: { eyebrow: "Devices" } });
    db.close();
  });
});
