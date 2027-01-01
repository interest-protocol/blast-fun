"use client";

import { useQuery } from "@tanstack/react-query";
import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { referralReceiptsSchema, REFERRAL_RECEIPTS_PATH, type ReferralReceipt } from "@blast/core/modules/social/referrals/contracts.ts";
import { HIDDEN_AMOUNT, NO_VALUE } from "@blast/core/web/format.ts";
import { ActivityError } from "#web/components/blast-ui/blocks/profile/ProfileBoard.tsx";
import { INVITE_COLUMNS, INVITE_LABELS } from "#web/components/blast-ui/blocks/profile/tool-tabs.ts";
import { quantity } from "#web/components/blast-ui/blocks/profile/trade-rows.ts";
import { CoinRow } from "#web/components/blast-ui/CoinRow.tsx";
import { DataList, MissingRows, NoMatches } from "#web/components/blast-ui/DataList.tsx";
import { DiagnosticCode } from "#web/components/blast-ui/DiagnosticText.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { WalletIcon } from "#web/components/blast-ui/Icons.tsx";
import { TransactionLink } from "#web/components/blast-ui/TransactionLink.tsx";
import { readAgain } from "#web/components/blast-ui/reads-on.ts";
import { useListSearch } from "#web/components/blast-ui/use-list-search.ts";
import { useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";
import { useExplorerUrl } from "#web/components/blast-ui/use-wallet-explorer.ts";
import { callSocialApi } from "#web/components/social/social-api.ts";
import { publicErrorMessage } from "#web/lib/errors.ts";
import { unwrapApiResult, VIEWER_STALE_MS } from "#web/lib/query/client.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";

const UNAVAILABLE = "Referral payments couldn’t load";
const monthName = new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });

/** One coin of one month's payment. */
function paidCoins({ month, payment }: ReferralReceipt) {
  // Receipts from before payments named their coins were all in SUI.
  const assets = payment.assets ?? [{ coin_type: SUI_COIN_TYPE, symbol: "SUI", decimals: 9, amount_atoms: payment.amount_atoms }];
  return assets.map(asset => ({
    ...asset, id: month + asset.coin_type, digest: payment.digest,
    month, when: monthName.format(new Date(month + "-01T00:00:00Z")),
  }));
}

function PaymentRow({ paid, hidden }: Readonly<{ paid: ReturnType<typeof paidCoins>[number]; hidden: boolean }>) {
  const { coin_type: type, symbol, when, month, digest } = paid;
  const url = useExplorerUrl("tx", digest);
  return <CoinRow
    action={url ? <TransactionLink href={url} label={`View the ${when} ${symbol} payment`} /> : null}
    coin={{ type, symbol }}
    sub={<time dateTime={month}>{when}</time>}
    value={hidden ? HIDDEN_AMOUNT : quantity(paid.amount_atoms, paid.decimals) ?? NO_VALUE}
  />;
}

/** What the invited traders' fees paid, a coin a month. */
export function ReferralPayments({ callsign, getAccessToken }: Readonly<{ callsign: string; getAccessToken: () => Promise<string | null> }>) {
  const { amountsHidden } = useShellPrefs();
  const { field, matches, clear } = useListSearch("profile:invites:payments:" + callsign, INVITE_LABELS.payments);
  const receipts = useQuery({
    queryKey: queryKeys.me.referralMonths(callsign),
    staleTime: VIEWER_STALE_MS,
    queryFn: async ({ signal }) => unwrapApiResult(await callSocialApi(
      { getAccessToken, signal }, REFERRAL_RECEIPTS_PATH, { method: "GET" }, referralReceiptsSchema,
    )),
  }, useAppQueryClient());
  const payments = receipts.data?.months.flatMap(paidCoins) ?? [];
  const reread = () => readAgain(receipts);
  let empty = <EmptyState icon={<WalletIcon />} title="No referral payments yet" />;
  if (payments.length) empty = <NoMatches what="payments" onClear={clear} />;
  // Also when an earlier read found none: a failed one cannot say there are still none.
  else if (receipts.isError) empty = <ActivityError title={UNAVAILABLE} retry={reread}>
    <DiagnosticCode generic={UNAVAILABLE} message={publicErrorMessage(receipts.error, UNAVAILABLE)} /></ActivityError>;
  return <DataList
    action
    columns={INVITE_COLUMNS.payments}
    empty={empty}
    end={receipts.isError && payments.length ? <MissingRows text="New payments could not load." retry={reread} /> : undefined}
    itemKey={paid => paid.id}
    items={payments.filter(paid => matches(paid.symbol, paid.coin_type, paid.when))}
    label={INVITE_LABELS.payments}
    pending={receipts.isPending}
    row={paid => <PaymentRow hidden={amountsHidden} paid={paid} />}
    search={field(!receipts.isPending)}
  />;
}
