# Take down a published card image

Unpublish it: `UPDATE mission_control_cards SET published_at = NULL WHERE card_id = '<id>';`
Our image is gone within about a minute, without a redeploy or a cache purge. The owner's next
share publishes it again. Copies that X and other sites already fetched stay out of our reach.

Keep `CARD_IMAGE_BLOB_ACCESS=private`. The store also holds previews of cards nobody has
published.

## A published profit picture

It has no row to unpublish and is cached for a year. Its link ends in its id. Delete
`pnl-cards/<id>.png` from the card image store, then purge the picture's address from the website's
CDN cache. A coin picture that is covered later stays in the profit pictures published before, until
someone does this. Browsers, X and other sites keep the copies they already fetched.
