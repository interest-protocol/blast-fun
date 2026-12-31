import clsx from "clsx";
import { useContext } from "react";
import { BoardAction } from "#web/components/blast-ui/kit/BoardAction.tsx";

import { PAY_COIN_ICON } from "../../../kit/icons-coin.tsx";
import { CopyButton } from "../../../CopyButton.tsx";
import { KitButton } from "../../../kit/KitButton.tsx";
import { DiagnosticText } from "../../../DiagnosticText.tsx";
import { SkeletonBox, SkeletonText } from "../../../Skeleton.tsx";
import { WalletTabs } from "./wallet-tab.ts";
import styles from "./WalletDeposit.module.css";

/** As long as a real address, so it wraps over the same lines. */
const ADDRESS_SHAPE = `0x${"0".repeat(64)}`;

/** Why the wallet has no address to show, and the way on. */
export type AddressProblem = Readonly<{ message: string; onRetry: () => void }>;

export type WalletDepositProps = Readonly<{
  /** The Blast wallet's full Sui address; the row shows all of it. Null while it is read: the same frame with skeletons, so nothing moves when it lands. */
  address: string | null;
  /** The address's QR: one path of dark modules and the module count (the SVG adds a 2-module quiet zone). Null with the address. */
  qr: Readonly<{ d: string; size: number }> | null;
  /** The address could not be read: said in the QR's own place, so the frame keeps its height. */
  problem?: AddressProblem | null;
  /** "Other chain? Bridge": switches to the Bridge tab. Off until there is a wallet to bridge to. */
  onBridge: () => void;
}>;

/**
 * The wallet's Deposit tab (Main.dc.html `#ws-panel` when Deposit is picked): the address's QR with
 * the SUI mark in the middle, the whole address, the button that copies it, and the way to Bridge.
 */
export function WalletDeposit({ address, qr, problem = null, onBridge }: WalletDepositProps) {
  return (
    <>
      <DepositQr problem={problem} qr={qr} />
      <div className={clsx("ws-addr", styles.box)}>
        <span className="ws-al">
          <span className="ws-k">Your Sui address</span>
          <span className={clsx("num ws-av", styles.address)}>{address ?? (problem ? <span aria-hidden="true" className={styles.blank}>{ADDRESS_SHAPE}</span> : <SkeletonText>{ADDRESS_SHAPE}</SkeletonText>)}</span>
        </span>
      </div>
      <CopyButton className={styles.copy} label="Copy address" done="Address copied" disabled={address === null} failureMessage="Couldn’t copy the address." size="lg" variant="primary"
        onCopy={async () => { if (address === null) return false; await navigator.clipboard.writeText(address); return true; }}>Copy address</CopyButton>
      <p className="ws-note">
        Any coin, Sui network only.{useContext(WalletTabs).includes("bridge") && <> Other chain? <BoardAction surface="walletLink" className={styles.bridge} disabled={address === null} onClick={onBridge}>Bridge</BoardAction></>}
      </p>
      <span className="vh" role="status">{depositStatus(address, problem)}</span>
    </>
  );
}

function depositStatus(address: string | null, problem: WalletDepositProps["problem"]): string {
  if (address) return "Your address is ready";
  return problem ? "" : "Loading your address";
}

/** The QR, or what stands in its box: a skeleton while the address is read, why there is none and Retry. */
function DepositQr({ qr, problem }: Required<Pick<WalletDepositProps, "qr" | "problem">>) {
  if (qr) {
    return (
      <div aria-label="QR code of your Sui address" className={clsx("ws-qr", styles.qr)} role="img">
        <svg aria-hidden="true" shapeRendering="crispEdges" viewBox={`-2 -2 ${qr.size + 4} ${qr.size + 4}`}>
          <path d={qr.d} />
        </svg>
        {/* eslint-disable-next-line @next/next/no-img-element -- a local coin mark, as the board draws it */}
        <img alt="" height={40} src={PAY_COIN_ICON.SUI} width={40} />
      </div>
    );
  }
  if (!problem) return <SkeletonBox className={styles.qr} />;
  return (
    <div className={clsx(styles.qr, styles.problem)}>
      <p className="ws-line" data-err="true" role="alert"><DiagnosticText message={problem.message} /></p>
      <KitButton onClick={problem.onRetry} size="sm" variant="line">Retry</KitButton>
    </div>
  );
}
