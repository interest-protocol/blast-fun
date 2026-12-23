import clsx from "clsx";
import { BoardAction } from "#web/components/blast-ui/kit/BoardAction.tsx";

import { PAY_COIN_ICON } from "../../../kit/icons-coin.tsx";
import { CopyControl } from "../../../kit/CopyControl.tsx";
import { SkeletonBox, SkeletonText } from "../../../Skeleton.tsx";
import styles from "./WalletDeposit.module.css";

/** As long as a real address, so it wraps over the same lines. */
const ADDRESS_SHAPE = `0x${"0".repeat(64)}`;

export type WalletDepositProps = Readonly<{
  /** The Blast wallet's full Sui address; the row shows all of it. Null while it is read: the same frame with skeletons, so nothing moves when it lands. */
  address: string | null;
  /** The address's QR: one path of dark modules and the module count (the SVG adds a 2-module quiet zone). Null with the address. */
  qr: Readonly<{ d: string; size: number }> | null;
  /** "Other chain? Bridge": switches to the Bridge tab. */
  onBridge: () => void;
}>;

/**
 * The wallet's Deposit tab (Main.dc.html `#ws-panel` when Deposit is picked): the address's QR with
 * the SUI mark in the middle, the address with its copy button, and the way to Bridge.
 */
export function WalletDeposit({ address, qr, onBridge }: WalletDepositProps) {
  return (
    <>
      {qr ? (
        <div aria-label="QR code of your Sui address" className="ws-qr" role="img">
          <svg aria-hidden="true" shapeRendering="crispEdges" viewBox={`-2 -2 ${qr.size + 4} ${qr.size + 4}`}>
            <path d={qr.d} />
          </svg>
          {/* eslint-disable-next-line @next/next/no-img-element -- a local coin mark, as the board draws it */}
          <img alt="" height={40} src={PAY_COIN_ICON.SUI} width={40} />
        </div>
      ) : <SkeletonBox className={styles.qr} />}
      <div className="ws-addr">
        <span className="ws-al">
          <span className="ws-k">Your Sui address</span>
          <span className={clsx("num ws-av", styles.address)}>{address ?? <SkeletonText>{ADDRESS_SHAPE}</SkeletonText>}</span>
        </span>
        <CopyControl aria-label="Copy your Sui address" disabled={address === null} value={address ?? ""} variant="button" />
      </div>
      <p className="ws-note">
        Any coin, Sui network only. Other chain? <BoardAction surface="walletLink" onClick={onBridge}>Bridge</BoardAction>
      </p>
      <span className="vh" role="status">{address === null ? "Loading your address" : ""}</span>
    </>
  );
}
