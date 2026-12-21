import { coinDisplayAlias } from "@blast/core/modules/social/portfolio/core-coins.ts";
import { shortAddress } from "@blast/core/web/format.ts";
import { CopyAddress } from "./CopyAddress";

function preview(coinType: string, inline: boolean) {
  const alias = coinDisplayAlias(coinType);
  if (alias) return `${alias.symbol} · ${shortAddress(alias.coinType.slice(0, alias.coinType.indexOf("::")))}`;
  if (!inline) return undefined;
  const typeName = coinType.split("::").at(-1) ?? coinType;
  return `${coinType.slice(0, 6)}…::${typeName.slice(-7)}`;
}

export function CoinTypeTag({ coinType, inline = false, tabIndex, stopPropagation }: Readonly<{ coinType: string | null | undefined; inline?: boolean; tabIndex?: number; stopPropagation?: boolean }>) {
  if (!coinType) return null;
  const control = <CopyAddress inline={inline} fullValueTip={inline} value={coinType} name={preview(coinType, inline)} label={inline ? "Coin" : "Address"} copyLabel="Copy full coin address" tabIndex={tabIndex} stopPropagation={stopPropagation} />;
  return inline ? control : <span data-coin-type-tag="">{control}</span>;
}
