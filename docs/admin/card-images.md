# Take down a published card image

The CDN keeps a card image for a year, browsers for a day, and each server remembers which
cards it served as published. To take one down:

1. Unpublish it: `UPDATE mission_control_cards SET published_at = NULL WHERE card_id = '<id>';`
   The owner's next share publishes it again.
2. Redeploy, so no server still answers from memory.
3. Purge `/card/<id>/image` in Vercel's cache settings, once for each `?v=` it was served
   under. A new renderer version does not replace this: the old address stays cached.

Copies that X and other sites already fetched stay out of our reach.

Keep `CARD_IMAGE_BLOB_ACCESS=private`. The store also holds previews of cards nobody has
published.
