import { socialAppRoutes, socialAppWithdrawRoutes } from "../modules/social/app/runtime.ts";
import { accountDeletionRoutes } from "../modules/social/account-deletion/runtime.ts";
import { coinMessageRoutes } from "../modules/social/coin-messages/runtime.ts";
import { followingPadRoutes } from "../modules/social/following-pads/runtime.ts";
import { knownBuysRoute } from "../modules/social/known-buys/runtime.ts";
import type { PrivateHandlers } from "./handler.ts";

export const SOCIAL_APP_HANDLERS = {
  "social.app.session": (request, { client }) => socialAppRoutes().session(request, client),
  "social.app.wallet.read": (request, { client }) => socialAppRoutes().wallet(request, client),
  "social.app.wallet.create": (request, { client }) => socialAppRoutes().createWallet(request, client),
  "social.app.wallet.sign": (request, { client }) => socialAppRoutes().sign(request, client),
  "social.app.wallet.withdraw": (request, { client }) => socialAppWithdrawRoutes().withdraw(request, client),
  "social.app.wallet.send": (request, { client }) => socialAppWithdrawRoutes().send(request, client),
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
  "social.following.trades": (request, { client }) => followingPadRoutes().trades(request, client),
  "social.following.holders": (request, { client }) => followingPadRoutes().holders(request, client),
  "social.following.traders": (request, { client }) => followingPadRoutes().traders(request, client),
  "social.me.coin-trades": (request, { client }) => followingPadRoutes().mine(request, client),
  "social.known-buys": (request, { client }) => knownBuysRoute()(request, client),
  "social.deletion.read": (request, { client }) => accountDeletionRoutes().read(request, client),
  "social.deletion.start": (request, { client }) => accountDeletionRoutes().start(request, client),
  "social.deletion.stop": (request, { client }) => accountDeletionRoutes().stop(request, client),
} satisfies PrivateHandlers;
