import clsx from "clsx";
import type { Chart, OverlayCreate } from "klinecharts";
import { useContext, useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { PlusIcon } from "#web/components/blast-ui/Icons.tsx";
import { deltaDir, formatPercentChange } from "#web/components/blast-ui/kit/Delta.tsx";
import { IconButton } from "#web/components/blast-ui/kit/IconButton.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { CloseIcon } from "#web/components/blast-ui/Icons.tsx";
import { useChartAbove } from "#web/components/launchpad/trade/chart-above.ts";
import { ALERT_STEPS, alertAt, alertLevelText, alertValue, crosses, crossingKey, type AlertPlot } from "#web/components/social/price-alerts/price-alert-model.ts";
import { usePortalContainer } from "#web/components/ui-libraries/portal.ts";
import { ALERT_REMOVE, BLAST_ALERT, type AlertLine, type AlertPaint } from "./alert-studies.ts";
import { AlertsOnChart, type ChartAlertChoice } from "./chart-coin.ts";
import type { DrawingPointer } from "./chart-mouse.ts";
import { signal, useSignal, type Signal } from "./signal.ts";
import styles from "./ChartAlerts.module.css";

const GROUP = "blast-price-alerts";
const PANE = "candle_pane";
const DRAFT = "blast-price-alert-draft";
/** The server reads a coin's trades within seconds of them. */
const READ_AFTER_MS = 6_000;

type AlertsProps = Readonly<{
  chart: RefObject<Chart | null>; pointer: DrawingPointer;
  plot: AlertPlot;
  /** The price now on the plot's axis; null while it is not known, and then no alert can be set. */
  now: number | null;
  /** The first candle, where a line across the whole plot is pinned. */
  anchor: number | undefined;
  /** Where a tap put the line: the axis makes room for it. */
  reach: Signal<number | null>;
  theme: string; touch: boolean; paint: () => AlertPaint | null;
}>;
type LayerProps = Omit<AlertsProps, "now" | "anchor"> & Readonly<{ choice: ChartAlertChoice; now: number; anchor: number }>;

/** The line being set. `step`: the percentage that put it there, until it is dragged. */
type Draft = Readonly<{ value: number; step: number | null }>;

/** The viewer's price alerts on the coin's chart: their lines, the button that follows the pointer, and the panel that sets one. */
export function ChartAlerts({ now, anchor, ...props }: AlertsProps) {
  const choice = useContext(AlertsOnChart);
  return choice && now !== null && now > 0 && anchor !== undefined ? <AlertLayer {...props} choice={choice} now={now} anchor={anchor} /> : null;
}

function AlertLayer(props: LayerProps) {
  const { choice, touch } = props;
  const [draft] = useState(() => signal<Draft | null>(null));
  useAlertLines(props, draft);
  useCrossings(props);
  return <>
    {!touch && !choice.open && <AlertHere {...props} />}
    {choice.open && (touch ? <PhoneAlertPanel {...props} draft={draft} /> : <AlertPanel {...props} draft={draft} className={styles.window} />)}
  </>;
}

/** Draws the lines after the chart exists, and moves one where the viewer lets it go. */
function useAlertLines({ chart, pointer, plot, now, anchor, theme, touch, paint, choice }: LayerProps, draft: Signal<Draft | null>) {
  /** The line under a press. The chart's own copy leads until it is let go, and until the server has the new place. */
  const held = useRef<{ id: string; moved: boolean } | null>(null);
  const saving = useRef(new Set<string>());
  const [putBack, setPutBack] = useState(0);
  const lines = choice.alerts.flatMap((alert) => {
    const value = alertValue(alert, plot);
    return value !== null && value > 0 ? [{ id: alert.alert_id, value, level: alertLevelText(alert, alert.coin.quote_symbol) }] : [];
  });
  const said = JSON.stringify(lines);
  const levelAt = (value: number) => {
    const put = alertAt(value, now, plot, choice.coin);
    return put && alertLevelText(put, plot.quote);
  };
  const letGo = async (id: string, value?: number) => {
    const press = held.current;
    held.current = null;
    pointer.release();
    if (id === DRAFT || !press?.moved) return;
    const put = value === undefined ? null : alertAt(value, now, plot, choice.coin);
    if (put) {
      saving.current.add(id);
      await choice.save(id, put);
      saving.current.delete(id);
    }
    setPutBack((times) => times + 1);
  };
  const started = useEffectEvent((id: string) => {
    pointer.hold();
    held.current = { id, moved: false };
  });
  const moving = useEffectEvent((id: string, value?: number) => {
    if (held.current) held.current.moved = true;
    if (value === undefined || !(value > 0)) return;
    if (id === DRAFT) draft.set({ value, step: null });
    chart.current?.overrideOverlay({ id, extendData: { level: levelAt(value) ?? "" } });
  });
  const ended = useEffectEvent((id: string, value?: number) => { void letGo(id, value); });
  const removed = useEffectEvent((id: string) => { void choice.remove(id); });
  const draw = useEffectEvent((id: string, value: number, line: AlertLine) => {
    const current = chart.current;
    if (!current || held.current?.id === id || saving.current.has(id)) return;
    const overlay: OverlayCreate = {
      name: BLAST_ALERT, id, groupId: GROUP, paneId: PANE, extendData: line, points: [{ timestamp: anchor, value }], lock: touch && !line.draft, zLevel: line.draft ? 2 : 1,
      onPressedMoveStart: (event) => started(event.overlay.id),
      onPressedMoving: ({ overlay: line }) => moving(line.id, line.points[0]?.value),
      onPressedMoveEnd: ({ overlay: line }) => ended(line.id, line.points[0]?.value),
      onClick: (event) => { if (event.figure?.key === ALERT_REMOVE) removed(event.overlay.id); },
      onRightClick: (event) => { event.preventDefault?.(); },
    };
    if (current.getOverlays({ id }).length) current.overrideOverlay(overlay);
    else current.createOverlay(overlay);
  });
  const drawAll = useEffectEvent(() => {
    const colors = paint(), current = chart.current;
    if (!colors || !current) return;
    const placed = draft.get();
    const gone = new Set(current.getOverlays({ groupId: GROUP }).map(({ id }) => id));
    for (const { id, value, level } of lines) {
      gone.delete(id);
      draw(id, value, { ...colors, level, draft: false, touch });
    }
    if (placed) {
      gone.delete(DRAFT);
      draw(DRAFT, placed.value, { ...colors, level: levelAt(placed.value) ?? "", draft: true, touch });
    }
    for (const id of gone) current.removeOverlay({ id });
  });
  const { dollar, quote, coins, marketCap } = plot;
  useEffect(() => {
    // react-doctor-disable-next-line react-doctor/no-pass-data-to-parent -- It draws on the chart's canvas. No parent keeps any of it.
    drawAll();
    return draft.subscribe(() => drawAll());
  }, [draft, said, anchor, theme, touch, dollar, quote, coins, marketCap, putBack]);
  useEffect(() => pointer.onBreakOff(() => {
    held.current = null;
    setPutBack((times) => times + 1);
  }), [pointer]);
  // The chart may be gone first, and takes its lines along.
  useEffect(() => {
    const drawn = chart.current;
    const still = () => chart.current === drawn;
    return () => { if (still()) drawn?.removeOverlay({ groupId: GROUP }); };
  }, [chart]);
}

/** When this chart sees a trade meet a line, the list is read again as soon as the server can know. */
function useCrossings({ choice, plot, now }: LayerProps) {
  const before = useRef(now);
  const told = useRef(new Set<string>());
  const timers = useRef(new Set<number>());
  const { marketCap, dollar, quote } = plot;
  const unit = `${marketCap} ${dollar} ${quote}`;
  const unitBefore = useRef(unit);
  const look = useEffectEvent((from: number, to: number) => {
    const met = choice.alerts.filter((alert) => {
      const value = alertValue(alert, plot);
      return value !== null && !told.current.has(crossingKey(alert)) && crosses(alert, value, from, to);
    });
    if (!met.length) return;
    for (const alert of met) told.current.add(crossingKey(alert));
    const timer = window.setTimeout(() => {
      timers.current.delete(timer);
      choice.read();
    }, READ_AFTER_MS);
    timers.current.add(timer);
  });
  useEffect(() => {
    // Another unit is another number for the same price.
    if (unitBefore.current === unit) look(before.current, now);
    unitBefore.current = unit;
    before.current = now;
  }, [now, unit]);
  useEffect(() => {
    const waiting = timers.current;
    return () => { for (const timer of waiting) window.clearTimeout(timer); };
  }, []);
}

/** A + beside the price axis at the pointer's height: one press sets an alert there. The bell does the same from the keyboard. */
function AlertHere({ chart, plot, now, choice }: LayerProps) {
  const button = useRef<HTMLDivElement>(null);
  const at = useRef<number | null>(null);
  useEffect(() => {
    const element = button.current, stage = element?.parentElement;
    if (!element || !stage) return;
    const hide = () => { element.hidden = true; };
    const move = (event: PointerEvent) => {
      // A press on the button itself keeps it there for the click.
      if (event.buttons && event.target instanceof Node && element.contains(event.target)) return;
      const current = chart.current, pane = current?.getDom(PANE, "main")?.getBoundingClientRect();
      const y = pane && event.clientY - pane.top;
      if (!current || !pane || y === undefined || event.pointerType === "touch" || event.buttons || y < 0 || y > pane.height) return hide();
      const point = [current.convertFromPixel([{ y }], { paneId: PANE })].flat()[0];
      at.current = point?.value ?? null;
      element.hidden = at.current === null || !(at.current > 0);
      element.style.transform = `translate(${Math.round(pane.right - stage.getBoundingClientRect().left)}px, ${Math.round(event.clientY - stage.getBoundingClientRect().top)}px) translate(-100%, -50%)`;
    };
    stage.addEventListener("pointermove", move);
    stage.addEventListener("pointerleave", hide);
    stage.addEventListener("pointerdown", move);
    return () => {
      stage.removeEventListener("pointermove", move);
      stage.removeEventListener("pointerleave", hide);
      stage.removeEventListener("pointerdown", move);
    };
  }, [chart]);
  const set = () => {
    const put = at.current === null ? null : alertAt(at.current, now, plot, choice.coin);
    if (put) void choice.save(crypto.randomUUID(), put);
  };
  return <div ref={button} className={styles.here} hidden>
    <IconButton size="xs" square tabIndex={-1} title="Set a price alert here" aria-label="Set a price alert here" onClick={set}><PlusIcon /></IconButton>
  </div>;
}

/** On a phone the panel stands over the foot of the page and the chart in the room above it, where the line can be dragged. */
function PhoneAlertPanel(props: LayerProps & Readonly<{ draft: Signal<Draft | null> }>) {
  const container = usePortalContainer();
  const [sheet, setSheet] = useState<HTMLElement | null>(null);
  useChartAbove(sheet, sheet !== null);
  // The page behind holds still: a finger beside the line would scroll the chart away from it.
  useLayoutEffect(() => {
    const { style } = document.documentElement, was = style.overflow;
    style.overflow = "hidden";
    return () => { style.overflow = was; };
  }, []);
  return container && createPortal(<div className={styles.layer}><AlertPanel {...props} className={styles.sheet} onMount={setSheet} /></div>, container);
}

function AlertPanel({ choice, plot, now, reach, draft, className, onMount }: LayerProps & Readonly<{ draft: Signal<Draft | null>; className?: string; onMount?: (panel: HTMLElement | null) => void }>) {
  const placed = useSignal(draft);
  const [id] = useState(() => crypto.randomUUID());
  const [saving, setSaving] = useState(false);
  const panel = useRef<HTMLElement>(null);
  const place = (step: number) => {
    const value = now * (1 + step / 100);
    draft.set({ value, step });
    reach.set(value);
  };
  const begin = useEffectEvent(() => place(5));
  const { dollar, quote, coins, marketCap } = plot;
  // On another scale the line starts over, rather than be read as another price.
  useLayoutEffect(() => {
    begin();
    return () => { draft.set(null); reach.set(null); };
  }, [draft, reach, dollar, quote, coins, marketCap]);
  useEffect(() => {
    const from = document.activeElement;
    panel.current?.focus({ preventScroll: true });
    return () => { if (from instanceof HTMLElement && from.isConnected) from.focus({ preventScroll: true }); };
  }, []);
  const close = useEffectEvent(() => choice.setOpen(false));
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || document.querySelector("[role=menu]")) return;
      event.preventDefault();
      event.stopPropagation();
      close();
    };
    document.addEventListener("keydown", key, true);
    return () => document.removeEventListener("keydown", key, true);
  }, []);
  const put = placed && alertAt(placed.value, now, plot, choice.coin);
  const change = placed ? (placed.value / now - 1) * 100 : 0;
  const save = () => {
    if (!put) return;
    setSaving(true);
    void choice.save(id, put).then((set) => { if (set) choice.setOpen(false); }).finally(() => setSaving(false));
  };
  // react-doctor-disable-next-line react-doctor/prefer-html-dialog -- It is not modal: the line on the chart beside it is dragged while it is open.
  return <section ref={(element) => { panel.current = element; onMount?.(element); }} role="dialog" aria-label="Price alert" tabIndex={-1} className={clsx(styles.panel, className)} data-alert-panel="">
    <header className={styles.head}>
      <h2 className={styles.title} aria-live="polite">Alert me at {put ? alertLevelText(put, plot.quote) : "…"}</h2>
      <span className={styles.change} data-dir={deltaDir(change)}>{formatPercentChange(change)}</span>
      <IconButton tone="muted" title="Close" aria-label="Close" onClick={() => choice.setOpen(false)}><CloseIcon /></IconButton>
    </header>
    <div className={styles.steps} role="group" aria-label="From the price now">
      {ALERT_STEPS.map((step) => <KitButton key={step} aria-pressed={placed?.step === step} variant={placed?.step === step ? "ink" : "default"} onClick={() => place(step)}>{step < 0 ? "−" : "+"}{Math.abs(step)}%</KitButton>)}
    </div>
    <KitButton variant="primary" size="lg" block disabled={!put || saving} onClick={save}>{saving ? "Setting" : "Set alert"}</KitButton>
    <p className={styles.note}>Drag the line or tap an amount. Shows on Blast.</p>
    {choice.alerts.length > 0 && <ul className={styles.list} aria-label="Your alerts on this coin">
      {choice.alerts.map((alert) => {
        const level = alertLevelText(alert, alert.coin.quote_symbol);
        return <li key={alert.alert_id}><span>{level}</span>{alert.trades_lost && <small>Possibly missed</small>}<KitButton variant="text" size="sm" aria-label={`Remove the alert at ${level}`} onClick={() => void choice.remove(alert.alert_id)}>Remove</KitButton></li>;
      })}
    </ul>}
  </section>;
}
