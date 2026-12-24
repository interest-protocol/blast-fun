import { LaunchUnit } from "#web/components/blast-ui/blocks/launch/LaunchUnit.tsx";
import type { CreateDraft } from "@blast/core/web/contracts/create.ts";
import { fieldNumber } from "@blast/core/web/format.ts";
import { draftQuote } from "@blast/core/modules/social/create/model.ts";

import { draftNumber } from "./create-money";
import type { CreateState } from "./create-store";
import { cx } from "./cx";
import { CoinMark } from "./fields";
import { quoteDisplaySymbol } from "./quote-coins";

/**
 * What an amount of the form is in. Every amount says it the same way, after the number: the logo and the ticker,
 * dollars included, so a creator never guesses which coin a field takes.
 */

type Raise = Pick<CreateDraft, "quote_type">;
type Coin = Pick<CreateState, "logoPreview" | "logoUrl"> & Readonly<{ draft: Pick<CreateDraft, "symbol"> }>;

/** The coin the presale raises. */
export function RaiseUnit({ draft }: Readonly<{ draft: Raise }>) {
  return <LaunchUnit showSymbol symbol={quoteDisplaySymbol(draftQuote(draft).symbol)} />;
}

export function RaiseAmount({ draft, amount }: Readonly<{ draft: Raise; amount: number }>) {
  return <span className={cx("cr-amount")}>{draftNumber(draft, amount)} <RaiseUnit draft={draft} /></span>;
}

/** The coin being made: its uploaded logo once there is one, and its ticker. */
export function CoinUnit({ state: { draft, logoPreview, logoUrl } }: Readonly<{ state: Coin }>) {
  const logo = logoPreview ?? logoUrl;
  return <span className={cx("cr-coin")}>{logo ? <CoinMark draft={{ name: "" }} logo={logo} size="s18" /> : null}{draft.symbol || "tokens"}</span>;
}

/** An amount of the new coin in full (`500,000,000`). `exact`: with the part of a token too, as the review writes it. */
export function CoinAmount({ state, amount, exact = false }: Readonly<{ state: Coin & Readonly<{ draft: Pick<CreateDraft, "decimals"> }>; amount: number; exact?: boolean }>) {
  return <span className={cx("cr-amount")}>{exact ? fieldNumber(amount, state.draft.decimals) : fieldNumber(Math.floor(amount))} <CoinUnit state={state} /></span>;
}
