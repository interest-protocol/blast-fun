"use client";

import { useQuery } from "@tanstack/react-query";
import { useCallback, useRef, useState, type ComponentProps } from "react";

import { COIN_NAME_USDC_DECIMALS, coinNameIssue, tickerStem, type CoinNameIssue, type CoinNameOffer, type CoinNameRead, type CoinNameRecord } from "@blast/core/modules/social/contracts/coin-names.ts";
import { formatAmountShort } from "#web/components/launchpad/coin/coin-format.ts";
import type { CoinNameForm, CoinNameAvailability } from "#web/components/blast-ui/blocks/coin/CoinNameForm.tsx";
import { useToast } from "#web/components/blast-ui/Toasts.tsx";
import { usePrivySessionMounted } from "#web/components/presale/providers/PrivySessionProvider.tsx";
import { diagnosticMessage } from "#web/lib/errors.ts";
import { unwrapApiResult } from "#web/lib/query/client.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { useDebouncedValue } from "#web/lib/use-debounced-value.ts";
import { SITE_ORIGIN } from "#web/lib/site.ts";

import { blastWalletSigner } from "../commit/commit-signers.ts";
import type { PrivyCoinSigner } from "../coins/signers.tsx";
import { useOpenSignIn, useSocialViewer } from "../SignInGate.tsx";
import { useActiveWalletQuery } from "../use-active-wallet.ts";
import { coinNameIssueText, readCoinName } from "./coin-names-client.ts";
import { buyCoinName } from "./coin-name-flow.ts";

const NAME_STALE_MS = 30_000;

/** A coin's live name and today's offer: one shared, edge-cached read per coin page. */
export function useCoinNameRead(coinKey: string) {
  const read = useQuery({
    queryKey: ["coin-name", coinKey],
    queryFn: async ({ signal }) => unwrapApiResult(await readCoinName(coinKey, signal)),
    staleTime: NAME_STALE_MS,
  }, useAppQueryClient());
  return { live: read.data?.name ?? null, offer: read.data?.offer ?? null, pending: read.isPending };
}

/** The full link a bought name copies. */
export const coinNameUrl = (name: string) => `${SITE_ORIGIN}/coin/${name}`;

function priceText(offer: CoinNameOffer) {
  return `${formatAmountShort(BigInt(offer.price_units), COIN_NAME_USDC_DECIMALS)} USDC`;
}

/** `until`: the year's last day, formatted when the purchase lands (an event, so never during a server render). */
type Phase = Readonly<{ busy: false; error: string } | { busy: true; step: string } | { busy: false; bought: CoinNameRecord; until: string }>;

const UNTIL = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric" });

function useAvailability(name: string, issue: CoinNameIssue | null): CoinNameAvailability {
  const settled = useDebouncedValue(name, 400);
  const check = useQuery({
    queryKey: ["coin-name", settled],
    queryFn: async ({ signal }) => unwrapApiResult(await readCoinName(settled, signal)),
    enabled: issue === null && settled === name,
    staleTime: 5_000,
  }, useAppQueryClient());
  if (issue !== null) return null;
  if (settled !== name || check.isFetching) return "checking";
  // A failed check never leaves Pay dead: paying checks the name again on the server.
  if (check.isError) return "unchecked";
  if (!check.data) return null;
  return check.data.name ? "taken" : "available";
}

/**
 * Buying a name: the form's props through picking, paying and the bought
 * state, and the Privy signer bridge's callback. The money path is `buyCoinName`.
 */
export function useCoinNamePurchase({ coin, offer }: Readonly<{ coin: ComponentProps<typeof CoinNameForm>["coin"]; offer: CoinNameOffer }>): Readonly<{
  /** The Privy signer bridge's `onChange`, to mount `PrivyCoinSignerBridge` with; null while Privy is not mounted. */
  bridge: ((signer: PrivyCoinSigner | null) => void) | null;
  form: ComponentProps<typeof CoinNameForm>;
}> {
  const { key: coinKey, symbol } = coin;
  const queries = useAppQueryClient();
  const viewer = useSocialViewer();
  const openSignIn = useOpenSignIn();
  const walletQuery = useActiveWalletQuery();
  const toast = useToast();
  const privyMounted = usePrivySessionMounted();
  const privy = useRef<PrivyCoinSigner | null>(null);
  const onPrivy = useCallback((signer: PrivyCoinSigner | null) => { privy.current = signer; }, []);
  const [name, setName] = useState(() => tickerStem(symbol).slice(0, 20));
  const [phase, setPhase] = useState<Phase>({ busy: false, error: "" });
  const issue = coinNameIssue(name, symbol);
  const availability = useAvailability(name, issue);
  const signedIn = viewer.signedIn && !viewer.sessionPending;

  async function pay() {
    if (!signedIn) return openSignIn();
    if (phase.busy) return;
    setPhase({ busy: true, step: "Preparing" });
    const getAccessToken = viewer.getAccessToken;
    const wallet = await queries.fetchQuery({ ...walletQuery, staleTime: 0 }).catch(() => null);
    const signer = blastWalletSigner(wallet, (at) => privy.current?.signer(at) ?? null);
    if (!getAccessToken || !wallet?.address || !signer) {
      return setPhase({ busy: false, error: diagnosticMessage("Your Blast wallet is getting ready. Try again.", { code: "coin_name_wallet_missing" }) });
    }
    const outcome = await buyCoinName({
      api: { getAccessToken }, address: wallet.address, signer, coinKey, name, symbol, priceUnits: offer.price_units,
      onStep: (step) => setPhase({ busy: true, step }),
    });
    const landed = "bought" in outcome ? outcome.bought : outcome.earlier;
    if (landed) {
      // The shared read is edge-cached for up to a minute; the buyer sees their name now. Written under the
      // coin it bought, which is another coin when an earlier payment of theirs settled instead.
      const { name: bought, coin_key, ends_at_ms } = landed;
      const live: CoinNameRead = { offer, name: { name: bought, coin_key, ends_at_ms: ends_at_ms ?? 0 } };
      queries.setQueryData(["coin-name", bought], live);
      // The shortest live name stands for a coin with many, as the server answers (`readLiveCoinName`).
      queries.setQueryData<CoinNameRead>(["coin-name", coin_key], (shown) =>
        shown?.name && shown.name.ends_at_ms > Date.now() && shown.name.name.length <= bought.length ? shown : live);
    } else if ("error" in outcome && outcome.error.includes("coin_name_price_changed")) {
      void queries.invalidateQueries({ queryKey: ["coin-name", coinKey] });
    }
    setPhase("bought" in outcome
      ? { busy: false, bought: outcome.bought, until: outcome.bought.ends_at_ms === null ? "" : UNTIL.format(outcome.bought.ends_at_ms) }
      : { busy: false, error: outcome.error });
  }

  const record = "bought" in phase ? phase.bought : null;
  const shown = record?.name ?? name;
  return {
    bridge: privyMounted ? onPrivy : null,
    form: {
      coin, name: shown, availability, price: priceText(offer), days: offer.days, signedIn,
      onName: (next) => { setName(next); if (!phase.busy) setPhase({ busy: false, error: "" }); },
      problem: issue && !record ? coinNameIssueText(issue, tickerStem(symbol)) : "",
      busy: phase.busy, step: phase.busy ? phase.step : "", error: !phase.busy && "error" in phase ? phase.error : "",
      onPay: () => void pay(),
      bought: record ? {
        until: "until" in phase ? phase.until : "",
        onCopy: () => void navigator.clipboard.writeText(coinNameUrl(shown))
          .then(() => toast("Copied coin link", { sub: `blast.fun/coin/${shown}` }), () => toast("Couldn’t copy. Select the text instead.", { tone: "error" })),
      } : null,
    },
  };
}
