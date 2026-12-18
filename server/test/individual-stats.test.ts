import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const sent: Record<string, unknown>[] = [];
vi.mock("../src/integrations/mail.js", async (orig) => {
  const real = await orig<typeof import("../src/integrations/mail.js")>();
  return {
    ...real,
    createTransport: () => ({
      sendMail: async (m: Record<string, unknown>) => {
        sent.push(m);
        return { messageId: "<x@test>", accepted: [] };
      },
      close: () => {},
    }),
  };
});
// No Tautulli in tests: each person's stats come from this table (hours by email).
const HOURS: Record<string, number> = { "ann@example.com": 12, "bob@example.com": 0 };
vi.mock("../src/data/individual.js", async (orig) => {
  const real = await orig<typeof import("../src/data/individual.js")>();
  return {
    ...real,
    loadIndividualContext: async (_db: unknown, days: number) => ({ days, users: [], watched: new Map(), joined: new Map(), excludeHost: false }),
    individualStats: async (_db: unknown, ctx: { days: number }, p: { email: string }) => ({
      days: ctx.days,
      seconds: (HOURS[p.email] ?? 0) * 3600,
      plays: 0,
      moviePlays: 0,
      episodePlays: 0,
      topMovies: [],
      topShows: [],
      favoritePlatform: null,
      busiest: null,
      topPercent: null,
      unfinished: 0,
      memberSince: null,
    }),
  };
});

const { openDb } = await import("../src/db/index.js");
const { setSection } = await import("../src/settings.js");
const { sendNewsletter } = await import("../src/mail/newsletter.js");
const { summarizeHistory, topPercent, unfinishedCount, tautulliUserFor } = await import("../src/data/individual.js");
const { individualStatsCard } = await import("../src/render/cards.js");
const { themeFor } = await import("../src/render/html.js");
const { usesPersonalCard, PERSONAL_CARD_ONLY } = await import("../src/render/render.js");
const { client, startTestServer } = await import("./helpers.js");

const user = (user_id: number, extra: Record<string, unknown> = {}) => ({ user_id, friendly_name: "", username: "", is_admin: 0, is_active: 1, ...extra });

describe("percentile", () => {
  const users = [user(1, { is_admin: 1 }), user(2), user(3), user(4), user(0)];
  const watched = new Map([
    [1, 9000],
    [2, 500],
    [3, 100],
  ]);
  it("ranks everyone by hours, zeros included, without counting the Local user", () => {
    const ctx = { users, watched, excludeHost: false };
    expect(topPercent(ctx, 1)).toBe(25); // 1st of 4
    expect(topPercent(ctx, 2)).toBe(50);
    expect(topPercent(ctx, 4)).toBe(100); // zero hours, last
  });
  it("can leave the host out, except on the host's own card", () => {
    const ctx = { users, watched, excludeHost: true };
    expect(topPercent(ctx, 2)).toBe(34); // 1st of 3
    expect(topPercent(ctx, 1)).toBe(25); // host still compared with everyone
  });
  it("someone Tautulli doesn't know counts as one more viewer with zero hours", () => {
    expect(topPercent({ users, watched, excludeHost: false }, null)).toBe(80); // tied with the other zero-hour viewer
  });
  it("finds people by Plex id, then by email", () => {
    const us = [user(7, { email: "Ann@Example.com" }), user(8)];
    expect(tautulliUserFor({ users: us }, { email: "x@example.com", plexUserId: "8" })?.user_id).toBe(8);
    expect(tautulliUserFor({ users: us }, { email: "ann@example.com", plexUserId: "999" })?.user_id).toBe(7);
    expect(tautulliUserFor({ users: us }, { email: "nobody@example.com", plexUserId: null })).toBeNull();
  });
});

describe("unfinished and busiest", () => {
  it("counts titles never watched to 75%", () => {
    expect(
      unfinishedCount([
        { rating_key: 1, percent_complete: 40 },
        { rating_key: 1, percent_complete: 90 }, // finished on a second try
        { rating_key: 2, percent_complete: 74 },
        { rating_key: 3, percent_complete: 75 },
        { rating_key: 4, percent_complete: 10, watched_status: 1 },
        { rating_key: 5, percent_complete: 5 },
      ]),
    ).toBe(2);
  });
  it("splits plays by type and finds the busiest month or weekday from the same rows", () => {
    const at = (iso: string) => Date.parse(iso) / 1000;
    const rows = [
      { media_type: "movie", date: at("2026-03-07T20:00:00Z") }, // Saturday
      { media_type: "episode", date: at("2026-03-14T20:00:00Z") }, // Saturday
      { media_type: "episode", date: at("2026-04-06T20:00:00Z") }, // Monday
      { media_type: "track", date: at("2026-04-07T20:00:00Z") },
    ];
    expect(summarizeHistory(rows, 365, "UTC")).toEqual({ plays: 4, movies: 1, episodes: 2, busiest: { kind: "month", label: "March 2026" } });
    expect(summarizeHistory(rows, 30, "UTC").busiest).toEqual({ kind: "day", label: "Saturday" });
    expect(summarizeHistory([], 30, "UTC")).toEqual({ plays: 0, movies: 0, episodes: 0, busiest: null });
  });
});

describe("Individual Stats card", () => {
  const c = { t: themeFor("#7c5cff", "light"), days: 365, itemsPerCard: 3, episodesPerShow: 3, showSummaries: false, watchLink: () => null };
  it("shows zeros as zeros", () => {
    const html = individualStatsCard(c, {
      days: 365, seconds: 0, plays: 0, moviePlays: 0, episodePlays: 0, topMovies: [], topShows: [],
      favoritePlatform: null, busiest: null, topPercent: 100, unfinished: 0, memberSince: null,
    });
    expect(html).toContain(">0.0<");
    expect(html).toContain("Top 100%");
    expect(html).toContain("No movies watched yet.");
    expect(html).toContain("Individual Stats");
  });
  it("lists a full top 5 regardless of the ranked-card row setting", () => {
    const five = [1, 2, 3, 4, 5].map((i) => ({ title: `Movie ${i}`, plays: 6 - i }));
    const html = individualStatsCard(c, {
      days: 30, seconds: 45000, plays: 20, moviePlays: 5, episodePlays: 15, topMovies: five, topShows: [],
      favoritePlatform: { name: "Apple TV", plays: 9, icon: "atv.png" }, busiest: { kind: "day", label: "Saturday" },
      topPercent: 15, unfinished: 3, memberSince: "host",
    });
    for (const i of [1, 2, 3, 4, 5]) expect(html).toContain(`Movie ${i}`);
    expect(html).toContain(">13<"); // 12.5 h rounds to a whole number above 10
    expect(html).toContain("Busiest day");
    expect(html).toContain("Server host");
  });
});

describe("personal newsletters", () => {
  beforeEach(() => {
    sent.length = 0;
  });

  const setup = (delivery: "group" | "personal") => {
    const db = openDb(path.join(fs.mkdtempSync(path.join(os.tmpdir(), "nz-personal-")), "t.db"));
    setSection(db, "smtp", { host: "smtp.example.com", username: "noreply@example.com", password: "x", fromName: "Test" });
    const tpl = (db.prepare("INSERT INTO templates(name, html) VALUES('T', ?) RETURNING id").get('<p>Hi</p><div data-card="CARD_INDIVIDUAL_STATS"></div>') as { id: number }).id;
    for (const e of Object.keys(HOURS)) db.prepare("INSERT INTO recipients(name, email) VALUES(?, ?)").run(e, e);
    const id = (
      db
        .prepare(
          "INSERT INTO newsletters(name, subject, template_id, schedule, history_days, send_as_bcc, all_recipients, enabled, header_title, delivery, stats_days) VALUES('N', 'S', ?, '{}', 7, 1, 1, 0, 'Test', ?, 30) RETURNING id",
        )
        .get(tpl, delivery) as { id: number }
    ).id;
    return { db, id };
  };

  it("sends everyone their own email with only their own stats, never BCC", async () => {
    const { db, id } = setup("personal");
    const rec = await sendNewsletter(db, id, { trigger: "manual" });
    expect(rec.status).toBe("sent");
    expect(rec.recipientCount).toBe(2);
    expect(sent).toHaveLength(2);
    for (const m of sent) {
      expect(m.bcc).toBeUndefined();
      const to = String(m.to);
      const html = String(m.html);
      if (to.includes("ann@")) expect(html).toContain(">12<");
      else expect(html).toContain(">0.0<");
      expect(html).not.toContain("nz:individual-stats");
    }
  });

  it("refuses to send a Group newsletter whose template has the card", async () => {
    const { db, id } = setup("group");
    const rec = await sendNewsletter(db, id, { trigger: "manual" });
    expect(rec.status).toBe("failed");
    expect(rec.error).toBe(PERSONAL_CARD_ONLY);
    expect(sent).toHaveLength(0);
  });

  it("detects the card in either marker shape", () => {
    expect(usesPersonalCard("<p>{{CARD_INDIVIDUAL_STATS}}</p>")).toBe(true);
    expect(usesPersonalCard('<div data-card="CARD_INDIVIDUAL_STATS"></div>')).toBe(true);
    expect(usesPersonalCard("<p>{{CARD_HOST_PICK}}</p>")).toBe(false);
  });
});

describe("the Group lock (API)", () => {
  let t: Awaited<ReturnType<typeof startTestServer>>;
  let c: ReturnType<typeof client>;
  beforeEach(async () => {
    t = await startTestServer();
    c = client(t.url);
    await c.req("POST", "/api/auth/setup", { username: "admin", password: "longenough1" });
    await c.req("POST", "/api/auth/login", { username: "admin", password: "longenough1" });
  });
  afterEach(() => t.close());

  it("blocks saving, switching to Group, and adding the card to a template a Group newsletter uses", async () => {
    const plain = (await c.req("POST", "/api/templates", { name: "Plain", html: "<p>Hi</p>" })).body;
    const stats = (await c.req("POST", "/api/templates", { name: "Stats", html: "<p>{{CARD_INDIVIDUAL_STATS}}</p>" })).body;
    const base = { name: "Weekly", cron: "0 8 * * 0", allRecipients: true };

    expect((await c.req("POST", "/api/newsletters", { ...base, templateId: stats.id })).status).toBe(400);
    const personal = await c.req("POST", "/api/newsletters", { ...base, templateId: stats.id, delivery: "personal", statsDays: 200 });
    expect(personal.status).toBe(201);
    expect(personal.body).toMatchObject({ delivery: "personal", statsDays: 200, usesIndividualStats: true });

    const flip = await c.req("PUT", `/api/newsletters/${personal.body.id}`, { ...base, name: "Weekly", templateId: stats.id, delivery: "group" });
    expect(flip.status).toBe(400);
    expect(flip.body.error).toMatch(/Personal/);

    const group = (await c.req("POST", "/api/newsletters", { ...base, name: "Group one", templateId: plain.id })).body;
    expect(group.delivery).toBe("group");
    const edit = await c.req("PUT", `/api/templates/${plain.id}`, { html: "<p>{{CARD_INDIVIDUAL_STATS}}</p>" });
    expect(edit.status).toBe(400);
    expect(edit.body.error).toContain("“Group one”");
    expect((await c.req("PUT", `/api/templates/${plain.id}`, { html: "<p>Still fine</p>" })).status).toBe(200);
    expect((await c.req("POST", "/api/newsletters", { ...base, name: "Bad", templateId: plain.id, delivery: "personal", statsDays: 400 })).status).toBe(400);
  });
});
