import toolbar from "#web/components/blast-ui/kit/Toolbar.module.css";
import { SegTabs } from "#web/components/blast-ui/kit/Seg.tsx";
import type { TradeDirection } from "./curve-adapter.ts";

export function TradeDirectionTabs({ prefix, direction, setDirection }: Readonly<{
  prefix: string;
  direction: TradeDirection;
  setDirection: (value: TradeDirection) => void;
}>) {
  return (
    <SegTabs<TradeDirection>
      aria-label="Trade direction"
      className={toolbar.control}
      size="lg"
      value={direction}
      onValueChange={setDirection}
      items={(["buy", "sell"] as const).map(value => ({
        value,
        label: value === "buy" ? "Buy" : "Sell",
        id: `${prefix}-tab-${value}`,
        "aria-controls": `${prefix}-panel-${value}`,
      }))}
    />
  );
}
