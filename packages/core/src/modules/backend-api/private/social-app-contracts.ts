import {
  APP_BALANCE_PATH, APP_CONFIG_PATH, APP_ORDER_APPROVE_PATH, APP_ORDER_CANCEL_PATH, APP_ORDER_PATH, APP_ORDER_RETRY_PATH, APP_ORDER_TAKE_BACK_PATH, APP_ORDERS_PATH, APP_QUOTES_PATH,
  APP_STOCK_TERMS_PATH, APP_WALLETS_PATH, APP_WITHDRAWAL_TERMS_PATH, APP_WITHDRAWALS_PATH,
} from "../../social/contracts/app-orders.ts";
import { APP_PERPS_HISTORY_PATH, APP_PERPS_POSITIONS_PATH, APP_PERPS_QUOTES_PATH, APP_PERPS_TERMS_PATH } from "../../social/contracts/app-perps.ts";
import {
  APP_PERPS_BOOK_PATH, APP_PERPS_FUNDING_PATH, APP_PERPS_MARKET_FUNDING_PATH, APP_PERPS_ORDER_HISTORY_PATH, APP_PERPS_WAITING_PATH,
} from "../../social/contracts/app-perps-orders.ts";
import {
  APP_PERPS_MARKET_CANDLES_PATH, APP_PERPS_MARKET_LINES_PATH, APP_PERPS_MARKET_LIVE_PATH, APP_PERPS_MARKET_PATH, APP_PERPS_MARKETS_PATH,
} from "../../social/contracts/app-perps.ts";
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
  { id: "social.app.config.read", method: "GET", path: APP_CONFIG_PATH, maxBodyBytes: 0 },
  { id: "social.app.wallets.read", method: "GET", path: APP_WALLETS_PATH, maxBodyBytes: 0, resourceClass: "provider-heavy" },
  { id: "social.app.wallets.create", method: "POST", path: APP_WALLETS_PATH, maxBodyBytes: 0, resourceClass: "provider-heavy" },
  { id: "social.app.balance.read", method: "GET", path: APP_BALANCE_PATH, maxBodyBytes: 0, resourceClass: "provider-heavy" },
  { id: "social.app.quotes.create", method: "POST", path: APP_QUOTES_PATH, maxBodyBytes: 4096, resourceClass: "provider-heavy", country: true },
  { id: "social.app.orders.create", method: "POST", path: APP_ORDERS_PATH, maxBodyBytes: 20_480, resourceClass: "provider-heavy", country: true },
  { id: "social.app.orders.list", method: "GET", path: APP_ORDERS_PATH, maxBodyBytes: 0 },
  { id: "social.app.orders.read", method: "GET", path: APP_ORDER_PATH, maxBodyBytes: 0, resourceClass: "provider-heavy" },
  { id: "social.app.orders.approve", method: "POST", path: APP_ORDER_APPROVE_PATH, maxBodyBytes: 8192, resourceClass: "provider-heavy" },
  { id: "social.app.orders.cancel", method: "POST", path: APP_ORDER_CANCEL_PATH, maxBodyBytes: 0, resourceClass: "provider-heavy" },
  { id: "social.app.orders.retry", method: "POST", path: APP_ORDER_RETRY_PATH, maxBodyBytes: 8192, resourceClass: "provider-heavy", country: true },
  { id: "social.app.withdrawals.create", method: "POST", path: APP_WITHDRAWALS_PATH, maxBodyBytes: 8192, resourceClass: "provider-heavy" },
  { id: "social.app.withdrawals.terms", method: "GET", path: APP_WITHDRAWAL_TERMS_PATH, maxBodyBytes: 0, resourceClass: "provider-heavy" },
  { id: "social.app.stock-terms.accept", method: "PUT", path: APP_STOCK_TERMS_PATH, maxBodyBytes: 4096 },
  { id: "social.app.orders.take-back", method: "POST", path: APP_ORDER_TAKE_BACK_PATH, maxBodyBytes: 0, resourceClass: "provider-heavy" },
  { id: "social.app.perps.quotes", method: "POST", path: APP_PERPS_QUOTES_PATH, maxBodyBytes: 8192, resourceClass: "provider-heavy", country: true },
  { id: "social.app.perps.positions", method: "GET", path: APP_PERPS_POSITIONS_PATH, maxBodyBytes: 0, resourceClass: "provider-heavy" },
  { id: "social.app.perps.trades", method: "GET", path: APP_PERPS_HISTORY_PATH, maxBodyBytes: 0, resourceClass: "provider-heavy" },
  { id: "social.app.perps-terms.accept", method: "PUT", path: APP_PERPS_TERMS_PATH, maxBodyBytes: 4096 },
  { id: "social.app.perps.waiting", method: "GET", path: APP_PERPS_WAITING_PATH, maxBodyBytes: 0, resourceClass: "provider-heavy" },
  { id: "social.app.perps.history", method: "GET", path: APP_PERPS_ORDER_HISTORY_PATH, maxBodyBytes: 0, resourceClass: "provider-heavy" },
  { id: "social.app.perps.funding", method: "GET", path: APP_PERPS_FUNDING_PATH, maxBodyBytes: 0, resourceClass: "provider-heavy" },
  { id: "social.app.perps.market-funding", method: "GET", path: APP_PERPS_MARKET_FUNDING_PATH, maxBodyBytes: 0, resourceClass: "provider-heavy" },
  { id: "social.app.perps.book", method: "GET", path: APP_PERPS_BOOK_PATH, maxBodyBytes: 0, resourceClass: "provider-heavy" },
  { id: "social.app.perps.markets", method: "GET", path: APP_PERPS_MARKETS_PATH, maxBodyBytes: 0 },
  // Before the path of one market, which would take it for a market's name.
  { id: "social.app.perps.market-lines", method: "GET", path: APP_PERPS_MARKET_LINES_PATH, maxBodyBytes: 0 },
  { id: "social.app.perps.market", method: "GET", path: APP_PERPS_MARKET_PATH, maxBodyBytes: 0 },
  { id: "social.app.perps.market-candles", method: "GET", path: APP_PERPS_MARKET_CANDLES_PATH, maxBodyBytes: 0 },
  { id: "social.app.perps.market-live", method: "GET", path: APP_PERPS_MARKET_LIVE_PATH, maxBodyBytes: 0 },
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
  { id: "social.known-buys", method: "GET", path: KNOWN_BUYS_PATH, maxBodyBytes: 0 },
  { id: "social.deletion.read", method: "GET", path: ACCOUNT_DELETION_PATH, maxBodyBytes: 0 },
  { id: "social.deletion.start", method: "POST", path: ACCOUNT_DELETION_PATH, maxBodyBytes: 256 },
  { id: "social.deletion.stop", method: "DELETE", path: ACCOUNT_DELETION_PATH, maxBodyBytes: 0 },
]);
