"use client";

import { CoinMark } from "../../CoinMark.tsx";
import { DisclosureButton } from "../../kit/DisclosureButton.tsx";

type Props = Readonly<{ symbol: string; coinType: string; open: boolean; disabled?: boolean; onOpen?: () => void }>;

export function LaunchPair({ symbol, coinType, open, disabled, onOpen }: Props) {
  return (
    <DisclosureButton variant="field" aria-haspopup="dialog" aria-expanded={open} aria-label={"Trading pair, " + symbol} data-f="quote_type"
      disabled={disabled} onClick={onOpen}
      leadingIcon={<CoinMark size={22} coin={{ key: "quote", coinType, symbol, iconUrl: null }} />}>
      {symbol}
    </DisclosureButton>
  );
}
