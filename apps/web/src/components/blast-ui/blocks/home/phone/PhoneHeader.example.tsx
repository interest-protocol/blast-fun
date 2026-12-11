import type { KitExample } from "../../../kit/catalog/example.ts";
import { Chip } from "../../../kit/Chip.tsx";
import { WalletIcon } from "../../../kit/icons.tsx";
import { PhoneHeader } from "./PhoneHeader.tsx";

/** The app's wallet switcher stands in as the board's address pill. */
function AddressPill() {
  return <Chip aria-label="Wallets, active: 0x7a3f…c91e" num><WalletIcon />0x7a3f…c91e</Chip>;
}

const examples: KitExample[] = [
  {
    // The phone board's first frame: $14,251, up $96.40 today, no unread.
    id: "phone-header",
    title: "Header, signed in",
    frame: "phone",
    height: 60,
    render: () => (
      <PhoneHeader homeHref="#home" notificationsHref="#notifications" wallet={{ value: "$14,251", today: { text: "+0.68%", dir: "up" } }} />
    ),
  },
  {
    id: "phone-header-down-unread",
    title: "Header, a red day, unread notifications",
    frame: "phone",
    height: 60,
    render: () => (
      <PhoneHeader homeHref="#home" notificationsHref="#notifications" unread wallet={{ value: "$1,204,880", today: { text: "−1.15%", dir: "down" } }} />
    ),
  },
  {
    id: "phone-header-worst",
    title: "Worst case: a nine-figure wallet, a nine-figure day, no day read yet",
    frame: "phone",
    height: 120,
    render: () => (
      <>
        <PhoneHeader homeHref="#home" notificationsHref="#notifications" unread
          wallet={{ value: "$1,284,000,000.75", today: { text: "\u221277.88%", dir: "down" } }} />
        <PhoneHeader homeHref="#home" notificationsHref="#notifications" wallet={{ value: "$0.00", today: null }} />
      </>
    ),
  },
  {
    // Jose's own account, 2026-12-11: a short total and no 24-hour move yet. The pill must hug the
    // figure instead of reserving a fixed 8rem for a move that is not there.
    id: "phone-header-switcher",
    title: "Header with the wallet switcher: a short total, a long total, and no day read yet",
    frame: "phone",
    height: 180,
    render: () => (
      <>
        <PhoneHeader accountState="signed-in" homeHref="#home" notificationsHref="#notifications" walletSwitcher={<AddressPill />}
          wallet={{ value: "$171", today: null }} />
        <PhoneHeader accountState="signed-in" homeHref="#home" notificationsHref="#notifications" walletSwitcher={<AddressPill />}
          wallet={{ value: "$14,251", today: { text: "+0.68%", dir: "up" } }} />
        <PhoneHeader accountState="signed-in" homeHref="#home" notificationsHref="#notifications" unread walletSwitcher={<AddressPill />}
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
    render: () => <PhoneHeader homeHref="#home" notificationsHref="#notifications" wallet={null} />,
  },
];

export default examples;
