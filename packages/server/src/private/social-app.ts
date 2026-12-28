import { socialAppRoutes, socialAppWithdrawRoutes } from "../modules/social/app/runtime.ts";
import { appOrderRoutes, appPerpsListRoutes } from "../modules/social/app-orders/runtime.ts";
import { accountDeletionRoutes } from "../modules/social/account-deletion/runtime.ts";
import { coinMessageRoutes } from "../modules/social/coin-messages/runtime.ts";
import { knownBuysRoute } from "../modules/social/known-buys/runtime.ts";
import type { PrivateHandlers } from "./handler.ts";

export const SOCIAL_APP_HANDLERS = {
  "social.app.session": (request, { client }) => socialAppRoutes().session(request, client),
  "social.app.wallet.read": (request, { client }) => socialAppRoutes().wallet(request, client),
  "social.app.wallet.create": (request, { client }) => socialAppRoutes().createWallet(request, client),
  "social.app.wallet.sign": (request, { client }) => socialAppRoutes().sign(request, client),
  "social.app.wallet.withdraw": (request, { client }) => socialAppWithdrawRoutes().withdraw(request, client),
  "social.app.wallet.send": (request, { client }) => socialAppWithdrawRoutes().send(request, client),
  "social.app.config.read": (request, { client }) => appOrderRoutes().config(request, client),
  "social.app.wallets.read": (request, { client }) => appOrderRoutes().wallets(request, client),
  "social.app.wallets.create": (request, { client }) => appOrderRoutes().makeWallets(request, client),
  "social.app.balance.read": (request, { client }) => appOrderRoutes().balance(request, client),
  "social.app.quotes.create": (request, { client }) => appOrderRoutes().quote(request, client),
  "social.app.orders.create": (request, { client }) => appOrderRoutes().create(request, client),
  "social.app.orders.list": (request, { client }) => appOrderRoutes().list(request, client),
  "social.app.orders.read": (request, { client }) => appOrderRoutes().read(request, client),
  "social.app.orders.approve": (request, { client }) => appOrderRoutes().approve(request, client),
  "social.app.orders.cancel": (request, { client }) => appOrderRoutes().cancel(request, client),
  "social.app.orders.retry": (request, { client }) => appOrderRoutes().retry(request, client),
  "social.app.withdrawals.create": (request, { client }) => appOrderRoutes().withdraw(request, client),
  "social.app.withdrawals.terms": (request, { client }) => appOrderRoutes().withdrawalTerms(request, client),
  "social.app.stock-terms.accept": (request, { client }) => appOrderRoutes().stockTerms(request, client),
  "social.app.perps.waiting": (request, { client }) => appPerpsListRoutes().waiting(request, client),
  "social.app.perps.history": (request, { client }) => appPerpsListRoutes().history(request, client),
  "social.app.perps.funding": (request, { client }) => appPerpsListRoutes().funding(request, client),
  "social.app.perps.market-funding": (request, { client }) => appPerpsListRoutes().marketFunding(request, client),
  "social.app.perps.book": (request, { client }) => appPerpsListRoutes().book(request, client),
  "social.messages.list": (request, { client }) => coinMessageRoutes().list(request, client),
  "social.messages.unread": (request, { client }) => coinMessageRoutes().unread(request, client),
  "social.messages.send": (request, { client }) => coinMessageRoutes().send(request, client),
  "social.messages.read": (request, { client }) => coinMessageRoutes().markRead(request, client),
  "social.messages.accept": (request, { client }) => coinMessageRoutes().accept(request, client),
  "social.messages.dismiss": (request, { client }) => coinMessageRoutes().dismiss(request, client),
  "social.blocks.list": (request, { client }) => coinMessageRoutes().blocks(request, client),
  "social.blocks.put": (request, { client }) => coinMessageRoutes().block(request, client),
  "social.blocks.delete": (request, { client }) => coinMessageRoutes().unblock(request, client),
  "social.reports.create": (request, { client }) => coinMessageRoutes().report(request, client),
  "social.known-buys": (request, { client }) => knownBuysRoute()(request, client),
  "social.deletion.read": (request, { client }) => accountDeletionRoutes().read(request, client),
  "social.deletion.start": (request, { client }) => accountDeletionRoutes().start(request, client),
  "social.deletion.stop": (request, { client }) => accountDeletionRoutes().stop(request, client),
} satisfies PrivateHandlers;
