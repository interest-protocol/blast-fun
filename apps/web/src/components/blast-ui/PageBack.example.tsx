import { BackLink, PageBack } from "./PageBack.tsx";
import { DesktopHeader } from "./blocks/home/desktop/DesktopHeader.tsx";
import { PhoneHeader } from "./blocks/home/phone/PhoneHeader.tsx";
import type { KitExample } from "./kit/catalog/example.ts";

const examples: KitExample[] = [
  { id: "return-coin", title: "Coin from Trending", frame: "desktop", height: 128,
    render: () => <DesktopHeader buy={null} account={null} lead={<BackLink header href="/" label="Trending" />} /> },
  { id: "return-phone", title: "Phone return to Launches", frame: "phone", height: 112,
    render: () => <PhoneHeader homeHref="/" wallet={null} lead={<BackLink header href="/" label="Launches" />} /> },
  { id: "return-profile", title: "Connections to profile", frame: "both",
    render: () => <PageBack parent={{ href: "/@raven", label: "@raven" }} fixedParent /> },
];

export default examples;
