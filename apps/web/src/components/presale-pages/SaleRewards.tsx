"use client";

import { useQuery } from "@tanstack/react-query";
import type { SocialPresaleDetail } from "@blast/core/web/contracts/presales.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { VaultRewards } from "#web/components/blast-ui/blocks/coin/VaultRewards.tsx";
import { useHidesOwn } from "#web/components/social/app-home/use-own-wallets.ts";
import { coinPanel } from "../social/bonding/coin-panel.tsx";

export const SaleRewards = coinPanel(VaultRewards, function useSaleRewards(coinType, detail?: Pick<SocialPresaleDetail, "presale" | "creator">) {
  const sale = detail?.presale;
  if (!sale || sale.sale_token !== coinType) throw new Error("Missing sale");
  const hidden = useHidesOwn()(detail.creator?.wallet ?? null);
  const read = useQuery({
    queryKey: [...queryKeys.public, "presale-vault", sale.presale_id, sale.sale_token, sale.quote_type],
    queryFn: async () => (await import("./sale-vault.ts")).saleVault(sale.presale_id, sale.sale_token, sale.quote_type),
    staleTime: 30_000, retry: false,
  }, useAppQueryClient());
  return { sale, hidden, vault: read.data, pending: read.isPending, retry: () => void read.refetch() };
});
