import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDb } from "../src/db/index.js";
import { runDueNewsletters } from "../src/scheduler.js";
import { describeCron, nextRuns, slotsBetween, validateCron } from "../src/schedule.js";
import { setSection } from "../src/settings.js";
import { client, startTestServer } from "./helpers.js";

const ONCE = "once 2026-12-31T20:00"; // 8 PM New York = 2027-01-01T01:00Z
const AT = "2027-01-01T01:00:00.000Z";

function setup(cron = ONCE) {
  const db = openDb(path.join(fs.mkdtempSync(path.join(os.tmpdir(), "nz-once-")), "t.db"));
  setSection(db, "general", { timezone: "America/New_York" });
  db.prepare("INSERT INTO templates(name, html) VALUES('T', '<p>hi</p>')").run();
  db.prepare("INSERT INTO recipients(email) VALUES('a@example.com')").run();
  db.prepare("INSERT INTO newsletters(name, template_id, schedule, enabled, updated_at) VALUES('Year end', 1, ?, 1, '2026-12-01T00:00:00.000Z')").run(JSON.stringify({ cron }));
  return db;
}
const sends = (db: ReturnType<typeof setup>) => db.prepare("SELECT scheduled_for, status FROM sends ORDER BY id").all() as { scheduled_for: string; status: string }[];
const enabled = (db: ReturnType<typeof setup>) => (db.prepare("SELECT enabled FROM newsletters").get() as { enabled: number }).enabled;

describe("one-time schedule helpers", () => {
  it("validates real dates only", () => {
    expect(validateCron(ONCE)).toBeNull();
    expect(validateCron("once 2026-02-30T08:00")).toMatch(/valid date/);
    expect(validateCron("once 2026-12-31T25:00")).toMatch(/valid date/);
    expect(validateCron("once tomorrow")).toMatch(/valid date/);
  });
  it("fires once, at the wall-clock time in the server's zone", () => {
    expect(nextRuns(ONCE, "America/New_York", 3, new Date("2026-12-01T00:00:00Z")).map((d) => d.toISOString())).toEqual([AT]);
    expect(nextRuns(ONCE, "America/New_York", 3, new Date("2027-01-02T00:00:00Z"))).toEqual([]);
    expect(slotsBetween(ONCE, "America/New_York", new Date("2027-01-01T00:59:00Z"), new Date("2027-01-01T01:00:00Z")).map((d) => d.toISOString())).toEqual([AT]);
    expect(slotsBetween(ONCE, "America/New_York", new Date(AT), new Date("2027-01-01T02:00:00Z"))).toEqual([]);
  });
  it("reads in plain English", () => {
    expect(describeCron(ONCE)).toBe("Once on Thu, Dec 31, 2026 at 8:00 PM");
    expect(describeCron("once 2027-07-04T09:05")).toBe("Once on Sun, Jul 4, 2027 at 9:05 AM");
  });
});

describe("one-time scheduler", () => {
  it("sends once at its moment, then switches the newsletter off", async () => {
    const db = setup();
    await runDueNewsletters(db, new Date("2027-01-01T00:59:00Z"));
    expect(sends(db)).toHaveLength(0);
    expect(enabled(db)).toBe(1);
    await Promise.all([runDueNewsletters(db, new Date("2027-01-01T01:00:20Z")), runDueNewsletters(db, new Date("2027-01-01T01:00:20Z"))]);
    await runDueNewsletters(db, new Date("2027-01-01T01:05:00Z"));
    expect(sends(db)).toEqual([{ scheduled_for: AT, status: "failed" }]); // no SMTP in tests; the slot still counts
    expect(enabled(db)).toBe(0);
  });
  it("a missed one-time send is recorded as skipped and the newsletter switches off", async () => {
    const db = setup();
    await runDueNewsletters(db, new Date("2027-01-01T03:00:00Z"));
    expect(sends(db)).toEqual([{ scheduled_for: AT, status: "skipped" }]);
    expect(enabled(db)).toBe(0);
  });
});

describe("one-time API guard", () => {
  let t: Awaited<ReturnType<typeof startTestServer>>;
  let c: ReturnType<typeof client>;
  beforeEach(async () => {
    t = await startTestServer();
    c = client(t.url);
    await c.req("POST", "/api/auth/setup", { username: "admin", password: "longenough1" });
    await c.req("POST", "/api/auth/login", { username: "admin", password: "longenough1" });
  });
  afterEach(() => t.close());

  it("won't switch on a one-time newsletter whose moment has passed", async () => {
    const tpl = (await c.req("POST", "/api/templates", { name: "T", html: "<p>Hi</p>" })).body;
    const base = { name: "Outage", templateId: tpl.id, allRecipients: true };
    const past = await c.req("POST", "/api/newsletters", { ...base, cron: "once 2020-01-01T08:00", enabled: true });
    expect(past.status).toBe(400);
    expect(past.body.error).toMatch(/already passed/);
    const off = await c.req("POST", "/api/newsletters", { ...base, cron: "once 2020-01-01T08:00", enabled: false });
    expect(off.status).toBe(201);
    expect(off.body.scheduleDescription).toBe("Once on Wed, Jan 1, 2020 at 8:00 AM");
    expect((await c.req("POST", `/api/newsletters/${off.body.id}/enabled`, { enabled: true })).status).toBe(400);
    const future = await c.req("POST", "/api/newsletters", { ...base, name: "Later", cron: "once 2099-12-31T20:00", enabled: true });
    expect(future.status).toBe(201);
    expect(future.body.nextRuns).toHaveLength(1);
  });
});
