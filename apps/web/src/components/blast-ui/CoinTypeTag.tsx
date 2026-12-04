import { CopyAddress } from "./CopyAddress";

export function CoinTypeTag({ coinType, tabIndex }: Readonly<{ coinType: string | null | undefined; tabIndex?: number }>) {
  if (!coinType) return null;

  return (
    <span data-coin-type-tag="">
      <CopyAddress value={coinType} label="Address" copyLabel="Copy full coin address" tabIndex={tabIndex} />
    </span>
  );
}
