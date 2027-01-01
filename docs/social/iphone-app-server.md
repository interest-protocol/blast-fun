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
- On each server one read serves everybody who looks, and nothing is read while nobody does, unless `BLAST_HOME_OUTSIDE_READY`
  has every server read the list and the lines on a clock. The perps reads of all servers
  together send Aftermath at most 800 requests in 10 seconds, counted in the public cache's Redis. While that is away, and for
  10 seconds after, a server counts its own requests and sends at most 100. If the shared count takes longer than
  50 ms, the server skips that request because Redis could still refuse it. Parchment gets at most 240 from each. At most 28 run at a time for each venue on a server, 16 of these for
  charts and histories. A list, chart, book or funding read that failed is left alone for two
  seconds, while the server still looks at what the others have read. Only markets of the app's own list
  (`markets.json`, `contracts.json`) reach a venue.
- A venue that doesn't answer is named in `missing_venues`, and the other one still shows. One market that can't be read is
  missing alone.
- `newest` of a chart or a live answer goes back as `after` as it came. It says how new the app's candles are, so a server that is
  behind never takes them back.

## Trending

`GET /api/social/app/trending?ungraduated=blast,suipump` is one list of coins and perps, 20 rows a page, for a person who is
signed in.

- **The order:** what at least five people traded in 24 hours, the most people first and then the most money. Behind it the
  quiet ones, a perp and a coin in turns. Perps follow venue volume. Before rollout, set
  `BLAST_APP_TRENDING_FIRST` on every API server to the comma-separated canonical catalog types for
  SUI, suiWBTC, suiETH, WAL and DEEP in that order. Unset, only SUI has priority. Missing or unpriced
  entries are omitted. Quiet launches follow by volume, then the other tracked coins in catalog order.
  The people of a launchpad's coin are everybody who traded it there. Nobody counts a perp's people yet, so `people_24h` is null.
- **One state:** all servers make one order a minute for each choice of launchpads and keep it for 15 minutes in the public
  cache's Redis. `next_cursor` stays in it, so no page repeats a row or leaves one out. `cursor` brings the same page again with
  new figures. After 15 minutes the answer is 409 `list_expired`: begin again without a cursor. While that Redis is away, a server
  only knows the lists that it made itself, and answers 503 for another one's: ask again.
- With perps off, the first read can use the ranking's coin rows while their price lines load. The next read picks up the lines. A cold read can wait up to 1.8 seconds for coins within the same overall deadline.
- **Half a list** says so in `missing` and `missing_venues`, and the servers try again after 20 seconds. The whole order of the
  minute before is better than half a new one. While the coins' rows can't be read, their last
  figures serve for up to a minute. After that a new list has only the perps and the large
  coins. In a list that somebody reads on, a row that can't be read is left out, and `missing` names its half.
- **Coins of Blast's list** (`large_coin`) bring their name, picture, price with its time and day's change. One without a price isn't in the list,
  and one that a launchpad's coins already hold comes once. Their last prices serve for up to a minute.
- It has up to 100 launchpad coins, those with the most dollars and at least one person who traded them in 24 hours, and every perp. It needs blast-infra's `coin_types` and `ungraduated`.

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
