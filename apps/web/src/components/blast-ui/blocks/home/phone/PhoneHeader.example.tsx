import type { KitExample } from "../../../kit/catalog/example.ts";
import { AddressPill, PhoneStatusExample } from "./example-phone-stage.tsx";
import { PhoneHeader } from "./PhoneHeader.tsx";

const examples: KitExample[] = [
  {
    // The phone board's first frame: $14,251, up $96.40 today.
    id: "phone-header",
    title: "Header, signed in",
    frame: "phone",
    height: 60,
    render: () => (
      <PhoneHeader accountState="signed-in" homeHref="#home" status={<PhoneStatusExample />} walletSwitcher={<AddressPill />} wallet={{ value: "$14,251", today: { text: "+0.68%", dir: "up" } }} />
    ),
  },
  {
    id: "phone-header-portfolio",
    title: "Portfolio value and 24h change, partial prices, missing change, unavailable and hidden",
    frame: "phone",
    height: 300,
    render: () => (
      <>
        <PhoneHeader accountState="signed-in" homeHref="#home" status={<PhoneStatusExample />} walletSwitcher={<AddressPill />}
          wallet={{ value: "$20.00", today: { text: "+1%", dir: "up" } }} />
        <PhoneHeader accountState="signed-in" homeHref="#home" status={<PhoneStatusExample />} walletSwitcher={<AddressPill />}
          wallet={{ value: "$227", hasUnpricedAssets: true, today: { text: "−1%", dir: "down" } }} />
        <PhoneHeader accountState="signed-in" homeHref="#home" status={<PhoneStatusExample />} walletSwitcher={<AddressPill />}
          wallet={{ value: "$227", hasUnpricedAssets: true, today: null }} />
        <PhoneHeader accountState="signed-in" homeHref="#home" status={<PhoneStatusExample />} walletSwitcher={<AddressPill />}
          wallet={{ value: null, today: null }} />
        <PhoneHeader accountState="signed-in" homeHref="#home" status={<PhoneStatusExample />} walletSwitcher={<AddressPill />}
          wallet={{ value: "••••", today: null }} />
      </>
    ),
  },
  {
    id: "phone-header-down",
    title: "Header, a red day",
    frame: "phone",
    height: 60,
    render: () => (
      <PhoneHeader accountState="signed-in" homeHref="#home" status={<PhoneStatusExample />} walletSwitcher={<AddressPill />} wallet={{ value: "$1,204,880", today: { text: "−1.15%", dir: "down" } }} />
    ),
  },
  {
    id: "phone-header-worst",
    title: "Worst case: a nine-figure wallet, a nine-figure day, no day read yet",
    frame: "phone",
    height: 120,
    render: () => (
      <>
        <PhoneHeader accountState="signed-in" homeHref="#home" status={<PhoneStatusExample />} walletSwitcher={<AddressPill />}
          wallet={{ value: "$1,284,000,000.75", today: { text: "\u221277.88%", dir: "down" } }} />
        <PhoneHeader accountState="signed-in" homeHref="#home" status={<PhoneStatusExample />} walletSwitcher={<AddressPill />} wallet={{ value: "$0.00", today: null }} />
      </>
    ),
  },
  {
    // Jose's own account, 2026-12-11: a short total and no 24-hour move yet. The pill must hug the
    // figure instead of reserving a fixed 8rem for a move that is not there.
    id: "phone-header-switcher",
    title: "Header with the wallet switcher: loading, a short total, a long total, a nine-figure total",
    frame: "phone",
    height: 240,
    render: () => (
      <>
        {/* Loading first: its two slots must be exactly as wide as the loaded ones below it. */}
        <PhoneHeader accountState="loading" homeHref="#home" wallet={null} />
        <PhoneHeader accountState="signed-in" homeHref="#home" status={<PhoneStatusExample />} walletSwitcher={<AddressPill />}
          wallet={{ value: "$171", today: null }} />
        <PhoneHeader accountState="signed-in" homeHref="#home" status={<PhoneStatusExample />} walletSwitcher={<AddressPill />}
          wallet={{ value: "$14,251", today: { text: "+0.68%", dir: "up" } }} />
        <PhoneHeader accountState="signed-in" homeHref="#home" status={<PhoneStatusExample />} walletSwitcher={<AddressPill />}
          wallet={{ value: "$1,284,000,000.75", today: { text: "\u221277.88%", dir: "down" } }} />
      </>
    ),
  },
  {
    // No board frame draws a signed-out header: Sign in takes the pill's place, in its style.
    id: "phone-header-signed-out",
    title: "Header, signed out",
    frame: "phone",
    height: 60,
    render: () => <PhoneHeader accountState="guest" homeHref="#home" wallet={null} />,
  },
];

export default examples;
