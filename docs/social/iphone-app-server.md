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
  the person set. It is the app's rule; the server gets no route and no right for it. Selling and withdrawing ask.
- Deleting an account (Jose, 2026-12-26): delete everything of ours, and keep the sign-in, so nobody loses what the
  wallet still holds.

## Sending and withdrawing

- After an unknown result, only settle by id. Building a second transaction before the first one failed or expired can
  send twice.
- `PUT /api/social/me/transfers/{request_id}` records a withdrawal before it is signed. The server then refuses to build
  that id again, and refuses to sign without the record.
- A USDC withdrawal pays no gas and stays valid for up to two days. Without a result it is still on its way, not expired.

## Live prices and trades

- The app asks `POST /api/launchpad/market/ticket` with its gate cookie from `POST /api/social/me/app-session`, and gets
  `url`, `ticket` and `expires_at_ms`. A ticket lives for a minute and opens one socket. A cookie from before this
  release gets a ticket that the socket refuses with 4401: then the app signs its session in once more and asks again.
- It adds what it wants to `url`, at least `?activity=true`; without a query the socket closes with 4400. It opens it
  with the subprotocols `blast-live.v1` and `blast-ticket.<ticket>`, and without an `Origin`. After that
  it is the website's socket: the same topics, frames and close codes.
- Render can turn the close code into 1005: the last frame, `event: close`, always names it.
- The limits count per person, because phones share the addresses of their mobile networks. All apps behind one address
  have a wider limit together (`LIVE_SOCKET.appNetwork`).
- **Release order:** the hints service first, then the API and the website. An older hints service refuses the app's socket.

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
