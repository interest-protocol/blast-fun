"use client";

import { useContext, useId, useLayoutEffect, useRef, useState, type ChangeEvent } from "react";
import { FilterChoices, FilterRow, FilterRule, FindPerson, PickMenu, RemoveFilter } from "#web/components/blast-ui/blocks/coin/FilterRow.tsx";
import { FilterSheet, SheetChoices, SheetFind } from "#web/components/blast-ui/blocks/coin/FilterSheet.tsx";
import { Disclosure } from "#web/components/blast-ui/Disclosure.tsx";
import { Chip } from "#web/components/blast-ui/kit/Chip.tsx";
import { TextField } from "#web/components/blast-ui/kit/FormFields.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { usePhoneLayout } from "#web/components/blast-ui/use-shell-prefs.ts";
import { decimalText } from "#web/lib/decimal-input.ts";
import { ChartCandles } from "../chart/chart-focus.ts";
import { useFollowingList } from "./following-lists.ts";
import { CLEAR, type Cohort, type Filters } from "./inspection.ts";
import { activeFilters, COHORTS, localTime, parseExact, periodFilter, PERIODS, RANGES, SIDES, type Period } from "./trade-filter-words.ts";
import { DEFAULT_TRADE_SIZE, TRADE_SIZES, tradeSizeLabel, type TradeSize } from "./trade-size.ts";
import { useInspection, type TradeView } from "./trade-view.ts";
import styles from "./TradeFilters.module.css";

type Who = Exclude<Cohort, "all">;

/** Whose trades this coin can be filtered to. A choice with nobody behind it is not offered. */
function cohortsOf({ audience, labels, filters }: TradeView, following: boolean): Who[] {
  const known: Readonly<Record<Who, boolean>> = {
    mine: audience.mine.size > 0, following, dev: audience.dev !== null,
    smart: audience.smart.size > 0, whale: labels.has("whale"), sniper: labels.has("sniper"),
  };
  return (Object.keys(COHORTS) as Who[]).filter(who => known[who] || filters.cohort === who);
}

const sideOptions = Object.entries(SIDES).map(([value, label]) => ({ value: value as Filters["side"], label }));
const sizeOptions = TRADE_SIZES.map(size => ({ value: String(size), label: tradeSizeLabel(size) }));
const periodOptions = Object.entries(PERIODS).map(([value, label]) => ({ value: value as Period, label }));

/**
 * The one row of filters over the trades: buys or sells, whose, how large, and one trader by name. Everything else is
 * behind the funnel. Whatever is on shows in the row and comes off with one press.
 */
export function TradeFilters({ active, narrow = false }: Readonly<{ active: boolean; /** Beside the chart: a phone's row. */ narrow?: boolean }>) {
  const view = useInspection(), candles = useContext(ChartCandles), following = useFollowingList("trades", view?.launch);
  const phone = usePhoneLayout() || narrow;
  const row = useRef<HTMLDivElement>(null);
  const request = view?.request ?? 0;
  const last = useRef(0);
  useLayoutEffect(() => {
    if (!active || !request || request === last.current) return;
    last.current = request;
    row.current?.focus({ preventScroll: true });
    row.current?.scrollIntoView?.({ block: "nearest" });
  }, [active, request]);
  if (!view) return null;
  const { filters, apply } = view;
  const cohorts = cohortsOf(view, following);
  const inRow = phone ? cohorts.filter(who => who === "mine" || who === "following" || who === filters.cohort) : cohorts;
  const change = (patch: Partial<Filters>) => apply({ ...filters, ...patch });
  return <FilterRow ref={row} label="Filter trades" narrow={phone} hidden={!active} tools={<>
      {!phone && <><PickMenu label="Smallest trade" options={sizeOptions} value={String(view.size)} on={view.size !== DEFAULT_TRADE_SIZE} onPick={size => view.setSize(Number(size) as TradeSize)} /><FindPerson label="Find a trader" find={filters.find} onFind={find => change({ find })} /></>}
      <MoreFilters view={view} cohorts={cohorts} phone={phone} change={change} />
    </>}>
      <FilterChoices label="Buys or sells" options={sideOptions} value={filters.side} onPick={side => change({ side })} />
      {inRow.length > 0 && <FilterRule />}
      {inRow.map(who => <Chip key={who} pressed={filters.cohort === who} title={COHORTS[who].explain}
        onClick={() => change({ cohort: filters.cohort === who ? "all" : who })}>{COHORTS[who].label}</Chip>)}
      {candles?.asked && <RemoveFilter onRemove={candles.cancel}>Tap a candle on the chart</RemoveFilter>}
      {activeFilters(filters).map(({ key, words, clear }) => <RemoveFilter key={key} onRemove={() => change(clear)}>{words}</RemoveFilter>)}
      {phone && filters.find && <RemoveFilter onRemove={() => change({ find: "" })}>{filters.find}</RemoveFilter>}
      {phone && view.size !== DEFAULT_TRADE_SIZE && <RemoveFilter onRemove={() => view.setSize(DEFAULT_TRADE_SIZE)}>{tradeSizeLabel(view.size)}</RemoveFilter>}
  </FilterRow>;
}

type SheetProps = Readonly<{ view: TradeView; cohorts: readonly Who[]; phone: boolean; change: (patch: Partial<Filters>) => void }>;

function MoreFilters({ view, cohorts, phone, change }: SheetProps) {
  const { filters, size } = view;
  const candles = useContext(ChartCandles);
  const anyTime = filters.since === undefined && filters.until === undefined ? "any" : undefined;
  return <FilterSheet title="Filter trades" done="Show trades" on={filters !== CLEAR || size !== DEFAULT_TRADE_SIZE} onClear={view.reset}>{close => <>
    {phone && <SheetFind label="Trader" name="Find a trader" find={filters.find} onFind={find => change({ find })} />}
    {cohorts.length > 0 && <SheetChoices<Cohort> label="Who" value={filters.cohort} onPick={cohort => change({ cohort })}
      options={[{ value: "all", label: "Everyone" }, ...cohorts.map(who => ({ value: who, label: COHORTS[who].label }))]} />}
    <SheetChoices label="Side" options={sideOptions} value={filters.side} onPick={side => change({ side })} />
    <SheetChoices label="Trade size" options={sizeOptions} value={String(size)} onPick={value => view.setSize(Number(value) as TradeSize)} />
    <SheetChoices<Period | "candle"> label="When" options={candles?.offered ? [...periodOptions, { value: "candle", label: "One candle on the chart" }] : periodOptions} value={filters.period ?? anyTime}
      onPick={period => { if (period !== "candle") return change(periodFilter(period)); close(); candles?.ask(); }} />
    <Disclosure title="Exact amounts and times"><ExactForm view={view} done={close} /></Disclosure>
  </>}</FilterSheet>;
}

/** Typed limits, for what the choices above do not say. */
function ExactForm({ view, done }: Readonly<{ view: TradeView; done: () => void }>) {
  const { filters, supply } = view;
  const id = useId();
  const [error, setError] = useState("");
  const [draft, setDraft] = useState<Readonly<Record<string, string>>>({});
  const input = (name: string, initial = "", decimal = false) => ({
    name, value: draft[name] ?? initial,
    onChange(event: ChangeEvent<HTMLInputElement>) {
      const value = decimal ? decimalText(event) : event.currentTarget.value;
      setDraft(previous => ({ ...previous, [name]: value }));
    },
  });
  return <form className={styles.exact} action={data => {
    const result = parseExact(name => String(data.get(name) ?? "").trim(), filters);
    if (typeof result === "string") return setError(result);
    view.apply(result);
    done();
  }}>
    {RANGES.filter(([key]) => key !== "Cap" || supply || filters.minCap || filters.maxCap).map(([key, name]) => <fieldset key={key}><legend>{name}</legend>
      {(["min", "max"] as const).map(bound => <TextField key={bound} inputMode="decimal" maxLength={40} aria-label={name + ", " + (bound === "min" ? "smallest" : "largest")}
        placeholder={bound === "min" ? "Smallest" : "Largest"} {...input(bound + key, filters[`${bound}${key}`], true)} />)}
    </fieldset>)}
    <label htmlFor={id + "since"}>From, your time<TextField type="datetime-local" id={id + "since"} {...input("since", filters.period ? "" : localTime(filters.since))} /></label>
    <label htmlFor={id + "until"}>Until, your time<TextField type="datetime-local" id={id + "until"} {...input("until", filters.period ? "" : localTime(filters.until))} /></label>
    {error && <span role="alert">{error}</span>}
    <KitButton type="submit">Apply amounts and times</KitButton>
  </form>;
}
