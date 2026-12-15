import { scopes, type Scope } from "#web/components/vesting/directory.ts";
import { Chip, ChipGroup } from "../../kit/Chip.tsx";
import { ScheduleIcon } from "../../kit/icons.tsx";
import styles from "./VestingList.module.css";

const icons = { Irrevocable: "firm", Cancelable: "risk", Canceled: "canceled", "Next 7d": "next" } as const;
const options = scopes.map(value => ({
  value, label: value === "All" ? value : <><ScheduleIcon name={icons[value]} />{value}</>,
}));

export function VestingFilters({ scope, dev, onScope, onDev }: Readonly<{
  scope: Scope; dev: boolean; onScope: (scope: Scope) => void; onDev: (dev: boolean) => void;
}>) {
  return <div className={styles.filters}>
    <ChipGroup aria-label="Schedule filter" options={options} value={scope} onValueChange={onScope} className={styles.scopes} />
    <Chip pressed={dev} aria-label="DEV as creator or recipient" onClick={() => onDev(!dev)}>DEV</Chip>
  </div>;
}
