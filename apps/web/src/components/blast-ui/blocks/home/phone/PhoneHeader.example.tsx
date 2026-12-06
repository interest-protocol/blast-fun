import { PARTIAL_BALANCE_NOTE } from "../../../account-balance-model.ts";
import type { KitExample } from "../../../kit/catalog/example.ts";
import { PhoneHeader } from "./PhoneHeader.tsx";

const examples: KitExample[] = [
  {
    // The phone board's first frame: $14,251, up $96.40 today, no unread.
    id: "phone-header",
    title: "Header, signed in",
    frame: "phone",
    height: 60,
    render: () => (
      <PhoneHeader homeHref="#home" notificationsHref="#notifications" wallet={{ value: "$14,251", today: { text: "+$96.40", dir: "up" } }} />
    ),
  },
  {
    id: "phone-header-down-unread",
    title: "Header, a red day, unread notifications",
    frame: "phone",
    height: 60,
    render: () => (
      <PhoneHeader homeHref="#home" notificationsHref="#notifications" unread wallet={{ value: "$1,204,880", today: { text: "−$2,310.00", dir: "down" } }} />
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
          wallet={{ value: "$1,284,000,000.75", today: { text: "\u2212$999,999,999.00", dir: "down" } }} />
        <PhoneHeader homeHref="#home" notificationsHref="#notifications" wallet={{ value: "$0.00", today: null }} />
      </>
    ),
  },
  {
    id: "phone-header-partial",
    title: "Header, a total that leaves an unpriced holding out",
    frame: "phone",
    height: 120,
    render: () => (
      <>
        <PhoneHeader homeHref="#home" notificationsHref="#notifications"
          wallet={{ value: "$227", today: { text: "+$1.20", dir: "up" }, partial: PARTIAL_BALANCE_NOTE }} />
        <PhoneHeader homeHref="#home" notificationsHref="#notifications" unread
          wallet={{ value: "$1,284,000,000.75", today: { text: "\u2212$999,999,999.00", dir: "down" }, partial: PARTIAL_BALANCE_NOTE }} />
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
