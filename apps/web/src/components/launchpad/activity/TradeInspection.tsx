"use client";

import { createContext, useCallback, useContext, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { isWholeSuiAddressInput } from "@blast/core/lib/sui/ids.ts";
import { shortAddress } from "@blast/core/web/format.ts";
import { compareExact, exactAtoms, exactDecimal } from "@blast/core/web/exact-amount.ts";
import { KitMenu, KitMenuItem, KitMenuPopup, KitMenuTrigger } from "#web/components/blast-ui/kit/KitPopover.tsx";
import { CheckIcon, FunnelIcon } from "#web/components/blast-ui/Icons.tsx";
import { InspectWallet } from "#web/components/blast-ui/blocks/coin/inspect-wallet.ts";
import { decimalText } from "#web/lib/decimal-input.ts";
import { Seg } from "#web/components/blast-ui/kit/Seg.tsx";
import toolbar from "#web/components/blast-ui/kit/Toolbar.module.css";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { KitSheet, KitSheetHeader, KitSheetPopup, KitSheetTrigger } from "#web/components/blast-ui/kit/KitSheet.tsx";
import { TextField } from "#web/components/blast-ui/kit/FormFields.tsx";
import { usePhoneLayout } from "#web/components/blast-ui/use-shell-prefs.ts";
import { useOwnTrader } from "#web/components/charts/kline/own-chart-trades.ts";
import { useFollowedTraders } from "#web/components/charts/kline/followed-traders.ts";
import { ChartMarketCapSupply } from "../chart/chart-market-cap.ts";
import { CLEAR, matchesFill, type Audience, type Fill, type Filters } from "./inspection.ts";
import styles from "./inspection.module.css";

type Inspection = {
  filters: Filters; walletName: string; audience: Audience; coin: string | null; archive: boolean;
  apply: (next: Filters, jump?: boolean) => void; request: number;
  sideOpen: boolean; openSide: (open: boolean) => void;
  editing: boolean; edit: (open: boolean) => void;
  manual: boolean; pause: (paused: boolean) => void;
  frozen: boolean; reportPause: (paused: boolean) => void;
  shown: number; count: (count: number) => void;
};
const Scope = createContext<Inspection | null>(null);
export const useInspection = () => useContext(Scope);

export function TradeInspection({ coin, dev, children }: Readonly<{ coin: string | null; dev: string | null; children: ReactNode }>) {
  const [filters, setFilters] = useState(CLEAR);
  const [walletName, setWalletName] = useState("");
  const [request, jumpToTrades] = useState(0);
  const [manual, pause] = useState(false);
  const [frozen, reportPause] = useState(false);
  const [shown, count] = useState(0);
  const [sideOpen, openSide] = useState(false);
  const [editing, edit] = useState(false);
  const archive = !!coin && !!filters.address;
  const { wallets, profile } = useOwnTrader();
  const following = useFollowedTraders();
  const audience = useMemo(() => ({
    mine: profile ? new Set([...wallets, profile.callsign]) : wallets, following, dev,
  }), [wallets, profile, following, dev]);
  const apply = useCallback((next: Filters, jump = false, name = "") => {
    setFilters(next);
    if (!next.address || next.address !== filters.address) {
      setWalletName(next.address ? name : "");
    }
    if (jump) jumpToTrades(previous => previous + 1);
  }, [filters.address]);
  const value = useMemo(() => ({ filters, walletName, audience, coin, apply, request, archive, editing, edit, sideOpen, openSide, manual, pause, frozen, reportPause, shown, count }),
    [filters, walletName, audience, coin, apply, request, archive, editing, sideOpen, manual, frozen, shown]);
  const inspect = useMemo(() => ({
    address: filters.address,
    select: (address: string, name: string) => apply(address === filters.address
      ? normalized({ ...filters, address: "" }) : { ...CLEAR, address }, true, name),
  }), [apply, filters]);
  return <InspectWallet value={inspect}><Scope value={value}>{children}</Scope></InspectWallet>;
}

export function useFillFilter<Row>(describe: (row: Row) => Fill, archive = false, following?: ReadonlySet<string>) {
  const view = useInspection();
  const supply = useContext(ChartMarketCapSupply);
  if (!view || view.filters === CLEAR || view.archive !== archive) return null;
  const units = supply && exactAtoms(supply.atoms, supply.decimals);
  const audience = following ? { ...view.audience, following } : view.audience;
  return { view, matches: (row: Row) => matchesFill(describe(row), view.filters, audience, units) };
}


const ranges = [["Usd", "USD"], ["Tokens", "Tokens"], ["Cap", "Market cap ($)"]] as const;
function localTime(ms?: number) {
  if (ms === undefined) return "";
  return new Date(ms - new Date(ms).getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

function normalized(filters: Filters) {
  return Object.keys(filters).every(k => filters[k as keyof Filters] === CLEAR[k as keyof Filters]) ? CLEAR : filters;
}

const sides = { both: "Both", buy: "Buys", sell: "Sells" } as const;
const sideKeys = Object.keys(sides) as Filters["side"][];

export function SideFilter() {
  const view = useInspection();
  if (!view) return <>Side</>;
  const { filters } = view;
  return <KitMenu open={view.sideOpen} onOpenChange={view.openSide}>
    <KitMenuTrigger className={styles.side} data-active={filters.side !== "both" || undefined} aria-label="Filter by side">
      {filters.side === "both" ? "Side" : sides[filters.side]}<FunnelIcon size={14} active={filters.side !== "both"} />
    </KitMenuTrigger>
    <KitMenuPopup aria-label="Trade side" placement="below-start">
      {sideKeys.map(side => <KitMenuItem key={side} end={filters.side === side ? <CheckIcon size={14} /> : undefined}
        onClick={() => view.apply(normalized({ ...filters, side }))}>{sides[side]}</KitMenuItem>)}
    </KitMenuPopup>
  </KitMenu>;
}

export function TraderFilter({ background }: Readonly<{ background: boolean }>) {
  const view = useInspection();
  if (!view || background) return <>Trader</>;
  const active = !!view.filters.address;
  return <KitButton variant="text" size="xs" className={styles.trader} data-active={active || undefined}
    aria-label="Filter by wallet" aria-haspopup="dialog" onClick={() => view.edit(true)}>
    Trader<FunnelIcon size={14} active={active} />
  </KitButton>;
}

function TradeForm({ view }: Readonly<{ view: Inspection }>) {
  const { filters } = view;
  const supply = useContext(ChartMarketCapSupply);
  const [side, choose] = useState(filters.side);
  const id = useId();
  const [error, setError] = useState("");
  const [draft, setDraft] = useState<Record<string, string>>({});
  const input = (name: string, initial = "", decimal = false) => ({
    name, value: draft[name] ?? initial,
    onChange(event: React.ChangeEvent<HTMLInputElement>) {
      const value = decimal ? decimalText(event) : event.currentTarget.value;
      setDraft(previous => ({ ...previous, [name]: value }));
    },
  });
  return <form className={styles.tradeForm} action={data => {
    const field = (name: string) => String(data.get(name) ?? "").trim();
    const result = parseFilters(field, side, filters.cohort);
    if (typeof result === "string") return setError(result);
    view.apply(result);
    view.edit(false);
  }}>
    <div className={styles.sides}>Side
      <Seg<Filters["side"]> aria-label="Side" touch className={toolbar.choice} value={side} onValueChange={choose}
        items={sideKeys.map(value => ({ value, label: sides[value] }))} />
    </div>
    <label htmlFor={id + "wallet"}>Wallet<TextField id={id + "wallet"} {...input("address", filters.address)} placeholder="0x…" autoComplete="off" /></label>
    {ranges.filter(([key]) => key !== "Cap" || supply || filters.minCap || filters.maxCap).map(([key, name]) => <fieldset key={key}><legend>{name}</legend>
      {(["min", "max"] as const).map(bound => <TextField key={bound} inputMode="decimal" maxLength={40}
        pattern="(0|[1-9][0-9]*)([.][0-9]+)?" aria-label={name + " " + bound} placeholder={bound === "min" ? "Min" : "Max"}
        {...input(bound + key, filters[`${bound}${key}`], true)} />)}
    </fieldset>)}
    <label htmlFor={id + "since"}>From · local time<TextField type="datetime-local" id={id + "since"} {...input("since", localTime(filters.since))} /></label>
    <label htmlFor={id + "until"}>Through · local time<TextField type="datetime-local" id={id + "until"} {...input("until", localTime(filters.until))} /></label>
    {error && <span role="alert">{error}</span>}
    <KitButton type="submit" variant="primary">Apply filters</KitButton>
  </form>;
}

export function TradeTools({ active }: Readonly<{ active: boolean }>) {
  const view = useInspection();
  const ref = useRef<HTMLDivElement>(null);
  const phone = usePhoneLayout();
  const request = view?.request ?? 0;
  const last = useRef(0);
  useLayoutEffect(() => {
    if (!active || !request || request === last.current) return;
    last.current = request;
    ref.current?.focus({ preventScroll: true });
    ref.current?.scrollIntoView?.({ block: "nearest" });
  }, [active, request]);
  if (!view) return null;
  const { filters } = view;
  const narrow = filters !== CLEAR;
  const toggle = (patch: Partial<Filters>) => {
    const changed = { ...filters, ...patch };
    view.apply(normalized(changed));
  };
  return <>
    <div ref={ref} tabIndex={-1} className={styles.tradeTools} hidden={!active}>
    <TraderShortcuts view={view} toggle={toggle} />
    <KitSheet open={view.editing} onOpenChange={view.edit}>
      <KitSheetTrigger render={<KitButton className={toolbar.outline} size="xs" variant="text" data-active={narrow || undefined} icon={<FunnelIcon size={16} active={narrow} />} />}>Filters</KitSheetTrigger>
      <KitSheetPopup layout={phone ? undefined : "dialog"}><KitSheetHeader title="Filter trades" />
        <TradeForm view={view} />
      </KitSheetPopup>
    </KitSheet>
    </div>
    {active && narrow && <ActiveFilters view={view} toggle={toggle} />}
  </>;
}

type FilterControl = Readonly<{ view: Inspection; toggle: (patch: Partial<Filters>) => void }>;

function TraderShortcuts({ view, toggle }: FilterControl) {
  const { filters, audience, archive } = view;
  return <>
    {(["mine", "following", "dev"] as const).map(cohort => (cohort === "dev" ? audience.dev : audience[cohort].size > 0) &&
      <KitButton key={cohort} variant="text" size="xs" aria-pressed={filters.cohort === cohort} title={cohort === "mine" ? "All linked wallets" : cohort === "dev" ? "Developer wallet" : "Wallets you follow"}
        onClick={() => toggle({ address: "", cohort: filters.cohort === cohort ? "all" : cohort })}>{cohort === "mine" ? "Mine" : cohort === "dev" ? "Dev" : "Following"}</KitButton>)}
    {!archive && <KitButton className={styles.pause} size="xs" variant="text" data-active={view.frozen || undefined} aria-pressed={view.manual}
      aria-label={view.manual ? "Resume trades" : "Pause trades"} onClick={() => view.pause(!view.manual)}>
      {view.manual ? "Resume" : view.frozen ? "Paused" : "Pause"}
    </KitButton>}
  </>;
}

function ActiveFilters({ view, toggle }: FilterControl) {
  const { filters, archive } = view;
  return <div className={styles.scope}>
      {!archive && <span>Showing {view.shown} {tradeCountLabel(filters.side, view.shown)}{filters.address && " by"}</span>}
      {filters.address && <KitButton variant="text" size="xs" title={filters.address} aria-label={"Clear wallet " + filters.address}
        onClick={() => toggle({ address: "" })}>{view.walletName || shortAddress(filters.address)} ×</KitButton>}
      {archive ? <span>Blast history{view.shown > 0 && ` · ${view.shown} shown`}</span> :
        <span>Loaded trades{filters.address && (view.frozen ? " · Paused snapshot" : " · Small trades included")}</span>}
      <span>{filterSummary(filters)}</span>
      <KitButton size="xs" variant="text" className={styles.reset} onClick={() => view.apply(CLEAR)}>Reset</KitButton>
    </div>;
}

function tradeCountLabel(side: Filters["side"], count: number) {
  const noun = side === "both" ? "trade" : side;
  return count === 1 ? noun : noun + "s";
}

function parseFilters(field: (name: string) => string, side: Filters["side"], cohort: Filters["cohort"]): Filters | string {
  const address = field("address").toLowerCase();
  if (address && !isWholeSuiAddressInput(address)) return "Enter a full Sui wallet address.";
  const since = field("since") ? Date.parse(field("since")) : undefined;
  const until = field("until") ? Date.parse(field("until")) + 59999 : undefined;
  if (since !== undefined && until !== undefined && since > until) return "Choose an end after the start.";
  const bounds = rangeFilters(field);
  if (typeof bounds === "string") return bounds;
  return normalized({ ...CLEAR, side, cohort: address ? "all" : cohort, address, since, until, ...bounds });
}

function rangeFilters(field: (name: string) => string) {
  const bounds: Record<string, string> = {};
  for (const [key, name] of ranges) {
    const min = field("min" + key), max = field("max" + key);
    const low = exactDecimal(min), high = exactDecimal(max);
    if ((min && !low) || (max && !high)) return "Enter a valid " + name + " amount.";
    if (low && high && compareExact(low, high) > 0) return name + " minimum exceeds the maximum.";
    if (min) bounds["min" + key] = min;
    if (max) bounds["max" + key] = max;
  }
  return bounds;
}

function filterSummary(filters: Filters) {
  const description: string[] = [];
  for (const [key, name] of ranges) {
    const min = filters[`min${key}`], max = filters[`max${key}`];
    if (min || max) description.push(name + " " + (min && max ? min + "–" + max : min ? "≥ " + min : "≤ " + max));
  }
  if (filters.since !== undefined) description.push("From " + localTime(filters.since).replace("T", " "));
  if (filters.until !== undefined) description.push("Through " + localTime(filters.until).replace("T", " "));
  return description.join(" · ");
}
