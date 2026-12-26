"use client";

import { usePublicPathname } from "#web/components/ui-libraries/use-public-pathname.ts";
import { NotFoundPanel, type MissingThing } from "#web/components/blast-ui/NotFoundPanel.tsx";

const LAUNCH = { href: "/launch", label: "Launch a coin" } as const;

/** A profile's address is `/@name`; the server knows it by the route behind it, `/crew/name`. */
const MISSING: readonly (readonly [RegExp, MissingThing])[] = [
  [/^\/(@|crew\/)/, { title: "Nobody here", hint: "No one on Blast has this name. Check the spelling.", next: { href: "/leaderboard", label: "Top traders" } }],
  [/^\/coin\//, { title: "Coin not found", hint: "A new coin can take a few seconds to show up.", next: LAUNCH }],
  [/^\/p\//, { title: "Post not found", hint: "It was deleted, or the link is wrong.", next: { href: "/leaderboard", label: "Top traders" } }],
  [/^\/presale\//, { title: "Presale not found", hint: "Check the link and try again.", next: LAUNCH }],
  [/^\/vesting\//, { title: "Vesting not found", hint: "A new vesting can take a few seconds to show up.", next: { href: "/vesting", label: "All vestings" } }],
];

/** The words that fit the address, or null for an address that names nothing we know. */
export function missingAt(path: string | null): MissingThing | undefined {
  return MISSING.find(([at]) => at.test(path ?? ""))?.[1];
}

export function MissingPage() {
  return <NotFoundPanel missing={missingAt(usePublicPathname())} />;
}
