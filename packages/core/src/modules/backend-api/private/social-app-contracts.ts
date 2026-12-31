import { APP_PERPS_BOOK_PATH, APP_PERPS_MARKET_FUNDING_PATH } from "../../social/contracts/app-perps-orders.ts";
import {
  APP_PERPS_MARKET_CANDLES_PATH, APP_PERPS_MARKET_LINES_PATH, APP_PERPS_MARKET_LIVE_PATH, APP_PERPS_MARKET_PATH, APP_PERPS_MARKETS_PATH,
} from "../../social/contracts/app-perps.ts";
import { APP_TRENDING_PATH } from "../../social/contracts/app-trending.ts";
import { APP_SESSION_PATH, APP_SIGN_BODY_BYTES, APP_WALLET_PATH, APP_WALLET_SEND_PATH, APP_WALLET_SIGN_PATH, APP_WALLET_WITHDRAW_PATH } from "../../social/contracts/app-wallet.ts";
import {
  ACCOUNT_BLOCK_PATH,
  ACCOUNT_BLOCKS_PATH,
  ACCOUNT_REPORTS_PATH,
  COIN_MESSAGE_PATH,
  COIN_MESSAGES_ACCEPT_PATH,
  COIN_MESSAGES_PATH,
  COIN_MESSAGES_READ_PATH,
  COIN_MESSAGES_UNREAD_PATH,
} from "../../social/contracts/coin-messages.ts";
import { ACCOUNT_DELETION_PATH } from "../../social/contracts/account-deletion.ts";
import { FOLLOWING_PAD_PATHS, MY_PAD_TRADES_PATH } from "../../social/contracts/following-pads.ts";
import { KNOWN_BUYS_PATH } from "../../social/contracts/known-buys.ts";
import type { PrivateRouteContract } from "../private-routes.ts";

export const SOCIAL_APP_PRIVATE_ROUTES: readonly PrivateRouteContract[] = Object.freeze([
  { id: "social.app.session", method: "POST", path: APP_SESSION_PATH, maxBodyBytes: 0 },
  { id: "social.app.wallet.read", method: "GET", path: APP_WALLET_PATH, maxBodyBytes: 0 },
  { id: "social.app.wallet.read", method: "HEAD", path: APP_WALLET_PATH, maxBodyBytes: 0 },
  { id: "social.app.wallet.create", method: "POST", path: APP_WALLET_PATH, maxBodyBytes: 0 },
  { id: "social.app.wallet.sign", method: "POST", path: APP_WALLET_SIGN_PATH, maxBodyBytes: APP_SIGN_BODY_BYTES },
  { id: "social.app.wallet.withdraw", method: "POST", path: APP_WALLET_WITHDRAW_PATH, maxBodyBytes: 4096, resourceClass: "provider-heavy" },
  { id: "social.app.wallet.send", method: "POST", path: APP_WALLET_SEND_PATH, maxBodyBytes: APP_SIGN_BODY_BYTES, resourceClass: "provider-heavy" },
  { id: "social.app.perps.market-funding", method: "GET", path: APP_PERPS_MARKET_FUNDING_PATH, maxBodyBytes: 0 },
  { id: "social.app.perps.book", method: "GET", path: APP_PERPS_BOOK_PATH, maxBodyBytes: 0 },
  { id: "social.app.perps.markets", method: "GET", path: APP_PERPS_MARKETS_PATH, maxBodyBytes: 0 },
  // Before the path of one market, which would take it for a market's name.
  { id: "social.app.perps.market-lines", method: "GET", path: APP_PERPS_MARKET_LINES_PATH, maxBodyBytes: 0 },
  { id: "social.app.perps.market", method: "GET", path: APP_PERPS_MARKET_PATH, maxBodyBytes: 0 },
  { id: "social.app.perps.market-candles", method: "GET", path: APP_PERPS_MARKET_CANDLES_PATH, maxBodyBytes: 0 },
  { id: "social.app.perps.market-live", method: "GET", path: APP_PERPS_MARKET_LIVE_PATH, maxBodyBytes: 0 },
  { id: "social.app.trending", method: "GET", path: APP_TRENDING_PATH, maxBodyBytes: 0 },
  { id: "social.messages.list", method: "GET", path: COIN_MESSAGES_PATH, maxBodyBytes: 0 },
  { id: "social.messages.unread", method: "GET", path: COIN_MESSAGES_UNREAD_PATH, maxBodyBytes: 0 },
  { id: "social.messages.send", method: "POST", path: COIN_MESSAGES_PATH, maxBodyBytes: 4096 },
  { id: "social.messages.read", method: "POST", path: COIN_MESSAGES_READ_PATH, maxBodyBytes: 4096 },
  { id: "social.messages.accept", method: "POST", path: COIN_MESSAGES_ACCEPT_PATH, maxBodyBytes: 4096 },
  { id: "social.messages.dismiss", method: "DELETE", path: COIN_MESSAGE_PATH, maxBodyBytes: 0 },
  { id: "social.blocks.list", method: "GET", path: ACCOUNT_BLOCKS_PATH, maxBodyBytes: 0 },
  { id: "social.blocks.put", method: "PUT", path: ACCOUNT_BLOCK_PATH, maxBodyBytes: 0 },
  { id: "social.blocks.delete", method: "DELETE", path: ACCOUNT_BLOCK_PATH, maxBodyBytes: 0 },
  { id: "social.reports.create", method: "POST", path: ACCOUNT_REPORTS_PATH, maxBodyBytes: 4096 },
  { id: "social.following.trades", method: "GET", path: FOLLOWING_PAD_PATHS.trades, maxBodyBytes: 0 },
  { id: "social.following.holders", method: "GET", path: FOLLOWING_PAD_PATHS.holders, maxBodyBytes: 0 },
  { id: "social.following.traders", method: "GET", path: FOLLOWING_PAD_PATHS.traders, maxBodyBytes: 0 },
  { id: "social.me.coin-trades", method: "GET", path: MY_PAD_TRADES_PATH, maxBodyBytes: 0 },
  { id: "social.known-buys", method: "GET", path: KNOWN_BUYS_PATH, maxBodyBytes: 0 },
  { id: "social.deletion.read", method: "GET", path: ACCOUNT_DELETION_PATH, maxBodyBytes: 0 },
  { id: "social.deletion.start", method: "POST", path: ACCOUNT_DELETION_PATH, maxBodyBytes: 256 },
  { id: "social.deletion.stop", method: "DELETE", path: ACCOUNT_DELETION_PATH, maxBodyBytes: 0 },
]);
