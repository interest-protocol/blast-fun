import clsx from "clsx";
import type { ComponentProps } from "react";
import { DisclosureButton } from "#web/components/blast-ui/kit/DisclosureButton.tsx";
import { CoinMark } from "#web/components/blast-ui/CoinMark.tsx";
import styles from "./coins.module.css";

type ButtonProps = Pick<ComponentProps<"button">, "aria-label" | "aria-haspopup" | "aria-expanded" | "disabled" | "onClick">;

/** The pickable coin beside a trade amount, one size on every form. `side` names it for the Swap picker's focus return. */
export function CoinChip({ coin, side, ...button }: ButtonProps & Readonly<{ coin: ComponentProps<typeof CoinMark>["coin"] & Readonly<{ symbol: string }>; side?: "in" | "out" }>) {
  return (
    <DisclosureButton {...button} className={styles.tokPick} data-coin-pick={side} leadingIcon={<CoinMark coin={coin} size={28} />}>
      <span data-long={coin.symbol.length > 7 || undefined} className={clsx(styles.tokSymbol, "ticker")}>{coin.symbol}</span>
    </DisclosureButton>
  );
}
