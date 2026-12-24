"use client";

import type { ReactNode } from "react";

import { coinPagePath } from "@blast/core/modules/launchpad-coin/page-key.ts";
import { thesisEntryId, type ThesisCard } from "@blast/core/web/contracts/coin-theses.ts";
import { PostedThesis } from "#web/components/blast-ui/blocks/coin/PostedThesis.tsx";
import { ThesisActions } from "#web/components/blast-ui/blocks/coin/ThesisActions.tsx";
import type { ThesisOpen } from "#web/components/blast-ui/blocks/coin/ThesisPost.tsx";

import { presaleHref } from "../feed-ui/shell-bridge-model.ts";
import { RocketButton } from "../post/RocketButton.tsx";
import { useSignInGate, useSocialViewer } from "../SignInGate.tsx";
import { thesisAuthor } from "./thesis-author.tsx";
import { postedThesisView, type CoinFigures } from "./thesis-view.ts";
import { useThesisActions } from "./use-theses.ts";

/** The page of a thesis's coin. */
export function thesisCoinHref({ presale_id, coin_type }: ThesisCard["coin"]): string {
  return presale_id === null ? coinPagePath(coin_type) : presaleHref(presale_id);
}

/** One person's thesis with its live result, its likes, Share, and Delete for its author or Report for anybody else. */
export function ThesisRow({ card, figures, nowMs, coin, press, buy }: Readonly<{
  card: ThesisCard;
  /** The coin's live price and market cap; without them the card shows the ones it was read with. */
  figures: CoinFigures | undefined;
  nowMs: number;
  /** The coin's art, where the list is not about one coin. */
  coin?: Readonly<{ mark: ReactNode; href: string }>;
  press?: ThesisOpen;
  buy?: ReactNode;
}>) {
  const viewer = useSocialViewer();
  const gate = useSignInGate();
  const { share, remove, report } = useThesisActions();
  const { thesis_id: id, author, likes } = card;
  const mine = viewer.callsign === author.callsign;
  const others = gate.signedIn ? { onReport: () => report(id) } : { signInHref: gate.signInHref, onSignIn: gate.openSignIn };
  return (
    <PostedThesis thesis={postedThesisView(card, figures, nowMs)} {...thesisAuthor(author)} coin={coin} press={press} buy={buy}
      actions={<>
        <RocketButton count={likes} entryId={thesisEntryId(id)} />
        <ThesisActions onCopyLink={() => share(card.coin, thesisCoinHref(card.coin))} {...(mine ? { onDelete: () => remove(id) } : { report: others })} />
      </>} />
  );
}
