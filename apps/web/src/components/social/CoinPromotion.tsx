"use client";

import { skipToken, useQuery } from "@tanstack/react-query";
import { useState } from "react";

import { PROMOTIONS_PATH, promotionsList, type PromotionRecord } from "@blast/core/modules/social/contracts/promotions.ts";
import { atomsText } from "@blast/core/web/format.ts";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { KitDialogHeader } from "#web/components/blast-ui/kit/KitDialog.tsx";
import { KitSheet, KitSheetHeader, KitSheetPopup, KitSheetTrigger } from "#web/components/blast-ui/kit/KitSheet.tsx";
import { useBoundaryClock } from "#web/components/blast-ui/use-boundary-clock.ts";
import { usePhoneLayout } from "#web/components/blast-ui/use-shell-prefs.ts";
import { unwrapApiResult } from "#web/lib/query/client.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { isTestQuoteSymbol, isTestQuoteType } from "#web/lib/test-launches.ts";
import { useSocialViewer } from "./SignInGate.tsx";
import { callSocialApi, type SocialApiOptions } from "./social-api.ts";
import styles from "./CoinPromotion.module.css";

type Promotions = ReturnType<typeof promotionsList.parse>;

/** Only the account read. An offer is neither permission to sell nor proof of eligibility. */
async function readPromotions(options: SocialApiOptions) {
  return unwrapApiResult(await callSocialApi<Promotions>(options, PROMOTIONS_PATH, { method: "GET" }, promotionsList));
}

function localTime(ms: number) {
  return new Date(ms).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" });
}

function orderStatus(order: PromotionRecord, now: number) {
  switch (order.state) {
    case "held": return "Awaiting payment confirmation";
    case "expired": return "Hold expired";
    case "pulled": return order.pulled_reason ? `Removed · ${order.pulled_reason}` : "Removed";
    case "ended": return "Ended";
    case "paid": return order.ends_at_ms === null ? "Paid" : order.ends_at_ms > now ? `Paid until ${localTime(order.ends_at_ms)}` : "Ended";
  }
}

/** Orders are newest first. Show only the current coin and keep historical terms distinct from today's offer. */
export function PromotionDetails({ data, coinKey, nowMs }: Readonly<{ data: Promotions; coinKey: string; nowMs: number }>) {
  const { offer } = data;
  const order = data.promotions.find((item) => item.coin_key === coinKey);
  const now = useBoundaryClock((clock) => [order?.ends_at_ms, offer?.free_at_ms]
    .filter((at): at is number => at != null && at > clock).sort((a, b) => a - b)[0], nowMs);
  const free = offer ? Math.max(0, offer.spots - offer.taken) : 0;
  return <>
    {order && <p>Your latest promotion<br /><strong>{orderStatus(order, now)}</strong></p>}
    {offer && offer.spots > 0 && <p>
      <strong>{atomsText(offer.price_mist, 9)} SUI for {offer.hours} {offer.hours === 1 ? "hour" : "hours"}</strong><br />
      {free > 0 ? `${free} of ${offer.spots} spots free` : offer.free_at_ms && offer.free_at_ms > now
        ? `All spots taken · Next opening ${localTime(offer.free_at_ms)}` : "No free spots confirmed"}
    </p>}
  </>;
}

function PromotionRead({ coinKey }: Readonly<{ coinKey: string }>) {
  const viewer = useSocialViewer();
  const { callsign, getAccessToken } = viewer;
  const enabled = viewer.signedIn && !viewer.sessionPending && !viewer.signingOut && !!callsign && !!getAccessToken;
  const read = useQuery({
    queryKey: queryKeys.me.promotions(callsign, viewer.sessionIdentity),
    queryFn: enabled ? ({ signal }) => readPromotions({ getAccessToken, signal }) : skipToken,
    gcTime: 0,
    staleTime: 0,
    retry: false,
  }, useAppQueryClient());
  if (!enabled) return null;
  if (read.isError) return <p>Couldn’t load promotions. <KitButton variant="text" size="sm" onClick={() => void read.refetch()}>Retry</KitButton></p>;
  if (!read.data) return <p role="status">Checking promotions…</p>;
  return <PromotionDetails data={read.data} coinKey={coinKey} nowMs={read.dataUpdatedAt} />;
}

type CoinPromotionProps = Readonly<{
  coinKey: string; quoteType?: string | null; quoteSymbol?: string | null;
}>;

// Keep the slot empty, including on legacy pages with no other details.
// Resume with the checklist in docs/social/promoted-coins.md.
const SHOW_PROMOTE = false;

export function coinPromotionSlot(props: CoinPromotionProps) {
  return SHOW_PROMOTE ? <CoinPromotion {...props} /> : null;
}

export function CoinPromotion({ coinKey, quoteType, quoteSymbol }: CoinPromotionProps) {
  const [open, setOpen] = useState(false);
  const phone = usePhoneLayout();
  if (isTestQuoteType(quoteType) || isTestQuoteSymbol(quoteSymbol)) return null;
  const title = "Promote on Trending";
  return <KitSheet open={open} onOpenChange={setOpen}>
    <KitSheetTrigger render={<KitButton size="sm" variant="line">Promote</KitButton>} />
    <KitSheetPopup formLayout={phone ? "sheet" : "wideDialog"}>
      {phone ? <KitSheetHeader title={title} /> : <KitDialogHeader title={title} />}
      <div className={styles.body}>
        <strong>Promotion sales are closed.</strong>
        <p>Promoted coins show a Paid label in spots #2 to #5. First place is always earned.</p>
        {open && <PromotionRead coinKey={coinKey} />}
      </div>
    </KitSheetPopup>
  </KitSheet>;
}
