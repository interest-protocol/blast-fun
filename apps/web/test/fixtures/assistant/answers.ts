import type { AnswerPart, Doing } from "@blast/core/modules/assistant/contract.ts";

const network = "sui:mainnet" as const;
const type = (byte: string, symbol: string) => `0x${byte.repeat(32)}::${symbol.toLowerCase()}::${symbol}`;
export const JOEY = { network, id: type("ab", "JOEY") };
const SUI = { network, id: "0x2::sui::SUI" };

const row = (n: number, symbol: string, byte: string, cap: string, day: string, holders: string): AnswerPart => ({
  kind: "facts", n, name: symbol, over: "Moving most today", coin: { network, id: type(byte, symbol.replace(/\W/g, "")) }, icon: null,
  facts: [{ name: "Market cap", value: cap }, { name: "24h", value: day, move: day.startsWith("-") ? "down" : "up" }, { name: "Holders", value: holders }],
});

/** Answers as the agent sends them, invented for tests and pictures. */
export const ANSWERS = {
  coin: {
    ask: "Is JOEY safe?",
    doing: { what: "coin", name: "JOEY" },
    parts: [
      { kind: "headline", text: "JOEY is up a lot today, but ten wallets hold a third of it." },
      { kind: "facts", name: "JOEY", coin: JOEY, icon: null, facts: [
        { name: "Market cap", value: "$4.2M" }, { name: "24h", value: "+38%", move: "up" }, { name: "Holders", value: "1,204" },
        { name: "Liquidity", value: "$212K" }, { name: "Top 10 hold", value: "34%" }, { name: "Volume 24h", value: "$890K" },
      ] },
      { kind: "words", text: "The pool is locked and nobody can print more. The maker still holds 2%." },
      { kind: "note", about: "warning", text: "One wallet bought 11% in the first minute and has not sold yet." },
    ],
  },
  list: {
    ask: "What is moving right now?",
    doing: { what: "coins" },
    parts: [
      { kind: "headline", text: "JOEY leads today, and HIPPO gave back most of its week." },
      { kind: "title", text: "Moving most today" },
      row(1, "JOEY", "ab", "$4.2M", "+38%", "1,204"),
      row(2, "BLASTGIRLFOREVER", "bc", "$912K", "+21%", "388"),
      row(3, "HIPPO", "cd", "$18.4M", "-12%", "9,310"),
      { kind: "note", about: "missing", text: "Volume was not there for two smaller coins, so they are left out." },
    ],
  },
  trade: {
    ask: "Buy JOEY with 5 SUI",
    doing: { what: "coin", name: "JOEY" },
    parts: [
      { kind: "headline", text: "JOEY costs $0.0042, 3% less than an hour ago." },
      { kind: "words", text: "5 SUI is about $17. You see the exact price before you sign." },
      { kind: "trade", side: "buy", coin: JOEY, symbol: "JOEY", icon: null, amount: { kind: "exact", value: "5", coin: SUI, symbol: "SUI" } },
    ],
  },
  choice: {
    ask: "What about CAT?",
    doing: { what: "coins" },
    parts: [
      { kind: "headline", text: "Two coins are called CAT." },
      row(1, "CAT", "de", "$2.1M", "+4%", "820"),
      row(2, "CAT", "ef", "$14K", "-61%", "37"),
      { kind: "choices", options: [{ label: "The first", say: "Tell me about CAT 1" }, { label: "The second", say: "Tell me about CAT 2" }, { label: "Compare them", say: "Compare both CAT coins" }] },
    ],
  },
  compare: {
    ask: "Compare both CAT coins",
    doing: { what: "coins" },
    parts: [
      { kind: "headline", text: "The first CAT is the one people trade." },
      { kind: "facts", n: 1, name: "CAT", coin: { network, id: type("de", "CAT") }, icon: null, facts: [
        { name: "Market cap", value: "$2.1M" }, { name: "24h", value: "+4%", move: "up" }, { name: "Holders", value: "820" }, { name: "Volume 24h", value: "$96K" },
      ] },
      { kind: "facts", n: 2, name: "CAT", coin: { network, id: type("ef", "CAT") }, icon: null, facts: [
        { name: "Market cap", value: "$14K" }, { name: "24h", value: "-61%", move: "down" }, { name: "Holders", value: "37" }, { name: "Volume 24h", value: "$210" },
      ] },
    ],
  },
  own: {
    ask: "How are my coins doing?",
    doing: { what: "own" },
    parts: [
      { kind: "headline", text: "You are up $312 this week, almost all from JOEY." },
      { kind: "facts", name: "Main wallet", wallet: `0x${"7a".repeat(32)}`, facts: [
        { name: "Worth", value: "$1,840" }, { name: "This week", value: "+$312", move: "up" }, { name: "Today", value: "-$26", move: "down" },
      ] },
      { kind: "note", about: "old", text: "These figures are 4 minutes old." },
    ],
  },
  worst: {
    ask: "Tell me everything about WWWWWWWWWWWWWWWW and https://example.com/a-very-long-address-that-never-breaks-anywhere-at-all",
    doing: { what: "coin", name: "WWWWWWWWWWWWWWWWW" },
    parts: [
      { kind: "headline", text: "WWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWW is worth almost nothing now." },
      { kind: "facts", name: "WWWWWWWWWWWWWWWWWWWWWWWWWWWW", coin: { network: "eip155:8453", id: `0x${"12".repeat(20)}` }, icon: null, facts: [
        { name: "Market cap", value: "$123,456.78M" }, { name: "Change in the last 24 hours", value: "+1,234,567%", move: "up" }, { name: "Holders", value: "12,345,678" },
      ] },
      { kind: "words", text: "First line.\nSecond line with 新しいコイン and 🚀🚀🚀.\nhttps://example.com/another-very-long-address-that-never-breaks-anywhere" },
      { kind: "trade", side: "sell", coin: { network, id: type("fe", "WWWWWWWWWWWWWWWW") }, symbol: "WWWWWWWWWWWWWWWWWWWWWWWW", icon: null, amount: { kind: "percent", percent: 50 } },
    ],
  },
} as const satisfies Record<string, Readonly<{ ask: string; doing: Doing; parts: readonly AnswerPart[] }>>;
