import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearFreshenCache, freshenRefs } from "../src/data/freshen.js";
import { openDb } from "../src/db/index.js";
import { PlexClient } from "../src/integrations/plex.js";
import { setSection } from "../src/settings.js";

// Plex today: 100 still exists (new poster); 200 was upgraded and is now 201; 300 is gone entirely.
const LIBRARY: Record<string, { ratingKey: string; type: string; title: string; year: number; thumb: string }> = {
  "100": { ratingKey: "100", type: "movie", title: "Still Here", year: 2020, thumb: "/thumb/100/new" },
  "201": { ratingKey: "201", type: "movie", title: "Upgraded", year: 2026, thumb: "/thumb/201" },
};

let metadataCalls = 0;
beforeEach(() => {
  clearFreshenCache();
  metadataCalls = 0;
  vi.spyOn(PlexClient.prototype, "metadata").mockImplementation(async (rk: string) => {
    metadataCalls++;
    return (LIBRARY[rk] as never) ?? null;
  });
  vi.spyOn(PlexClient.prototype, "search").mockImplementation(async (q: string) => Object.values(LIBRARY).filter((m) => m.title === q) as never);
});
afterEach(() => vi.restoreAllMocks());

function db() {
  const d = openDb(path.join(fs.mkdtempSync(path.join(os.tmpdir(), "nz-fresh-")), "t.db"));
  setSection(d, "plex", { url: "http://plex.test:32400", token: "t" });
  return d;
}

describe("freshenRefs", () => {
  it("follows upgraded titles to their new id and poster, and blanks posters of titles that are gone", async () => {
    const out = await freshenRefs(
      db(),
      [
        { ratingKey: "100", title: "Still Here", year: 2020, thumb: "/thumb/100/old", plays: 9 },
        { ratingKey: "200", title: "Upgraded", year: 2026, thumb: "/thumb/200", plays: 8 },
        { ratingKey: "300", title: "Deleted", year: 2019, thumb: "/thumb/300", plays: 7 },
      ],
      "movie",
      "plays",
    );
    expect(out.map((m) => [m.title, m.ratingKey, m.thumb])).toEqual([
      ["Still Here", "100", "/thumb/100/new"],
      ["Upgraded", "201", "/thumb/201"],
      ["Deleted", "300", undefined],
    ]);
  });

  it("merges plays split between the old and new copy and re-ranks", async () => {
    const out = await freshenRefs(
      db(),
      [
        { ratingKey: "100", title: "Still Here", year: 2020, plays: 6 },
        { ratingKey: "200", title: "Upgraded", year: 2026, plays: 4 },
        { ratingKey: "201", title: "Upgraded", year: 2026, plays: 5 },
      ],
      "movie",
      "plays",
    );
    expect(out.map((m) => [m.title, m.plays])).toEqual([
      ["Upgraded", 9],
      ["Still Here", 6],
    ]);
  });

  it("asks Plex once per title within a few minutes", async () => {
    const d = db();
    const list = [{ ratingKey: "100", title: "Still Here", year: 2020, plays: 1 }];
    await freshenRefs(d, list, "movie", "plays");
    await freshenRefs(d, list, "movie", "plays");
    expect(metadataCalls).toBe(1);
  });

  it("leaves the list alone when Plex can't be reached", async () => {
    vi.spyOn(PlexClient.prototype, "metadata").mockRejectedValue(new Error("ECONNREFUSED"));
    const list = [{ ratingKey: "100", title: "Still Here", thumb: "/old", plays: 1 }];
    expect(await freshenRefs(db(), list, "movie", "plays")).toEqual(list);
  });
});
