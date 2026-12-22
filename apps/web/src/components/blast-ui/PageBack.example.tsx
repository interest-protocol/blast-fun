import { BackBar, BackLink, PageBack } from "./PageBack.tsx";
import { PageHeader } from "./PageHeader.tsx";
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
  { id: "return-title", title: "Above a page title", frame: "both",
    render: () => <><BackBar href="/@raven" label="@raven" /><PageHeader title="Followers" sub="128" /></> },
  { id: "return-title-screen", title: "Above a screen that starts with its title", frame: "both",
    render: () => <><BackBar href="/competitions" label="Competitions" /><div><PageHeader title="Competition" /></div></> },
];

export default examples;
