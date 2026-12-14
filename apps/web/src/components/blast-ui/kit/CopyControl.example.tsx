import type { KitExample } from "./catalog/example.ts";
import { CopyControl } from "./CopyControl.tsx";
import { DesktopRadRow } from "./example-rows.tsx";

const examples: KitExample[] = [
  { id: "copy-adjacent", title: "Avatar and coin tile sizes", frame: "both", render: () => <><CopyControl size="inline" aria-label="Copy inline" value="0x1" /><CopyControl size="avatar" aria-label="Copy wallet address" value="0x1" /><CopyControl size="tile" aria-label="Copy coin type" value="0x2::sui::SUI" /></> },
  {
    // Radial's copy control beside its symbol, in the desktop rich row.
    id: "copy-control-row",
    title: "Idle, desktop rich row",
    frame: "desktop",
    height: 80,
    render: () => <DesktopRadRow />,
  },
  {
    // The wallet dialog's Deposit row: the address, then the button face ("Copy", "Copied" with the check for
    // 1.4 s). Desktop: the row's `ws-*` styles are the dialog's, drawn from 761 px up.
    id: "copy-control-button",
    title: "Button, wallet deposit address",
    frame: "desktop",
    height: 80,
    render: () => (
      <div className="ws-addr">
        <span className="ws-al">
          <span className="ws-k">Your Sui address</span>
          <span className="num ws-av">0x7a3f…0b3d</span>
        </span>
        <CopyControl aria-label="Copy your Sui address" value={`0x7a3f${"0".repeat(56)}0b3d`} variant="button" />
      </div>
    ),
  },
];

export default examples;
