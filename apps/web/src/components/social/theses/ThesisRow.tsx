"use client";

import { useState, type ReactNode } from "react";

import { thesisEntryId } from "@blast/core/web/contracts/coin-theses.ts";
import { PostedThesis } from "#web/components/blast-ui/blocks/coin/PostedThesis.tsx";
import { ThesisActions } from "#web/components/blast-ui/blocks/coin/ThesisActions.tsx";
import type { ThesisObserver, ThesisOpen } from "#web/components/blast-ui/blocks/coin/ThesisPost.tsx";
import { WellMark, type PostFrame } from "#web/components/blast-ui/blocks/home/posts/PostParts.tsx";

import { useHidesOwn } from "../app-home/use-own-wallets.ts";
import { RocketButton } from "../post/RocketButton.tsx";
import { useSignInGate, useSocialViewer } from "../SignInGate.tsx";
import { thesisAuthor } from "./thesis-author.tsx";
import { postedThesisView, thesisCoinHref, type CoinFigures, type HeldThesis } from "./thesis-view.ts";
import { useThesisActions } from "./use-theses.ts";

const NO_FIGURES: CoinFigures = { priceUsd: null, marketCapUsd: null };

/** One person's thesis with its live result, its likes, Share, and Delete for its author or Report for anybody else. */
export function ThesisRow({ card, figures, nowMs, coin, dev, press, buy, observe }: Readonly<{
  card: HeldThesis;
  /** The coin's live price and market cap. Until the first ones the card shows those it was read with, and never again after. */
  figures: CoinFigures | undefined;
  nowMs: number;
  /** Names the coin, where the list is not about one: its art as `frame` draws it, and its page. */
  coin?: Readonly<{ frame: PostFrame; href?: string }>;
  /** The author launched the coin. */
  dev?: boolean;
  press?: ThesisOpen;
  buy?: ReactNode;
  /** From `useHeldTheses`, whose list this is: it asks about the theses on screen. */
  observe: ThesisObserver;
}>) {
  const viewer = useSocialViewer();
  const gate = useSignInGate();
  const { share, remove, report } = useThesisActions();
  const [live, setLive] = useState(figures !== undefined);
  if (figures && !live) setLive(true);
  const { thesis_id: id, author, likes } = card;
  const { icon_url: logo, symbol, coin_type: toneKey } = card.coin;
  const mine = viewer.callsign === author.callsign, hidden = useHidesOwn()(author.callsign);
  const others = gate.signedIn ? { onReport: () => report(id) } : { signInHref: gate.signInHref, onSignIn: gate.openSignIn };
  return (
    <PostedThesis thesis={postedThesisView(card, figures ?? (live ? NO_FIGURES : undefined), nowMs, hidden)} {...thesisAuthor(author, !coin)} role={dev ? "Dev" : undefined} coin={coin && { href: coin.href ?? thesisCoinHref(card.coin), mark: <WellMark coin={{ logo, symbol, toneKey }} frame={coin.frame} /> }} press={press} buy={buy} observe={observe}
      actions={<>
        <RocketButton count={likes} entryId={thesisEntryId(id)} />
        <ThesisActions onCopyLink={() => share(card.coin, thesisCoinHref(card.coin))} {...(mine ? { onDelete: () => remove(id) } : { report: others })} />
      </>} />
  );
}
