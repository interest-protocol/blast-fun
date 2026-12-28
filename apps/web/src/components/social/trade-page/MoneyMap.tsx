"use client";

import clsx from "clsx";
import { useLayoutEffect, useState, type CSSProperties } from "react";

import { CoinMark } from "#web/components/blast-ui/CoinMark.tsx";
import { ArrowDownIcon, CoinsIcon } from "#web/components/blast-ui/Icons.tsx";
import { BoardAction } from "#web/components/blast-ui/kit/BoardAction.tsx";
import { SkeletonBox, SkeletonRegion } from "#web/components/blast-ui/Skeleton.tsx";
import { useHydrated } from "#web/components/ui-libraries/use-hydrated.tsx";

import { changeView } from "../app-home/home-coin-view.ts";
import type { BoardItem } from "./board-model.ts";
import type { Telling } from "./board-rows.tsx";
import type { Glow } from "./live-trades.ts";
import { type Box, type CoinSum, type Drawn, keptMap, mapHeight, onlyOrders, ordersText, placeTiles, shareText, splitCoins, worthText } from "./money-map.ts";
import styles from "./money-map.module.css";
import { moneyText, sumText } from "./trade-money.ts";
import { usePressed } from "./use-pressed.ts";

/** With less room than this the map is laid out as on a phone. */
const NARROW = 560;

/** How much bigger than usual the site's text is: it grows with a wide phone, and the tiles with it. */
const remScale = () => parseFloat(getComputedStyle(document.documentElement).fontSize) / 16;

/** The place's own width. Null until the browser has drawn it. */
function useWidth() {
  const [element, setElement] = useState<HTMLDivElement | null>(null);
  const [width, setWidth] = useState<number | null>(null);
  useLayoutEffect(() => {
    if (!element) return;
    const read = () => setWidth(Math.floor(element.getBoundingClientRect().width / remScale()));
    read();
    const seen = new ResizeObserver(read);
    seen.observe(element);
    return () => seen.disconnect();
  }, [element]);
  return { place: setElement, width };
}

const rem = (length: number) => `${length / 16}rem`;

type MapProps = Pick<Telling, "board" | "positions" | "hidden"> & Readonly<{
  sums: readonly CoinSum[];
  /** Everything a share is a part of, also what the list leaves out. Null when that is not known. */
  whole: number | null;
  /** Tiles a big trade just moved. */
  glows: ReadonlyMap<string, Glow>;
  pending: boolean;
  phone: boolean;
  onPick: (item: BoardItem) => void;
  /** Down to the table, where every coin is. */
  onRest: () => void;
}>;

const nameOf = (sum: CoinSum, board: MapProps["board"]) => sum.lead.kind === "presale" ? "Presales" : board.coinOf(sum.lead.coinType).symbol;

function Mark({ sum, board, size }: Readonly<{ sum: CoinSum; board: MapProps["board"]; size: 22 | 28 | 44 }>) {
  if (sum.lead.kind === "presale") return <span aria-hidden="true" className={styles.many}><CoinsIcon size={16} /></span>;
  const { symbol, icon, iconPending, type } = board.coinOf(sum.lead.coinType);
  return <CoinMark coin={{ key: type, coinType: type, iconUrl: icon, iconPending, symbol }} size={size} />;
}

/** How much of it a tile has room for. */
function roomIn({ w, h }: Box, first: boolean, phone: boolean) {
  const big = h > 150 && (w > (phone ? 300 : 380) || (first && w > 200));
  return { size: big ? "big" : h < 92 ? "line" : "small", wide: w > 165, mark: w > 104, spare: h > 150, today: w > (h < 92 ? 200 : 150) } as const;
}

/** The coin's day. An order alone has none: its price does not move this money yet. */
function dayOf(sum: CoinSum, board: MapProps["board"]) {
  if (onlyOrders(sum) || sum.lead.kind !== "coin") return null;
  return changeView(board.market(sum.lead.coinType)?.change_24h_bps ?? null);
}

/** What the coin made, in words, and what waits in its orders. */
function linesOf(sum: CoinSum, { positions, hidden }: Pick<MapProps, "positions" | "hidden">): readonly string[] {
  if (onlyOrders(sum)) return [ordersText(sum)];
  const gain = hidden ? null : positions.get(sum.lead.coinType)?.gain;
  return [
    gain && gain.dir !== "flat" ? `${gain.amount.replace(/^[+−-]/, "").replace(/(\d{3})\.\d+$/, "$1")} ${gain.dir === "up" ? "profit" : "loss"}` : "",
    sum.inOrders > 0 ? `${moneyText(sum.inOrders, hidden)} in orders` : "",
  ].filter(Boolean);
}

type TileProps = Pick<MapProps, "board" | "positions" | "hidden" | "phone" | "onPick"> & Readonly<{ sum: CoinSum; share: number | null; box: Box; first: boolean; glow: Glow | undefined }>;

/** One coin: its name and its day, what it is worth and its share, and with room what it made. The colour is only ever the day's. */
function Tile({ sum, share, box, first, glow, phone, onPick, ...telling }: TileProps) {
  const { board, hidden } = telling;
  const hydrated = useHydrated();
  const room = roomIn(box, first, phone);
  const told: Told = { name: nameOf(sum, board), worth: worthText(sum, board, hidden), part: sum.more || share === null ? null : shareText(share), day: dayOf(sum, board), waits: onlyOrders(sum), lines: linesOf(sum, telling) };
  const { day } = told;
  const place: CSSProperties & Record<`--${string}`, number> = { left: rem(box.x), top: rem(box.y), width: rem(box.w), height: rem(box.h), "--strength": strengthOf(day) };
  const look = { className: styles.tile, "data-size": room.size, "data-wide": room.wide || undefined, "data-day": day?.dir ?? "flat", "data-map-coin": sum.key };
  const body = <><TileHead board={board} box={box} room={room} sum={sum} told={told} /><TileMoney box={box} room={room} told={told} /></>;
  const lit = glow ? <span aria-hidden="true" className={styles.glow} data-side={glow.side} key={glow.id} /> : null;
  return <div className={styles.place} style={hydrated ? place : undefined}>
    {sum.lead.kind === "presale" ? <div {...look} aria-label={saidOf(told)} role="group">{body}</div>
      : <BoardAction {...look} aria-haspopup={phone ? "dialog" : undefined} aria-label={saidOf(told)} onClick={() => onPick(sum.lead)} surface="plain">{body}{lit}</BoardAction>}
  </div>;
}

/** What a tile says. `part`: null while a part of the coin, or of the wallet, has no price, since its share is not known then. */
type Told = Readonly<{ name: string; worth: string; part: string | null; day: ReturnType<typeof dayOf>; waits: boolean; lines: readonly string[] }>;
type Room = ReturnType<typeof roomIn>;

const strengthOf = (day: Told["day"]) => day ? Math.min(1, Math.abs(day.bps) / (day.dir === "down" ? 900 : 600)) : 0;
const saidOf = ({ name, worth, part, day, waits, lines }: Told) => [name, worth, part && `${part} of your money`, day && `${day.text} today`, waits && "in orders", ...lines].filter(Boolean).join(", ");
const MARK_SIZE = { big: 44, line: 22 } as const;

function TileHead({ sum, board, box, room: { size, mark, today }, told: { name, day, waits } }: Pick<TileProps, "sum" | "board" | "box"> & Readonly<{ room: Room; told: Told }>) {
  const marked = mark || (size === "line" && box.w > 120);
  return <span className={styles.head}>
    {marked ? <Mark board={board} size={size === "big" || size === "line" ? MARK_SIZE[size] : 28} sum={sum} /> : null}
    <span className={styles.words}>
      <b className={styles.name}>{name}</b>
      {day ? <span className={styles.day}><b data-tone={day.dir}>{day.text}</b>{today ? " today" : null}</span> : waits ? <span className={styles.day}>In orders</span> : null}
    </span>
  </span>;
}

function TileMoney({ box, room: { size, wide, spare }, told: { worth, part, lines } }: Pick<TileProps, "box"> & Readonly<{ room: Room; told: Told }>) {
  const roomy = size === "big" || (size !== "line" && box.h > 110);
  const under = roomy ? lines.slice(0, wide && (size === "big" || spare) ? lines.length : 1) : [];
  return <span className={styles.money}>
    <span className={styles.worth}><b>{worth}</b>{part ? <span className={styles.share}>{part}</span> : null}</span>
    {under.length ? <span className={styles.lines}>{under.map((line) => <span key={line}>{line}</span>)}</span> : null}
  </span>;
}

/** What the line of the coins without a tile says. */
function restOf(rest: readonly CoinSum[], share: number | null, alone: CoinSum | null, { board, hidden }: Pick<MapProps, "board" | "hidden">) {
  const usd = rest.reduce<number | null>((all, sum) => sum.usd === null ? all : (all ?? 0) + sum.usd, null);
  const more = rest.some((sum) => sum.more);
  const part = usd === null || share === null || (alone && more) ? null : shareText(share);
  return { name: alone ? nameOf(alone, board) : `${rest.length} more`, worth: sumText({ usd, more }, hidden), part };
}

/** The coins without a tile, in one line. One coin goes by its own name, and opens. */
function Rest({ rest, share, board, hidden, phone, onPick, onRest }: Pick<MapProps, "board" | "hidden" | "phone" | "onPick" | "onRest"> & Readonly<{ rest: readonly CoinSum[]; share: number | null }>) {
  const alone = rest.length === 1 && rest[0]!.lead.kind !== "presale" ? rest[0]! : null;
  const { name, worth, part } = restOf(rest, share, alone, { board, hidden });
  const press = usePressed(alone ? () => onPick(alone.lead) : onRest);
  return <BoardAction aria-label={`${name}, ${worth}${part ? `, ${part} of your money` : ""}${alone ? "" : ". Go to the list of every coin"}`} className={styles.rest} {...press} surface="plain">
    <span className={styles.stack}>{rest.slice(0, phone ? 3 : 5).map((sum) => <Mark board={board} key={sum.key} size={22} sum={sum} />)}</span>
    <b className={styles.name}>{name}</b>
    <span className={clsx("num", styles.restWorth)}><b>{worth}</b>{part ? <span className={styles.share}>{part}</span> : null}</span>
    {alone ? null : <ArrowDownIcon size={18} />}
  </BoardAction>;
}

/** Where the money is: a tile for every coin that is a real part of it, as big as its share, and one line for the others. */
export function MoneyMap({ sums, whole, glows, pending, onRest, ...telling }: MapProps) {
  const { place, width } = useWidth();
  const narrow = width === null ? telling.phone : width < NARROW;
  const split = splitCoins(sums, narrow);
  const [held, setHeld] = useState<Drawn | null>(null);
  const drawn = keptMap(held, sums, split);
  if (drawn !== held) setHeld(drawn);

  if (!pending && !split.tiles.length) return null;
  const tiles = drawn.tiles.flatMap((key) => sums.find((sum) => sum.key === key) ?? []);
  const boxes = width === null ? [] : placeTiles(drawn.shares, width, narrow);
  const tiled = new Set(drawn.tiles);
  const rest = sums.filter(({ key }) => !tiled.has(key));
  const restUsd = rest.reduce((all, { usd }) => all + (usd ?? 0), 0);
  const height = mapHeight(pending ? 5 : tiles.length, narrow);
  return <section aria-label="Where your money is" className={styles.map}>
    <h2>Where your money is</h2>
    <div className={styles.tiles} data-height={height} ref={place}>
      {pending ? <SkeletonRegion className={styles.waits} label="Loading your coins"><SkeletonBox /><SkeletonBox /><SkeletonBox /></SkeletonRegion>
        : tiles.map((sum, at) => boxes[at] && <Tile {...telling} box={boxes[at]} first={at === 0} glow={glows.get(sum.key)} key={sum.key} share={whole && (sum.usd ?? 0) / whole} sum={sum} />)}
    </div>
    {rest.length && !pending ? <Rest {...telling} onRest={onRest} rest={rest} share={whole && restUsd / whole} /> : null}
  </section>;
}
