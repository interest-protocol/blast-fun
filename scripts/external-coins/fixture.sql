CREATE DOMAIN u32 AS BIGINT CHECK (VALUE BETWEEN 0 AND 4294967295);
CREATE DOMAIN u64 AS NUMERIC
    CHECK (VALUE BETWEEN 0 AND 18446744073709551615 AND VALUE = trunc(VALUE));
CREATE DOMAIN u128 AS NUMERIC
    CHECK (VALUE BETWEEN 0 AND 340282366920938463463374607431768211455 AND VALUE = trunc(VALUE));
-- Exact decimals for prices and USD values. NaN and the infinities are rejected.
CREATE DOMAIN finite_numeric AS NUMERIC CHECK (abs(VALUE) < 'Infinity');
CREATE TABLE candles_1m (
    pool_key TEXT NOT NULL,
    bucket_start BIGINT NOT NULL CHECK (bucket_start >= 0),
    open finite_numeric NOT NULL CHECK (open >= 0),
    high finite_numeric NOT NULL CHECK (high >= 0),
    low finite_numeric NOT NULL CHECK (low >= 0),
    close finite_numeric NOT NULL CHECK (close >= 0),
    volume_meme u128 NOT NULL,
    volume_quote u128 NOT NULL,
    volume_usd finite_numeric CHECK (volume_usd >= 0),
    buys BIGINT NOT NULL CHECK (buys >= 0),
    sells BIGINT NOT NULL CHECK (sells >= 0),
    trades BIGINT NOT NULL CHECK (trades > 0),
    checkpoint BIGINT NOT NULL CHECK (checkpoint >= 0),
    tx_slot u32 NOT NULL,
    event_slot u32 NOT NULL,
    part u32 NOT NULL,
    PRIMARY KEY (pool_key, bucket_start),
    CHECK (trades = buys + sells),
    CHECK (low <= open AND open <= high AND low <= close AND close <= high)
);

CREATE TABLE candles_1d (LIKE candles_1m INCLUDING CONSTRAINTS, PRIMARY KEY (pool_key, bucket_start));
CREATE TABLE tracked_pool_trades (
    pool_key TEXT NOT NULL,
    checkpoint BIGINT NOT NULL,
    tx_slot BIGINT NOT NULL,
    event_slot BIGINT NOT NULL,
    part BIGINT NOT NULL,
    payload JSONB NOT NULL,
    PRIMARY KEY (pool_key, checkpoint, tx_slot, event_slot, part)
);
CREATE TABLE pool_candle_state (
    pool_key TEXT PRIMARY KEY,
    state JSONB NOT NULL CHECK (jsonb_typeof(state) = 'object')
);
