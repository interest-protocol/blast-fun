import { TextField } from "#web/components/blast-ui/kit/FormFields.tsx";

export function ScheduleField({ id, label, value, onChange, onBlur, error }: Readonly<{
  id: string;
  label: string;
  value: string;
  onChange(value: string): void;
  onBlur(): void;
  error?: string;
}>) {
  return <label htmlFor={id}>{label} (UTC)
    <TextField type="datetime-local" id={id} value={value.replace(/Z$/, "")}
      onChange={event => onChange(event.currentTarget.value)} onBlur={onBlur}
      aria-invalid={!!error} aria-describedby={error ? id + "-error" : undefined} />
    {error && <span id={id + "-error"} role="alert">{error}</span>}
  </label>;
}
