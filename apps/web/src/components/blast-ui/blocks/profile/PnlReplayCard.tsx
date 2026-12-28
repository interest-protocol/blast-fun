"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { pnlPaint } from "#web/components/blast-ui/artwork-colors.ts";
import { IconButton } from "#web/components/blast-ui/kit/IconButton.tsx";
import { RangeSlider } from "#web/components/blast-ui/kit/RangeSlider.tsx";
import { PauseIcon, PlayIcon, ReplayIcon } from "#web/components/blast-ui/Icons.tsx";
import { SkeletonBox, SkeletonRegion } from "../../Skeleton.tsx";
import { cardAvatarSources } from "../../avatar-source.ts";
import { useAvatarImage } from "../../use-avatar-image.ts";
import { fontCss } from "../../social-card-fonts.ts";
import { LOCKUP } from "./pnl-art.ts";
import { shortDollars } from "@blast/core/web/format.ts";
import { fitText, width } from "./pnl-card.ts";
import { LABEL_SIZE, placeLabels } from "./replay-labels.ts";
import { replayFrame, valueAt, type PnlReplay, type ReplayFrame, type ReplayMark } from "./pnl-replay.ts";
import styles from "./PnlReplayCard.module.css";

/** The card is drawn once at 360 × 456 and scales with its box, so the exported PNG is this same picture. */
export const REPLAY_W = 360;
export const REPLAY_H = 456;
const PLOT = { left: 25, right: 335, top: 231, bottom: 346 } as const;
const EDGE = { left: 22, right: 338 } as const;
/** Room above and below the line for the words on its marks, which start and end on the card's text edges. */
const WORDED = { left: 30, right: 330, top: 250, bottom: 326 } as const;
export const REPLAY_MS = 4200;
const DASHES = "2 4";
/** Above this many, a coin's marks between the two with words are small dots, so they never cover each other. */
const ROOMY = 8;

type FrameProps = Readonly<{ replay: PnlReplay; frame: ReplayFrame }>;

function tick(ms: number, intraday: boolean) {
  return intraday ? new Date(ms).toISOString().slice(11, 16)
    : new Date(ms).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
}

function toneColor(tone: ReplayFrame["tone"]) {
  return tone === "down" ? pnlPaint.loss : tone === "up" ? pnlPaint.gain : pnlPaint.ink;
}

function Footer({ replay, frame }: FrameProps) {
  const clip = useId();
  const remote = replay.avatar?.startsWith("https://");
  const { image, onFailed } = useAvatarImage(remote ? replay.avatar : null, cardAvatarSources);
  const photo = remote ? image : replay.avatar;
  const name = replay.sale?.identity ?? "@" + replay.callsign;
  const board = replay.sale?.board;
  return <g>
    <line x1="22" x2="338" y1="386" y2="386" stroke={pnlPaint.ink} strokeOpacity=".14" />
    <circle cx="46" cy="420" r="24" fill={pnlPaint.tile} />
    {photo ? <>
      <clipPath id={clip}><circle cx="46" cy="420" r="24" /></clipPath>
      <image href={photo} onError={onFailed} x="22" y="396" width="48" height="48" preserveAspectRatio="xMidYMid slice" clipPath={`url(#${clip})`} />
    </> : <text x="46" y="428" fontSize="22" fontWeight="800" textAnchor="middle">{[...replay.callsign][0]?.toUpperCase()}</text>}
    <text x="80" y={board ? 416 : 425} fontSize={fitText(name, 162, 15)} letterSpacing="-.02em" fontWeight="700">{name}</text>
    {board && <text x="80" y="435" fontSize={Math.min(13, 162 / width(board))} fontWeight="700" fill={pnlPaint.subtle}>{frame.x === 1 && board}</text>}
    <g transform="translate(250 411) scale(.435) translate(-44 -44)" dangerouslySetInnerHTML={{ __html: LOCKUP }} />
  </g>;
}

function Header({ replay, frame }: FrameProps) {
  const clip = useId();
  const label = replay.coin ? "$" + replay.coin.symbol.replace(/^\$/, "") : "Portfolio";
  const showStatus = !replay.sale || frame.x === 1;
  return <g>
    {replay.coin && <>
      <circle cx="39" cy="39" r="17" fill={pnlPaint.tile} />
      {replay.coin.icon ? <>
        <clipPath id={clip}><circle cx="39" cy="39" r="17" /></clipPath>
        <image href={replay.coin.icon} x="22" y="22" width="34" height="34" preserveAspectRatio="xMidYMid slice" clipPath={`url(#${clip})`} />
      </> : <text x="39" y="45" fontSize="16" fontWeight="800" textAnchor="middle">{[...label.slice(1)][0]?.toUpperCase()}</text>}
    </>}
    <text x={replay.coin ? 65 : 22} y="46" fontSize={fitText(label, 150, 21)} fontWeight="800" letterSpacing="-.035em">{label}</text>
    {showStatus && <text x="338" y="44" fontSize="13" fontWeight="700" fill={pnlPaint.subtle} textAnchor="end">{replay.status}</text>}
  </g>;
}

function Mark({ mark, x, y, small }: Readonly<{ mark: ReplayMark; x: number; y: number; small: boolean }>) {
  const fill = mark.side === "sell" ? pnlPaint.loss : pnlPaint.gain;
  const clip = useId();
  // A buy is a full dot and a sale an open one, so the side never rests on colour alone.
  if (small) return <circle cx={x} cy={y} r="4" fill={mark.side === "sell" ? pnlPaint.canvas : fill} stroke={mark.side === "sell" ? fill : pnlPaint.canvas} strokeWidth="2" />;
  return <g>
    <circle cx={x} cy={y} r="10" fill={pnlPaint.canvas} />
    {mark.icon ? <>
      <clipPath id={clip}><circle cx={x} cy={y} r="8" /></clipPath>
      <image href={mark.icon} x={x - 8} y={y - 8} width="16" height="16" preserveAspectRatio="xMidYMid slice" clipPath={`url(#${clip})`} />
      <circle cx={x} cy={y} r="8.5" fill="none" stroke={fill} strokeWidth="1.5" />
    </> : <>
      <circle cx={x} cy={y} r="8" fill={fill} />
      <text x={x} y={y + 4} fontSize="11" fontWeight="800" textAnchor="middle" fill={pnlPaint.canvas}>{(mark.symbol || mark.side)[0]!.toUpperCase()}</text>
    </>}
  </g>;
}

/** Where the line and its marks sit, on one fixed scale from the first frame to the last. */
function plot({ line, marks, kind, entry }: PnlReplay) {
  const first = line[0]!.at;
  const last = line.at(-1)!.at;
  const span = Math.max(1, last - first);
  const baseline = kind === "portfolio" ? 0 : entry ?? line[0]!.value;
  const placed = marks.filter(mark => mark.at >= first && mark.at <= last).map(mark => ({ mark, value: mark.value ?? valueAt(line, mark.at) }));
  const values = [baseline, ...line.map(p => p.value), ...placed.map(p => p.value)];
  const low = Math.min(...values);
  const high = Math.max(...values);
  const box = marks.some(mark => mark.word) ? WORDED : PLOT;
  const x = (time: number) => box.left + (box.right - box.left) * (time - first) / span;
  const y = (value: number) => box.bottom - (box.bottom - box.top) * (high === low ? .5 : (value - low) / (high - low));
  return { first, span, baseline, left: box.left, x, y, marks: placed.map(({ mark, value }) => ({ mark, x: x(mark.at), y: y(value) })) };
}

const wordOf = ({ word = "", value }: ReplayMark) => value === undefined ? word : word + " " + shortDollars(value);

function Marks({ replay, at, x, y, marks }: Readonly<{ replay: PnlReplay; at: number } & Pick<ReturnType<typeof plot>, "x" | "y" | "marks">>) {
  const path = [...replay.line.map(p => [x(p.at), y(p.value)] as const), ...marks.map(m => [m.x, m.y] as const)].sort((a, b) => a[0] - b[0]);
  const worded = marks.filter(m => m.mark.word);
  const labels = placeLabels(worded.map(m => ({ x: m.x, y: m.y, text: wordOf(m.mark) })), path, EDGE);
  const landed = marks.filter(m => m.mark.at <= at);
  const crowded = replay.kind !== "portfolio" && marks.length > ROOMY;
  const said = new Set(landed.filter(m => m.mark.word).map(m => wordOf(m.mark)));
  // The marks with words go last, so a crowd of buys never covers them.
  const order = [...landed].sort((a, b) => Number(!!a.mark.word) - Number(!!b.mark.word));
  return <g>
    {order.map((m, i) => <Mark key={m.mark.at + m.mark.side + i} mark={m.mark} x={m.x} y={m.y} small={crowded && !m.mark.word} />)}
    {labels.filter(label => said.has(label.text)).map(label => <text key={label.text} x={label.x} y={label.y} fontSize={LABEL_SIZE} fontWeight="800"
      textAnchor={label.anchor} stroke={pnlPaint.canvas} strokeWidth="4" strokeLinejoin="round" paintOrder="stroke">{label.text}</text>)}
  </g>;
}

function Chart({ replay, frame }: FrameProps) {
  const { line } = replay;
  const { first, span, baseline, left, x, y, marks } = plot(replay);
  const at = first + span * frame.x;
  const intraday = span < 86_400_000;
  const color = replay.sale ? pnlPaint.pink : toneColor(frame.tone);
  // Keep the scale fixed, but never render a future segment, even as a faint track.
  const points = line.filter(p => p.at < at).map(p => [x(p.at), y(p.value)]);
  points.push([x(at), y(frame.value)]);
  const onMark = marks.some(m => m.mark.at <= at && Math.abs(m.x - x(at)) < 6 && Math.abs(m.y - y(frame.value)) < 6);
  return <g>
    {frame.x > 0 && <>
      <line x1={left} x2={x(at)} y1={y(baseline)} y2={y(baseline)} stroke={pnlPaint.subtle} strokeOpacity={replay.entry ? ".7" : ".33"} strokeDasharray={DASHES} />
      <polyline points={points.map(p => p.join(",")).join(" ")} fill="none" stroke={color} strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" />
    </>}
    <Marks replay={replay} at={at} x={x} y={y} marks={marks} />
    {!onMark && <circle cx={x(at)} cy={y(frame.value)} r="5" fill={color} stroke={pnlPaint.canvas} strokeWidth="2" />}
    <g fontSize="13" fontWeight="700" fill={pnlPaint.subtle}>
      <text x="22" y="369">{tick(first, intraday)}</text>
      {replay.sale && intraday && frame.x === 1 && <text x="180" y="369" textAnchor="middle">{tick(replay.endMs, false)}</text>}
      {frame.x > .25 && frame.x < .75 && <text x={x(at)} y="369" textAnchor="middle" fill={pnlPaint.ink}
        opacity={Math.min(1, (frame.x - .25) * 18, (.75 - frame.x) * 18)}>{tick(at, intraday)}</text>}
      <text x="338" y="369" textAnchor="end">{tick(first + span, intraday)}{intraday ? " UTC" : ""}</text>
    </g>
  </g>;
}

/** With no line to draw, reveal the two actual amounts instead of simulating a trade. */
function AmountBars({ replay, frame }: FrameProps) {
  const amounts = replay.sale ? [replay.sale.cost, replay.sale.proceeds] : replay.amounts;
  if (!amounts || frame.x === 0) return null;
  const largest = Math.max(...amounts);
  return <g>{amounts.map((amount, index) => {
    const y = 247 + index * 64;
    const progress = Math.max(0, Math.min(1, frame.x * 2 - index));
    const [label, value] = replay.facts[index]!;
    // A position's second label says how it ended, so it waits for its own turn.
    if (!replay.sale && index > 0 && progress === 0) return null;
    return <g key={label}>
      <text x="22" y={y} fontSize="14" fontWeight="700" fill={pnlPaint.label}>{label}</text>
      {progress === 1 && !replay.noAmounts && <text x="338" y={y} fontSize={fitText(value, 224, 18)} textAnchor="end" fontWeight="800">{value}</text>}
      {largest > 0 && <rect x="22" y={y + 10} width={316 * (amount / largest) * progress} height="12" rx="6" fill={index ? toneColor(frame.tone) : pnlPaint.label} />}
    </g>;
  })}</g>;
}

/** The two small captions over the line: the average entry it is drawn against, and what the line is. */
function lineCaptions({ replay, frame }: FrameProps) {
  if (replay.line.length < 2) return { left: "", right: "" };
  // A line that ends on its sale has the figure on the mark there.
  const last = replay.marks.at(-1);
  const ended = frame.x === 1 && last?.word === "Sold" && last.at === replay.line.at(-1)!.at;
  return { left: replay.entry ? "Avg entry " + shortDollars(replay.entry) : "", right: ended ? "Market cap" : "Market cap " + frame.tag };
}

function saleCaptions({ replay, frame }: FrameProps) {
  const line = lineCaptions({ replay, frame });
  if (frame.x !== 1) return { headline: replay.facts[0]![1], detail: "Cost", ...line };
  // The line tracks the coin, not the trader's return. Only the receipt knows the outcome.
  return { headline: frame.pct ?? frame.pnl, detail: frame.pct ? frame.pnl + " realized" : "Realized PnL", ...line };
}

function captions({ replay, frame }: FrameProps) {
  const { facts, note } = replay;
  const done = frame.x === 1;
  if (replay.sale) return saleCaptions({ replay, frame });
  if (replay.noAmounts) return { headline: frame.pct ?? replay.returnText!, detail: replay.note ?? "", ...(replay.kind === "portfolio" ? { left: "", right: "" } : lineCaptions({ replay, frame })) };
  if (replay.kind === "portfolio") {
    return { headline: frame.pnl, detail: [frame.pct, note].filter(Boolean).join(" · "), left: "", right: "" };
  }
  const invested = done && facts[0] ? (frame.pct ? "on " : "") + facts[0][1] + " invested" : "";
  return {
    headline: frame.pct ?? frame.pnl,
    detail: [frame.pct ? frame.pnl : "", invested].filter(Boolean).join(" "),
    ...lineCaptions({ replay, frame }),
  };
}

function PortfolioFacts({ facts }: Pick<PnlReplay, "facts">) {
  return <g>{facts.map(([label, amount], index) => {
    const x = 22 + index * 322 / facts.length;
    const room = 322 / facts.length - 8;
    return <g key={label}>
      <text x={x} y="190" fontSize={fitText(label, room, 12)} fontWeight="700" fill={pnlPaint.subtle}>{label}</text>
      <text x={x} y="211" fontSize={fitText(amount, room, 16)} fontWeight="800">{amount}</text>
    </g>;
  })}</g>;
}

function SaleFacts({ replay, frame }: FrameProps) {
  if (replay.line.length < 2) {
    const time = new Date(replay.endMs).toISOString().slice(0, 16).replace("T", " ");
    return <text x="22" y="192" fontSize="12" fontWeight="700" fill={pnlPaint.subtle}>{time} UTC</text>;
  }
  if (frame.x < 1) return null;
  // "Sold" is the mark's word for the market cap, so the money says it another way.
  const receipt = replay.facts[0]![1] + " became " + replay.facts[1]![1];
  return <text x="22" y="192" fontSize={fitText(receipt, 316, 14)} fontWeight="700">{receipt}</text>;
}

function Figures({ replay, frame }: FrameProps) {
  const { headline, detail, left, right } = captions({ replay, frame });
  const pendingSale = replay.sale && frame.x < 1;
  const size = Math.min(72, 308 / Math.max(1, width(headline.replace(/\d/g, "0"))));
  return <g>
    <text x="19" y="136" fontSize={size} fontStyle="italic" fontWeight="900" letterSpacing="-.02em"
      fill={pendingSale ? pnlPaint.ink : toneColor(frame.tone)}>{headline}</text>
    {detail && <text x="22" y="170" fontSize={fitText(detail, 316, 17)} fontWeight="700" fill={pnlPaint.label}>{detail}</text>}
    <g fill={pnlPaint.subtle} fontWeight="700">
      {left && <>
        <line x1="22" x2="37" y1="208.5" y2="208.5" stroke={pnlPaint.subtle} strokeWidth="1.5" strokeDasharray={DASHES} />
        <text x="43" y="213" fontSize={Math.min(13, 135 / width(left))}>{left}</text>
      </>}
      {right && <text x="338" y="213" fontSize={Math.min(13, 145 / width(right))} textAnchor="end">{right}</text>}
    </g>
    {replay.kind === "portfolio" && frame.x === 1 && <PortfolioFacts facts={replay.noAmounts ? replay.facts.filter(([label]) => label === "Trades") : replay.facts} />}
    {replay.sale && <SaleFacts replay={replay} frame={frame} />}
  </g>;
}

/** The artwork in words. */
function artLabel(replay: PnlReplay, frame: FrameProps["frame"], charted: boolean): string {
  const words = charted && frame.x === 1 ? plot(replay).marks.filter(m => m.mark.word).map(m => ". " + wordOf(m.mark) + (m.mark.value === undefined ? "" : " market cap")).join("") : "";
  if (replay.sale) return frame.x === 1 ? replay.sale.description + words : replay.sale.identity + " $" + replay.coin?.symbol + " sale · Cost " + replay.facts[0]![1];
  const told = replay.noAmounts ? replay.returnText : frame.pnl + (frame.pct ? ", " + frame.pct : "");
  return `@${replay.callsign} ${replay.coin ? "$" + replay.coin.symbol : "portfolio"} PnL ${told}${replay.note ? ". " + replay.note : ""}${words}`;
}

/** The PNG and the last video frame use this same artwork at progress 1. */
export function PnlReplayArt({ replay, progress, fontData }: Readonly<{ replay: PnlReplay; progress: number; fontData?: readonly string[] }>) {
  const frame = replayFrame(replay, progress);
  const charted = replay.line.length > 1;
  const label = artLabel(replay, frame, charted);
  return <svg xmlns="http://www.w3.org/2000/svg" className={styles.art} viewBox={`0 0 ${REPLAY_W} ${REPLAY_H}`} width={REPLAY_W} height={REPLAY_H}
    fontFamily="Inter, 'Helvetica Neue', Arial, sans-serif" fill={pnlPaint.ink} role="img" aria-label={label}>
    {fontData ? <style>{fontCss(fontData) + "text{font-variant-numeric:tabular-nums}"}</style> : null}
    <rect width={REPLAY_W} height={REPLAY_H} fill={pnlPaint.canvas} />
    <Header replay={replay} frame={frame} />
    <Figures replay={replay} frame={frame} />
    {charted ? <Chart replay={replay} frame={frame} /> : <AmountBars replay={replay} frame={frame} />}
    <Footer replay={replay} frame={frame} />
  </svg>;
}

/** The share card's own Inter cuts, so the screen and the PNG match. Added once through the font API. */
let replayFonts: Promise<unknown> | undefined;
function loadReplayFonts() {
  if (replayFonts || typeof FontFace === "undefined") return;
  replayFonts = Promise.all(([["700", "normal"], ["800", "normal"], ["900", "italic"]] as const).map(([weight, style]) => {
    const face = new FontFace("Inter", `url(/social/inter/${weight}.woff2) format("woff2")`, { weight, style, display: "swap" });
    document.fonts.add(face);
    return face.load();
  })).catch(() => { replayFonts = undefined; });
}

function useReducedMotion() {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    if (typeof matchMedia === "undefined") return;
    const query = matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReduced(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return reduced;
}

/** The card's parts while it loads; the stylesheet puts each in its place on the face. */
const PARTS = ["coin", "name", "status", "result", "detail", "line", "owner", "handle", "brand"] as const;

function Shapes({ label }: Readonly<{ label: string }>) {
  return <SkeletonRegion label={label}>
    {PARTS.map(part => <span key={part} className={styles.shape} data-part={part}>
      <SkeletonBox round={part === "coin" || part === "owner"} />
    </span>)}
  </SkeletonRegion>;
}

/** The playing card's place, at its size: its shapes while a read is out, or the still card. `notice` sits where the controls do. */
export function PnlReplayFrame({ loading, notice, children }: Readonly<{ loading?: string; notice?: ReactNode; children?: ReactNode }>) {
  return <div className={styles.replay}>
    <div className={styles.frame} data-still={loading ? undefined : ""}>{loading ? <Shapes label={loading} /> : children}</div>
    <div className={styles.controls}>{notice}</div>
  </div>;
}

/**
 * The replay: the line draws from the first trade to now, each buy and sell lands as the head passes it, and the
 * PnL follows the line until it settles on the exact figure. Reduce Motion opens on the final frame.
 */
export function PnlReplayCard({ replay, autoPlay = true }: Readonly<{ replay: PnlReplay; autoPlay?: boolean }>) {
  useEffect(loadReplayFonts, []);
  const reduced = useReducedMotion();
  const [progress, setProgress] = useState(autoPlay ? 0 : 1);
  const [playing, setPlaying] = useState(autoPlay);
  const [speed, setSpeed] = useState<1 | 2>(1);
  const from = useRef<{ t: number; p: number } | null>(null);
  const scrubber = useId();

  // Reduce Motion shows the last frame and never plays on its own; the scrubber still works.
  const [touched, setTouched] = useState(false);
  const still = reduced && !touched;
  const shown = still ? 1 : progress;
  const running = playing && !still;

  useEffect(() => {
    if (!running) return;
    let raf = 0;
    const tick = (t: number) => {
      if (!from.current) from.current = { t, p: progress >= 1 ? 0 : progress };
      const next = Math.min(1, from.current.p + (t - from.current.t) * speed / REPLAY_MS);
      setProgress(next);
      if (next < 1) raf = requestAnimationFrame(tick);
      else setPlaying(false);
    };
    raf = requestAnimationFrame(tick);
    return () => { cancelAnimationFrame(raf); from.current = null; };
    // The loop restarts from the current progress whenever play or speed changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [running, speed]);

  const ended = shown >= 1;
  const toggle = () => {
    setTouched(true);
    if (ended) setProgress(0);
    setPlaying(!running || ended);
  };
  return <div className={styles.replay}>
    <PnlReplayArt replay={replay} progress={shown} />
    <div className={styles.controls}>
      <IconButton hit aria-label={running ? "Pause" : ended ? "Play again" : "Play"} onClick={toggle}>
        {running ? <PauseIcon /> : ended ? <ReplayIcon /> : <PlayIcon />}
      </IconButton>
      <label className="sr" htmlFor={scrubber}>Position in the video</label>
      <RangeSlider id={scrubber} min={0} max={1000} step={1} value={Math.round(shown * 1000)}
        onChange={event => { setTouched(true); setPlaying(false); setProgress(Number(event.target.value) / 1000); }} />
      <IconButton hit size="lg" tone="muted" aria-label={`Speed ${speed}×, change speed`} onClick={() => setSpeed(speed === 1 ? 2 : 1)}>
        <span className={styles.speed}>{speed}×</span>
      </IconButton>
    </div>
  </div>;
}
