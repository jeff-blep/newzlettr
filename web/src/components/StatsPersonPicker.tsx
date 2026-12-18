import { Select } from "@mantine/core";
import { useRecipients } from "../api/media";

/** "Show Individual Stats for …" — previews and test sends. Empty = the server owner (you). */
export function StatsPersonPicker({ value, onChange }: { value: number | null; onChange: (id: number | null) => void }) {
  const recipients = useRecipients();
  return (
    <Select
      size="xs"
      label="Individual Stats for"
      placeholder="You (server owner)"
      data={(recipients.data ?? []).map((r) => ({ value: String(r.id), label: r.name ? `${r.name} <${r.email}>` : r.email }))}
      value={value ? String(value) : null}
      onChange={(v) => onChange(v ? Number(v) : null)}
      searchable
      clearable
      w={320}
      nothingFoundMessage="Nobody matches"
    />
  );
}
