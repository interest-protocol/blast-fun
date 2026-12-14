import { Switch as KitSwitch } from "#web/components/blast-ui/kit/Switch.tsx";
import clsx from "clsx";
import styles from "./SettingsView.module.css";

export function Switch({
  label,
  on,
  onChange,
  busy,
  disabled = false,
}: Readonly<{
  label: string;
  on: boolean;
  onChange(on: boolean): void;
  busy: boolean;
  disabled?: boolean;
}>) {
  if (busy)
    return (
      <span
        aria-hidden="true"
        className={clsx(styles.skeleton, styles.switchSize)}
      />
    );
  return <KitSwitch aria-label={label} checked={on} disabled={disabled} onCheckedChange={onChange} />;
}
