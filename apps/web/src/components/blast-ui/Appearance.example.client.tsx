"use client";

import { HomeAppearanceMenu } from "#web/components/blast-ui/controls.ts";
import { useContext } from "react";
import { HomeAppearance } from "./Appearance.tsx";
import { KitButton } from "./kit/KitButton.tsx";

function Controls() {
  const show = useContext(HomeAppearanceMenu);
  return <>
    <KitButton onClick={() => show?.("theme")}>Theme</KitButton>
    <KitButton onClick={() => show?.("guide")}>Home guide</KitButton>
  </>;
}

export function Example() {
  return <HomeAppearance active><Controls /></HomeAppearance>;
}
