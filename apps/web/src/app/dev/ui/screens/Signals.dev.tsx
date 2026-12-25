"use client";

import { useState } from "react";
import { KitDefs } from "#web/components/blast-ui/kit/icons-coin.tsx";
import { SignInLink } from "#web/components/social/SignInGate.tsx";
import { account, BUSY, coin, COINS, DAY, EMPTY, hex, HOUR, MINUTE, note, NOW, trade } from "#web/components/social/signals/signals.example-data.ts";
import {
  claimTotal, crowdBuy, crowdToDo, devSales, doNow, itemsOf, personWeek, saleToDo, signalGroups, signalItems, signalPeople, signalRow, signalWords, type OwnSignal, type SignalItem, type SignalKind, type SignalMark, type ToDo,
} from "#web/components/social/signals/signals-model.ts";
import { BuyBolt, DoButton, SignalsView, type SignalsViewProps } from "#web/components/social/signals/SignalsView.tsx";

const markOf = ({ coin_key, coin_type, symbol }: ReturnType<typeof coin>): SignalMark => ({ key: coin_key, coinType: coin_type, symbol, icon: null });
const claim = (id: string, of: ReturnType<typeof coin>, name: string, detail: string, usd: number | null, floor = false): ToDo =>
  ({ key: id, isNew: false, mark: markOf(of), name, detail, usd, floor, href: "/claims", act: { kind: "open" } });
const CLAIMS = [
  claim("fees", COINS.FERRO, "Creator fees", "12.5 SUI + 3.1M FERRO", 41, true), claim("tokens", COINS.PUFF, "Presale tokens", "You put in $26", null, true),
  claim("caps", COINS.JOEY, "Creator rights", "Earn its fees, edit its details", null), claim("vesting", COINS.BRRR, "Vesting", "1.2M BRRR", 26),
];
const own = (key: string, ago: number, fields: OwnSignal): SignalItem => ({ group: "you", key, at: NOW - ago, isNew: false, own: fields });
const YOURS = [
  own("reward", 20 * MINUTE, { mark: markOf(COINS.CUSTARD), title: "You got paid", line: "Holder rewards", value: "+$3.20", note: "1 SUI", tone: "up", href: "/claims" }),
  own("dca", 2 * HOUR, { mark: markOf(COINS.FERRO), title: "DCA done", line: "10 of 10 buys", value: "1.2M FERRO", note: "for 50 SUI", tone: null, href: "/" }),
  own("limit", DAY, { mark: markOf(COINS.NOVA), title: "Limit order filled", line: "Filled", value: "40 SUI", note: "for 900K NOVA", tone: null, href: "/" }),
];

const ALL = [...signalItems(BUSY), ...YOURS].toSorted((a, b) => b.at - a.at);
const LONG = coin(30, "WWWWWWWWWWWW", "A coin with a very long name");
const worst = signalItems({
  ...EMPTY,
  trades: [
    trade("buy", LONG, [{ who: "areallylongunbrokentradername", trades: 1_240, usd: "1234567.89", price: "0.0000001", isNew: true }, ...["mira", "kai", "lulu"].map(who => ({ who, trades: 99, usd: "9999" }))]),
    trade("sell", LONG, [{ who: null, role: "launcher", trades: 420, usd: null, price: null, isNew: true }]),
  ],
  bonding: [{ note: note(1, { title: "Long", coin: LONG, actor: account("areallylongunbrokentradername") }), new: true, curve: { lifecycle: "live", progress_bps: 9_996, quote_remaining: "123456789000000000", quote_symbol: "USDSUI", quote_decimals: 9 } }],
  payouts: [note(2, { kind: "call_up", title: "Market cap above $100K", sub: "Alert", coin: COINS.FERRO, read: false })],
});
const many = Array.from({ length: 500 }, (_, index): SignalItem => {
  const each = trade("buy", coin(index % 200, `COIN${index}`), [{ who: index % 3 ? "cussy" : "mira", trades: index + 1, usd: String(500 - index), ago: index * 20 * MINUTE }]);
  return { group: "buys", key: `buy:${index}`, at: each.last_ms, isNew: index < 3, trade: each };
});

type State = Readonly<{ items: readonly SignalItem[]; claims?: readonly ToDo[]; trades?: boolean; kind?: SignalKind; person?: string; waiting?: number; mode?: SignalsViewProps["mode"]; you?: SignalsViewProps["you"]; busy?: boolean }>;
const STATES = {
  busy: { items: ALL, claims: CLAIMS, trades: true, waiting: 3 },
  one: { items: signalItems({ ...EMPTY, trades: [trade("buy", COINS.CUSTARD, [{ who: "cussy", trades: 4, usd: "15.34", isNew: true }])] }) },
  nobody: { items: [] },
  late: { items: signalItems(BUSY), claims: CLAIMS, trades: true, you: "loading" },
  kept: { items: [...signalItems(BUSY), ...YOURS.slice(0, 1)], claims: CLAIMS, trades: true, you: "kept" },
  partly: { items: [...signalItems(BUSY), ...YOURS], claims: CLAIMS, trades: true, you: "failed" },
  failed: { items: signalItems({ ...BUSY, payouts: [] }), claims: CLAIMS, trades: true, you: "failed" },
  "own-only": { items: YOURS, claims: CLAIMS.slice(0, 2) },
  person: { items: ALL, claims: CLAIMS, trades: true, person: "cussy" },
  buys: { items: ALL, kind: "buys" },
  you: { items: ALL, claims: CLAIMS, trades: true, kind: "you" },
  many: { items: many, kind: "buys" },
  worst: { items: worst, claims: [claim("long", LONG, "Creator fees", "123,456,789 USDSUI", 1_234_567)] },
  claiming: { items: ALL, claims: CLAIMS, trades: true, busy: true },
  loading: { items: [], mode: "loading" },
  visitor: { items: [], mode: "visitor" },
  setup: { items: [], mode: "no-account" },
  retry: { items: [], mode: "error" },
} satisfies Record<string, State>;

const none = () => undefined;
const PRICES: Readonly<Record<string, string>> = { [COINS.FERRO.coin_type]: "0.00118", [COINS.NOVA.coin_type]: "0.00079", [COINS.CUSTARD.coin_type]: "0.0031", [COINS.X69.coin_type]: "0.00042", [LONG.coin_type]: "0.0014" };
const facts = { now: NOW, priceOf: (type: string) => PRICES[type] ?? null, curveOf: () => null, heldOf: (type: string) => type === COINS.NOVA.coin_type ? "$84" : null, hidden: false };

/** Do now, as the page orders it: the claims, then the dev's sale of a held coin, then the coin many bought. */
function toDoOf(items: readonly SignalItem[], claims: readonly ToDo[], trades: boolean) {
  if (!trades) return doNow(claims, null, null);
  const sale = devSales(items, NOW).find(({ coin: { coin_type } }) => coin_type === COINS.NOVA.coin_type);
  const crowd = crowdBuy(items, NOW);
  return doNow(claims,
    sale ? saleToDo(sale, "$84", facts.priceOf(sale.coin.coin_type)) : null,
    crowd ? crowdToDo(crowd, facts.priceOf(crowd.coin.coin_type), NOW) : null);
}

/** One fixed state of Signals. The filters, the people and the search work; the buttons do nothing. */
export function SignalsDemo({ state }: Readonly<{ state: keyof typeof STATES }>) {
  const { items, claims = [], trades = false, mode = "ready", waiting = 0, busy = false, you = null, ...first }: State = STATES[state];
  const [kind, setKind] = useState<SignalKind>(first.kind ?? "all");
  const [chosen, setPerson] = useState<string | null>(first.person ?? null);
  const [search, setSearch] = useState("");
  const [limit, setLimit] = useState(40);
  const people = signalPeople(items);
  const person = people.find(({ callsign }) => callsign === chosen) ?? null;
  const term = search.trim().toLowerCase();
  const matches = (...words: readonly (string | null | undefined)[]) => words.some(word => word?.toLowerCase().includes(term));
  const groups = signalGroups(itemsOf(items, chosen).filter(item => matches(...signalWords(item))), { kind, limit, you: person || term ? null : you });
  const todo = toDoOf(items, claims, trades);
  return <><KitDefs /><SignalsView
    act={({ act, name, mark }) => act.kind === "buy" ? <DoButton buy label="Buy" name={`Buy ${mark.symbol}`} /> : <DoButton claim={act.kind !== "sell"} busy={busy} label={act.kind === "sell" ? "Sell" : "Claim"} name={`${name}, ${mark.symbol}`} />}
    allClaims={claims.length > 3 ? "/claims" : null}
    buy={row => row.buy && row.buy !== hex(0) ? <BuyBolt label={`Quick buy 5 SUI of ${row.name}`} tip={{ say: "Buy 5 SUI in one tap" }} /> : null}
    hasOlder={false}
    kind={kind}
    message="Try again in a moment."
    mode={mode}
    now={NOW}
    older={kind !== "all" && (groups[0]?.total ?? 0) > limit ? { more: () => setLimit(limit + 40), reading: "idle" } : null}
    onKind={setKind}
    onPerson={setPerson}
    onRetry={none}
    onRetryYou={none}
    onShow={none}
    people={people}
    person={person}
    search={{ value: search, onChange: setSearch, clear: () => setSearch("") }}
    sections={groups.map(group => ({ group: group.group, fresh: group.fresh, more: group.total > group.items.length, rows: group.items.map(item => signalRow(item, { ...facts, person: chosen })) }))}
    signIn={<SignInLink />}
    toClaim={claimTotal(claims) || null}
    todo={chosen ? [] : todo.filter(({ name, mark }) => matches(name, mark.symbol))}
    waiting={waiting}
    you={person ? null : you}
    week={person ? personWeek(items, person.callsign, NOW) : null}
  /></>;
}
