import clsx from "clsx";
import { BoardAction } from "#web/components/blast-ui/kit/BoardAction.tsx";

import { PAY_COIN_ICON } from "../../../kit/icons-coin.tsx";
import { CopyControl } from "../../../kit/CopyControl.tsx";
import styles from "./WalletDeposit.module.css";

export type WalletDepositProps = Readonly<{
  /** The Blast wallet's full Sui address; the row shows all of it. */
  address: string;
  /** The address's QR: one path of dark modules and the module count (the SVG adds a 2-module quiet zone). */
  qr: Readonly<{ d: string; size: number }>;
  /** "Other chain? Bridge": switches to the Bridge tab. */
  onBridge: () => void;
}>;

/**
 * The wallet's Deposit tab (Main.dc.html `#ws-panel` when Deposit is picked): the address's QR with
 * the SUI mark in the middle, the address with its copy button, and the way to Bridge.
 */
export function WalletDeposit({ address, qr, onBridge }: WalletDepositProps) {
  const box = `-2 -2 ${qr.size + 4} ${qr.size + 4}`;
  return (
    <>
      <div aria-label="QR code of your Sui address" className="ws-qr" role="img">
        <svg aria-hidden="true" shapeRendering="crispEdges" viewBox={box}>
          <path d={qr.d} />
        </svg>
        {/* eslint-disable-next-line @next/next/no-img-element -- a local coin mark, as the board draws it */}
        <img alt="" height={40} src={PAY_COIN_ICON.SUI} width={40} />
      </div>
      <div className="ws-addr">
        <span className="ws-al">
          <span className="ws-k">Your Sui address</span>
          <span className={clsx("num ws-av", styles.address)}>{address}</span>
        </span>
        <CopyControl aria-label="Copy your Sui address" value={address} variant="button" />
      </div>
      <p className="ws-note">
        Any coin, Sui network only. Other chain? <BoardAction surface="walletLink" onClick={onBridge}>Bridge</BoardAction>
      </p>
    </>
  );
}
