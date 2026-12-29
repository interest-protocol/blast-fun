# The iPhone app's server

The app uses the website's own `/api/social/*` routes, so there is one account, one trade path and one record of what
was sent. `modules/social/app/` holds only what a native app cannot do for itself; the contracts are in
`packages/core/src/modules/social/contracts/`. The chat is the agent's, shared with Telegram and the website.

## Rulings

- Sign-in is Apple, Google or X (Jose, 2026-12-25). `GET /api/social/me` never makes an account for a sign-in Blast does
  not know: the app asks "New here, or already on Blast?" first, so nobody lands in an empty account by mistake.
- Every transaction needs the person's own approval, made on their phone for those exact bytes. The server holds no
  standing right to sign.
- Small buys without Face ID (Jose, 2026-12-25): the phone approves them, while the app is open and under the limits
  the person set. It is the app's rule; the server gets no route and no right for it. Withdrawing asks.
- Sells without Face ID (Jose, 2026-12-27): one tap up to a daily limit the person sets, by the same rule. Above it the
  sell asks.
- Deleting an account (Jose, 2026-12-26): delete everything of ours, and keep the sign-in, so nobody loses what the
  wallet still holds.

## Sending and withdrawing

- After an unknown result, only settle by id. Building a second transaction before the first one failed or expired can
  send twice.
- `PUT /api/social/me/transfers/{request_id}` records a withdrawal before it is signed. Once its digest is on record, the
  server refuses to build that id again, and signs only bytes that send what the record says: the same coin, amount and recipient.
- The phone reads what leaves from the bytes, never from our words. Every withdrawal names its coin's type, because an
  owned coin is only an object id. **Release order:** the server, whose gas rules must allow that call, then the website.
  **Way back:** the website first, then the server.
- A USDC withdrawal pays no gas and stays valid for up to two days. Without a result it is still on its way, not expired.
- An app withdrawal of any other coin ends 2.5 minutes after the server built it, by Sui's clock, with the same three last
  calls as a trade (`trade_end`). The server signs none that ends later than three minutes from now. When the person takes
  too long, the app asks for a new one with a new id. The website's withdrawals don't have an end: a page that waits for a
  slow approval still sends.

## Orders

One order runs from the tap to the coin, the dollars or a clear stop (`modules/social/app-orders/`, migration 0244).
`BLAST_APP_ORDERS_JSON` says what the app may do; without it everything is off, and a mistake in it stops the start.

Popular and SuiPump upgrade their contracts whenever they like, and can switch the version in the app's list off minutes later. With
`pad_upgrades` on, a trade that the listed version refuses is built once more through the version that the launchpad's upgrade cap
names. `to_approve.newer_package` then says which package was `listed` and which is `used`; the phone checks on Sui itself that the one
is an upgrade of the other. Without that field the list applies as it is.

- **Fees**: 0.3% on a buy on Sui. None on a sale, and none on a coin that is still on its Blast launch, its swap between
  USDC and SUI included. blast.fun keeps its own rule. The rates are part of the app's contract list
  (`modules/sponsor/app-contracts/`), so a new rate needs a new list and an app that has it.
- Once an approval is on record, only the chain ends a step. Never close one by hand because it looks late: "never sent"
  needs proof, and paying twice is worse than waiting.
- Orders of one person that pay with the same coin take turns. Two transactions over one coin object can't both run, so
  the second is built once the first has its result, or after ten seconds without one.
- `social.app_orders_late` in the log means that money is still on its way after three days. Look the step's `reference`
  up on its chain first; the row says what was asked and what was signed.
- Switching a chain off stops new prices and orders. Orders in motion still finish.
- **Release order:** the migration, then the server, then the website, whose relay carries the paths.

## Perps

Aftermath and Parchment share the orders above and one price call (`modules/social/app-orders/perps/`, migration 0245). `perps` in
`BLAST_APP_ORDERS_JSON` switches on each venue, limit orders and stops apart. Without it nothing opens.

- A switch, a country or a limit only stops what adds risk. Closing, cancelling, taking back and withdrawing always work.
- The country is the one Vercel finds for the visitor's address, signed by the relay on the calls that ask for it (`country` in
  the route's contract). While `countries_off` holds a name, a visitor whose country nobody knows is refused too.
- Blast's gas pays only for the calls of the app's contract list (`modules/sponsor/app-perps.ts`). One thing leaves Blast's own
  coin: 0.001 SUI for each stop, which comes back when our transaction cancels it. Two rate limits cap that.
- There are no stops while `stop_executor` is null. That address may only close the position of a stop at its price. The worker
  `app-stops` holds its key ([workers](../deploy/workers.md#stops-of-the-iphone-app)): start it and see it watch before the
  address goes into the setting, and keep it running for 30 days after the address leaves it.
- An open at Parchment is a request: `filling` until Parchment answers. After a short wait the person can take it back, and an
  order never ends because time passed.
- The transaction that made a perps account, and the person's signature on it, are kept with the account: the phone proves with
  them whose it is. Keep them when a table is changed.
- Contracts of both venues change. Opening stops with `app_update_needed` until the new version is in the app's list.

## An open coin

The app reads `/api/launchpad/market/pads/coins/{launch_id}/live` once a second. Everyone who looks at a coin shares its three
reads of blast-infra. `BLAST_APP_COIN_READ_MS` (1,000 to 10,000) slows every phone down at once, without a new version of the
app: raise it when blast-infra is too busy. `BLAST_APP_LIST_READ_MS` does the same for the lists of coins.

## Deleting the account

An open order of the app holds the deletion back, because its money may still arrive. The deletion then starts by itself.

The profile disappears at once, and the Telegram bot loses its link and its right to sign. Seven days later the social
worker's `erase-accounts` step calls `social_erase_due_accounts` (migration 0241). Until it has run, the person can stop.

- **Release order:** the migration first, then the worker and the server. A worker that runs before the migration fails
  its pass every time.
- **What stays:** the account's id, its Privy id and its wallet; a Season Zero member's X id, which holds their one place;
  records of trades, transfers and fees owed; published coins; other people's blocks of this person. A reported text
  stays, hidden, as the report's evidence.
- **Not erased yet:** the Privy sign-in, uploaded pictures (their addresses wait in `social_erased_media`) and the
  agent's chats.
- A failed erasure is tried again every hour, and the worker raises an alert when one is a day late.
