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

## Perps markets

The app shows the coin markets of Aftermath and Parchment and trades none of them: every market answers `can_open: false`
with `perps_off`. `BLAST_APP_PERPS_READS=1` turns the calls on; without it they answer `service_unavailable`.

- `GET /api/social/app/perps/markets`, `/markets/lines` and `/markets/{market_id}`, with `/live`, `/candles`, `/book` and
  `/funding` under one market. Order books and funding are Aftermath's only. A person must be signed in, and no call is about
  their money.
- On each server one read serves everybody who looks, and nothing is read while nobody does. A venue gets at most 240 requests in
  10 seconds from one server, of which 28 at a time and 16 of these for charts and histories. One that failed is left alone for two
  seconds, while the server still looks at what the others have read. Only markets of the app's own list
  (`markets.json`, `contracts.json`) reach a venue.
- A venue that doesn't answer is named in `missing_venues`, and the other one still shows. One market that can't be read is
  missing alone.
- `newest` of a chart or a live answer goes back as `after` as it came. It says how new the app's candles are, so a server that is
  behind never takes them back.

## DCAs and limit orders

- `GET /api/social/me/standing-orders?state=open|past` lists a person's orders at Aftermath on every wallet of the account.
  It only reads: orders are made and ended on the website.
- What can't be read is named in `unread`, by wallet and kind, and never left out in silence. Aftermath lists open limit orders
  only for a signature of the wallet, so these are always named there (`signature_needed`).
- A wallet's list is read at most every ten seconds by each server, and `as_of_ms` says when. The first call gets the last list at once,
  and `next_read_ms` says when to ask again. From then on the app asks with
  `after=<read_at_ms>` of the answer it shows: nothing in the next answer is older than that, whichever server gives it. A coin whose decimals nobody knows has `decimals: null`, and the
  app shows no amount for it.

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
