import { BlastMenu, BlastMenuRadioGroup, BlastMenuRadioItem, BlastMenuTrigger } from "#web/components/blast-ui/BlastMenu.tsx";
import { DisclosureButton } from "#web/components/blast-ui/kit/DisclosureButton.tsx";
import { CheckIcon } from "#web/components/blast-ui/Icons.tsx";

import { BridgeLogo } from "./BridgeLogo.tsx";
import { BRIDGE_CHAINS, type BridgeChain } from "./bridge-config.ts";
import { CHAINS } from "./bridge-model.ts";
import styles from "./bridge.module.css";

export function ChainChoice({ chain, disabled, onChange, side }: Readonly<{ chain: BridgeChain; side: "From" | "To"; disabled: boolean; onChange: (chain: BridgeChain) => void }>) {
  const chosen = CHAINS[chain];
  return (
    <BlastMenu
      className={styles.chainMenu}
      label={`${side} chain`}
      placement={() => ({ side: "bottom", align: "start", sideOffset: 6, avoid: "shift", originX: "1.5rem" })}
      trigger={
        <BlastMenuTrigger
          aria-label={`${side} ${chosen.label}. Change chain`}
          className={styles.chainPick}
          disabled={disabled}
          render={<DisclosureButton leadingIcon={<BridgeLogo size={16} src={chosen.logo} />}>{chosen.label}</DisclosureButton>}
        />
      }
    >
      <BlastMenuRadioGroup className={styles.chainGrid} onValueChange={(next) => {
        const chain = BRIDGE_CHAINS.find((key) => key === next);
        if (chain) onChange(chain);
      }} value={chain}>
        {BRIDGE_CHAINS.map((key) => (
          <BlastMenuRadioItem closeOnClick className={styles.chainOption} key={key} label={CHAINS[key].label} onClick={key === chain ? () => onChange(key) : undefined} value={key}>
            <BridgeLogo size={24} src={CHAINS[key].logo} />
            <b>{CHAINS[key].label}</b>
            {key === chain ? <CheckIcon strokeWidth={2.6} /> : null}
          </BlastMenuRadioItem>
        ))}
      </BlastMenuRadioGroup>
    </BlastMenu>
  );
}
