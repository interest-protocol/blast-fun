"use client";

import { CameraIcon, CopyIcon, DownloadIcon } from "../../Icons.tsx";
import { IconButton } from "../../kit/IconButton.tsx";
import { KitMenu, KitMenuItem, KitMenuPopup, KitMenuTrigger } from "../../kit/KitPopover.tsx";
import menu from "./ChartMenu.module.css";

/** Saves the chart as a picture, as it stands on screen. */
export function ChartPictureMenu({ download, copy, disabled, className }: Readonly<{ download: () => void; copy: () => void; disabled?: boolean; className?: string }>) {
  return <KitMenu>
    <KitMenuTrigger render={<IconButton tone="muted" size="sm" disabled={disabled} className={className} title="Save picture" aria-label="Save picture"><CameraIcon size={18} /></IconButton>} />
    <KitMenuPopup className={menu.menu} aria-label="Save picture">
      <KitMenuItem icon={<DownloadIcon />} onClick={download}>Download image</KitMenuItem>
      <KitMenuItem icon={<CopyIcon />} onClick={copy}>Copy image</KitMenuItem>
    </KitMenuPopup>
  </KitMenu>;
}
