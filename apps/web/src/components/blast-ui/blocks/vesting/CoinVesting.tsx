import { KitButtonLink } from "../../kit/KitButton.tsx";
import { displayVestingAmount } from "#web/components/vesting/amount-display.ts";
import { coinSummary, type DirectoryRow } from "#web/components/vesting/directory.ts";

export function CoinVestingSummary({ rows, now, partial, aggregate }: Readonly<{
  rows: readonly DirectoryRow[]; now: bigint; partial: boolean;
  aggregate?: { made: boolean; receives: boolean; remaining: string };
}>) {
  const first = rows[0];
  if (!first) return null;
  const summary = partial ? null : coinSummary(rows, now);
  const roles = summary ?? aggregate;
  if (aggregate?.remaining === "0") return null;
  if (summary && !summary.locked && !summary.ready) return null;
  const format = (atoms: bigint) => displayVestingAmount(atoms, first.coin_decimals);
  return <KitButtonLink variant="text" size="lg" wrap href={"/vesting?coin=" + encodeURIComponent(first.coin_type)}>
    {[roles ? "Vested" : "View vesting schedules",
      aggregate && displayVestingAmount(aggregate.remaining, first.coin_decimals) + " unclaimed", summary && format(summary.locked) + " locked", summary?.ready ? format(summary.ready) + " unlocked, unclaimed" : null,
      roles?.made && "Dev created", roles?.receives && "Dev receives"].filter(Boolean).join(" · ")}
  </KitButtonLink>;
}
