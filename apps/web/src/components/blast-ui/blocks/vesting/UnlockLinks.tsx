import { vestingPath } from "@blast/core/modules/vesting/model.ts";
import type { DirectoryRow } from "#web/components/vesting/directory.ts";
import { KitButtonLink } from "../../kit/KitButton.tsx";

export function UnlockLinks({ rows }: Readonly<{ rows: readonly DirectoryRow[] }>) {
  return <section aria-label="Vesting unlocks">{rows.map(row =>
    <KitButtonLink key={row.schedule_id} size="lg" variant="text" wrap href={vestingPath(row.schedule_id)}>
      {row.coin_symbol ?? "Vesting"} unlocked · View claim
    </KitButtonLink>)}</section>;
}
