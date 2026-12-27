"use client";

import clsx from "clsx";
import { useEffect, useEffectEvent, useState, type ReactNode } from "react";

import { CoinMark } from "#web/components/blast-ui/CoinMark.tsx";
import { NextIcon, PlusIcon, PreviousIcon } from "#web/components/blast-ui/Icons.tsx";
import { BoardAction } from "#web/components/blast-ui/kit/BoardAction.tsx";
import { IconButton } from "#web/components/blast-ui/kit/IconButton.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { KitWindow, KitWindowPopup } from "#web/components/blast-ui/kit/KitWindow.tsx";
import { Seg } from "#web/components/blast-ui/kit/Seg.tsx";

import { useOpenSignIn } from "../SignInGate.tsx";
import { Facts, ItemAction, NewButtons, type DetailProps } from "./BoardDetail.tsx";
import { BoardRows, PastOrders, Search, type BoardProps } from "./BoardLists.tsx";
import { factsOf } from "./board-facts.tsx";
import { BOARD_KINDS, BOARD_NAMES, type BoardItem, type BoardKind, steppedInList, WHAT } from "./board-model.ts";
import { OrderLine } from "./board-rows.tsx";
import styles from "./board.module.css";
import { SignInToSee } from "./TradeWallet.tsx";

type PhoneProps = BoardProps & Pick<DetailProps, "onSwap" | "onSell" | "onOrder" | "held"> & Readonly<{ card: ReactNode }>;

/** The board on a phone: one list at a time, one item of it over its chart, and the four actions in the thumb's reach. */
export function PhoneBoard({ card, held, onSwap, onSell, onOrder, onNew, ...props }: PhoneProps) {
  const { board, chosen, guest, address, onPick } = props;
  const signIn = useOpenSignIn();
  const [tab, setTab] = useState<BoardKind | null>(null);
  const [open, setOpen] = useState(false);
  /** The list was still on its way when it was asked for. */
  const [waiting, setWaiting] = useState(false);
  const kind = tab ?? chosen?.kind ?? "dca";
  const item = chosen?.kind === kind ? chosen : null;
  const telling = { board, positions: props.positions, now: props.now, hidden: props.hidden };
  const show = (next: BoardKind) => {
    if (held) return;
    setTab(next);
    const first = board.lists[next][0];
    if (first) onPick(first);
    setWaiting(!first);
  };
  const late = waiting ? board.lists[kind][0] : undefined;
  const arrive = useEffectEvent((item: BoardItem) => { setWaiting(false); onPick(item); });
  // react-doctor-disable-next-line react-doctor/no-pass-data-to-parent, react-doctor/no-pass-live-state-to-parent, react-doctor/no-prop-callback-in-effect, react-hooks-js/set-state-in-effect -- The page's address follows a list that was asked for before it was read; no press is left to do it.
  useEffect(() => { if (late) arrive(late); }, [late]);
  const pick = (next: BoardItem) => { setTab(next.kind); onPick(next); };
  if (guest) return <div className={styles.phone}>
    {card}
    <SignInToSee what="your DCAs, limits and coins" />
    <div className={styles.reach} data-second-bar=""><KitButton block onClick={signIn} size="xl" variant="primary">Sign in</KitButton></div>
  </div>;
  return <div className={styles.phone}>
    <Seg aria-label="Your portfolio" className={styles.kinds} items={BOARD_KINDS.map((value) => ({ value, label: <>{BOARD_NAMES[value]}<Count of={board.lists[value].length} /></> }))} onValueChange={show} value={kind} />
    {item ? <Stepper board={board} hidden={props.hidden} item={item} onOpen={() => setOpen(true)} onStep={(by) => onPick(steppedInList(board.lists, item, by))} />
      : board.lists[kind].length ? <KitButton block onClick={() => setOpen(true)}>See {WHAT[kind]}</KitButton>
        : <div>
          <BoardRows {...props} kind={kind} onPick={pick} />
          {address && kind !== "coin" ? <PastOrders address={address} key={kind} kind={kind} worded /> : null}
        </div>}
    {card}
    {item ? <div className={styles.told}>
      <Facts facts={factsOf(item, telling).filter(({ first }) => first)} />
      <ItemAction address={address} held={held} item={item} onSell={onSell} telling={telling} />
    </div> : null}
    <div className={styles.reach} data-second-bar=""><NewButtons held={held} onOrder={onOrder} onSwap={onSwap} /></div>
    <ListWindow {...props} kind={kind} onNew={(next) => { setOpen(false); onNew(next); }} onOpenChange={setOpen} onPick={(next) => { setOpen(false); pick(next); }} open={open} />
  </div>;
}

const Count = ({ of }: Readonly<{ of: number }>) => of ? <small className={clsx("num", styles.count)}>{of}</small> : null;

/** The item on the chart between its two neighbours. A press on it opens the whole list. */
function Stepper({ item, board, hidden, onStep, onOpen }: Pick<BoardProps, "board" | "hidden"> & Readonly<{ item: BoardItem; onStep: (by: 1 | -1) => void; onOpen: () => void }>) {
  const list = board.lists[item.kind];
  const { symbol, icon, iconPending, type } = board.coinOf(item.coinType);
  const alone = list.length < 2;
  const at = list.findIndex(({ id }) => id === item.id) + 1;
  return <div className={styles.stepper}>
    <IconButton aria-label="Previous" disabled={alone} onClick={() => onStep(-1)} size="lg" tone="matte"><PreviousIcon size={20} /></IconButton>
    <BoardAction aria-haspopup="dialog" aria-label={`${symbol}, ${at} of ${list.length}. See all`} className={styles.stepped} onClick={onOpen} surface="plain">
      <CoinMark coin={{ key: type, coinType: type, iconUrl: icon, iconPending, symbol }} size={34} />
      <span className={styles.said}>
        <span className={styles.name}>{symbol}</span>
        <span className={clsx("num", styles.sub)}>{item.order ? <OrderLine board={board} hidden={hidden} item={item} named /> : board.coinOf(item.coinType).name}</span>
      </span>
      <span className={clsx("num", styles.at)}>{at} of {list.length}</span>
    </BoardAction>
    <IconButton aria-label="Next" disabled={alone} onClick={() => onStep(1)} size="lg" tone="matte"><NextIcon size={20} /></IconButton>
  </div>;
}

/** The whole list of one kind. */
function ListWindow({ kind, open, onOpenChange, onNew, ...props }: BoardProps & Readonly<{ kind: BoardKind; open: boolean; onOpenChange: (open: boolean) => void }>) {
  const [query, setQuery] = useState("");
  return <KitWindow onOpenChange={onOpenChange} onOpenChangeComplete={(now) => { if (!now) setQuery(""); }} open={open}>
    <KitWindowPopup title={BOARD_NAMES[kind]}>
      {kind === "coin" ? <Search onQuery={setQuery} query={query} /> : <div className={styles.listActions}>
        <KitButton icon={<PlusIcon size={16} />} onClick={() => onNew(kind)}>{kind === "dca" ? "New DCA" : "New limit"}</KitButton>
        {props.address ? <PastOrders address={props.address} kind={kind} /> : null}
      </div>}
      <div className={styles.all}><BoardRows {...props} kind={kind} query={query} /></div>
    </KitWindowPopup>
  </KitWindow>;
}
