"use client";

import { use, useId, useMemo, useState } from "react";
import { coinPagePath } from "@blast/core/modules/launchpad-coin/page-key.ts";
import type { CoinLinks } from "@blast/core/modules/launchpad-contract/links.ts";
import { countWords } from "@blast/core/web/format.ts";
import { Combobox } from "#web/components/blast-ui/ComboboxParts.ts";
import { DotsIcon, SearchIcon, SlidersIcon } from "#web/components/blast-ui/Icons.tsx";
import { FieldBox, FieldGroup, FieldInput } from "#web/components/blast-ui/kit/Field.tsx";
import { SelectField } from "#web/components/blast-ui/kit/FormFields.tsx";
import { IconButton } from "#web/components/blast-ui/kit/IconButton.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { KitMenu, KitMenuItem, KitMenuPopup, KitMenuTrigger, KitPopover, KitPopoverPanel, KitPopoverTrigger } from "#web/components/blast-ui/kit/KitPopover.tsx";
import { KitSheet, KitSheetClose, KitSheetHeader, KitSheetPopup, KitSheetTrigger } from "#web/components/blast-ui/kit/KitSheet.tsx";
import { showToast } from "#web/components/blast-ui/show-toast.tsx";
import { Seg } from "#web/components/blast-ui/kit/Seg.tsx";
import { Switch } from "#web/components/blast-ui/kit/Switch.tsx";
import toolbar from "#web/components/blast-ui/kit/Toolbar.module.css";
import { usePhoneLayout } from "#web/components/blast-ui/use-shell-prefs.ts";
import { ClientOnly } from "#web/components/ui-libraries/use-hydrated.tsx";
import { coinLink } from "#web/lib/coin-link.ts";
import { decimalText, pasteDecimal } from "#web/lib/decimal-input.ts";
import { downloadBlob } from "#web/lib/download-blob.ts";
import { CoinLink } from "./coin-link-context.ts";
import { holderAddress } from "./holder-address.ts";
import { heldText, type LinkedUnits } from "./linked-holders.ts";
import {
  coinInfo, filterCount, findWallets, linksCsv, mapLink, movedCoins, NO_FILTER, walletsCsv, type Found, type MapFilter, type MapTarget,
} from "./map-view.ts";
import { MapShare } from "./MapShareCard.tsx";
import { SERVICE_LABELS } from "./service-wallets.ts";
import type { Flow } from "./wallet-layers.ts";
import styles from "./MapTools.module.css";

type ToolsProps = Readonly<{
  links: CoinLinks; units: LinkedUnits; names: ReadonlyMap<string, string>; dev: string | null;
  /** The payments listed now: the coin filter offers what they moved. */
  rows: readonly Flow[];
  filter: MapFilter; onFilter: (next: MapFilter) => void;
  /** One wallet is open, so a payment is in or out. */
  wallet?: boolean;
  /** What a shared link opens. */
  target: MapTarget;
  /** A past day shows. A link opens the map as it is now, so none is offered. */
  past?: boolean;
  onFind: (address: string) => void;
}>;

/** Find a wallet, filter the payments, share, copy or export: one row above the map and above an open trail. */
export function MapTools(props: ToolsProps) {
  return <div className={styles.tools}>
    {/* The combobox renders an input the page's CSP refuses in server HTML. */}
    <ClientOnly fallback={<div className={styles.search} aria-hidden="true" />}><WalletSearch {...props} /></ClientOnly>
    <MapFilters {...props} />
    {props.past ? null : <ShareMap {...props} />}
    <MapMenu {...props} />
  </div>;
}

const FOUND_SHOWN = 20;

function WalletSearch({ links, units, names, dev, onFind }: Pick<ToolsProps, "links" | "units" | "names" | "dev" | "onFind">) {
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(false);
  const found = useMemo(() => findWallets(links, names, dev, query).slice(0, FOUND_SHOWN), [links, names, dev, query]);
  const open = active && query.trim() !== "";
  return <div className={styles.search} onFocus={() => setActive(true)}
    onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setActive(false); }}>
    <Combobox.Root inline open={open} autoHighlight filter={null} items={found} filteredItems={found} value={null}
      itemToStringLabel={(row: Found) => names.get(row.address) ?? row.address}
      isItemEqualToValue={(row: Found, value: Found) => row.address === value.address}
      inputValue={query} onInputValueChange={(value, { reason }) => {
        if (reason === "item-press") return;
        setQuery(value);
        // A pick closes the list and keeps the focus, so the next search starts from typing.
        setActive(true);
      }}
      onValueChange={(row: Found | null) => {
        if (!row) return;
        setQuery("");
        setActive(false);
        onFind(row.address);
      }}>
      <FieldBox size="md" className={toolbar.control}>
        <SearchIcon />
        <Combobox.Input aria-label="Find a wallet" placeholder="Find a wallet" autoCapitalize="off" autoComplete="off" spellCheck={false}
          enterKeyHint="search" maxLength={128} />
      </FieldBox>
      {open && <div className={styles.results}>
        <Combobox.List aria-label="Wallets found">
          {(row: Found) => <Combobox.Item key={row.address} value={row} className={styles.result}><FoundWallet row={row} links={links} units={units} names={names} dev={dev} /></Combobox.Item>}
        </Combobox.List>
        <Combobox.Empty className={styles.empty}>Not in the top {links.holders.length} or tied to them</Combobox.Empty>
      </div>}
    </Combobox.Root>
  </div>;
}

function FoundWallet({ row: { address, holder, rank, ties }, links, units, names, dev }: Pick<ToolsProps, "links" | "units" | "names" | "dev"> & { row: Found }) {
  const name = holder?.service?.name ?? names.get(address);
  return <>
    <span className={styles.who}>
      {rank && <span className={styles.rank}>#{rank}</span>}
      <span className={styles.name} data-name={name ? "" : undefined} title={address}>{name ?? holderAddress(address)}</span>
      {holder?.service && <span className={styles.tag}>{SERVICE_LABELS[holder.service.kind]}</span>}
      {address === dev && <span className={styles.tag} data-dev="">DEV</span>}
    </span>
    <span className={styles.figure}>{holder ? heldText(holder.balance, links, units) : "Tied to " + countWords(ties, "holder", "holders")}</span>
  </>;
}

const ANY = { value: "any", label: "Any" } as const;
const BOTH = { value: "both", label: "Both ways" } as const;
const WALLET_FLOWS = [ANY, { value: "in", label: "In" }, { value: "out", label: "Out" }, BOTH] as const;
const MAP_FLOWS = [ANY, { value: "out", label: "One way" }, BOTH] as const;
const PROOF_CHOICES = [ANY, { value: "payment", label: "Payments" }, { value: "funding", label: "First funds" }, { value: "gas", label: "Gas" }] as const;

function MapFilters(props: ToolsProps) {
  const phone = usePhoneLayout();
  const { filter, onFilter } = props;
  const on = filterCount(filter);
  const trigger = <IconButton tone="matte" dot={on > 0} aria-label={on ? `Filters, ${on} on` : "Filters"} title="Filters"><SlidersIcon /></IconButton>;
  const reset = <KitButton variant="text" size="sm" disabled={!on} onClick={() => onFilter(NO_FILTER)}>Reset</KitButton>;
  if (phone) return <KitSheet>
    <KitSheetTrigger render={trigger} />
    <KitSheetPopup>
      <KitSheetHeader title="Filters" end={reset} />
      <FilterFields {...props} />
      <KitSheetClose render={<KitButton block size="lg" variant="primary">Done</KitButton>} />
    </KitSheetPopup>
  </KitSheet>;
  return <KitPopover>
    <KitPopoverTrigger render={trigger} />
    <KitPopoverPanel title="Filters" end={reset}><FilterFields {...props} /></KitPopoverPanel>
  </KitPopover>;
}

/** The coins a filter offers. Two coins can share a ticker, so those also show where each comes from. */
function coinChoices({ rows, links, units, filter }: Pick<ToolsProps, "rows" | "links" | "units" | "filter">) {
  const types = movedCoins(rows, links.coin);
  if (filter.coin && !types.includes(filter.coin)) types.push(filter.coin);
  const named = types.map(type => ({ type, symbol: coinInfo(type, units, links).symbol ?? "Token" }));
  return named.map(({ type, symbol }) => ({ type, label: named.some(other => other.type !== type && other.symbol === symbol)
    ? symbol + " · " + holderAddress(type.split("::")[0]!) : symbol }));
}

function FilterFields({ filter, onFilter, wallet, ...props }: ToolsProps) {
  const id = useId();
  const change = (next: Partial<MapFilter>) => onFilter({ ...filter, ...next });
  const { decimals } = filter.coin ? coinInfo(filter.coin, props.units, props.links) : { decimals: null };
  const flow = !wallet && filter.flow === "in" ? "out" : filter.flow;
  return <div className={styles.fields}>
    <div className={styles.pair}>
      <FieldGroup label="Coin" htmlFor={id + "coin"}>
        <SelectField id={id + "coin"} value={filter.coin} onChange={event => change({ coin: event.target.value, min: "" })}>
          <option value="">All coins</option>
          {coinChoices({ filter, ...props }).map(({ type, label }) => <option key={type} value={type}>{label}</option>)}
        </SelectField>
      </FieldGroup>
      <FieldGroup label="At least" htmlFor={id + "min"}>
        <FieldInput id={id + "min"} size="md" num inputMode="decimal" autoComplete="off" maxLength={40} value={filter.min} disabled={decimals === null}
          placeholder={filter.coin ? "Any amount" : "Pick a coin"} onChange={event => change({ min: decimalText(event) })}
          onPaste={event => pasteDecimal(event, min => change({ min }))} />
      </FieldGroup>
    </div>
    <FieldGroup label="Direction" labelId={id + "flow"}>
      <Seg aria-labelledby={id + "flow"} fit value={flow} onValueChange={next => change({ flow: next })} items={wallet ? WALLET_FLOWS : MAP_FLOWS} />
    </FieldGroup>
    <FieldGroup label="Proof" labelId={id + "proof"}>
      <Seg aria-labelledby={id + "proof"} fit value={filter.proof} onValueChange={next => change({ proof: next })} items={PROOF_CHOICES} />
    </FieldGroup>
    {!wallet && <>
      <label className={styles.switch}>Exchanges and services<Switch size="sm" aria-label="Show exchanges and services" checked={filter.services} onCheckedChange={services => change({ services })} /></label>
      <label className={styles.switch}>Lines for other ties<Switch size="sm" aria-label="Show lines for other ties" checked={filter.ties} onCheckedChange={ties => change({ ties })} /></label>
    </>}
  </div>;
}

/** The link to what is open, as filtered. */
function useMapLink({ links, filter, target }: Pick<ToolsProps, "links" | "filter" | "target">) {
  return mapLink(use(CoinLink) ?? coinLink(null, coinPagePath(links.coin)), { target, filter });
}

function ShareMap({ links, units, dev, filter, target }: ToolsProps) {
  const url = useMapLink({ links, filter, target });
  return <MapShare model={{ links, units, dev, target, filter, url }} />;
}

function MapMenu({ links, units, names, dev, filter, target, past }: ToolsProps) {
  const save = (rows: string, what: string) =>
    downloadBlob(new Blob(["\uFEFF" + rows], { type: "text/csv;charset=utf-8" }), [units.symbol.replace(/[^\w-]/g, "") || "coin", what, new Date(links.timestampMs).toISOString().slice(0, 10)].join("-") + ".csv");
  const link = useMapLink({ links, filter, target });
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      showToast("Link to this map copied");
    } catch {
      showToast("Copying isn’t allowed here", { tone: "error" });
    }
  };
  return <KitMenu>
    <KitMenuTrigger render={<IconButton tone="matte" aria-label="Copy or export" title="Copy or export"><DotsIcon /></IconButton>} />
    <KitMenuPopup aria-label="Copy or export">
      {!past && <KitMenuItem onClick={() => void copy()}>Copy link to this map</KitMenuItem>}
      <KitMenuItem onClick={() => save(walletsCsv(links, names, dev, units), "wallets")}>Download wallets</KitMenuItem>
      <KitMenuItem onClick={() => save(linksCsv(links), "links")}>Download links</KitMenuItem>
    </KitMenuPopup>
  </KitMenu>;
}

/** What a filter left out. Shares and groups are always those of the whole answer, and this says so.
 * `unsized`: rows a minimum could not judge, because nobody knows their amount. */
export function FilterNote({ shown, total, unsized, what, onReset }: Readonly<{ shown: number; total: number; unsized: number; what: string; onReset: () => void }>) {
  return <p className={styles.note}>
    <span role="status">Showing {shown} of {total} {what}{unsized > 0 && `, ${unsized} with no known amount`}. Totals stay the same.</span>
    <KitButton variant="text" size="sm" onClick={onReset}>Reset</KitButton>
  </p>;
}
