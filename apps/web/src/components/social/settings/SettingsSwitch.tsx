import { Switch as KitSwitch } from "#web/components/blast-ui/kit/Switch.tsx";
import { SkeletonBox } from "#web/components/blast-ui/Skeleton.tsx";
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
  if (busy) return <SkeletonBox className={styles.switchSize} />;
  return <KitSwitch variant="settings" aria-label={label} checked={on} disabled={disabled} onCheckedChange={onChange} />;
}
