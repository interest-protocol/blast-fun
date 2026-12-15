"use client";
import { useId, useRef, useState } from "react";
import { shortAddress } from "@blast/core/web/format.ts";
import { vestingPath, type PublicVesting } from "@blast/core/modules/vesting/model.ts";
import { compactVestingAmount } from "#web/components/vesting/amount-display.ts";
import { directoryAmounts, lockState, timeline, duration, upcoming, timing } from "#web/components/vesting/directory.ts";
import { SITE_ORIGIN } from "#web/lib/site.ts";
import { artworkColors as c, pnlPaint as ink } from "../../artwork-colors.ts";
import { HelmetMark, CopyIcon } from "../../Icons.tsx";
import { QrCode } from "../../QrCode.tsx";
import { KitButton } from "../../kit/KitButton.tsx";
import { ScheduleIcon } from "../../kit/icons.tsx";
import { ShareIcon } from "../profile/identity-actions.tsx";
import { KitSheet, KitSheetPopup, KitSheetHeader } from "../../kit/KitSheet.tsx";
import { KitDialogPopup, KitDialogHeader } from "../../kit/KitDialog.tsx";
import { usePhoneLayout } from "../../use-shell-prefs.ts";
import { saveCard } from "../../save-card.ts";
import { LockArt } from "./LockArt.tsx";
import styles from "./VestingCard.module.css";

type Props = Readonly<{ schedule: PublicVesting; now: bigint; symbol: string }>;

/** Export only public facts. The image is a dated snapshot, the link opens the live object. */
export function VestingCard({ schedule: s, now, symbol, art }: Props & { art?: React.Ref<SVGSVGElement> }) {
  const glow = useId();
  const url = SITE_ORIGIN + vestingPath(s.schedule_id);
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
  const route = (s.creator ? shortAddress(s.creator, 6, 4) : "Unknown") + "  →  " + shortAddress(s.beneficiary, 6, 4);
  return <svg ref={art} className={styles.art} xmlns="http://www.w3.org/2000/svg" width="400" height="280" viewBox="0 0 400 280"
    role="img" aria-label={["Blast vesting", total, ticker, state, route, ...stats.map(([k,v])=>k+" "+v), stamp+" UTC", s.schedule_id].join(", ")}>
    <defs><radialGradient id={glow} cx=".85" cy=".29" r=".65">
      <stop stopColor={ink.pink} stopOpacity=".33"/><stop offset="1" stopColor={ink.pink} stopOpacity="0"/>
    </radialGradient></defs>
    <rect width="400" height="280" fill={ink.canvas} />
    <rect width="400" height="280" fill={`url(#${glow})`} />
    <svg x="17" y="12" width="28" height="22"><HelmetMark /></svg>
    <g fontFamily="Arial,sans-serif" fill={ink.ink} fontWeight="bold">
      <text x="50" y="30" fontSize="16">Blast <tspan fill={ink.subtle}>/ Vesting</tspan></text>
      <text x="380" y="30" textAnchor="end" fill={tint} fontSize="15">{state}</text>
      <g transform="translate(270 42) scale(1.95)"><LockArt /></g>
      <text x="19" y="69" fontSize="15" fill={ink.pink}>{ticker}{term && ticker.length <= 10 ? "  ·  " + duration(term.total) + " term" : ""}</text>
      <text x="18" y="112" fontSize={Math.min(43, 360 / total.length)}>{total}</text>
      <text x="20" y="137" fontFamily="monospace" fontSize="13" fill={ink.label}>{route}</text>
      {stats.map(([label, value, color],i) => <g key={label} transform={`translate(${20+92*i} 165)`}>
        <text fontSize="13" fill={ink.subtle}>{label}</text>
        <text y="25" fontSize={Math.min(22, 133/value.length)} fill={color}>{value}</text>
      </g>)}
      <text x="20" y="211" fontSize="12" fill={next ? c.gain : ink.subtle}>
        {next && when !== "Streaming" ? "Next  +" + amount(next.amount) + "  " + when : when}
      </text>
      <text x="20" y="233" fontSize="12" fill={ink.subtle}>{stamp} UTC</text>
      <text x="20" y="252" fontFamily="monospace" fontSize="12">{s.schedule_id.slice(0,34)}</text>
      <text x="20" y="267" fontFamily="monospace" fontSize="12">{s.schedule_id.slice(34)}</text>
      {url.length <= 213 && <g transform="translate(288 153)">
        <QrCode value={url} label="Public vesting link" size={92} />
        <text x="46" y="110" textAnchor="middle" fill={ink.label} fontSize="12">Verify on Blast</text>
      </g>}
    </g>
  </svg>;
}

export function VestingShare(props: Props) {
  const phone = usePhoneLayout();
  const Popup = phone ? KitSheetPopup : KitDialogPopup;
  const Heading = phone ? KitSheetHeader : KitDialogHeader;
  const [open, setOpen] = useState(false);
  const [feedback, setFeedback] = useState("");
  const [manualCopy, setManualCopy] = useState(false);
  const ref = useRef<SVGSVGElement>(null);
  const url = SITE_ORIGIN + vestingPath(props.schedule.schedule_id);
  async function share(save: boolean) {
    try {
      if (save) {
        if (!ref.current) return;
        await saveCard(ref.current, "blast-vesting.png");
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
    <KitButton size="lg" icon={<ShareIcon className={styles.icon} />} onClick={() => { setOpen(true); setFeedback(""); setManualCopy(false); }}>Share</KitButton>
    <KitSheet open={open} onOpenChange={setOpen}>
      <Popup className={styles.popup}>
      <Heading title="Share vesting" />
      <VestingCard {...props} art={ref} />
      <div className={styles.actions}>
        <KitButton variant="primary" size="lg" icon={<CopyIcon />} onClick={() => void share(false)}>Copy link</KitButton>
        <KitButton size="lg" icon={<ScheduleIcon name="ready" />} onClick={() => void share(true)}>Save PNG</KitButton>
      </div>
      <div className={styles.feedback} role="status">{feedback}</div>
      {manualCopy && <div className={styles.url}>{url}</div>}
      </Popup>
    </KitSheet>
  </>;
}
