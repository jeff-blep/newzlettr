import { Anchor, Checkbox, Group, Text, TextInput } from "@mantine/core";
import type { CardInfo, CardText } from "../../../../shared/types";
import { FormRow } from "../../components/FormRow";

/**
 * Settings → Content → Card Captions. Each card's title is fixed; the caption under it is the
 * host's. An empty box keeps the default (shown in gray); "No caption" stores "".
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
  // Rebuilt in card order so the unsaved-changes check stays stable.
  const write = (id: string, caption: string | undefined) => {
    const next: Record<string, CardText> = {};
    for (const c of cards) {
      const v = c.id === id ? caption : value[c.id]?.caption;
      if (v !== undefined) next[c.id] = { caption: v };
    }
    onChange(next);
  };

  return (
    <>
      {cards.map((c) => {
        const v = value[c.id]?.caption;
        const hidden = v === "";
        return (
          <FormRow
            key={c.id}
            label={c.label}
            help={
              v !== undefined && (
                <Anchor component="button" type="button" size="xs" onClick={() => write(c.id, undefined)}>
                  Use the default caption
                </Anchor>
              )
            }
          >
            <Group gap="sm" wrap="nowrap" align="center">
              <TextInput
                flex={1}
                value={hidden ? "" : (v ?? "")}
                placeholder={hidden ? "No caption" : c.defaultCaption}
                disabled={hidden}
                maxLength={160}
                onChange={(e) => {
                  const s = e.currentTarget.value;
                  write(c.id, s.trim() === "" ? undefined : s);
                }}
                aria-label={`${c.label} caption`}
              />
              <Checkbox label="No caption" checked={hidden} onChange={(e) => write(c.id, e.currentTarget.checked ? "" : undefined)} />
            </Group>
          </FormRow>
        );
      })}
    </>
  );
}
