/**
 * A reader's profile picture for the example frames.
 *
 * Inline rather than a file in `public/`, because `avatarSource` accepts only an `https` URL or an
 * inline raster: a root-relative path is rejected before any request, so a picture served from this
 * app would never reach the screen and the frame would quietly show the fallback instead. It is 16
 * square and scaled up, which is enough to tell a photo from a glyph in a 28px ball.
 */
export const EXAMPLE_AVATAR = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAIAAACQkWg2AAACeklEQVR42gXBoau8MAAA4P11v/DCCy9cuHDBYDAYDAaDwaBgUDAoGFQOdsLCDY7xxBdmMGgRwbIykJUtGBaN/r4PXP+a86vR3436afZbw+7N+mgmoxnMprMabDet09RuU3hN6jdR0IDrC57fUP9AdYP7HbIHXA04mXCwYGdD7MDWhbUHCx+mAYxCCK5vdP4gfUPqjvYHYgZaTTRZaLBR5yDsotZDtY+KAKUhimIErh983rC+Y/XAu4GZiVcLTzYeHNy5GHu49XEd4CLEaYyjBIPrRs470Q+iDLKbhFlktcnkkMElnUewT9qA1CEpYpImJMoIuO79+ei10Suz362e2f3q9JPbD17f+T0O+jbs67gvkj7N+ijvwfWgp0G1SZVFd5syh64unTw6+LQLKA5pG9M6oUVG05xGJQWXMZ7mqK1R2ePujMwdV2+c/HEIxi4ccTy2yVhnY5GPaTlG1Qgucz6tWduzcubdnZk3r/48BfMQzl0842Rus7nO56Kc02qOnjO4rOW0F+0syl12b2H+sgbLFC5DvHTJgrOlzZe6XIpqSZ9L9FrAZW+ns2l3U962+xsLtjXcpngbkq3LNpxvbbnV1VY8t/S1RWgDl8NOl2mPKZ/tAWMhW2M2JWzIWJczXLK2YvWTFS+WIha9Gbhcfnpc+1wFfA85i/ma8CnjQ867kuOKt09ev3iBePrm0YeDyxOnL3QgVCj2WLBErJmYcjGUoqsEfor2JWokirdIPyL6FeDy5RlIHUoVyz2RLJNrLqdSDpXsnhK/ZItk/ZbFR6a/MvqT4AqOMzx0fKjk2LOD5cdaHlN1DM+jex0YHe37qD9H8Xukf0dEj/+lFAqf+WZl7QAAAABJRU5ErkJggg==";
