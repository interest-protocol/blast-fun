import { BackBar, BackButton, BackLink, PageBack } from "./PageBack.tsx";
import { PageHeader } from "./PageHeader.tsx";
import { HelmetMark } from "./Icons.tsx";
import { RouteLink } from "./NavigationLink.tsx";
import { ServiceWarningExample } from "./PageBack.example.client.tsx";
import { HeaderBarExample } from "./blocks/home/desktop/example-bar.tsx";
import { PhoneHeader } from "./blocks/home/phone/PhoneHeader.tsx";
import type { KitExample } from "./kit/catalog/example.ts";
import styles from "./PageBack.example.module.css";

const helmet = <RouteLink aria-label="Blast home" href="/"><HelmetMark /></RouteLink>;
const LONG = "@thunderbolt_maya_of_the_seven_seas";

const examples: KitExample[] = [
  { id: "return-coin", title: "Coin from Trending", frame: "desktop", height: 128,
    render: () => <HeaderBarExample lead={<>{helmet}<BackLink header href="/" label="Trending" /></>} /> },
  { id: "return-coin-long", title: "Worst case: a long page name is cut, never pushing the buttons on the right", frame: "desktop", height: 128,
    render: () => <HeaderBarExample lead={<>{helmet}<BackLink header href="/" label={LONG} /></>} /> },
  { id: "return-phone", title: "Phone return to Launches", frame: "phone", height: 112,
    render: () => <PhoneHeader accountState="guest" homeHref="/" wallet={null} lead={<BackLink header href="/" label="Launches" />} /> },
  { id: "return-phone-full", title: "Worst case: a way back, a service warning and the longest balance", frame: "phone", height: 112,
    render: () => <PhoneHeader accountState="signed-in" homeHref="/" lead={<BackLink header href="/" label={LONG} />}
      status={<ServiceWarningExample />}
      wallet={{ value: "$888,888", hasUnpricedAssets: true, today: { text: "\u221277%", dir: "down" } }} /> },
  { id: "return-profile", title: "Connections to profile", frame: "both",
    render: () => <PageBack parent={{ href: "/@raven", label: "@raven" }} fixedParent /> },
  { id: "return-title", title: "Above a page title", frame: "both",
    render: () => <><BackBar href="/@raven" label="@raven" /><PageHeader title="Followers" sub="128" /></> },
  { id: "return-title-screen", title: "Above a screen that starts with its title", frame: "both",
    render: () => <><BackBar href="/competitions" label="Competitions" /><div><PageHeader title="Competition" /></div></> },
  { id: "return-centred", title: "Centred under a card, as on the sign-in page: the whole word shows", frame: "both",
    render: () => <div className={styles.centred}><div><PageBack parent={{ href: "/", label: "Home" }} fixedParent /></div></div> },
  { id: "return-arrow", title: "The arrow alone, at the start of a phone's coin header", frame: "phone",
    render: () => <PageBack arrow parent={{ href: "/", label: "Home" }} fixedParent /> },
  { id: "return-button", title: "Inside a drawer, a sheet or a panel: named, arrow only, off", frame: "both",
    render: () => <><div><BackButton label="Map" /></div><div><BackButton /></div><div><BackButton disabled /></div></> },
];

export default examples;
