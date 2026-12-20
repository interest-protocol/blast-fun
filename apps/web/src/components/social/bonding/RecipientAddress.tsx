"use client";

import { useQuery } from "@tanstack/react-query";
import { shortAddress } from "@blast/core/web/format.ts";
import { isWholeSuiAddressInput } from "@blast/core/lib/sui/ids.ts";
import { LAUNCH_DEAD_ADDRESS } from "@blast/core/modules/social/launch/model.ts";
import { CopyAddress } from "#web/components/blast-ui/CopyAddress.tsx";
import { confirmedNameQuery } from "#web/components/blast-ui/blocks/leaderboard/name-query.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { useInView } from "./coin-linked-holders.ts";
import styles from "#web/components/blast-ui/blocks/coin/bonding-coin.module.css";

/** Show a current, forward-confirmed SuiNS name. The payout and copy target remain the wallet. */
export function RecipientAddress({ address, dev, fee }: Readonly<{ address: string; dev?: boolean; fee?: boolean }>) {
  const [observe, visible] = useInView<HTMLSpanElement>();
  const wallet = address.toLowerCase();
  const fixed = wallet === LAUNCH_DEAD_ADDRESS ? "0xdead" : /^0x0+$/.test(wallet) ? "0x0" : undefined;
  const result = useQuery({
    ...confirmedNameQuery(wallet),
    enabled: visible && !fixed && isWholeSuiAddressInput(wallet),
  }, useAppQueryClient());
  const name = fixed ?? (result.isSuccess && result.data ? result.data : shortAddress(address));
  return <span ref={observe} className={styles.recipient}>
    <CopyAddress inline value={address} name={name} label={dev ? "Dev" : undefined}
      copyLabel={fee ? "Copy fee recipient address" : "Copy recipient address"} />
  </span>;
}
