import type { KitExample } from "./catalog/example.ts";
import { BellIcon } from "./icons-overlay.tsx";
import { LiveToast } from "./KitToast.example.client.tsx";
import { KitToastStrong } from "./KitToast.tsx";

const examples: KitExample[] = [
  {
    // Phone Home after a quick buy: the full-width toast above the quick-buy bar, with View.
    id: "toast-bought-phone",
    title: "Bought toast, phone",
    frame: "phone",
    height: 844,
    render: () => (
      <LiveToast
        content={{
          text: (
            <>
              Bought{" "}
              <KitToastStrong>MOON</KitToastStrong>{" "}
              for 10 SUI
            </>
          ),
          num: true,
          action: { label: "View", href: "#coin" },
        }}
        lg
        phoneOffset={140}
      />
    ),
  },
  {
    // Desktop Home after a quick buy: the toast centred above the bottom bar.
    id: "toast-bought-desktop",
    title: "Bought toast, desktop",
    frame: "desktop",
    height: 300,
    render: () => (
      <LiveToast
        content={{
          text: (
            <>
              Bought{" "}
              <KitToastStrong>MOON</KitToastStrong>{" "}
              for 2 SUI
            </>
          ),
          num: true,
          action: { label: "View", href: "#coin" },
        }}
        lg={false}
        offset={70}
      />
    ),
  },
  {
    // Phone: a reminder set on an upcoming launch.
    id: "toast-remind-phone",
    title: "Reminder toast, phone",
    frame: "phone",
    height: 844,
    render: () => (
      <LiveToast
        content={{
          icon: <BellIcon className="ok" />,
          text: (
            <>
              We&apos;ll tell you when <KitToastStrong>ROCKET</KitToastStrong> opens
            </>
          ),
        }}
        lg
        phoneOffset={140}
      />
    ),
  },
  {
    // A buy that did not land: the red glyph (ours; the board draws no failed toast).
    id: "toast-failed",
    title: "Failed toast",
    frame: "both",
    height: 300,
    render: () => <LiveToast content={{ tone: "err", text: "Buy failed" }} offset={70} />,
  },
  {
    // A Home quick sell stopped before signing: two lines of recovery copy beside a Dismiss of the usual size; the code stays out of the toast.
    id: "toast-failed-long-desktop",
    title: "Failed toast, long, desktop",
    frame: "desktop",
    height: 300,
    render: () => (
      <LiveToast
        content={{ tone: "err", text: "Blast couldn’t read the latest on-chain state. Nothing was signed. Try again shortly. Code: fresh-read-unavailable." }}
        lg={false}
        offset={70}
      />
    ),
  },
  {
    id: "toast-failed-long-phone",
    title: "Failed toast, long, phone",
    frame: "phone",
    height: 844,
    render: () => (
      <LiveToast
        content={{ tone: "err", text: "Blast couldn’t read the latest on-chain state. Nothing was signed. Try again shortly. Code: fresh-read-unavailable." }}
        lg
        phoneOffset={140}
      />
    ),
  },
];

export default examples;
