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

## Deleting the account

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
