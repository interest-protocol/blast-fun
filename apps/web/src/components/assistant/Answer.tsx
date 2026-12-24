"use client";

import type { AnswerPart } from "@blast/core/modules/assistant/contract.ts";
import { coinPagePath } from "@blast/core/modules/launchpad-coin/page-key.ts";
import { walletPagePath } from "@blast/core/modules/social/contracts/wallet-page.ts";
import type { ReactNode } from "react";

import { CoinMark } from "#web/components/blast-ui/CoinMark.tsx";
import { DataList, DataRow } from "#web/components/blast-ui/DataList.tsx";
import { AlertCircleIcon, ClockIcon, InfoIcon } from "#web/components/blast-ui/Icons.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";

import styles from "./Answer.module.css";
import { suiCoinType } from "./trade-wish.ts";
import { TradeWish } from "./TradeWish.tsx";

type Facts = Extract<AnswerPart, { kind: "facts" }>;
type Block = Exclude<AnswerPart, Facts> | Readonly<{ kind: "rows"; rows: readonly Facts[] }>;

/** Facts that follow each other are one list. Parts only ever join at the end or change in place, so its place names a block. */
function blocksOf(parts: readonly AnswerPart[]): ReadonlyMap<string, Block> {
  const blocks = new Map<string, Block>();
  let rows: Facts[] | null = null;
  for (const part of parts) {
    if (part.kind !== "facts") {
      rows = null;
      blocks.set(`${blocks.size}-${part.kind}`, part);
    } else if (rows) rows.push(part);
    else blocks.set(`${blocks.size}-rows`, { kind: "rows", rows: rows = [part] });
  }
  return blocks;
}

/** The agent words the names, so two of them can be the same. Each keeps its own key. */
function keyed<T>(items: readonly T[], nameOf: (item: T) => string): readonly (readonly [key: string, item: T])[] {
  const seen = new Map<string, number>();
  return items.map((item) => {
    const name = nameOf(item);
    const times = (seen.get(name) ?? 0) + 1;
    seen.set(name, times);
    return [`${times}:${name}`, item];
  });
}

const factName = ({ name }: Facts["facts"][number]) => name;
const rowName = ({ n, name, coin, wallet }: Facts) => `${n}:${coin?.id ?? wallet ?? name}`;

function pageOf(coinType: string | null, wallet: string | undefined, here: string | null): string | undefined {
  if (coinType) return coinType === here ? undefined : coinPagePath(coinType);
  return wallet ? walletPagePath(wallet) : undefined;
}

/** One coin or wallet: its first figure large, the others under its name, or in the card when it stands alone. */
function FactsRow({ facts: { n, name, coin, wallet, facts }, alone, here }: Readonly<{ facts: Facts; alone: boolean; here: string | null }>) {
  const type = coin ? suiCoinType(coin) : null;
  const [first, ...rest] = facts;
  return <DataRow
    mark={coin ? <CoinMark coin={{ key: coin.id, coinType: type ?? undefined, iconUrl: null, network: type ? undefined : coin.network, symbol: name }} showInitial size={40} /> : undefined}
    name={n === undefined ? name : `${n}. ${name}`}
    href={pageOf(type, wallet, here)}
    copy={wallet ? { value: wallet, label: "Copy wallet address" } : undefined}
    title={name}
    sub={alone || !rest.length ? undefined : <span className={styles.others}>
      {keyed(rest, factName).map(([key, { name: label, value, move }]) => <span key={key}><span>{label}</span> <b data-tone={move}>{value}</b></span>)}
    </span>}
    value={first?.value}
    tone={first?.move}
    note={first?.name}
  />;
}

function FactsRows({ rows, alone = false, here }: Readonly<{ rows: readonly Facts[]; alone?: boolean; here: string | null }>) {
  return <DataList inset label={rows[0]?.over ?? rows[0]?.name ?? "Coins"} items={keyed(rows, rowName)} itemKey={([key]) => key}
    row={([, facts]) => <FactsRow facts={facts} alone={alone} here={here} />} />;
}

function FactsCard({ facts, here }: Readonly<{ facts: Facts; here: string | null }>) {
  const rest = facts.facts.slice(1);
  return <div className={styles.card}>
    <FactsRows rows={[facts]} alone here={here} />
    {rest.length ? <dl className={styles.figures}>
      {keyed(rest, factName).map(([key, { name, value, move }]) => <div key={key}><dt>{name}</dt><dd data-tone={move}>{value}</dd></div>)}
    </dl> : null}
  </div>;
}

/** A row holds three figures, so more of them make each coin a card. */
function FactsList({ rows, here }: Readonly<{ rows: readonly Facts[]; here: string | null }>) {
  if (rows.length > 1 && rows.every(({ facts }) => facts.length <= 3)) return <FactsRows rows={rows} here={here} />;
  return keyed(rows, rowName).map(([key, facts]) => <FactsCard key={key} facts={facts} here={here} />);
}

const NOTE_ICONS: Readonly<Record<Extract<AnswerPart, { kind: "note" }>["about"], ReactNode>> = {
  warning: <AlertCircleIcon size={20} />,
  missing: <InfoIcon size={20} />,
  old: <ClockIcon size={20} />,
};

function BlockView({ block, here, latest, onSay, onTrade }: Readonly<{ block: Block }> & Omit<AnswerProps, "parts">) {
  switch (block.kind) {
    case "headline": return <p className={styles.headline}>{block.text}</p>;
    case "words": return <p className={styles.words}>{block.text}</p>;
    case "title": return <h3 className={styles.title}>{block.text}</h3>;
    case "rows": return <FactsList rows={block.rows} here={here} />;
    case "note": return <p className={styles.note} data-about={block.about}>{NOTE_ICONS[block.about]}<span>{block.text}</span></p>;
    case "trade": return <TradeWish wish={block} latest={latest} onOpen={onTrade} />;
    // Only the last question is still open.
    case "choices": return latest ? <div className={styles.choices}>
      {keyed(block.options, ({ label }) => label).map(([key, { label, say }]) => <KitButton key={key} onClick={() => onSay(say, "choice")} size="lg" wrap>{label}</KitButton>)}
    </div> : null;
  }
}

export type AnswerProps = Readonly<{
  parts: readonly AnswerPart[];
  /** The type of the coin whose page is open: its card leads nowhere else. */
  here: string | null;
  /** The last answer. Its trade is the panel's one pink button. */
  latest: boolean;
  onSay: (text: string, via: "choice") => void;
  /** Right before the trade form opens. */
  onTrade: () => void;
}>;

export function Answer({ parts, ...props }: AnswerProps) {
  return [...blocksOf(parts)].map(([key, block]) => <BlockView key={key} block={block} {...props} />);
}
