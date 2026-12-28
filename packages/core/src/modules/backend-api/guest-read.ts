/**
 * The website's proxy marks a coin read of somebody without a gate cookie with this header. The backend, which takes only the
 * website's signed reads, counts those together (`guest_coin_read_global`), so they can't use up what everybody else needs.
 */
export const GUEST_READ_HEADER = "x-blast-guest-read";
