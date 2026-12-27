"use client";

import { usePublicPathname } from "#web/components/ui-libraries/use-public-pathname.ts";

import { NextIcon } from "../../../Icons.tsx";
import { KitButtonLink } from "../../../kit/KitButton.tsx";
import { TRADE_PATH } from "../../../nav.ts";

/** From the quick look at the wallet to the page with every order, coin and chart. Not shown on that page, or in a build without it. */
export function PortfolioPageLink({ onFollow }: Readonly<{ onFollow: () => void }>) {
  const here = usePublicPathname() === TRADE_PATH;
  if (!TRADE_PATH || here) return null;
  return <KitButtonLink block href={TRADE_PATH} onClick={onFollow}>Open portfolio page <NextIcon size={16} /></KitButtonLink>;
}
