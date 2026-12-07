import { Anchor, Checkbox, Group, Stack, Text, TextInput } from "@mantine/core";
import type { CardInfo, CardText } from "../../../../shared/types";
import { FormRow } from "../../components/FormRow";

type Field = "eyebrow" | "caption";

/**
 * Settings → Content → Card Headings. Each card has a top line (small, uppercase) and a caption.
 * An empty box keeps the built-in default (shown as the placeholder); "Hide" stores "" so the
 * line is left out of the email.
 */
export function CardHeadings({
  cards,
  value,
  onChange,
}: {
  cards: CardInfo[];
  value: Record<string, CardText>;
  onChange: (v: Record<string, CardText>) => void;
}) {
  // Rebuilt in card order with fixed key order so the unsaved-changes check stays stable.
  const write = (id: string, field: Field, v: string | undefined) => {
    const next: Record<string, CardText> = {};
    for (const c of cards) {
      const cur = { ...(value[c.id] ?? {}) };
      if (c.id === id) cur[field] = v;
      const out: CardText = {};
      if (cur.eyebrow !== undefined) out.eyebrow = cur.eyebrow;
      if (cur.caption !== undefined) out.caption = cur.caption;
      if (Object.keys(out).length) next[c.id] = out;
    }
    onChange(next);
  };
  const reset = (id: string) => {
    const next = { ...value };
    delete next[id];
    onChange(next);
  };

  const line = (c: CardInfo, field: Field) => {
    const v = value[c.id]?.[field];
    const hidden = v === "";
    const def = field === "eyebrow" ? c.defaultEyebrow : c.defaultCaption;
    return (
      <Group gap="sm" wrap="nowrap" align="center">
        <Text size="xs" c="dimmed" w={58}>
          {field === "eyebrow" ? "Top line" : "Caption"}
        </Text>
        <TextInput
          flex={1}
          size="xs"
          value={hidden ? "" : (v ?? "")}
          placeholder={hidden ? "Hidden" : def}
          disabled={hidden}
          maxLength={field === "eyebrow" ? 80 : 160}
          onChange={(e) => {
            const s = e.currentTarget.value;
            write(c.id, field, s.trim() === "" ? undefined : s);
          }}
          aria-label={`${c.label} ${field === "eyebrow" ? "top line" : "caption"}`}
        />
        <Checkbox size="xs" label="Hide" checked={hidden} onChange={(e) => write(c.id, field, e.currentTarget.checked ? "" : undefined)} />
      </Group>
    );
  };

  return (
    <>
      {cards.map((c) => (
        <FormRow
          key={c.id}
          label={c.label}
          help={
            <>
              Leave a box empty for the default.
              {c.placeholders.length > 0 && <> You can use {c.placeholders.join(", ")}.</>}
              {value[c.id] && (
                <>
                  {" "}
                  <Anchor component="button" type="button" size="xs" onClick={() => reset(c.id)}>
                    Reset to default
                  </Anchor>
                </>
              )}
            </>
          }
        >
          <Stack gap={6}>
            {line(c, "eyebrow")}
            {line(c, "caption")}
          </Stack>
        </FormRow>
      ))}
    </>
  );
}
