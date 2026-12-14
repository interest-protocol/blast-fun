import type { KitExample } from "../../../kit/catalog/example.ts";
import { EXAMPLE_AVATAR } from "../example-avatar.ts";
import { ShellExample } from "../../../AppShell.example.client.tsx";
import { RailExample } from "./example-bar.tsx";

const examples: KitExample[] = [
  {
    // The board's rail on Home, signed in.
    id: "desktop-rail",
    title: "Rail (board)",
    frame: "desktop",
    height: 900,
    render: () => <RailExample />,
  },
  {
    // Both data cases for the profile ball: a reader with a picture here, the glyph in the others.
    id: "desktop-rail-picture",
    title: "Rail, reader with a profile picture",
    frame: "desktop",
    height: 900,
    render: () => <RailExample avatar={EXAMPLE_AVATAR} />,
  },
  {
    // Keep the old catalog link pointing to the utilities that replaced More.
    id: "desktop-rail-more",
    title: "Home utilities and links",
    frame: "desktop",
    height: 900,
    render: () => <ShellExample home />,
  },
  {
    id: "desktop-rail-search",
    title: "Rail on Search, signed out (no profile ball)",
    frame: "desktop",
    height: 900,
    render: () => <RailExample active="search" signedOut />,
  },
];

export default examples;
