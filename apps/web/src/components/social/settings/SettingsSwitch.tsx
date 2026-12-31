import { Switch as KitSwitch } from "#web/components/blast-ui/kit/Switch.tsx";
import { SkeletonBox } from "#web/components/blast-ui/Skeleton.tsx";
import styles from "./SettingsView.module.css";

export function Switch({
  id,
  label,
  on,
  onChange,
  busy,
  disabled = false,
}: Readonly<{
  id?: string;
  label: string;
  on: boolean;
  onChange(on: boolean): void;
  busy: boolean;
  disabled?: boolean;
}>) {
  if (busy) return <SkeletonBox className={styles.switchSize} />;
  return <KitSwitch id={id} variant="settings" aria-label={label} checked={on} disabled={disabled} onCheckedChange={onChange} />;
}
