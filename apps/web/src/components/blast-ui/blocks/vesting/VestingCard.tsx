"use client";
import { useEffect, useId, useRef, useState } from "react";
import { shortAddress } from "@blast/core/web/format.ts";
import { vestingPath, type PublicVesting } from "@blast/core/modules/vesting/model.ts";
import { oneTimeRelease, unlockDate } from "#web/lib/vesting/schedule-display.ts";
import { compactVestingAmount } from "#web/lib/vesting/amount-display.ts";
import { directoryAmounts, lockState, timeline, duration, upcoming, timing } from "#web/lib/vesting/directory.ts";
import { SITE_ORIGIN } from "#web/lib/site.ts";
import { artworkColors as c, pnlPaint as ink } from "../../artwork-colors.ts";
import { CopyIcon } from "../../Icons.tsx";
import { QrCode } from "../../QrCode.tsx";
import { KitButton } from "../../kit/KitButton.tsx";
import { CoinInitial } from "../../CoinArtwork.tsx";
import { IdentityGradient } from "../../IdentityGradient.tsx";
import { coinArtworkIdentity } from "../../coin-artwork-identity.ts";
import { coinBrand } from "../../coin-brand.ts";
import { coinLogoUrl, useCoinImages } from "../../coin-images.ts";
import { prepareCoinIcon } from "../../social-card-icon.ts";
import { ScheduleIcon } from "../../kit/icons.tsx";
import { ShareIcon } from "../profile/identity-actions.tsx";
import { KitSheet, KitSheetPopup, KitSheetHeader } from "../../kit/KitSheet.tsx";
import { KitDialogPopup, KitDialogHeader } from "../../kit/KitDialog.tsx";
import { usePhoneLayout } from "../../use-shell-prefs.ts";
import { saveCard } from "../../save-card.ts";
import { CARD_DEFS, FIELD, LOCKUP } from "../profile/pnl-art.ts";
import { fontCss, loadFonts } from "../../social-card-fonts.ts";
import { vestingChartData } from "#web/lib/vesting/vesting-plot.ts";
import styles from "./VestingCard.module.css";

type Props = Readonly<{ schedule: PublicVesting; now: bigint; symbol: string }>;

// Isolate the original social artwork’s gradient IDs from other cards on the page.
const field = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="675"><defs>${CARD_DEFS}</defs>${FIELD}${LOCKUP}</svg>`,
);

function ReleaseCurve({ schedule, now }: Pick<Props, "schedule" | "now">) {
  const gradient = useId();
  if (schedule.status === "canceled") return null;
  const chart = vestingChartData(schedule, now);
  if (!chart) return null;
  const x = (n: number) => 660 + Math.round(486 * n);
  const y = (n: number) => 364 - Math.round(210 * n);
  const points = chart.projection.map(p => x(p.x) + "," + y(p.y)).join(" ");
  const current = chart.current;
  return <g>
    <defs>
      <linearGradient id={gradient} x2="0" y2="1">
        <stop stopColor={ink.pink} stopOpacity=".32" />
        <stop offset="1" stopColor={ink.pink} stopOpacity="0" />
      </linearGradient>
    </defs>
    <path d={"M" + points + " V388 H660 Z"} fill={"url(#" + gradient + ")"} />
    <polyline points={points} fill="none" stroke={ink.pink} strokeWidth="7" strokeLinejoin="round" strokeLinecap="round" />
    {current && <circle cx={x(current.x)} cy={y(current.y)} r="12" fill={ink.white} stroke={ink.pink} strokeWidth="6" />}
  </g>;
}

// Draw the same self-contained image in the dialog and in the downloaded file.
function useCardLogo(schedule: PublicVesting, open = true) {
  const images = useCoinImages();
  const brand = coinBrand(schedule.coin_type);
  const source = open ? brand?.src ?? coinLogoUrl(schedule.coin_icon_url, schedule.coin_type, images.failed) : undefined;
  const [icon, setIcon] = useState<{ source: string; png?: string }>();
  useEffect(() => {
    if (!source) return;
    let active = true;
    void prepareCoinIcon(source).then(png => {
      if (active) setIcon({ source, png });
    });
    return () => { active = false; };
  }, [source]);
  return { shape: brand?.shape, png: icon?.source === source ? icon?.png : undefined, pending: !!source && icon?.source !== source };
}

type Logo = ReturnType<typeof useCardLogo>;

function CardCoin({ logo, type, symbol }: { logo: Logo; type: string; symbol: string }) {
  const clip = useId();
  const inset = logo.shape === "glyph" ? 12 : 0;
  return <g transform="translate(44 130)">
    <defs><clipPath id={clip}><rect width="80" height="80" rx={logo.shape ? 40 : 22} /></clipPath></defs>
    <g clipPath={`url(#${clip})`}>
      {logo.png ? <image href={logo.png} x={inset} y={inset} width={80 - inset * 2} height={80 - inset * 2}
        preserveAspectRatio={inset ? "xMidYMid meet" : "xMidYMid slice"} /> :
        <g transform="scale(80)">
          <IdentityGradient identity={coinArtworkIdentity(type, type)} />
          <CoinInitial symbol={symbol} />
        </g>}
    </g>
  </g>;
}

/** Export only public facts. The image is a dated snapshot, the link opens the live object. */
export function VestingCard(props: Props) {
  const logo = useCardLogo(props.schedule);
  return <VestingArtwork {...props} logo={logo} />;
}

function cardDetails({ schedule: s, now, symbol }: Props) {
  const amount = (n: string | bigint | undefined) => n === undefined ? "—" : compactVestingAmount(n, s.coin_decimals);
  const a = directoryAmounts(s, now);
  const state = lockState(s);
  const canceled = state === "Canceled";
  const tint = canceled ? c.loss : state === "Cancelable" ? c.goldEnd : state === "Paid out" ? ink.label : c.gain;
  const stats = [["Locked",amount(a?.unvested),ink.pink],["Paid",amount(s.released),ink.ink],
    canceled ? ["Refund",amount(s.refunded),c.loss] : ["Ready",amount(a?.releasable),c.gain]] as const;
  const stamp = new Date(Number(now)).toISOString().slice(0,16).replace("T", " ");
  const term = timeline(s, now)?.term;
  const next = upcoming(s, now);
  const when = timing(s, now, next);
  const total = amount(s.total);
  const ticker = symbol.length <= 16 ? "$" + symbol : "Sui token";
  const sender = s.creator ? shortAddress(s.creator, 6, 4) : "Unknown";
  const recipient = shortAddress(s.beneficiary, 6, 4);
  const sameWallet = s.creator === s.beneficiary;
  const parties = sameWallet ? "Creator & recipient " + recipient : sender + " → " + recipient;
  const unlock = oneTimeRelease(s);
  const single = unlock !== null && !canceled ? unlockDate(unlock) : null;
  const unlockText = single ? (next ? "100% unlocks on " : "100% unlocked on ") + single.day : "";
  return { amount, state, tint, stats, stamp, term, next, when, total, ticker, sender, recipient, sameWallet, parties, single, unlockText };
}

type CardDetails = ReturnType<typeof cardDetails>;

function OneTimeArtwork({ details, now }: { details: CardDetails; now: bigint }) {
  const { ticker, total, unlockText, single, sameWallet, recipient, parties, stamp } = details;
  if (!single) return null;
  const snapshot = unlockDate(now);
  return <>
      <text x="146" y="183" fontSize={Math.min(36, 490 / ticker.length)} fontWeight="800">
        {ticker}<tspan dx="18" fill={ink.subtle} fontSize="29">One-time release</tspan>
      </text>
      <text x="32" y="371" fontSize={Math.min(158, 1110 / total.length)} letterSpacing="-.04em" fontWeight="900" fontStyle="italic" fill={ink.pink}>{total}</text>
      <text x="44" y="449" fontSize={Math.min(42, 1050 / unlockText.length)} fontWeight="800" letterSpacing="-.025em">
        {unlockText}<tspan dx="20" fontSize={Math.min(32, 255 / single.clock.length)} fill={ink.label} fontWeight="700">{single.clock}</tspan>
      </text>
      <text x="44" y="551" fill={ink.subtle} fontSize="28">{sameWallet ? "Creator & recipient" : "Creator → Recipient"}</text>
      <text x="44" y="607" fontSize={sameWallet ? 42 : 31} fontWeight="800">{sameWallet ? recipient : parties}</text>
      <text x="916" y="607" textAnchor="end" fontSize="23" fill={ink.subtle}>As of {snapshot.day} · {stamp.slice(11)} UTC</text>
  </>;
}

function VestingArtwork({ schedule: s, now, symbol, art, logo }: Props & { art?: React.Ref<SVGSVGElement>; logo: Logo }) {
  const url = SITE_ORIGIN + vestingPath(s.schedule_id);
  const details = cardDetails({ schedule: s, now, symbol });
  const { amount, state, tint, stats, stamp, term, next, when, total, ticker, sender, recipient, sameWallet, parties, single, unlockText } = details;
  return <svg ref={art} className={styles.art} xmlns="http://www.w3.org/2000/svg" width="1200" height="675"
    viewBox="0 0 1200 675" fontFamily="Inter, 'Helvetica Neue', Arial, sans-serif" fill={ink.ink} fontWeight="700"
    role="img" aria-label={["Blast vesting", total, ticker, state, parties, ...(single ? ["One-time release", unlockText, single.clock] : []), ...stats.map(([k,v])=>k+" "+v), stamp+" UTC", s.schedule_id].join(", ")}>
    <image href={field} width="1200" height="675" />
    <text x="1156" y="82" textAnchor="end" fill={tint} fontSize="36" fontWeight="800">{state}</text>
    {!single && <ReleaseCurve schedule={s} now={now} />}
    <CardCoin logo={logo} type={s.coin_type} symbol={symbol} />
    {single ? <OneTimeArtwork details={details} now={now} /> : <>
    <text x="146" y="183" fontSize={Math.min(36, 420 / ticker.length)} fontWeight="800">
      {ticker}<tspan dx="18" fill={ink.subtle} fontSize="29">Vesting{term && ticker.length <= 10 ? " · " + duration(term.total) : ""}</tspan>
    </text>
    <text x="36" y="373" fontSize={Math.min(186, 775 / total.length)} letterSpacing="-.04em"
      fontWeight="900" fontStyle="italic" fill={ink.pink}>{total}</text>
    {stats.map(([label, value, color],i) => <g key={label} transform={`translate(${44+274*i} 442)`}>
      <text fontSize="31" fill={ink.subtle}>{label}</text>
      <text y="60" fontWeight="800" fontSize={Math.min(52, 330/value.length)} fill={color}>{value}</text>
    </g>)}
    <text x="44" y="564" fontSize="33" fill={next ? c.gain : ink.label}>
      {next && when !== "Streaming" ? "Next +" + amount(next.amount) + " " + when : when}
    </text>
    <text x="44" y="634" fontSize="32" fontWeight="800">
      {sameWallet ? parties : <>{sender}<tspan dx="22" fill={ink.pink}>→</tspan><tspan dx="22">{recipient}</tspan></>}
    </text>
    <text x="922" y="633" textAnchor="end" fontSize="23" fill={ink.subtle}>{stamp} UTC</text>
    </>}
    {url.length <= 213 && <g transform="translate(961 418)">
      <rect x="-7" y="-7" width="209" height="209" rx="22" fill={ink.white} />
      <QrCode value={url} label="Public vesting link" size={195} />
      <text x="97.5" y="228" textAnchor="middle" fill={ink.label} fontSize="23">Verify on Blast</text>
    </g>}
  </svg>;
}

async function saveVestingCard(node: SVGSVGElement) {
  // Freeze the displayed amounts before waiting for the same Inter faces as the PnL cards.
  const snapshot = node.cloneNode(true) as SVGSVGElement;
  const style = document.createElementNS("http://www.w3.org/2000/svg", "style");
  style.textContent = fontCss(await loadFonts());
  snapshot.prepend(style);
  await saveCard(snapshot, "blast-vesting.png");
}

export function VestingShare(props: Props) {
  const phone = usePhoneLayout();
  const Popup = phone ? KitSheetPopup : KitDialogPopup;
  const Heading = phone ? KitSheetHeader : KitDialogHeader;
  const [open, setOpen] = useState(false);
  const logo = useCardLogo(props.schedule, open);
  const [feedback, setFeedback] = useState("");
  const [manualCopy, setManualCopy] = useState(false);
  const ref = useRef<SVGSVGElement>(null);
  const url = SITE_ORIGIN + vestingPath(props.schedule.schedule_id);
  async function share(save: boolean) {
    try {
      if (save) {
        if (!ref.current) return;
        await saveVestingCard(ref.current);
        setFeedback("Download started");
      } else {
        await navigator.clipboard.writeText(url);
        setFeedback("Public link copied");
      }
    } catch {
      setManualCopy(!save);
      setFeedback(save ? "Download failed. Try again." : "Select and copy the link below.");
    }
  }
  return <>
    <KitButton size="lg" icon={<ShareIcon className={styles.icon} />} onClick={() => { setOpen(true); setFeedback(""); setManualCopy(false); }}><span>Share vesting</span></KitButton>
    <KitSheet open={open} onOpenChange={setOpen}>
      <Popup className={styles.popup}>
      <Heading title="Share vesting" />
      <VestingArtwork {...props} art={ref} logo={logo} />
      <div className={styles.actions}>
        <KitButton variant="primary" size="lg" icon={<CopyIcon />} onClick={() => void share(false)}>Copy link</KitButton>
        <KitButton size="lg" disabled={logo.pending} loading={logo.pending} loadingLabel="Loading coin icon" icon={<ScheduleIcon name="ready" />} onClick={() => void share(true)}>Save PNG</KitButton>
      </div>
      <div className={styles.feedback} role="status">{feedback}</div>
      {manualCopy && <div className={styles.url}>{url}</div>}
      </Popup>
    </KitSheet>
  </>;
}
