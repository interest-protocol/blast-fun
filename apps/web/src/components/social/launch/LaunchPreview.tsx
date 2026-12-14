"use client";

import { kitSlots } from "#web/components/blast-ui/kit/board-slots.ts";
import { useId, useState } from "react";
import { normalizeTelegram, normalizeXHandle, normalizeSaleLink } from "@blast/core/modules/social/sales/validate.ts";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import { CoinPostQuantumMark } from "#web/components/blast-ui/CoinPostQuantumMark.tsx";
import { EyeIcon } from "#web/components/blast-ui/Icons.tsx";
import { Sheet, SheetClose, SheetHeading } from "#web/components/blast-ui/Sheet.tsx";
import { Tile } from "#web/components/blast-ui/kit/Tile.tsx";
import { LinkGlyph } from "#web/components/blast-ui/blocks/home/phone/phone-icons.tsx";
import { CoinMark } from "../create/fields";
import { selectedPostQuantum, type LaunchState } from "./launch-store";
import { lcx, launchSlots } from "./lcx";

export function LaunchPreview({ state }: Readonly<{ state: LaunchState }>) {
  const title = useId();
  const [open, setOpen] = useState(false);
  const empty = !(state.draft.name.trim() || state.draft.symbol || state.logoUrl || state.logoPreview);
  const close = () => setOpen(false);
  return <>
    <KitButton aria-haspopup="dialog" className={lcx(launchSlots.preview)} disabled={empty} onClick={() => setOpen(true)}
      title={empty ? "Add a logo, name or ticker to preview" : "Preview on Home"} variant="text">
      <EyeIcon aria-hidden="true" />Preview
    </KitButton>
    <Sheet className={kitSlots.thickGlass} labelledBy={title} onRequestClose={close} open={open}>
      <SheetClose onClick={close} />
      <SheetHeading id={title} title="Home preview" />
      <PreviewIdentity state={state} />
    </Sheet>
  </>;
}

/** Home’s tile, ticker and links. The market figures only exist after launch. */
export function PreviewIdentity({ state }: Readonly<{ state: LaunchState }>) {
  const { draft } = state;
  const x = normalizeXHandle(draft.x_handle);
  const telegram = normalizeTelegram(draft.telegram);
  const site = normalizeSaleLink(draft.site);
  const links = [
    ["x", "X", x.ok && x.value && "https://x.com/" + x.value],
    ["telegram", "Telegram", telegram.ok && telegram.value && "https://t.me/" + telegram.value],
    ["web", "Website", site.ok && site.value],
  ] as const;
  const logo = state.logoPreview ?? state.logoUrl;
  return <div className={lcx("lc-coin")}>
    {state.logoPreview ? <CoinMark draft={draft} logo={state.logoPreview} size="s46" /> :
      logo && <Tile decorative src={logo} symbol={draft.symbol || draft.name} />}
    <b title={draft.name}>{draft.symbol || draft.name.trim()}</b>
    {selectedPostQuantum(state) && <CoinPostQuantumMark />}
    <div className={lcx("lc-social")}>
      {links.map(([kind, label, href]) => href ? (
        <a aria-label={label} href={href} key={kind} rel="noopener noreferrer" target="_blank" title={href}><LinkGlyph kind={kind} /></a>
      ) : null)}
    </div>
  </div>;
}
