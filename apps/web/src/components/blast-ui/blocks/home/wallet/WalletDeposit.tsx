import { Button } from "@base-ui/react/button";

import { PAY_COIN_ICON } from "../../../kit/icons-coin.tsx";
import { KitButton } from "../../../kit/KitButton.tsx";
import { CopiedGlyph, CopyGlyph } from "./wallet-icons.tsx";

export type WalletDepositProps = Readonly<{
  /** The Blast wallet's full Sui address. */
  address: string;
  /** The address shortened for the row ("0x7a3f…0b3d"). */
  short: string;
  /** The address's QR: one path of dark modules and the module count (the SVG adds a 2-module quiet zone). */
  qr: Readonly<{ d: string; size: number }>;
  /** The copy button shows "Copied" with the check. */
  copied: boolean;
  onCopy: () => void;
  /** "Other chain? Bridge": switches to the Bridge tab. */
  onBridge: () => void;
}>;

/**
 * The wallet's Deposit tab (Main.dc.html `#ws-panel` when Deposit is picked): the address's QR with
 * the SUI mark in the middle, the address with its copy button, and the way to Bridge.
 */
export function WalletDeposit({ address, short, qr, copied, onCopy, onBridge }: WalletDepositProps) {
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
          <span className="num ws-av" title={address}>{short}</span>
        </span>
        <KitButton aria-label={copied ? "Address copied" : "Copy your Sui address"} className="ws-cp" data-on={copied ? "true" : "false"} onClick={onCopy} size="sm">
          {copied ? <CopiedGlyph /> : <CopyGlyph />}
          <span>{copied ? "Copied" : "Copy"}</span>
        </KitButton>
      </div>
      <p className="ws-note">
        Any coin, Sui network only. Other chain? <Button className="ws-lk" onClick={onBridge}>Bridge</Button>
      </p>
    </>
  );
}
