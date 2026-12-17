/*
 * Sample posts for the Posts tab examples: the boards' own posts, word for word (Main.dc.html's
 * twelve desktop posts and rail, Mobile.dc.html's eighteen phone posts). Examples only.
 */
import type { CurveSignal, PostCoin, PostView, RailCall, RailTalk } from "./post.ts";

type Coin = Omit<PostCoin, "href" | "logo" | "toneKey" | "price" | "before" | "tick">;

function coin(c: Coin): PostCoin {
  return { ...c, href: `#${c.symbol.toLowerCase()}`, logo: null, toneKey: c.symbol, price: null };
}

const BOARD_BUY = { label: "", busy: false } as const;

/** The desktop board's coins, as each post's well shows them. */
const DESKTOP_COINS = {
  STONE: coin({"symbol": "STONE", "name": "Stone Cut", "marketCap": "$48.2K", "change": {"text": "+12.4%", "dir": "up"}, "spark": [0, 23.3, 16.9, 25], "curve": 92, "standout": {"change": true}}),
  AUG: coin({"symbol": "AUG", "name": "August", "marketCap": "$148K", "change": {"text": "+3.8%", "dir": "up"}, "spark": [5.3, 0, 8.5, 25], "curve": null, "standout": {"marketCap": true}}),
  SNOW: coin({"symbol": "SNOW", "name": "Snowball", "marketCap": "$52.1K", "change": {"text": "+8.1%", "dir": "up"}, "spark": [5.3, 0, 20.9, 25], "curve": null}),
  GLINT: coin({"symbol": "GLINT", "name": "Glint", "marketCap": "$45.8K", "change": {"text": "+9.2%", "dir": "up"}, "spark": [0, 19.1, 1.7, 25], "curve": 87}),
  DRIFT: coin({"symbol": "DRIFT", "name": "Drift", "marketCap": "$29K", "change": {"text": "−0.8%", "dir": "down"}, "spark": [13.1, 0, 25, 5.5], "curve": null}),
  VELA: coin({"symbol": "VELA", "name": "Vela", "marketCap": "$94K", "change": {"text": "+6.3%", "dir": "up"}, "spark": [5.3, 0, 22.7, 25], "curve": null}),
  PRISM: coin({"symbol": "PRISM", "name": "Prism", "marketCap": "$40.6K", "change": {"text": "+4.1%", "dir": "up"}, "spark": [2.6, 0, 0.3, 15.8, 25], "curve": 77}),
} as const satisfies Record<string, PostCoin>;

/** Main.dc.html's Posts tab, newest first. */
export const DESKTOP_POSTS: readonly PostView[] = [
  { id: "d1", author: {"kind": "person", "name": "Stonecutter", "handle": "@stonecutter", "verified": false, "avatar": null, "toneKey": "Stonecutter", "tone": "cyan"}, ago: "2m", head: "Bought $578", headKind: "up", multiple: null,
    text: "Curve is 92% done and the team keeps shipping. Adding again before it graduates.", coin: DESKTOP_COINS.STONE, replies: { count: 6, shown: [], allHref: "#post", draft: "" },
    rockets: { count: 41, pressed: false }, shared: false, quickBuy: { ...BOARD_BUY, label: "Quick buy 2 SUI of Stone Cut" }, open: false, label: "Post by Stonecutter: Bought 12M $STONE" },
  { id: "d2", author: {"kind": "team", "name": "Stone Cut", "handle": "@stone", "verified": true, "logo": null, "symbol": "STONE", "toneKey": "STONE"}, ago: "12m", head: "The curve is 92% filled", headKind: "", multiple: null,
    text: "Team tokens vest for a year. We expect to move to Cetus this week, and liquidity locks at launch.", coin: DESKTOP_COINS.STONE, replies: { count: 8, shown: [], allHref: "#post", draft: "" },
    rockets: { count: 41, pressed: false }, shared: false, quickBuy: { ...BOARD_BUY, label: "Quick buy 2 SUI of Stone Cut" }, open: false, label: "Post by Stone Cut: The curve is 92% filled" },
  { id: "d3", author: {"kind": "person", "name": "Kai", "handle": "@kai", "verified": false, "avatar": null, "toneKey": "Kai", "tone": "warn"}, ago: "18m", head: "Called at $46K", headKind: "call", multiple: "3.2×",
    text: "Called it on the curve. The team shipped every week since, and Cetus is only the start.", coin: DESKTOP_COINS.AUG, replies: { count: 2, shown: [], allHref: "#post", draft: "" },
    rockets: { count: 9, pressed: false }, shared: false, quickBuy: { ...BOARD_BUY, label: "Quick buy 2 SUI of August" }, open: false, label: "Post by Kai: Called August" },
  { id: "d4", author: {"kind": "person", "name": "Juno", "handle": "@juno", "verified": false, "avatar": null, "toneKey": "Juno", "tone": "neutral"}, ago: "26m", head: "Called at $12.1K", headKind: "call", multiple: "4.3×",
    text: "Fair curve, daily updates, holders who stay. One step from Cetus now.", coin: DESKTOP_COINS.SNOW, replies: { count: 4, shown: [], allHref: "#post", draft: "" },
    rockets: { count: 22, pressed: false }, shared: false, quickBuy: { ...BOARD_BUY, label: "Quick buy 2 SUI of Snowball" }, open: false, label: "Post by Juno: Called Snowball" },
  { id: "d5", author: {"kind": "team", "name": "Glint", "handle": "@glint", "verified": true, "logo": null, "symbol": "GLINT", "toneKey": "GLINT"}, ago: "38m", head: "The curve is 87% filled", headKind: "", multiple: null,
    text: "Glint is closing in on graduation. Liquidity locks the moment the pool moves to Cetus.", coin: DESKTOP_COINS.GLINT, replies: { count: 12, shown: [], allHref: "#post", draft: "" },
    rockets: { count: 64, pressed: false }, shared: false, quickBuy: { ...BOARD_BUY, label: "Quick buy 2 SUI of Glint" }, open: false, label: "Post by Glint: The curve is 87% filled" },
  { id: "d6", author: {"kind": "person", "name": "Mira", "handle": "@mira", "verified": false, "avatar": null, "toneKey": "Mira", "tone": "neutral"}, ago: "1h", head: "Sold $139", headKind: "down", multiple: null,
    text: "Taking some off after the run. Still holding most of my bag.", coin: DESKTOP_COINS.DRIFT, replies: { count: 1, shown: [], allHref: "#post", draft: "" },
    rockets: { count: 2, pressed: false }, shared: false, quickBuy: { ...BOARD_BUY, label: "Quick buy 2 SUI of Drift" }, open: false, label: "Post by Mira: Sold 4.8M $DRIFT" },
  { id: "d7", author: {"kind": "team", "name": "August", "handle": "@aug", "verified": false, "logo": null, "symbol": "AUG", "toneKey": "AUG"}, ago: "2h", head: "August is now trading on Cetus", headKind: "", multiple: null,
    text: "Thank you to everyone who bought on the curve. The pool is live with locked liquidity.", coin: DESKTOP_COINS.AUG, replies: { count: 5, shown: [], allHref: "#post", draft: "" },
    rockets: { count: 33, pressed: false }, shared: false, quickBuy: { ...BOARD_BUY, label: "Quick buy 2 SUI of August" }, open: false, label: "Post by August: August is now trading on Cetus" },
  { id: "d8", author: {"kind": "person", "name": "Sol", "handle": "@sol", "verified": false, "avatar": null, "toneKey": "Sol", "tone": "violet"}, ago: "2h", head: "Called at $31K", headKind: "call", multiple: "3.0×",
    text: "Fee sharing was the tell. Holders get paid in SUI every week.", coin: DESKTOP_COINS.VELA, replies: { count: 7, shown: [], allHref: "#post", draft: "" },
    rockets: { count: 30, pressed: false }, shared: false, quickBuy: { ...BOARD_BUY, label: "Quick buy 2 SUI of Vela" }, open: false, label: "Post by Sol: Called Vela" },
  { id: "d9", author: {"kind": "team", "name": "Vela", "handle": "@vela", "verified": true, "logo": null, "symbol": "VELA", "toneKey": "VELA"}, ago: "3h", head: "Holder rewards start Monday", headKind: "", multiple: null,
    text: "Every wallet holding 100,000 VELA or more gets a share of trading fees, paid weekly in SUI.", coin: DESKTOP_COINS.VELA, replies: { count: 9, shown: [], allHref: "#post", draft: "" },
    rockets: { count: 27, pressed: false }, shared: false, quickBuy: { ...BOARD_BUY, label: "Quick buy 2 SUI of Vela" }, open: false, label: "Post by Vela: Holder rewards start Monday" },
  { id: "d10", author: {"kind": "person", "name": "Luca", "handle": "@luca", "verified": false, "avatar": null, "toneKey": "Luca", "tone": "violet"}, ago: "3h", head: "Bought $1.1K", headKind: "up", multiple: null,
    text: "One step from graduation. Buying before it moves to Cetus.", coin: DESKTOP_COINS.SNOW, replies: { count: 3, shown: [], allHref: "#post", draft: "" },
    rockets: { count: 15, pressed: false }, shared: false, quickBuy: { ...BOARD_BUY, label: "Quick buy 2 SUI of Snowball" }, open: false, label: "Post by Luca: Bought 22M $SNOW" },
  { id: "d11", author: {"kind": "team", "name": "Snowball", "handle": "@snow", "verified": false, "logo": null, "symbol": "SNOW", "toneKey": "SNOW"}, ago: "4h", head: "One step from graduation", headKind: "", multiple: null,
    text: "The curve is 99% filled. The next few buys move Snowball to Cetus with locked liquidity.", coin: { ...DESKTOP_COINS.SNOW, curve: 99 }, replies: { count: 14, shown: [], allHref: "#post", draft: "" },
    rockets: { count: 52, pressed: false }, shared: false, quickBuy: { ...BOARD_BUY, label: "Quick buy 2 SUI of Snowball" }, open: false, label: "Post by Snowball: One step from graduation" },
  { id: "d12", author: {"kind": "team", "name": "Prism", "handle": "@prism", "verified": false, "logo": null, "symbol": "PRISM", "toneKey": "PRISM"}, ago: "5h", head: "Three quarters of the way", headKind: "", multiple: null,
    text: "Prism is 77% along its curve. Team tokens stay locked until graduation.", coin: DESKTOP_COINS.PRISM, replies: { count: 3, shown: [], allHref: "#post", draft: "" },
    rockets: { count: 18, pressed: false }, shared: false, quickBuy: { ...BOARD_BUY, label: "Quick buy 2 SUI of Prism" }, open: false, label: "Post by Prism: Three quarters of the way" },
];

/** Mobile.dc.html's Posts tab, newest first. */
export const PHONE_POSTS: readonly PostView[] = [
  { id: "p1", author: {"kind": "person", "name": "Stonecutter", "handle": "@stonecutter", "verified": false, "avatar": null, "toneKey": "Stonecutter", "tone": "cyan"}, ago: "2m", head: null, headKind: "", multiple: null,
    text: "Curve is 92% done and the team keeps shipping. Adding again before it graduates.", coin: coin({"symbol": "STONE", "name": "Stone Cut", "marketCap": "$48.2K", "change": {"text": "+12.4%", "dir": "up"}, "spark": null, "curve": null, "tone": "cyan", "standout": {"change": true}}), replies: { count: 6, shown: [], allHref: "#post", draft: "" },
    rockets: { count: 41, pressed: false }, shared: false, quickBuy: { ...BOARD_BUY, label: "Quick buy 10 SUI of Stone Cut" }, open: false, label: "Stonecutter" },
  { id: "p2", author: {"kind": "team", "name": "Stone Cut", "handle": "@stonecut", "verified": true, "logo": null, "symbol": "STONE", "toneKey": "STONE", "tone": "cyan"}, ago: "12m", head: null, headKind: "", multiple: null,
    text: "Team tokens vest for a year. We expect to move to Cetus this week, and liquidity locks at launch.", coin: coin({"symbol": "STONE", "name": "Stone Cut", "marketCap": "$48.2K", "change": {"text": "+12.4%", "dir": "up"}, "spark": null, "curve": null, "tone": "cyan", "standout": {"change": true}}), replies: { count: 8, shown: [], allHref: "#post", draft: "" },
    rockets: { count: 41, pressed: false }, shared: false, quickBuy: { ...BOARD_BUY, label: "Quick buy 10 SUI of Stone Cut" }, open: false, label: "Stone Cut" },
  { id: "p3", author: {"kind": "person", "name": "kai", "handle": "@kai", "verified": false, "avatar": null, "toneKey": "kai", "tone": "warn"}, ago: "18m", head: null, headKind: "", multiple: null,
    text: "Called it on the curve at $0.0000463. Up 3.2× and still early.", coin: coin({"symbol": "AUG", "name": "August", "marketCap": "$148K", "change": {"text": "+3.8%", "dir": "up"}, "spark": null, "curve": null, "tone": "warn", "standout": {"marketCap": true}}), replies: { count: 2, shown: [], allHref: "#post", draft: "" },
    rockets: { count: 9, pressed: false }, shared: false, quickBuy: { ...BOARD_BUY, label: "Quick buy 10 SUI of August" }, open: false, label: "kai" },
  { id: "p4", author: {"kind": "team", "name": "Glint", "handle": "@glint", "verified": true, "logo": null, "symbol": "GLINT", "toneKey": "GLINT", "tone": "warn"}, ago: "38m", head: null, headKind: "", multiple: null,
    text: "Glint is closing in on graduation. Liquidity locks the moment the pool moves to Cetus.", coin: coin({"symbol": "GLINT", "name": "Glint", "marketCap": "$45.8K", "change": {"text": "+9.2%", "dir": "up"}, "spark": null, "curve": null, "tone": "warn"}), replies: { count: 12, shown: [], allHref: "#post", draft: "" },
    rockets: { count: 64, pressed: false }, shared: false, quickBuy: { ...BOARD_BUY, label: "Quick buy 10 SUI of Glint" }, open: false, label: "Glint" },
  { id: "p5", author: {"kind": "person", "name": "Mira", "handle": "@mira", "verified": false, "avatar": null, "toneKey": "Mira", "tone": "neutral"}, ago: "1h", head: null, headKind: "", multiple: null,
    text: "Taking some off after the run. Still holding most of my bag.", coin: coin({"symbol": "DRIFT", "name": "Drift", "marketCap": "$29K", "change": {"text": "−0.8%", "dir": "down"}, "spark": null, "curve": null, "tone": "neutral"}), replies: { count: 1, shown: [], allHref: "#post", draft: "" },
    rockets: { count: 2, pressed: false }, shared: false, quickBuy: { ...BOARD_BUY, label: "Quick buy 10 SUI of Drift" }, open: false, label: "Mira" },
  { id: "p6", author: {"kind": "team", "name": "August", "handle": "@august", "verified": false, "logo": null, "symbol": "AUG", "toneKey": "AUG", "tone": "warn"}, ago: "2h", head: null, headKind: "", multiple: null,
    text: "Thank you to everyone who bought on the curve. The pool is live with locked liquidity.", coin: coin({"symbol": "AUG", "name": "August", "marketCap": "$148K", "change": {"text": "+3.8%", "dir": "up"}, "spark": null, "curve": null, "tone": "warn", "standout": {"marketCap": true}}), replies: { count: 5, shown: [], allHref: "#post", draft: "" },
    rockets: { count: 33, pressed: false }, shared: false, quickBuy: { ...BOARD_BUY, label: "Quick buy 10 SUI of August" }, open: false, label: "August" },
  { id: "p7", author: {"kind": "team", "name": "Vela", "handle": "@vela", "verified": true, "logo": null, "symbol": "VELA", "toneKey": "VELA", "tone": "cyan"}, ago: "3h", head: null, headKind: "", multiple: null,
    text: "Every wallet holding 100,000 VELA or more gets a share of trading fees, paid weekly in SUI.", coin: coin({"symbol": "VELA", "name": "Vela", "marketCap": "$94K", "change": {"text": "+6.3%", "dir": "up"}, "spark": null, "curve": null, "tone": "cyan"}), replies: { count: 9, shown: [], allHref: "#post", draft: "" },
    rockets: { count: 27, pressed: false }, shared: false, quickBuy: { ...BOARD_BUY, label: "Quick buy 10 SUI of Vela" }, open: false, label: "Vela" },
  { id: "p8", author: {"kind": "person", "name": "Luca", "handle": "@luca", "verified": false, "avatar": null, "toneKey": "Luca", "tone": "violet"}, ago: "3h", head: null, headKind: "", multiple: null,
    text: "One step from graduation. Buying before it moves to Cetus.", coin: coin({"symbol": "SNOW", "name": "Snowball", "marketCap": "$52.1K", "change": {"text": "+8.1%", "dir": "up"}, "spark": null, "curve": null, "tone": "violet"}), replies: { count: 3, shown: [], allHref: "#post", draft: "" },
    rockets: { count: 15, pressed: false }, shared: false, quickBuy: { ...BOARD_BUY, label: "Quick buy 10 SUI of Snowball" }, open: false, label: "Luca" },
  { id: "p9", author: {"kind": "team", "name": "Snowball", "handle": "@snowball", "verified": false, "logo": null, "symbol": "SNOW", "toneKey": "SNOW", "tone": "violet"}, ago: "4h", head: null, headKind: "", multiple: null,
    text: "The curve is 99% filled. The next few buys move Snowball to Cetus with locked liquidity.", coin: coin({"symbol": "SNOW", "name": "Snowball", "marketCap": "$52.1K", "change": {"text": "+8.1%", "dir": "up"}, "spark": null, "curve": null, "tone": "violet"}), replies: { count: 14, shown: [], allHref: "#post", draft: "" },
    rockets: { count: 52, pressed: false }, shared: false, quickBuy: { ...BOARD_BUY, label: "Quick buy 10 SUI of Snowball" }, open: false, label: "Snowball" },
  { id: "p10", author: {"kind": "team", "name": "Prism", "handle": "@prism", "verified": false, "logo": null, "symbol": "PRISM", "toneKey": "PRISM", "tone": "cyan"}, ago: "5h", head: null, headKind: "", multiple: null,
    text: "Prism is 77% along its curve. Team tokens stay locked until graduation.", coin: coin({"symbol": "PRISM", "name": "Prism", "marketCap": "$40.6K", "change": {"text": "+4.1%", "dir": "up"}, "spark": null, "curve": null, "tone": "cyan"}), replies: { count: 3, shown: [], allHref: "#post", draft: "" },
    rockets: { count: 18, pressed: false }, shared: false, quickBuy: { ...BOARD_BUY, label: "Quick buy 10 SUI of Prism" }, open: false, label: "Prism" },
  { id: "p11", author: {"kind": "team", "name": "Echo", "handle": "@echo", "verified": false, "logo": null, "symbol": "ECHO", "toneKey": "ECHO", "tone": "violet"}, ago: "6h", head: null, headKind: "", multiple: null,
    text: "More than half of the curve is filled. Team tokens stay locked until graduation.", coin: coin({"symbol": "ECHO", "name": "Echo", "marketCap": "$11.1K", "change": {"text": "−3.8%", "dir": "down"}, "spark": null, "curve": null, "tone": "violet"}), replies: { count: 6, shown: [], allHref: "#post", draft: "" },
    rockets: { count: 21, pressed: false }, shared: false, quickBuy: { ...BOARD_BUY, label: "Quick buy 10 SUI of Echo" }, open: false, label: "Echo" },
  { id: "p12", author: {"kind": "person", "name": "Nova", "handle": "@nova", "verified": false, "avatar": null, "toneKey": "Nova", "tone": "violet"}, ago: "7h", head: null, headKind: "", multiple: null,
    text: "Took profit and kept a little. Will watch the next update.", coin: coin({"symbol": "FJORD", "name": "Fjord", "marketCap": "$104K", "change": {"text": "−1.5%", "dir": "down"}, "spark": null, "curve": null, "tone": "warn"}), replies: { count: 3, shown: [], allHref: "#post", draft: "" },
    rockets: { count: 10, pressed: false }, shared: false, quickBuy: { ...BOARD_BUY, label: "Quick buy 10 SUI of Fjord" }, open: false, label: "Nova" },
  { id: "p13", author: {"kind": "team", "name": "Grove", "handle": "@grove", "verified": false, "logo": null, "symbol": "GROVE", "toneKey": "GROVE", "tone": "violet"}, ago: "8h", head: null, headKind: "", multiple: null,
    text: "Next up: holder rewards, a Cetus pool at graduation, and a public team call on Friday.", coin: coin({"symbol": "GROVE", "name": "Grove", "marketCap": "$123K", "change": {"text": "+3.2%", "dir": "up"}, "spark": null, "curve": null, "tone": "violet"}), replies: { count: 5, shown: [], allHref: "#post", draft: "" },
    rockets: { count: 18, pressed: false }, shared: false, quickBuy: { ...BOARD_BUY, label: "Quick buy 10 SUI of Grove" }, open: false, label: "Grove" },
  { id: "p14", author: {"kind": "person", "name": "Reed", "handle": "@reed", "verified": false, "avatar": null, "toneKey": "Reed", "tone": "cyan"}, ago: "9h", head: null, headKind: "", multiple: null,
    text: "Curve is moving and the team is active. Small bag to start.", coin: coin({"symbol": "HERON", "name": "Heron", "marketCap": "$112K", "change": {"text": "+6.1%", "dir": "up"}, "spark": null, "curve": null, "tone": "cyan"}), replies: { count: 3, shown: [], allHref: "#post", draft: "" },
    rockets: { count: 9, pressed: false }, shared: false, quickBuy: { ...BOARD_BUY, label: "Quick buy 10 SUI of Heron" }, open: false, label: "Reed" },
  { id: "p15", author: {"kind": "team", "name": "Inlet", "handle": "@inlet", "verified": false, "logo": null, "symbol": "INLET", "toneKey": "INLET", "tone": "neutral"}, ago: "10h", head: null, headKind: "", multiple: null,
    text: "Over 70% of the curve is filled. At graduation it moves to Cetus with locked liquidity.", coin: coin({"symbol": "INLET", "name": "Inlet", "marketCap": "$128K", "change": {"text": "−3.3%", "dir": "down"}, "spark": null, "curve": null, "tone": "neutral"}), replies: { count: 9, shown: [], allHref: "#post", draft: "" },
    rockets: { count: 31, pressed: false }, shared: false, quickBuy: { ...BOARD_BUY, label: "Quick buy 10 SUI of Inlet" }, open: false, label: "Inlet" },
  { id: "p16", author: {"kind": "person", "name": "Ivy", "handle": "@ivy", "verified": false, "avatar": null, "toneKey": "Ivy", "tone": "warn"}, ago: "11h", head: null, headKind: "", multiple: null,
    text: "Curve is moving and the team is active. Small bag to start.", coin: coin({"symbol": "JUNO", "name": "Juno", "marketCap": "$14K", "change": {"text": "+9.4%", "dir": "up"}, "spark": null, "curve": null, "tone": "neutral"}), replies: { count: 2, shown: [], allHref: "#post", draft: "" },
    rockets: { count: 6, pressed: false }, shared: false, quickBuy: { ...BOARD_BUY, label: "Quick buy 10 SUI of Juno" }, open: false, label: "Ivy" },
  { id: "p17", author: {"kind": "team", "name": "Kite", "handle": "@kite", "verified": true, "logo": null, "symbol": "KITE", "toneKey": "KITE", "tone": "warn"}, ago: "12h", head: null, headKind: "", multiple: null,
    text: "Claims are open on the coin page. Thank you to everyone who joined early.", coin: coin({"symbol": "KITE", "name": "Kite", "marketCap": "$76.7K", "change": {"text": "+3.2%", "dir": "up"}, "spark": null, "curve": null, "tone": "warn"}), replies: { count: 3, shown: [], allHref: "#post", draft: "" },
    rockets: { count: 10, pressed: false }, shared: false, quickBuy: { ...BOARD_BUY, label: "Quick buy 10 SUI of Kite" }, open: false, label: "Kite" },
  { id: "p18", author: {"kind": "person", "name": "Juno", "handle": "@juno", "verified": false, "avatar": null, "toneKey": "Juno", "tone": "neutral"}, ago: "13h", head: null, headKind: "", multiple: null,
    text: "Took profit and kept a little. Will watch the next update.", coin: coin({"symbol": "LOTUS", "name": "Lotus", "marketCap": "$4K", "change": {"text": "−1.5%", "dir": "down"}, "spark": null, "curve": null, "tone": "violet"}), replies: { count: 0, shown: [], allHref: "#post", draft: "" },
    rockets: { count: 2, pressed: false }, shared: false, quickBuy: { ...BOARD_BUY, label: "Quick buy 10 SUI of Lotus" }, open: false, label: "Juno" },
];

/** The desktop rail's "Talked about": coins with more than one post, most posts first. */
export const BOARD_TALK: readonly RailTalk[] = [
  { key: "SNOW", symbol: "SNOW", logo: null, toneKey: "SNOW", href: "#snow", posts: 3, marketCap: "$52.1K", change: {"text": "+8.1%", "dir": "up"}, label: "SNOW, 3 posts, market cap $52.1K, +8.1%" },
  { key: "STONE", symbol: "STONE", logo: null, toneKey: "STONE", href: "#stone", posts: 2, marketCap: "$48.2K", change: {"text": "+12.4%", "dir": "up"}, standout: { change: true }, label: "STONE, 2 posts, market cap $48.2K, +12.4%" },
  { key: "AUG", symbol: "AUG", logo: null, toneKey: "AUG", href: "#aug", posts: 2, marketCap: "$148K", change: {"text": "+3.8%", "dir": "up"}, standout: { marketCap: true }, label: "AUG, 2 posts, market cap $148K, +3.8%" },
  { key: "VELA", symbol: "VELA", logo: null, toneKey: "VELA", href: "#vela", posts: 2, marketCap: "$94K", change: {"text": "+6.3%", "dir": "up"}, label: "VELA, 2 posts, market cap $94K, +6.3%" },
];

/** The desktop rail's "Calls": the calls that went furthest. */
export const BOARD_CALLS: readonly RailCall[] = [
  { id: "d4", who: "Juno", avatar: null, toneKey: "Juno", tone: "neutral", symbol: "SNOW", from: "$12.1K", multiple: "4.3×", label: "Juno called SNOW at $12.1K, now 4.3×" },
  { id: "d3", who: "Kai", avatar: null, toneKey: "Kai", tone: "warn", symbol: "AUG", from: "$46K", multiple: "3.2×", label: "Kai called AUG at $46K, now 3.2×" },
  { id: "d8", who: "Sol", avatar: null, toneKey: "Sol", tone: "violet", symbol: "VELA", from: "$31K", multiple: "3.0×", label: "Sol called VELA at $31K, now 3.0×" },
];

/*
 * A feed as dev.blast.fun serves it: trades without words (some in runs), a call, a team update,
 * a coin with only a price and one with no change yet, and market signals between the posts.
 */
const FEED_COINS = {
  QSUI: coin({ symbol: "QSUI", name: "Quantum Sui", marketCap: "$13.6K", change: { text: "+24.1%", dir: "up" }, spark: [0, 6, 4, 25], curve: 43 }),
  NOGAS: coin({ symbol: "NOGAS", name: "Nogas", marketCap: "$49.5K", change: { text: "+3.4%", dir: "up" }, spark: [3, 3, 0, 25], curve: null }),
  JOEY: coin({ symbol: "JOEY", name: "Joey", marketCap: "$8.9K", change: { text: "−6.2%", dir: "down" }, spark: [25, 12, 14, 0], curve: 18 }),
  WAL: { ...coin({ symbol: "WAL", name: "Walrus", marketCap: null, change: { text: "+1.2%", dir: "up" }, spark: null, curve: null }), price: "$0.4213" },
  MANIFEST: coin({ symbol: "MANIFEST", name: "Manifest the Moon", marketCap: "$2.1K", change: null, spark: null, curve: 2 }),
  AUG: DESKTOP_COINS.AUG,
} as const satisfies Record<string, PostCoin>;

const person = (name: string, handle: string, tone: "cyan" | "violet" | "warn" | "neutral") =>
  ({ kind: "person", name, handle, verified: false, avatar: null, toneKey: name, tone }) as const;
const buy = (symbol: string) => ({ ...BOARD_BUY, label: `Quick buy 0.01 SUI of ${symbol}`, amount: "0.01", coin: "SUI" as const });

export const FEED_POSTS: readonly PostView[] = [
  { id: "f1", author: person("Nova Fox", "@nova_fox_8035", "neutral"), ago: "4m", head: "Bought $170", headKind: "up", multiple: null, text: null,
    coin: FEED_COINS.NOGAS, replies: null, rockets: { count: 0, pressed: false }, shared: false, quickBuy: buy("Nogas"),
    moreTrades: { count: 13, buys: 8, open: false }, open: false, label: "Nova Fox bought $170 of $NOGAS" },
  { id: "f2", author: person("kai", "@kai", "warn"), ago: "18m", head: "Called at $46K", headKind: "call", multiple: "3.2×",
    text: "Called it on the curve. The team shipped every week since, and Cetus is only the start.", coin: FEED_COINS.AUG,
    replies: { count: 2, shown: [], allHref: "#post", draft: "" }, rockets: { count: 9, pressed: false }, shared: false, quickBuy: buy("August"),
    open: false, label: "Post by kai: Called at $46K" },
  { id: "f3", author: person("0x48…a75c", "", "cyan"), ago: "31m", head: "Sold $1.2K", headKind: "down", multiple: null, text: null,
    coin: FEED_COINS.JOEY, replies: null, rockets: { count: 1, pressed: false }, shared: false, quickBuy: buy("Joey"),
    open: false, label: "0x48…a75c sold $1.2K of $JOEY" },
  { id: "f4", author: { kind: "team", name: "Manifest the Moon", handle: "@manifest", verified: true, logo: null, symbol: "MANIFEST", toneKey: "MANIFEST" },
    ago: "1h", head: "Launched", headKind: "", multiple: null, text: "The curve is open. Team tokens vest for a year and liquidity locks at graduation.",
    coin: FEED_COINS.MANIFEST, replies: { count: 0, shown: [], allHref: "#post", draft: "" }, rockets: { count: 4, pressed: false }, shared: false,
    quickBuy: buy("Manifest the Moon"), open: false, label: "Post by Manifest the Moon: Launched" },
  { id: "f5", author: person("Mira", "@mira", "violet"), ago: "2h", head: "Bought $18.9", headKind: "up", multiple: null, text: null,
    coin: FEED_COINS.WAL, replies: null, rockets: { count: 0, pressed: false }, shared: false, quickBuy: buy("Walrus"),
    open: false, label: "Mira bought $18.9 of $WAL" },
];

const signal = (id: string, reason: string, time: string, c: PostCoin, extra: Partial<CurveSignal>): CurveSignal => ({
  id, reason, time, coin: c, quickBuy: buy(c.name), shared: false, buyers: 0, sellers: 0,
  volume: { text: null, label: "" }, holders: null, ...extra,
});

export const FEED_SIGNALS: readonly CurveSignal[] = [
  signal("s1", "More buyers than sellers", "Last trade 47m", FEED_COINS.QSUI,
    { buyers: 27, sellers: 17, volume: { text: "$2.3K", label: "$2.3K in 24 hour volume" }, holders: 418 }),
  signal("s2", "More sellers than buyers", "Last trade 12m", FEED_COINS.JOEY,
    { buyers: 4, sellers: 11, volume: { text: "$640", label: "$640 in 24 hour volume" }, net: { text: "−$212", tone: "down", say: "Net sold $212" }, holders: 96 }),
];
