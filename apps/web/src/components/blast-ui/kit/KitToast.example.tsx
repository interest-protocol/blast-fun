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
              <KitToastStrong>
                <span className="sc-interp">MOON</span>
              </KitToastStrong>{" "}
              for <span className="sc-interp">10 SUI</span>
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
              <span className="sc-interp">Bought</span>{" "}
              <KitToastStrong>
                <span className="sc-interp">MOON</span>
              </KitToastStrong>{" "}
              for <span className="sc-interp">2 SUI</span>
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
];

export default examples;
