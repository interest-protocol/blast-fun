import { vestingPath } from "@blast/core/modules/vesting/model.ts";
import type { DirectoryRow } from "#web/components/vesting/directory.ts";
import { CoinMark } from "../../CoinMark.tsx";
import { KitButtonLink } from "../../kit/KitButton.tsx";

export function UnlockLinks({ rows }: Readonly<{ rows: readonly DirectoryRow[] }>) {
  return <section aria-label="Vesting unlocks">{rows.map(row =>
    <KitButtonLink key={row.schedule_id} size="lg" variant="text" wrap href={vestingPath(row.schedule_id)}>
      <CoinMark showInitial coin={{ key: row.coin_type, symbol: row.coin_symbol ?? row.coin_type.split("::").at(-1), iconUrl: row.coin_icon_url }} size={22} />
      {row.coin_symbol ?? "Vesting"} unlocked · View claim
    </KitButtonLink>)}</section>;
}
