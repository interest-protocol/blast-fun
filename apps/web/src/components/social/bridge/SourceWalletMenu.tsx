"use client";

import { useRef, type RefObject } from "react";

import { shortAddress } from "@blast/core/web/format.ts";

import { BlastMenu, BlastMenuItem, BlastMenuRadioGroup, BlastMenuRadioItem, BlastMenuSeparator, BlastMenuTrigger } from "#web/components/blast-ui/BlastMenu.tsx";
import { DisclosureButton } from "#web/components/blast-ui/kit/DisclosureButton.tsx";
import { CheckIcon } from "#web/components/blast-ui/Icons.tsx";

import styles from "./bridge.module.css";
import { BridgeLogo } from "./BridgeLogo.tsx";

/** One wallet account Bridge can send from. `name` is the wallet's own name. */
export type WalletOption = Readonly<{ id: string; address: string; name: string; icon: string | null }>;

export type WalletOptions = Readonly<{ current: WalletOption | null; options: readonly WalletOption[] }>;

/**
 * The wallet that pays, on the source chain's side only: switch to another
 * connected one, connect another, or disconnect this one. The Blast wallet that
 * receives is never listed here.
 */
export function SourceWalletMenu({ current, options, disabled, onChoose, onConnect, onDisconnect, fallbackFocus, label = "From wallet" }: Readonly<{
  current: WalletOption;
  label?: string;
  options: readonly WalletOption[];
  disabled: boolean;
  onChoose: (id: string) => void;
  onConnect: () => void;
  onDisconnect: () => void;
  /** Where focus goes when disconnecting the only wallet removes this menu's button. */
  fallbackFocus: RefObject<HTMLButtonElement | null>;
}>) {
  const leaving = useRef(false);
  return (
    <BlastMenu
      className={styles.chainMenu}
      finalFocus={() => {
        const left = leaving.current;
        leaving.current = false;
        return left ? fallbackFocus.current : true;
      }}
      label={label}
      placement={() => ({ side: "bottom", align: "end", sideOffset: 6, avoid: "flip", originX: "calc(100% - 1.5rem)" })}
      trigger={
        <BlastMenuTrigger
          aria-label={`${current.name} ${shortAddress(current.address)}. Change wallet`}
          className={styles.walletPick}
          disabled={disabled}
          render={<DisclosureButton leadingIcon={<BridgeLogo size={16} src={current.icon} />}>
            {/* A narrow phone shows the address's last four; the label keeps the wallet's name and short address. */}
            <span className={styles.walletFull}>{shortAddress(current.address)}</span>
            <span className={styles.walletTail}>…{current.address.slice(-4)}</span>
          </DisclosureButton>}
        />
      }
    >
      <BlastMenuRadioGroup onValueChange={(id: string) => onChoose(id)} value={current.id}>
        {options.map((option) => (
          <BlastMenuRadioItem closeOnClick className={styles.chainOption} key={option.id} label={option.name} value={option.id}>
            <BridgeLogo size={24} src={option.icon} />
            <span className={styles.walletName}><b>{option.name}</b><small>{shortAddress(option.address)}</small></span>
            {option.id === current.id ? <CheckIcon strokeWidth={2.6} /> : null}
          </BlastMenuRadioItem>
        ))}
      </BlastMenuRadioGroup>
      <BlastMenuSeparator className={styles.walletRule} />
      <BlastMenuItem className={styles.chainOption} closeOnClick onClick={onConnect}>Connect another wallet</BlastMenuItem>
      <BlastMenuItem
        className={styles.chainOption}
        closeOnClick
        onClick={() => {
          leaving.current = options.every((option) => option.name === current.name);
          onDisconnect();
        }}
      >
        Disconnect {current.name}
      </BlastMenuItem>
    </BlastMenu>
  );
}
