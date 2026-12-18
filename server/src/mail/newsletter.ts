import type { SendRecord, SendTrigger } from "../../../shared/types.js";
import type { DB } from "../db/index.js";
import { smtpConfigured } from "../integrations/mail.js";
import { logger } from "../logging.js";
import { resolveForEmail } from "../render/images.js";
import { PERSONAL_CARD_ONLY, personalize, type RenderedEmail, renderNewsletter, usesPersonalCard } from "../render/render.js";
import { individualStatsCard } from "../render/cards.js";
import { type IndividualContext, individualStats, loadIndividualContext, type Person } from "../data/individual.js";
import { htmlToText } from "../render/sanitize.js";
import { DEFAULT_LOOK, EMAIL_THEMES, type EmailTheme, getSection, HEX_COLOR, type Look, DEFAULT_HISTORY_DAYS } from "../settings.js";
import { sendMail } from "./send.js";
import type { MailAttachment } from "../render/images.js";
import { notifySendInBackground } from "../notify/index.js";

const log = logger("newsletter");

export interface NewsletterRow {
  id: number;
  name: string;
  subject: string;
  template_id: number | null;
  schedule: string;
  history_days: number | null;
  send_as_bcc: number;
  all_recipients: number;
  enabled: number;
  email_theme: string;
  accent_color: string;
  header_title: string;
  footer_text: string;
  show_membership_line?: number;
  invite_replies?: number;
  delivery?: string;
  stats_days?: number;
  created_at: string;
  updated_at: string;
}

export function getNewsletterRow(db: DB, id: number): NewsletterRow | null {
  return (db.prepare("SELECT * FROM newsletters WHERE id = ?").get(id) as NewsletterRow | undefined) ?? null;
}

export function lookOf(row: NewsletterRow): Look {
  const emailTheme = (EMAIL_THEMES as readonly string[]).includes(row.email_theme) ? (row.email_theme as EmailTheme) : DEFAULT_LOOK.emailTheme;
  const accentColor = HEX_COLOR.test(row.accent_color) ? row.accent_color : DEFAULT_LOOK.accentColor;
  return {
    emailTheme,
    accentColor,
    headerTitle: row.header_title ?? "",
    footerText: row.footer_text ?? "",
    showMembershipLine: row.show_membership_line !== 0,
    inviteReplies: row.invite_replies !== 0,
  };
}

export function cronOf(row: NewsletterRow): string {
  try {
    return (JSON.parse(row.schedule) as { cron?: string }).cron ?? "";
  } catch {
    return "";
  }
}

/**
 * Who a newsletter reaches, de-duplicated:
 * - "All recipients": everyone on the Recipients page.
 * - Otherwise: members of the chosen lists + individually picked people.
 */
export function audience(db: DB, row: NewsletterRow): string[] {
  return audienceRows(db, row).map((r) => r.email);
}

export const isPersonal = (row: NewsletterRow) => row.delivery === "personal";
export const statsDaysOf = (row: NewsletterRow) => Math.min(365, Math.max(1, row.stats_days ?? 365));

/** The audience with what Individual Stats needs to find each person in Tautulli. */
export function audienceRows(db: DB, row: NewsletterRow): Person[] {
  const rows = row.all_recipients
    ? db.prepare("SELECT email, plex_user_id FROM recipients ORDER BY email").all()
    : db
        .prepare(
          `SELECT DISTINCT r.email, r.plex_user_id FROM recipients r
           WHERE (
             r.id IN (SELECT recipient_id FROM newsletter_recipients WHERE newsletter_id = ?)
             OR r.id IN (SELECT m.recipient_id FROM recipient_list_members m
                         JOIN newsletter_lists nl ON nl.list_id = m.list_id WHERE nl.newsletter_id = ?)
           )
           ORDER BY r.email`,
        )
        .all(row.id, row.id);
  return (rows as { email: string; plex_user_id: string | null }[]).map((r) => ({ email: r.email, plexUserId: r.plex_user_id }));
}

/**
 * The person a preview or test send shows Individual Stats for: the chosen recipient, else the
 * server owner (the host previewing their own newsletter).
 */
export function previewPerson(db: DB, ictx: IndividualContext, recipientId?: number | null): Person {
  if (recipientId) {
    const r = db.prepare("SELECT email, plex_user_id FROM recipients WHERE id = ?").get(recipientId) as { email: string; plex_user_id: string | null } | undefined;
    if (r) return { email: r.email, plexUserId: r.plex_user_id };
  }
  const host = ictx.users.find((u) => u.is_admin);
  return { email: host?.email ?? "", plexUserId: host ? String(host.user_id) : null };
}

/**
 * In-app preview (preview-mode images): the shared email with one person's card dropped in.
 * Problems loading their stats become warnings, not errors.
 */
export async function previewWithCard(db: DB, out: RenderedEmail, statsDays: number, recipientId: number | null, warnings: string[]): Promise<string> {
  try {
    const ictx = await loadIndividualContext(db, statsDays);
    const card = individualStatsCard(out.ctx, await individualStats(db, ictx, previewPerson(db, ictx, recipientId)));
    return personalize(out.html, card);
  } catch (e) {
    warnings.push(`Individual Stats: ${(e as Error).message}`);
    return personalize(out.html, "");
  }
}

/** Builds one person's card, resolves its images and drops it into the shared (already resolved) email. */
export async function personalEmail(
  db: DB,
  shared: { html: string; attachments: MailAttachment[] },
  rendered: RenderedEmail,
  ictx: IndividualContext | null,
  person: Person,
): Promise<{ html: string; attachments: MailAttachment[]; warnings: string[] }> {
  if (!ictx) return { ...shared, warnings: [] };
  const card = individualStatsCard(rendered.ctx, await individualStats(db, ictx, person));
  const resolved = await resolveForEmail(db, card);
  const seen = new Set(shared.attachments.map((a) => a.cid));
  return {
    html: personalize(shared.html, resolved.html),
    attachments: [...shared.attachments, ...resolved.attachments.filter((a) => !seen.has(a.cid))],
    warnings: resolved.warnings,
  };
}

export function toSendRecord(r: Record<string, unknown>): SendRecord {
  return {
    id: Number(r.id),
    newsletterId: r.newsletter_id == null ? null : Number(r.newsletter_id),
    newsletterName: String(r.newsletter_name ?? ""),
    trigger: r.trigger as SendTrigger,
    scheduledFor: (r.scheduled_for as string | null) ?? null,
    status: r.status as SendRecord["status"],
    recipientCount: Number(r.recipient_count ?? 0),
    error: (r.error as string | null) ?? null,
    startedAt: String(r.started_at),
    finishedAt: (r.finished_at as string | null) ?? null,
  };
}

export class SlotTakenError extends Error {}

/**
 * Sends one newsletter. For scheduled runs the slot is claimed in the DB first; the UNIQUE
 * index on (newsletter_id, scheduled_for) makes a second claim of the same slot fail, so a
 * newsletter can never go out twice for one schedule tick (the v1 duplicate-email bug).
 *
 * `testTo` sends only to that address (trigger "test") and never claims a slot.
 */
export async function sendNewsletter(
  db: DB,
  id: number,
  opts: { trigger: SendTrigger; scheduledFor?: string; testTo?: string; asRecipientId?: number },
): Promise<SendRecord> {
  const row = getNewsletterRow(db, id);
  if (!row) throw new Error("Newsletter not found");

  let sendId: number;
  try {
    sendId = Number(
      (
        db
          .prepare("INSERT INTO sends(newsletter_id, newsletter_name, trigger, scheduled_for, status) VALUES(?, ?, ?, ?, 'running') RETURNING id")
          .get(id, row.name, opts.trigger, opts.scheduledFor ?? null) as { id: number }
      ).id,
    );
  } catch (e) {
    if (/UNIQUE/.test((e as Error).message)) throw new SlotTakenError(`slot ${opts.scheduledFor} already claimed`);
    throw e;
  }

  const finish = (status: SendRecord["status"], count: number, error: string | null) => {
    db.prepare("UPDATE sends SET status = ?, recipient_count = ?, error = ?, finished_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?").run(
      status,
      count,
      error,
      sendId,
    );
    const record = toSendRecord(db.prepare("SELECT * FROM sends WHERE id = ?").get(sendId) as Record<string, unknown>);
    notifySendInBackground(db, record);
    return record;
  };

  try {
    const tpl = row.template_id ? (db.prepare("SELECT html FROM templates WHERE id = ?").get(row.template_id) as { html: string } | undefined) : undefined;
    if (!tpl) return finish("failed", 0, "No template selected");
    if (!smtpConfigured(getSection(db, "smtp"))) return finish("failed", 0, "Email (SMTP) isn't configured");

    const personal = isPersonal(row);
    const hasCard = usesPersonalCard(tpl.html);
    if (hasCard && !personal) return finish("failed", 0, PERSONAL_CARD_ONLY);

    const people = opts.testTo ? [] : audienceRows(db, row);
    const to = opts.testTo ? [opts.testTo] : people.map((p) => p.email);
    if (!to.length) return finish("failed", 0, "No enabled recipients");

    const days = row.history_days ?? DEFAULT_HISTORY_DAYS;
    const subject = (opts.testTo ? "[Test] " : "") + (row.subject.trim() || row.name);
    const [rendered, ictx] = await Promise.all([
      renderNewsletter(db, { templateHtml: tpl.html, days, subject, look: lookOf(row) }),
      hasCard ? loadIndividualContext(db, statsDaysOf(row)) : null,
    ]);
    const email = await resolveForEmail(db, rendered.html);
    const warnings = [...rendered.warnings, ...email.warnings];

    if (personal) {
      // One email per person, each with only their own stats. Never BCC, never a copy to the sender.
      const sendTo = opts.testTo ? [{ to: opts.testTo, person: ictx ? previewPerson(db, ictx, opts.asRecipientId) : { email: opts.testTo, plexUserId: null } }] : people.map((p) => ({ to: p.email, person: p }));
      const failures: string[] = [];
      for (const s of sendTo) {
        try {
          const mine = await personalEmail(db, email, rendered, ictx, s.person);
          warnings.push(...mine.warnings);
          await sendMail(db, { to: [s.to], subject, html: mine.html, text: htmlToText(mine.html), attachments: mine.attachments });
        } catch (e) {
          failures.push(`${s.to}: ${(e as Error).message}`);
        }
      }
      if (failures.length === sendTo.length) throw new Error(failures[0]);
      if (failures.length) warnings.push(`${failures.length} of ${sendTo.length} failed: ${failures.slice(0, 3).join("; ")}`);
    } else if (opts.testTo || row.send_as_bcc) {
      const text = htmlToText(email.html);
      await sendMail(db, { to: opts.testTo ? to : [], bcc: opts.testTo ? [] : to, subject, html: email.html, text, attachments: email.attachments });
    } else {
      // Not BCC: one email per person so nobody sees anyone else's address.
      const text = htmlToText(email.html);
      const failures: string[] = [];
      for (const addr of to) {
        try {
          await sendMail(db, { to: [addr], subject, html: email.html, text, attachments: email.attachments });
        } catch (e) {
          failures.push(`${addr}: ${(e as Error).message}`);
        }
      }
      if (failures.length === to.length) throw new Error(failures[0]);
      if (failures.length) warnings.push(`${failures.length} of ${to.length} failed: ${failures.slice(0, 3).join("; ")}`);
    }

    log.info({ newsletter: row.name, trigger: opts.trigger, recipients: to.length, warnings: warnings.length }, "newsletter sent");
    return finish("sent", to.length, warnings.length ? `Sent with warnings: ${warnings.join(" | ")}` : null);
  } catch (e) {
    log.error({ err: e, newsletter: row.name }, "newsletter send failed");
    return finish("failed", 0, (e as Error).message);
  }
}
