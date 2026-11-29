"use client";

import { Button, ButtonLink, DisclosureButton, IconButton, type ControlSize } from "#web/components/blast-ui/Button.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { LAUNCH_PATH } from "#web/components/blast-ui/nav.ts";
import { FilterMenu } from "#web/components/blast-ui/FilterMenu.tsx";
import { SelectField } from "#web/components/blast-ui/TextField.tsx";
import type { ReactNode } from "react";
import { Popover, PopoverSurface } from "#web/components/blast-ui/Popover.tsx";
import { BlastMenu, BlastMenuTrigger, BlastMenuRadioGroup, BlastMenuRadioItem, BlastMenuRadioItemIndicator } from "#web/components/blast-ui/BlastMenu.tsx";
import { Checkbox } from "#web/components/blast-ui/Checkbox.tsx";
import { SearchIcon } from "#web/components/blast-ui/Icons.tsx";
import { Segmented } from "#web/components/blast-ui/Segmented.tsx";
import { useShellActions } from "#web/components/blast-ui/shell-actions.tsx";
import { usePhoneLayout } from "#web/components/blast-ui/use-shell-prefs.ts";

import { HOME_LAUNCHED_AGES, HOME_NEW_AGES, HOME_NEW_DEFAULT_AGE, HOME_ROWS_CHOICES, HOME_SOURCES, HOME_WINDOWS, isHomeNewAge, type HomeNewAge, type HomeSource } from "@blast/core/web/contracts/home.ts";

import styles from "./CoinHome.module.css";
import { HOME_SECTIONS_MENU_ID, type SectionChange } from "./HomeSections";
import { HOME_SECTIONS_DEFAULT, moveHomeSection, HOME_SECTION_TITLES, isHomeSectionShown, setHomeSectionShown, shownHomeSections, type HomeSectionPrefs } from "./home-sections";
import { AGE_LABELS, HOME_DEFAULT_FEED, HOME_TAB_KEYS, HOME_TABS, NEW_AGE_LABELS, activeFilterCount, MIN_PARTICIPANT_CHOICES, SORT_LABELS, SOURCE_LABELS, WINDOW_LABELS, controlsApply, stageDefaultAge, stageDefaultSort, tabOf, withTab, type HeaderSort, type HomeTab, type HomeViewState } from "./home-state";

const SOURCE_OPTIONS = HOME_SOURCES.map((key) => [key, SOURCE_LABELS[key]] as const);

/** The three sources as tabs (the brief's §5): the shared segmented tablist at the chip size (Main board: 36px beside the chips), arrow keys and Home/End move between them. */
export function SourceTabs({ source, onSource, ids }: Readonly<{ source: HomeSource; onSource: (source: HomeSource) => void; ids: (source: HomeSource) => string }>) {
  return <Segmented className={styles.sources} label="Coin sources" onChange={onSource} options={SOURCE_OPTIONS} panelId={ids} size="chip" tabId={(key) => `${ids(key)}-tab`} tabs value={source} />;
}

const TAB_OPTIONS = HOME_TAB_KEYS.map((key) => [key, HOME_TABS[key].label] as const);

/**
 * Discover's five tabs (plan decision 1), each a stage and an order, on one row that scrolls sideways when narrow.
 * A header sort the tabs do not name leaves no tab selected; every tab controls the one list.
 */
export function CoinTabs({ state, onChange, onIntent, panelId }: ViewProps & Readonly<{ panelId: string; onIntent?: (tab: HomeTab) => void }>) {
  return <Segmented<HomeTab | "">
    className={styles.coinTabs}
    label="Coins"
    onChange={(key) => { if (key) onChange(withTab(state, key)); }}
    onIntent={onIntent && ((key) => { if (key) onIntent(key); })}
    options={TAB_OPTIONS}
    panelId={() => panelId}
    size="touch"
    stretch
    tabId={(key) => `${panelId}-${key}`}
    tabs
    value={tabOf(state) ?? ""}
  />;
}

export function HomeSearch() {
  const run = useShellActions();
  return (
    <Button aria-haspopup="dialog" aria-keyshortcuts="/" className={styles.coinSearch} onClick={() => run("openSearch")} size="chip">
      <SearchIcon aria-hidden="true" />
      Search
      <span aria-hidden="true" className={styles.searchKey}>/</span>
    </Button>
  );
}

/** Shared anchored menu with keyboard navigation and viewport collision handling. */
export function Pick<Key extends string>({ label, value, options, labels, onPick, title, id, disabled, renderLabel, size = "sm" }: Readonly<{
  label: string;
  value: Key;
  options: readonly Key[];
  labels: Readonly<Record<Key, string>>;
  onPick: (key: Key) => void;
  title?: string;
  id?: string;
  disabled?: boolean;
  renderLabel?: (key: Key) => ReactNode;
  /** The trigger's shared size: `sm` (32) beside a table, `chip` (36, the Main board's toolbar) on a section's title line. */
  size?: ControlSize;
}>) {
  return <BlastMenu anchored className={styles.selectMenu} placement={() => ({ side: "bottom", align: "start", sideOffset: 6, avoid: "flip", originX: "18px" })} label={label} trigger={<BlastMenuTrigger render={<DisclosureButton size={size}>{renderLabel ? renderLabel(value) : labels[value]}</DisclosureButton>} id={id} disabled={disabled} title={title} aria-label={`${label}: ${labels[value]}`} />}>
    <BlastMenuRadioGroup value={value} onValueChange={(next) => onPick(next as Key)}>
      {options.map((key) => <BlastMenuRadioItem closeOnClick className={styles.selectOption} value={key} key={key}>{renderLabel ? renderLabel(key) : labels[key]}<BlastMenuRadioItemIndicator> ✓</BlastMenuRadioItemIndicator></BlastMenuRadioItem>)}
    </BlastMenuRadioGroup>
  </BlastMenu>;
}

type ViewProps = Readonly<{ state: HomeViewState; onChange: (next: HomeViewState) => void }>;

/** The window (1h, 24h), which applies to every section. */
export function WindowPick({ state, onChange, size }: Readonly<{ state: HomeViewState; onChange: (next: HomeViewState) => void; size?: ControlSize }>) {
  return <Pick label="Activity window" labels={WINDOW_LABELS} onPick={(window) => onChange({ ...state, window })} options={HOME_WINDOWS} size={size} value={state.window} />;
}

/** Customize Home's glyph (the Main board's sliders), the chip's 18px, in the current colour. */
function SlidersIcon() {
  return (
    <svg aria-hidden="true" fill="none" height="18" stroke="currentColor" strokeLinecap="round" strokeWidth="1.8" viewBox="0 0 24 24" width="18">
      <path d="M4 7h10M18 7h2M4 17h4M12 17h8" />
      <circle cx="16" cy="7" r="2" />
      <circle cx="10" cy="17" r="2" />
    </svg>
  );
}

/** The three supported page sizes, kept beside their table. */
export function RowsPick({ rows, onRows, what = "coins" }: Readonly<{ rows: number; onRows: (rows: number) => void; what?: string }>) {
  return <span className={styles.rows}><Pick label={`${what[0]!.toUpperCase()}${what.slice(1)} rows per page`} labels={{ "5": "5 per page", "10": "10 per page", "20": "20 per page" }} options={HOME_ROWS_CHOICES.map(String)} value={String(rows)} onPick={(key) => onRows(Number(key))} /></span>;
}

/** Customize Home: a gear in the page header; its popover's title counts the hidden sections above their visibility and order. */
export function HomeSettingsMenu({ sections, onSections, showLabel }: Readonly<{ sections: HomeSectionPrefs; onSections: (next: HomeSectionPrefs, change: SectionChange | null) => void; showLabel: boolean }>) {
  const available = sections.order;
  const visible = shownHomeSections(sections);
  const hiddenCount = available.length - visible.length;
  return <Popover.Root>
    <Popover.Trigger
      id={HOME_SECTIONS_MENU_ID}
      render={showLabel
        ? <Button size="lg" variant="ghost">Customize Home</Button>
        : <IconButton aria-label="Customize Home" size="chip" title="Customize Home" variant="secondary"><SlidersIcon /></IconButton>}
    />
    <PopoverSurface
      positioner={{ sideOffset: 8, align: "end", collisionPadding: 12, className: styles.settingsLayer }}
      popup={{ className: styles.sectionsMenu }}
    >
          <Popover.Title className={styles.menuLabel}>Sections{hiddenCount > 0 ? ` · ${hiddenCount} hidden` : ""}</Popover.Title>
          {available.map((key) => {
            const shown = isHomeSectionShown(sections, key);
            const position = visible.indexOf(key);
            return <div className={styles.sectionRow} key={key}>
              <label><Checkbox checked={shown} onChange={(event) => onSections(setHomeSectionShown(sections, key, event.target.checked), { key, action: event.target.checked ? "show" : "hide", position })} />{HOME_SECTION_TITLES[key]}</label>
              <IconButton aria-label={`Move ${HOME_SECTION_TITLES[key]} up`} disabled={!shown || position === 0} onClick={() => onSections(moveHomeSection(sections, key, -1), { key, action: "move", position: position - 1 })} size="sm">↑</IconButton>
              <IconButton aria-label={`Move ${HOME_SECTION_TITLES[key]} down`} disabled={!shown || position === visible.length - 1} onClick={() => onSections(moveHomeSection(sections, key, 1), { key, action: "move", position: position + 1 })} size="sm">↓</IconButton>
            </div>;
          })}
          <Button onClick={() => onSections(HOME_SECTIONS_DEFAULT, null)} size="sm">Restore defaults</Button>
        </PopoverSurface>
  </Popover.Root>;
}

/** The column orders a phone picks here, since its list has no column header. */
const HEADER_SORTS = ["market_cap", "trending", "held"] as const satisfies readonly HeaderSort[];

const NEW_AGE_OPTIONS = HOME_NEW_AGES.map((key) => [key, NEW_AGE_LABELS[key]] as const);

/** New's one control: how long ago the coins launched. */
export function NewAgePick({ age, onAge }: Readonly<{ age: HomeNewAge; onAge: (age: HomeNewAge) => void }>) {
  return <Segmented label="Launched" onChange={onAge} options={NEW_AGE_OPTIONS} size="chip" value={age} />;
}

/**
 * New with nothing launched in its span: launch one, or look back the whole week.
 * Not marked `listEmpty`: while lists are late that marker hides the section, and
 * this empty must keep its age chips and 7d action. The list's `data-list-none`
 * still hides the row tools.
 */
export function NewLaunchEmpty({ age, onAge, compact }: Readonly<{ age: HomeViewState["age"]; onAge?: (age: HomeNewAge) => void; compact?: boolean }>) {
  return <EmptyState
    action={<>
      <ButtonLink href={LAUNCH_PATH} size="sm" variant="primary">Launch</ButtonLink>
      {age !== "7d" && onAge ? <Button onClick={() => onAge("7d")} size="sm">7d</Button> : null}
    </>}
    compact={compact}
    role="status"
    title="Be first"
  />;
}

export function CoinsListControls({ state, onChange }: ViewProps) {
  const discover = controlsApply(state.source);
  const newest = discover && state.stage === "new";
  const phone = usePhoneLayout();
  // The tab's own order first: a narrowed stage opens on its default, a whole-list tab on the order it names.
  const tabSort = state.stage === "all" && tabOf(state) ? state.sort : stageDefaultSort(state.stage);
  // The active order stays listed, so a shared link with another order still shows it.
  const sorts = [...new Set([tabSort, ...HEADER_SORTS, state.sort])];
  const changed = discover
    ? state.window !== HOME_DEFAULT_FEED.window || activeFilterCount(state) > 0
    : state.window !== HOME_DEFAULT_FEED.window;
  const label = ["Filters", WINDOW_LABELS[state.window], changed ? "active" : null].filter(Boolean).join(", ");
  return <>{newest ? <NewAgePick age={isHomeNewAge(state.age) ? state.age : HOME_NEW_DEFAULT_AGE} onAge={(age) => onChange({ ...state, age })} /> : null}<FilterMenu active={changed} label={label}>
    {discover && phone ? <label>Sort<SelectField aria-label="Sort" value={state.sort} onChange={event => onChange({ ...state, sort: event.target.value as HomeViewState["sort"] })}>
      {sorts.map(key => <option key={key} value={key}>{SORT_LABELS[key]}</option>)}
    </SelectField></label> : null}
    <label>Activity window<SelectField aria-label="Activity window" value={state.window} onChange={event => onChange({ ...state, window: event.target.value as HomeViewState["window"] })}>
      {HOME_WINDOWS.map(key => <option key={key} value={key}>{WINDOW_LABELS[key]}</option>)}
    </SelectField></label>
    {discover ? <>
      <label>Participants<SelectField aria-label="Participants" value={state.minParticipants} onChange={event => onChange({ ...state, minParticipants: Number(event.target.value) })}>
        {MIN_PARTICIPANT_CHOICES.map(value => <option key={value} value={value}>{value ? `${value} or more` : "Any"}</option>)}
      </SelectField></label>
      {newest ? null : <label>Launched<SelectField aria-label="Launched" value={state.age} onChange={event => onChange({ ...state, age: event.target.value as HomeViewState["age"] })}>
        {[...new Set([...HOME_LAUNCHED_AGES, state.age])].map(key => <option key={key} value={key}>{AGE_LABELS[key]}</option>)}
      </SelectField></label>}
      <label><Checkbox checked={state.tradable} onChange={event => onChange({ ...state, tradable: event.target.checked })} />Trades in the app only</label>
      <label><Checkbox checked={state.knownDeployer} onChange={event => onChange({ ...state, knownDeployer: event.target.checked })} />Known deployer only</label>
    </> : null}
    {changed ? <Button onClick={() => onChange(discover ? { ...HOME_DEFAULT_FEED, source: state.source, stage: state.stage, sort: state.sort, age: newest ? state.age : stageDefaultAge(state.stage) } : { ...state, window: HOME_DEFAULT_FEED.window })} size="sm">Reset filters</Button> : null}
  </FilterMenu></>;
}
