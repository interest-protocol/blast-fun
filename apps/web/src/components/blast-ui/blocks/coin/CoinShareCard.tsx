"use client";
import { useEffect, useId, useRef, useState } from "react";
import { artworkColors as c, pnlPaint as ink } from "../../artwork-colors.ts";
import { CardCoin, useCardLogo, type CardLogo } from "../../card-coin.tsx";
import { withCardFonts } from "../../card-export.ts";
import { cardFile } from "../../save-card.ts";
import { QrCode } from "../../QrCode.tsx";
import { IconButton } from "../../kit/IconButton.tsx";
import { KitButton } from "../../kit/KitButton.tsx";
import { TextArea } from "../../kit/FormFields.tsx";
import { ScheduleIcon } from "../../kit/icons.tsx";
import { KitWindow, KitWindowPopup } from "../../kit/KitWindow.tsx";
import { Seg } from "../../kit/Seg.tsx";
import { HoverTip } from "../../kit/HoverTip.tsx";
import { usePhoneLayout } from "../../use-shell-prefs.ts";
import { ShareIcon } from "../profile/identity-actions.tsx";
import { BAR, CARD_NOTE_LIMIT, CHIP, NOTE_WIDTH, cardFileName, cardText, type CardProgress, type CoinShareModel } from "./coin-share-card.ts";
import { riskFileName, type CoinRiskModel } from "./coin-risk-card.ts";
import { CoinRiskCard } from "./CoinRiskCard.tsx";
import { SHARE_FIELD } from "./share-field.ts";
import styles from "./CoinShareCard.module.css";

function Progress({ progress: p }: Readonly<{ progress: CardProgress }>) {
  const clip = useId();
  return <g>
    <text x={BAR.x} y={BAR.y - 20} fontSize="28" fill={ink.subtle}>{p.title}</text>
    {p.figure && <text x={BAR.x + BAR.width} y={BAR.y - 20} textAnchor="end" fontSize="34" fontWeight="800" fill={p.figureFill}>{p.figure}</text>}
    <defs><clipPath id={clip}><rect x={BAR.x} y={BAR.y} width={BAR.width} height={BAR.height} rx={BAR.height / 2} /></clipPath></defs>
    <g clipPath={`url(#${clip})`}>
      <rect x={BAR.x} y={BAR.y} width={BAR.width} height={BAR.height} fill={ink.tile} />
      {p.filled !== null && <rect x={BAR.x} y={BAR.y} width={p.filled} height={BAR.height} fill={p.fill} />}
    </g>
    <text x={BAR.x} y={BAR.y + 62} fontSize="28" fill={ink.label}>{p.left}</text>
    <text x={BAR.x + BAR.width} y={BAR.y + 62} textAnchor="end" fontSize="28" fill={ink.label}>{p.right}</text>
  </g>;
}

/** The sell-burn flame's outline, on a 24-unit square. */
const FLAME = "M12 2c.6 3.2-1.2 5-2.8 6.8C7.7 10.5 6 12.4 6 15.4A6 6 0 0 0 18 15.4c0-2-.8-3.6-1.8-4.9.1 1.5-.5 2.8-1.6 3.3.5-3.8-.8-7.4-2.6-11.8Z";

function Chip({ x, width, text, children }: Readonly<{ x: number; width: number; text: string; children: React.ReactNode }>) {
  return <g transform={`translate(${x} ${CHIP.y})`}>
    <rect width={width} height={CHIP.height} rx={CHIP.height / 2} fill={ink.tile} stroke={ink.white} strokeOpacity=".1" strokeWidth="2" />
    <g transform={`translate(${CHIP.pad} ${(CHIP.height - CHIP.mark) / 2})`}>{children}</g>
    <text x={CHIP.pad + CHIP.mark + CHIP.gap} y={CHIP.height / 2 + CHIP.size * .36} fontSize={CHIP.size} fontWeight="800">{text}</text>
  </g>;
}

/** The card: Blast's lockup and helmet field, the coin, its market cap, its curve and burn, a line of text and a QR to the coin. */
function CoinShareArtwork({ model, note, logo, art }: Readonly<{ model: CoinShareModel; note: string; logo: CardLogo; art?: React.Ref<SVGSVGElement> }>) {
  const t = cardText(model, note);
  return <svg ref={art} className={styles.art} xmlns="http://www.w3.org/2000/svg" width="1200" height="675"
    viewBox="0 0 1200 675" fontFamily="Inter, 'Helvetica Neue', Arial, sans-serif" fill={ink.ink} fontWeight="700" role="img" aria-label={t.label}>
    <image href={SHARE_FIELD} width="1200" height="675" />
    <Chip x={t.chips.stage.x} width={t.chips.stage.width} text={t.stage.label}>
      <circle cx={CHIP.mark / 2} cy={CHIP.mark / 2} r="8" fill={t.stage.tint} />
    </Chip>
    {t.burn && t.chips.burn && <Chip x={t.chips.burn.x} width={t.chips.burn.width} text={t.burn}>
      <path d={FLAME} fill={c.flame} />
    </Chip>}
    <CardCoin logo={logo} type={model.coinType} symbol={model.symbol} />
    <text x="146" y={t.name ? 165 : 183} fontSize={t.tickerSize} fontWeight="800">
      {t.ticker}{model.quote && <tspan fill={ink.subtle}> / {model.quote}</tspan>}
    </text>
    {t.name && <text x="146" y="205" fontSize={t.nameSize} fill={ink.subtle}>{t.name}</text>}
    <text x="44" y="262" fontSize="30" fill={ink.subtle}>{t.capLabel}</text>
    {model.capPending ? <rect x="44" y="296" width="400" height="88" rx="20" fill={ink.tile} />
      : <text x="36" y="384" fontSize={t.capSize} letterSpacing="-.04em" fontWeight="900" fontStyle="italic" fill={ink.pink}>{t.cap}</text>}
    {t.progress && <Progress progress={t.progress} />}
    {t.lines.map((line, i) => <text key={line.id} x="44" y={600 + i * 40} fontSize="30" fill={ink.ink}
      textLength={line.squeeze ? NOTE_WIDTH : undefined} lengthAdjust={line.squeeze ? "spacingAndGlyphs" : undefined}>{line.text}</text>)}
    {model.url.length <= 213 && <g transform="translate(961 418)">
      <rect x="-7" y="-7" width="209" height="209" rx="22" fill={ink.white} />
      <QrCode value={model.url} label="Coin link" size={195} />
      <text x="97.5" y="228" textAnchor="middle" fill={ink.label} fontSize="23">Trade on Blast</text>
    </g>}
  </svg>;
}

/** The card as an image, for the catalog and for checks. */
export function CoinShareCard({ model, note }: Readonly<{ model: CoinShareModel; note?: string }>) {
  const logo = useCardLogo(model.coinType, model.iconUrl);
  return <CoinShareArtwork model={model} note={note ?? model.note} logo={logo} />;
}

type MadeCard = Readonly<{ key: string; file: File | null; url: string | null }>;

/** The PNG for the card as shown, drawn again a moment after the line under it changes. */
function useCardFile(art: React.RefObject<SVGSVGElement | null>, key: string | null, name: string) {
  const [made, setMade] = useState<MadeCard | null>(null);
  useEffect(() => {
    const node = art.current;
    if (key === null || !node) return;
    let live = true;
    let url: string | null = null;
    const timer = setTimeout(() => {
      void withCardFonts(node).then(copy => cardFile(copy, name)).then(
        file => {
          if (!live) return;
          url = URL.createObjectURL(file);
          setMade({ key, file, url });
        },
        () => { if (live) setMade({ key, file: null, url: null }); });
    }, 250);
    return () => {
      live = false;
      clearTimeout(timer);
      if (url) URL.revokeObjectURL(url);
    };
  }, [art, key, name]);
  return made?.key === key ? made : null;
}

/** The PNG and link for the system share sheet, or null where this browser cannot share them. */
type ShareTarget = Pick<CoinShareModel, "symbol" | "url">;

function sharePayload(made: MadeCard | null, card: ShareTarget): ShareData | null {
  if (!made?.file || typeof navigator === "undefined" || typeof navigator.canShare !== "function") return null;
  const data = { files: [made.file], title: `$${card.symbol} on Blast`, url: card.url };
  return navigator.canShare(data) ? data : null;
}

async function shareOrCopy(made: MadeCard | null, card: ShareTarget): Promise<string> {
  const payload = sharePayload(made, card);
  try {
    if (payload) {
      await navigator.share(payload);
      return "";
    }
    await navigator.clipboard.writeText(card.url);
    return "Coin link copied.";
  } catch (error) {
    return error instanceof DOMException && error.name === "AbortError" ? "" : "Sharing failed. Try again.";
  }
}

function download(made: MadeCard | null, name: string): string {
  if (!made?.url) return "";
  const a = document.createElement("a");
  a.download = name;
  a.href = made.url;
  a.click();
  return "Download started.";
}

type CardKind = "coin" | "risk";

const CARD_KINDS = [{ value: "coin", label: "Coin" }, { value: "risk", label: "Risk check" }] as const;

/** The line under the coin card, which the sharer may rewrite for this image only. */
function CardNote({ note, setNote }: Readonly<{ note: string; setNote: (note: string) => void }>) {
  const noteId = useId();
  return <label className={styles.note} htmlFor={noteId}>
    <span className={styles.noteHead}><span>Card text</span><span aria-hidden="true">{note.length}/{CARD_NOTE_LIMIT}</span></span>
    <TextArea id={noteId} rows={2} resize="none" maxLength={CARD_NOTE_LIMIT} value={note} placeholder="Add a line for the card"
      aria-describedby={noteId + "-hint"} onChange={(event) => setNote(event.target.value.replace(/\s+/g, " ").trimStart())} />
    <span id={noteId + "-hint"} className={styles.hint}>Changes this image only.</span>
  </label>;
}

/** Share and Download for the PNG as drawn, with what happened said under them. */
function CardActions({ made, target, name }: Readonly<{ made: MadeCard | null; target: ShareTarget | null; name: string }>) {
  const [feedback, setFeedback] = useState("");
  const preparing = target !== null && !made;
  const failed = made !== null && !made.file;
  const shares = target !== null && sharePayload(made, target) !== null;
  return <>
    <div className={styles.actions}>
      <KitButton variant="primary" size="lg" icon={<ShareIcon />} disabled={preparing} loading={preparing} loadingLabel="Preparing the card image"
        onClick={() => { if (target) void shareOrCopy(made, target).then(setFeedback); }}>{preparing || shares ? "Share" : "Copy link"}</KitButton>
      <KitButton size="lg" icon={<ScheduleIcon name="ready" />} disabled={!made?.url} loading={preparing} loadingLabel="Preparing the card image"
        onClick={() => setFeedback(download(made, name))}>Download</KitButton>
    </div>
    <div className={styles.feedback} role="status">{failed ? "The image could not be drawn. Close and try again." : feedback}</div>
  </>;
}

type Shown = Readonly<{ coin: CoinShareModel; risk: CoinRiskModel | null }>;

/** How long an open card holds the market cap's place for the headline's price; then it takes the page's figures as they are. */
const CAP_WAIT_MS = 5_000;

/** An open sheet's cards once the page has something newer they must state; null while they stand as they are. */
function retakenCards(shown: Shown, page: Shown, kind: CardKind, waitedOut: boolean): Shown | null {
  if (page.coin.ownTrade !== shown.coin.ownTrade) return page;
  if (shown.coin.capPending && (!page.coin.capPending || waitedOut)) return { ...page, coin: { ...page.coin, capPending: false } };
  // The page had no checks when the cards were last taken: the chosen risk card returns with them.
  if (kind === "risk" && !shown.risk && page.risk) return { ...shown, risk: page.risk };
  return null;
}

/**
 * The sheet's state: the cards as they stood when it opened, which one is shown, the coin card's
 * line, and the PNG drawn for it. Each open counts once, so a reopened sheet never offers the
 * previous open's picture. While the headline waits for a price, as right after the viewer's own trade, the
 * cards wait with it: they take the page's figures once more when it lands, and the PNG is drawn then. A trade
 * of the viewer's that settles under an open card starts that wait too.
 */
function useShareSheet(model: CoinShareModel, risk: CoinRiskModel | null) {
  const [shown, setShown] = useState<Shown | null>(null);
  const [opened, setOpened] = useState(0);
  const [kind, setKind] = useState<CardKind>("coin");
  const [note, setNote] = useState(model.note);
  const [waitedOut, setWaitedOut] = useState(false);
  const waiting = shown?.coin.capPending === true;
  const waitsFor = shown?.coin.ownTrade;
  // Each of the viewer's trades has its own wait: one that lands as the last wait ends starts a new timer.
  useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(() => setWaitedOut(true), CAP_WAIT_MS);
    return () => clearTimeout(timer);
  }, [waiting, waitsFor]);
  const retaken = shown && retakenCards(shown, { coin: model, risk }, kind, waitedOut);
  if (retaken) {
    setShown(retaken);
    setWaitedOut(false);
  }
  const card = shown?.coin ?? model;
  const riskCard = kind === "risk" ? shown?.risk ?? null : null;
  const logo = useCardLogo(card.coinType, card.iconUrl, shown !== null);
  const ref = useRef<SVGSVGElement>(null);
  const name = riskCard ? riskFileName(card.symbol) : cardFileName(card.symbol);
  const key = shown && !waiting && !logo.pending ? JSON.stringify([opened, card.ownTrade, kind, riskCard ? null : note, logo.png ? 1 : 0]) : null;
  const made = useCardFile(ref, key, name);
  function open() {
    setOpened(opened + 1);
    setWaitedOut(false);
    setShown({ coin: model, risk });
    setKind("coin");
    setNote(model.note);
  }
  return { shown, close: () => setShown(null), open, kind, setKind, note, setNote, card, riskCard, logo, ref, name, key, made };
}

/**
 * The coin page's share button and its cards, as they stood when it opened: the coin's market cap,
 * bonding and burn, with a line the sharer may rewrite for this image only; and, where the page has
 * its checks, the risk check: the verdict, the ten largest wallets' share, the other checks, holders,
 * market cap, liquidity and burn. Share sends the PNG to the system share sheet where the browser
 * offers one, else copies the coin link; Download saves the PNG. The PNG is drawn ahead so Share runs
 * inside the press, as Safari requires.
 */
export function CoinShare({ model, risk = null, triggerClassName }: Readonly<{ model: CoinShareModel; risk?: CoinRiskModel | null; triggerClassName?: string }>) {
  const phone = usePhoneLayout();
  const sheet = useShareSheet(model, risk);
  const { shown, card, riskCard, logo, ref } = sheet;
  return <>
    <HoverTip say={`Share card: $${model.symbol}`}>
      <IconButton className={triggerClassName} size="xs" aria-label={`Share card: $${model.symbol}`} aria-haspopup="dialog" onClick={sheet.open}>
        <ShareIcon />
      </IconButton>
    </HoverTip>
    <KitWindow open={shown !== null} onOpenChange={(open) => { if (!open) sheet.close(); }}>
      <KitWindowPopup title={`Share $${card.symbol}`}>
        {shown?.risk && <Seg aria-label="Card" className={styles.kind} size={phone ? "lg" : "sm"} fit items={CARD_KINDS} value={sheet.kind} onValueChange={sheet.setKind} />}
        {riskCard ? <CoinRiskCard model={riskCard} logo={logo} art={ref} /> : <CoinShareArtwork model={card} note={sheet.note} logo={logo} art={ref} />}
        {!riskCard && <CardNote note={sheet.note} setNote={sheet.setNote} />}
        <CardActions key={sheet.key ?? "closed"} made={sheet.made} target={shown ? card : null} name={sheet.name} />
      </KitWindowPopup>
    </KitWindow>
  </>;
}
