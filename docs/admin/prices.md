# Prices

The admin website sets what everything Blast itself charges for costs (Jose,
2026-12-22 and 2026-12-23), each from 1 to 100,000 whole SUI and with a reason:

- a [coin name](../social/coin-names.md);
- a [boost](../social/promoted-coins.md);
- [creating a presale](../social/presale-fee.md);
- [launching a coin or a post-quantum coin](../launchpad/launch-creation.md#what-a-launch-costs).
  Launching a coin may also cost 0, and does until a price is set.

Everything is paid in SUI (Jose, 2026-12-23), so that the treasury holds SUI. A
coin name was in USDC before that. A number set then is not a price in SUI: names
are closed until a new one is entered.

- The next buyer pays the new price at once. Pages show it within about a minute
  (10 seconds in the backend's shared cache plus the edge's share window). A buyer
  whose screen still shows the old price is told that it changed before they sign.
  A purchase already being made when the price changes keeps the price it began with.
- An order keeps the price it was made at. Its `price_version` is `admin-<n>`,
  the nth price set here, or the date of the price list in the code.
- A price never opens or closes a sale, except that coin names wait for their first
  price in SUI. That stays with the service's settings
  (the treasury, the pause and the read switches), and so does who may buy during
  a test.
- Until a price is set here, a coin name is not sold. A boost costs the service's
  own setting (`BLAST_PROMOTION_PRICE_SUI`). A presale costs
  10 SUI, and it is on sale once `BLAST_PRESALE_FEE_TREASURY` is set. Launching a
  coin is free, and its price is charged once `BLAST_LAUNCH_FEE_TREASURY` is set.
  A post-quantum coin costs `LAUNCH_POST_QUANTUM_FEE_MIST`.

`/api/admin/prices` uses the same private bearer as the
[check mark](verified-mark.md). `GET` returns each price and the coin it is in, the hours a buyer has it for, whether it is on sale
and its last ten changes, each with the coin it was in. `POST {product, amount, currency, reason}` sets one; `product` is
`coin_name`, `boost`, `presale`, `coin_launch` or `post_quantum`, and `currency` is
`SUI`. A coin name's price without it is refused (409): that page still says USDC. The price is one row per product in
`mission_control_sale_price` (migrations `0229_admin_controls`, `0231_presale_price`,
`0232_launch_prices` and `0233_coin_name_currency`), and every change
appends a `price.set` row to `social_operator_log` in the same transaction.

The migration has to be on the database before the code: without its tables no
name can be bought or settled. Use the page only once every older instance has
stopped: they ignore the prices and the bans set here. Rolling the migration back deletes the prices, the marks and
the banned names set here, so pause sales and copy those rows first.
