import { bcs } from "@mysten/sui/bcs";
import { USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { ADMIN_TYPE, AFTERMATH_PACKAGE, REGISTRY } from "@blast/core/modules/perps/aftermath/contract.ts";
import { stopHash } from "@blast/core/modules/perps/aftermath/stops.ts";
import { closeTransaction, flipTransaction, openTransaction, stopTransaction } from "@blast/server/modules/social/app-orders/perps/aftermath/transactions.ts";
import { clientNumber, limitCloseTransaction, limitOpenTransaction } from "@blast/server/modules/social/app-orders/perps/aftermath/waiting-orders.ts";

import {
  ACCOUNT, CLOSE_SEEN, CLOSING, closing, DAY, EXISTING, G, HOLDS, MORE_LEAVES, newStop, NOW, OPENING, OPEN_SEEN, opening, order, OTHER_POSITION, sampleFile, seen, SENDER, stopOf,
  SUI_MARKET, TICKET, type Refusal, type Sample,
} from "./aftermath.ts";

/** Samples of trades that pay Blast 0.05% of the size. The partner number is invented. */

const PARTNER = 4_242;
const FEE = { integratorId: PARTNER, fee: 500_000 } as const;
const u32 = (value: number) => bcs.u32().serialize(value).toBytes();
const shows = (allows: boolean) => ({ fee: { partner: PARTNER, billionths: FEE.fee, allows: allows ? FEE.fee : null } });
/** Without the one that puts a fee into a trade that shows none. */
const others = (refusals: readonly Refusal[]) => refusals.filter(({ check }) => check !== "fee");

const pays = (trades = 1): readonly Refusal[] => Array.from({ length: trades }, (_, nth): readonly Refusal[] => {
  const which = trades > 1 ? `, in trade ${nth + 1}` : "";
  return [
    { name: `a higher fee than shown${which}`, check: "fee", change: (_data, { set }) => { set("create_integrator_info", 1, u32(5_000_000), nth); } },
    { name: `the fee goes to somebody else${which}`, check: "fee", change: (_data, { set }) => { set("create_integrator_info", 0, u32(66), nth); } },
  ];
}).flat();
const allows: readonly Refusal[] = [
  { name: "a higher most is allowed than shown", check: "fee_approval", change: (_, { set }) => { set("add_integrator_config", 4, u32(10_000_000)); } },
  { name: "somebody else is allowed a fee", check: "fee_approval", change: (_, { set }) => { set("add_integrator_config", 3, u32(66)); } },
];
/** For an account that allowed Blast's fee before. */
const allowsMore: readonly Refusal[] = [{ name: "somebody else is allowed a fee too", check: "fee_approval", change: (_, { add, shared, pure }) => {
  add({ $kind: "MoveCall", MoveCall: {
    package: AFTERMATH_PACKAGE, module: "account", function: "add_integrator_config", typeArguments: [USDC_COIN_TYPE, ADMIN_TYPE],
    arguments: [shared(ACCOUNT.account), shared(ACCOUNT.cap), shared(REGISTRY), pure(u32(66)), pure(u32(10_000_000))],
  } });
} }];
/** The hash and the proof agree, and only the screen says otherwise. */
const stopPays = (call: string, at: number): readonly Refusal[] => [
  ["the stop will take a higher fee than shown", { ...FEE, fee: 5_000_000 }], ["the stop's fee goes to somebody else", { ...FEE, integratorId: 66 }],
].map(([name, fee]) => {
  const proof = stopOf({ fee: fee as typeof FEE });
  return { name: name as string, check: "stop_fee", proof, change: (_, { set }) => { set(call, at, bcs.vector(bcs.u8()).serialize(stopHash(proof)).toBytes()); } };
});

const ORDER_ID = "0191f3a4-5b6c-7d8e-9f00-112233445577";
const EXPIRES = Number(NOW + 7n * DAY);
const TERMS = { orderId: ORDER_ID, mode: "standard", expiresAtMs: EXPIRES } as const;
const waitsAt = (price: string) => ({ worst_price: price, order_type: 0, limit_price: price, order_id: ORDER_ID, client_number: String(clientNumber(ORDER_ID)), expires_at_ms: EXPIRES });
const waiting = (refusals: readonly Refusal[]) => others(refusals).filter(({ check }) => check !== "order_type");
const stop = stopOf({ fee: FEE });
const stopSeen = { stop_loss_usd: "0.5000", take_profit_usd: "0.7000" };

const SAMPLES: readonly Sample[] = [
  {
    file: "sui-aftermath-fee-first-trade", name: "First trade with Blast's fee: allows it once, opens a long and sets a stop that pays it too", partner: PARTNER, pays: true, money: { pay: 20_000_000n }, stop,
    tx: () => openTransaction({ ...OPENING, account: null, holds: null, fee: FEE, approveFee: FEE, stop }),
    perp: seen("open", { ...OPEN_SEEN, account_id: null, key_id: null, new_account: true, holds: null, ...stopSeen, ...shows(true) }),
    refuse: [...others(opening(true)), MORE_LEAVES, ...newStop, ...pays(), ...allows, ...stopPays("create_stop_order_ticket", 7)],
  },
  {
    file: "sui-aftermath-fee-open", name: "Open a long with a fee that the account allowed before", partner: PARTNER, pays: true, money: { pay: 20_000_000n },
    tx: () => openTransaction({ ...OPENING, fee: FEE }), perp: seen("open", { ...OPEN_SEEN, ...shows(false) }), refuse: [...EXISTING, ...others(opening(true)), MORE_LEAVES, OTHER_POSITION, ...pays(), ...allowsMore],
  },
  {
    file: "sui-aftermath-fee-close", name: "Close all of a long and pay Blast's fee", partner: PARTNER, money: { receive: 18_950_000n },
    tx: () => closeTransaction({ ...CLOSING, fee: FEE, returns: { of: "all", least: 18_950_000n }, cancelTickets: [TICKET], cancelOrders: [] }),
    perp: seen("close", { ...CLOSE_SEEN, share_bps: 10_000, cancel_tickets: [TICKET], ...shows(false) }), refuse: [...EXISTING, ...others(closing(true)), ...pays(), ...allowsMore],
  },
  {
    file: "sui-aftermath-fee-flip", name: "Turn a long into a short, allow Blast's fee and pay it on both trades", partner: PARTNER, pays: true, money: { pay: 1_000_000n },
    tx: () => flipTransaction({ ...CLOSING, fee: FEE, approveFee: FEE, leverage: 5, holds: HOLDS, add: 1_000_000n, stop: null, cancelTickets: [TICKET], cancelOrders: [] }),
    perp: seen("flip", { ...CLOSE_SEEN, new_size: "100000000000", margin: "1000000", leverage: 5, holds: String(HOLDS), cancel_tickets: [TICKET], ...shows(true) }),
    refuse: [...EXISTING, MORE_LEAVES, OTHER_POSITION, ...others(order(false)), ...pays(2), ...allows],
  },
  {
    file: "sui-aftermath-fee-limit-open", name: "Place a buy that waits and pays Blast's fee when it fills", partner: PARTNER, pays: true, money: { pay: 20_000_000n },
    tx: () => limitOpenTransaction({ ...OPENING, ...TERMS, worstPrice: 550_000_000n, fee: FEE, approveFee: FEE }),
    perp: seen("limit_open", { ...OPEN_SEEN, ...waitsAt("550000000"), ...shows(true) }), refuse: [...EXISTING, ...waiting(opening(true)), MORE_LEAVES, OTHER_POSITION, ...pays(), ...allows],
  },
  {
    file: "sui-aftermath-fee-limit-close", name: "Place a sell that closes half of a long and pays Blast's fee when it fills", partner: PARTNER, money: {},
    tx: () => limitCloseTransaction({ ...OPENING, ...TERMS, account: ACCOUNT, size: 50n * G, worstPrice: 700_000_000n, fee: FEE }),
    perp: seen("limit_close", { size: "50000000000", ...waitsAt("700000000"), ...shows(false) }), refuse: [...EXISTING, ...waiting(order(false)), ...pays(), ...allowsMore],
  },
  {
    file: "sui-aftermath-fee-set-stop", name: "Set a stop that pays Blast's fee when it runs", partner: PARTNER, money: {}, stop,
    tx: () => stopTransaction({ sender: SENDER, account: ACCOUNT, set: { ticket: null, stop, market: SUI_MARKET, holds: HOLDS }, cancelTickets: [] }),
    perp: seen("set_stop", { ticket_id: null, ...stopSeen, holds: String(HOLDS), ...shows(false) }), refuse: [...EXISTING, OTHER_POSITION, ...newStop, ...stopPays("create_stop_order_ticket", 7), ...allowsMore],
  },
];

export async function feeSamples(): Promise<ReadonlyMap<string, object>> {
  return new Map(await Promise.all(SAMPLES.map(async (sample) => [sample.file, await sampleFile(sample)] as const)));
}
