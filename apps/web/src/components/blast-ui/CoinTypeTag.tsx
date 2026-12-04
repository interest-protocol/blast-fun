import { CopyAddress } from "./CopyAddress";

export function CoinTypeTag({ coinType, tabIndex, stopPropagation }: Readonly<{ coinType: string | null | undefined; tabIndex?: number; stopPropagation?: boolean }>) {
  if (!coinType) return null;

  return (
    <span data-coin-type-tag="">
      <CopyAddress value={coinType} label="Address" copyLabel="Copy full coin address" tabIndex={tabIndex} stopPropagation={stopPropagation} />
    </span>
  );
}
