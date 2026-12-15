import type { KitExample } from "#web/components/blast-ui/kit/catalog/example.ts";
import { diagnosticMessage, publicErrorCopy } from "#web/lib/errors.ts";
import { TradeUnavailableNotice } from "./TradeUnavailableNotice.tsx";

const examples: KitExample[] = [
  { id: "coin-trade-unavailable", title: "Trading unavailable", frame: "both", render: () => <TradeUnavailableNotice reason="Trading is not enabled for this session." /> },
  { id: "coin-trade-diagnostic", title: "Trading unavailable with an error code", frame: "both", render: () => <TradeUnavailableNotice reason={diagnosticMessage(publicErrorCopy("trade_coin_mismatch"), { code: "trade_coin_mismatch" })} /> },
];

export default examples;
