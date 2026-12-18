import { useMemo, useState } from "react";
import { Alert, Anchor, Button, Group, Modal, MultiSelect, NumberInput, SegmentedControl, Select, Stack, Switch, Text, Textarea, TextInput } from "@mantine/core";
import { IconAlertTriangle } from "@tabler/icons-react";
import { Link } from "react-router-dom";
import type { Newsletter, NewsletterInput } from "../../../../shared/types";
import { useRecipients } from "../../api/media";
import { useLists } from "../../api/lists";
import { useNewsletterMutations } from "../../api/newsletters";
import { useTemplates } from "../../api/templates";
import { notifyOk } from "../../components/notify";
import { SchedulePicker } from "../../components/SchedulePicker";
import { LookPicker } from "../../components/LookPicker";

const DEFAULT_CRON = "0 8 * * 0";

export function NewsletterModal({ newsletter, onClose }: { newsletter: Newsletter | null; onClose: () => void }) {
  const templates = useTemplates();
  const recipients = useRecipients();
  const lists = useLists();
  const m = useNewsletterMutations();
  const [error, setError] = useState<string | null>(null);
  const [d, setD] = useState<NewsletterInput>(() =>
    newsletter
      ? {
          name: newsletter.name,
          subject: newsletter.subject,
          templateId: newsletter.templateId,
          cron: newsletter.cron || DEFAULT_CRON,
          historyDays: newsletter.historyDays,
          sendAsBcc: newsletter.sendAsBcc,
          allRecipients: newsletter.allRecipients,
          listIds: newsletter.listIds,
          recipientIds: newsletter.recipientIds,
          emailTheme: newsletter.emailTheme,
          accentColor: newsletter.accentColor,
          headerTitle: newsletter.headerTitle,
          footerText: newsletter.footerText,
          showMembershipLine: newsletter.showMembershipLine,
          inviteReplies: newsletter.inviteReplies,
          enabled: newsletter.enabled,
          delivery: newsletter.delivery,
          statsDays: newsletter.statsDays,
        }
      : { name: "", subject: "", templateId: null, cron: DEFAULT_CRON, historyDays: 7, sendAsBcc: true, allRecipients: false, listIds: [], recipientIds: [], emailTheme: "dark", accentColor: "#7c5cff", headerTitle: "", footerText: "", showMembershipLine: true, inviteReplies: true, enabled: false, delivery: "group", statsDays: 365 },
  );
  const set = <K extends keyof NewsletterInput>(k: K, v: NewsletterInput[K]) => setD((x) => ({ ...x, [k]: v }));

  // Mirrors the server's audience rule (server/src/mail/newsletter.ts).
  const { audience, overlap } = useMemo(() => {
    const people = recipients.data ?? [];
    if (d.allRecipients) return { audience: people.length, overlap: 0 };
    const exists = new Set(people.map((r) => r.id));
    const picks: number[] = [...d.recipientIds.filter((id) => exists.has(id))];
    for (const l of lists.data ?? []) if (d.listIds.includes(l.id)) picks.push(...l.memberIds.filter((id) => exists.has(id)));
    const unique = new Set(picks);
    return { audience: unique.size, overlap: picks.length - unique.size };
  }, [recipients.data, lists.data, d.allRecipients, d.listIds, d.recipientIds]);
  const busy = m.create.isPending || m.update.isPending;
  const tplHasStats = !!templates.data?.find((t) => t.id === d.templateId)?.html.includes("CARD_INDIVIDUAL_STATS");
  const blocked = tplHasStats && d.delivery === "group";

  return (
    <Modal opened onClose={onClose} title={newsletter ? `Edit — ${newsletter.name}` : "New Newsletter"} size="lg" centered>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          setError(null);
          const opts = {
            onSuccess: () => {
              notifyOk(newsletter ? "Newsletter saved" : `“${d.name}” created${d.enabled ? "" : " (disabled — switch it on when ready)"}`);
              onClose();
            },
            onError: (err: Error) => setError(err.message),
          };
          if (newsletter) m.update.mutate({ id: newsletter.id, ...d }, opts);
          else m.create.mutate(d, opts);
        }}
      >
        <Stack>
          {error && (
            <Alert color="red" variant="light">
              {error}
            </Alert>
          )}
          <TextInput label="Name" value={d.name} onChange={(e) => set("name", e.currentTarget.value)} required data-autofocus />
          <TextInput label="Email subject" description="Leave empty to use the name." value={d.subject} onChange={(e) => set("subject", e.currentTarget.value)} />
          <Select
            label="Template"
            placeholder={templates.data?.length ? "Pick a template" : "No templates yet"}
            data={(templates.data ?? []).map((t) => ({ value: String(t.id), label: t.name }))}
            value={d.templateId ? String(d.templateId) : null}
            onChange={(v) => set("templateId", v ? Number(v) : null)}
            searchable
            description={
              <>
                Content of the email.{" "}
                <Anchor component={Link} to={d.templateId ? `/templates/${d.templateId}` : "/templates/new"} size="xs" onClick={onClose}>
                  {d.templateId ? "Edit template" : "Create a template"}
                </Anchor>
              </>
            }
          />

          <Stack gap={6}>
            <Text size="sm" fw={500}>
              Type
            </Text>
            <SegmentedControl
              value={d.delivery}
              onChange={(v) => set("delivery", v as NewsletterInput["delivery"])}
              data={[
                { value: "group", label: "Group" },
                { value: "personal", label: "Personal" },
              ]}
              w="fit-content"
            />
            <Text size="xs" c="dimmed">
              {d.delivery === "group"
                ? "Everyone gets the same email."
                : "Everyone gets their own email, addressed only to them. Needed for the Individual Stats card, which shows each person their own viewing."}
            </Text>
            {blocked && (
              <Alert color="red" variant="light" p="sm">
                <Text size="sm">This template has the Individual Stats card, so this newsletter has to be Personal. Switch to Personal or pick another template.</Text>
              </Alert>
            )}
            {d.delivery === "personal" && (
              <NumberInput
                label="Individual Stats covers"
                description="How many days back each person's stats go, counting back from when the email is sent. 365 = the past year."
                value={d.statsDays}
                onChange={(v) => typeof v === "number" && set("statsDays", v)}
                min={1}
                max={365}
                suffix=" days"
                w={220}
                allowDecimal={false}
                required
              />
            )}
          </Stack>

          <div>
            <Text size="sm" fw={500} mb={6}>
              Look
            </Text>
            <Stack gap="sm">
              <LookPicker emailTheme={d.emailTheme} accentColor={d.accentColor} onChange={(l) => setD((x) => ({ ...x, ...l }))} />
              <TextInput
                label="Header title"
                description="Big title at the top of the email. Empty = “<your Plex server name> Newsletter”."
                value={d.headerTitle}
                onChange={(e) => set("headerTitle", e.currentTarget.value)}
                placeholder="My Plex Newsletter"
                maxLength={80}
              />
              <Textarea
                label="Footer"
                description="Optional text at the bottom of the email (e.g. how to reach you, or how to donate)."
                value={d.footerText}
                onChange={(e) => set("footerText", e.currentTarget.value)}
                autosize
                minRows={2}
                maxLength={500}
              />
              <Switch
                label="Show “You're receiving this because you're part of …”"
                checked={d.showMembershipLine}
                onChange={(e) => set("showMembershipLine", e.currentTarget.checked)}
              />
              <Switch
                label="Show “Reply to this email to get in touch.”"
                description="Turn off if you send from a no-reply address."
                checked={d.inviteReplies}
                onChange={(e) => set("inviteReplies", e.currentTarget.checked)}
              />
            </Stack>
          </div>

          <div>
            <Text size="sm" fw={500} mb={6}>
              Schedule
            </Text>
            <SchedulePicker key={newsletter?.id ?? "new"} value={d.cron} onChange={(c) => set("cron", c)} />
          </div>

          <NumberInput
            label="History window"
            description="How many days back the stats and “recently added” cards look (up to 365)."
            value={d.historyDays}
            onChange={(v) => typeof v === "number" && set("historyDays", v)}
            min={1}
            max={365}
            suffix=" days"
            w={220}
            allowDecimal={false}
            required
          />

          <Stack gap={8}>
            <Text size="sm" fw={500}>
              Recipients
            </Text>
            <SegmentedControl
              value={d.allRecipients ? "all" : "pick"}
              onChange={(v) => set("allRecipients", v === "all")}
              data={[
                { value: "pick", label: "Lists & people" },
                { value: "all", label: "All recipients" },
              ]}
              w="fit-content"
            />
            {d.allRecipients ? (
              <Alert color="yellow" variant="light" icon={<IconAlertTriangle size={18} />} p="sm">
                <Text size="sm">
                  Sends to <b>everyone</b> on the People page ({(recipients.data ?? []).length} right now), regardless of lists — including anyone added later by
                  Import from Plex.
                </Text>
              </Alert>
            ) : (
              <>
                <MultiSelect
                  label="Lists"
                  description="Everyone on these lists. People added to a list later are included automatically."
                  placeholder={(lists.data ?? []).length ? "Pick lists" : "No lists yet — create them under Recipients → Lists"}
                  data={(lists.data ?? []).map((l) => ({ value: String(l.id), label: `${l.name} · ${l.memberCount}` }))}
                  value={d.listIds.map(String)}
                  onChange={(v) => set("listIds", v.map(Number))}
                  searchable
                  clearable
                  disabled={!(lists.data ?? []).length}
                />
                <MultiSelect
                  label="Individual people"
                  description="Tick anyone extra."
                  placeholder="Search people"
                  data={(recipients.data ?? []).map((r) => ({
                    value: String(r.id),
                    label: r.name ? `${r.name} <${r.email}>` : r.email,
                  }))}
                  value={d.recipientIds.map(String)}
                  onChange={(v) => set("recipientIds", v.map(Number))}
                  searchable
                  clearable
                  withCheckIcon
                  checkIconPosition="left"
                  maxDropdownHeight={280}
                  nothingFoundMessage="Nobody matches"
                />
              </>
            )}
            <Text size="xs" c={audience ? "dimmed" : "red"}>
              Reaches {audience} {audience === 1 ? "person" : "people"}
              {!d.allRecipients && overlap > 0 ? ` (${overlap} on more than one pick get it once)` : ""}.
            </Text>
          </Stack>

          {d.delivery === "group" && (
            <Switch
              label="Send as BCC"
              description="One email, everyone in BCC (nobody sees other addresses). Off = a separate email to each person."
              checked={d.sendAsBcc}
              onChange={(e) => set("sendAsBcc", e.currentTarget.checked)}
            />
          )}
          <Switch
            label="Enabled"
            description={d.cron.startsWith("once ") ? "Sends once at the date and time above, then switches itself off." : "Sends automatically on the schedule above."}
            checked={d.enabled} onChange={(e) => set("enabled", e.currentTarget.checked)} />

          <Group justify="flex-end" mt="sm">
            <Button variant="default" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" loading={busy} disabled={blocked}>
              {newsletter ? "Save" : "Create"}
            </Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  );
}
