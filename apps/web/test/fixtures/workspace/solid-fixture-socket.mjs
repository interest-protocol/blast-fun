import { COIN_FIXTURE, CURVE_POOL_KEY, VENUE_POOL_KEY, curvePoolSummary } from "../../../../../packages/core/test/fixtures/modules/launchpad-coin/fixtures.ts";
const sockets = new Set();
const checkpoint = 350570128;
const sui = "0x" + "0".repeat(63) + "2::sui::SUI";
const usdc = "0xdba34672e30cb065b1f93e3ab55318768fd6fef66c15942c9f7cb846e2f900e7::usdc::USDC";
const blasty = "0xe7a1a9ee8778d93fbbb968fa0cd82e4925c12dc972b631cc7dff82e1e103b235::blasty::BLASTY";
const cetus = "cetus:0x51e883ba7c0b566a26cbc8a94cd33eb0abd418a77cc1e60ad22fd9b1f29cd2ab";
const supply = { network: "mainnet", deployment_fingerprint: "ab".repeat(32), checkpoint, timestamp_ms: Date.now(), observed_ms: Date.now(), lag_ms: 0 };
const send = (socket, type, data) => socket.send("event: " + type + "\ndata: " + JSON.stringify(data) + "\n\n");
function priceBaseline(socket, coins) {
  const prices = coins.map((coin_type) => ({
    coin_type, usd_price: coin_type === sui ? "3.8" : "0.00001", as_of_ms: Date.now(),
  }));
  send(socket, "prices", { checkpoint, prices });
}
function fence(socket, pool) {
  send(socket, "status", { state: "live", pool_key: pool, checkpoint: checkpoint - 1, cursor: [checkpoint - 1, 0, 0, 0].join(":"), provenance: { ...supply, checkpoint: checkpoint - 1 } });
}
const mockDigest = "1".repeat(32);
const listed = "0x" + "7".repeat(64);
const commitSale = "0x" + "4".repeat(64);
const graduated = "0x" + "0".repeat(63) + "4::orca::COIN";
const amountSets = {
  small: { side: "buy", curve: ["2000000000", "1.32709392"], commit: "2500000", listed: ["9200000", "9.2"], graduated: ["8200000000", "8"], sui: ["12000000", "12"] },
  large: { side: "sell", curve: ["147400000000", "140"], commit: "155000000", listed: ["147400000", "147.4"], graduated: ["147400000000", "140"], sui: ["147400000", "147.4"] },
};
let sequence = 0;

function emit(large) {
  const at = Date.now();
  const part = sequence++;
  const cursor = (slot) => [checkpoint, slot, 0, part].join(":");
  const values = amountSets[large ? "large" : "small"];
  const kind = "trade_" + values.side;
  const curve = { activity_id: cursor(33), kind, coin_type: blasty, venue: "blast_curve", quote_type: sui, quote_atoms: values.curve[0], usd: values.curve[1] };
  const commitment = { activity_id: cursor(34), kind: "presale_commit", presale_id: commitSale, quote_type: usdc, quote_atoms: values.commit };
  const sale = { activity_id: cursor(35), kind, presale_id: listed, venue: "bluefin", quote_type: usdc, quote_atoms: values.listed[0], usd: values.listed[1] };
  const migrated = { activity_id: cursor(36), kind, coin_type: graduated, venue: "cetus", quote_type: sui, quote_atoms: values.graduated[0], usd: values.graduated[1] };
  for (const socket of sockets) {
    for (const hint of [curve, commitment, sale, migrated]) send(socket, "hint", { type: "activity", timestamp_ms: at, ...hint });
    send(socket, "presale", {
      type: "presale_trade", presale_id: listed, cursor: sale.activity_id, timestamp_ms: at,
      kind, quote_type: usdc, quote_atoms: sale.quote_atoms, coin_atoms: "1230000",
      actor: commitSale, digest: mockDigest, usd: sale.usd, venue: sale.venue,
    });
    send(socket, "trade_cue", {
      coin_type: sui, cursor: cursor(33), side: values.side, timestamp_ms: at,
      quote_atoms: values.sui[0], usd: values.sui[1], quote_type: usdc, pool_key: cetus,
    });
    sendPools(socket, values, cursor(33), at);
  }
}

function sendPools(socket, values, cursor, at) {
  for (const pool of socket.data.pools) {
    if (![cetus, CURVE_POOL_KEY, VENUE_POOL_KEY].includes(pool)) continue;
    const trade = fixtureTrade(pool, values, cursor, at);
    send(socket, "market", {
      type: "trade", cursor, checkpoint, timestamp_ms: at,
      provenance: { ...supply, timestamp_ms: at, observed_ms: at },
      summary: pool === CURVE_POOL_KEY ? curvePoolSummary("live") : { coin: pool === cetus ? sui : COIN_FIXTURE.coinType },
      trade,
    });
  }
}

function fixtureTrade(pool, { side, curve, graduated, sui: suiAmount }, cursor, at) {
  const isCurve = pool === CURVE_POOL_KEY;
  const isSui = pool === cetus;
  const [quoteAmount, usd] = isSui ? suiAmount : isCurve ? curve : graduated;
  const coinAmount = isCurve ? "120650884306468" : "3000000000";
  return {
    cursor, timestamp_ms: at,
    digest: isCurve && side === "buy" ? "2FSWG56a9b5Ldcp4SkNSSmbyUe91qsayiVDgbA8pKanK" : mockDigest,
    pool_key: pool, venue: pool.split(":")[0], trader: COIN_FIXTURE.creator, side, kind: isCurve ? side : "swap",
    quote_amount: quoteAmount, meme_amount: coinAmount, price: isSui ? "2" : "0.0000109", volume_usd: usd,
    venue_swap: isCurve ? null : {
      amount_in: quoteAmount, amount_out: coinAmount, ref_amount: isSui ? "0" : null,
      before_sqrt_price: "18446744073709551616", after_sqrt_price: "18446744073709551617", a_to_b: side === "buy",
    },
  };
}

setInterval(() => {
  for (const socket of sockets) send(socket, "heartbeat", {});
}, 4_000);

Bun.serve({
  port: 3387, hostname: "127.0.0.1",
  fetch(request, server) {
    const url = new URL(request.url);
    if (url.pathname === "/emit") {
      emit(url.searchParams.get("size") === "large");
      return new Response("fixture", { headers: { "Access-Control-Allow-Origin": "http://127.0.0.1:3386" } });
    }
    if (url.pathname === "/v1/socket" && server.upgrade(request, {
      data: { pools: url.searchParams.getAll("pool"), prices: url.searchParams.getAll("price_coin") },
      headers: { "Sec-WebSocket-Protocol": "blast-live.v1" },
    })) return;
    return new Response("Solid fixture only", { status: 404 });
  },
  websocket: {
    open(socket) {
      sockets.add(socket);
      send(socket, "hint", { type: "hello", set: true, trade_cues: true, price_status: true, provenance: supply });
      send(socket, "hint", { type: "pong", presale_checkpoint: checkpoint - 1 });
      priceBaseline(socket, socket.data.prices);
      for (const pool of socket.data.pools) fence(socket, pool);
    },
    message(socket, wire) {
      const f = JSON.parse(String(wire));
      if (f.op === "set") {
        socket.data.pools = f.pools;
        send(socket, "set", { seq: f.seq, ok: true, held: { pools: f.pools, price_coins: f.price_coins, presale: f.presale, trade_cues: f.trade_cues ?? false, discovery: false } });
        send(socket, "hint", { type: "pong", presale_checkpoint: checkpoint - 1 });
        priceBaseline(socket, f.price_coins);
        for (const pool of f.pools) fence(socket, pool);
      }
      if (f.op === "ping") send(socket, "pong", {});
    },
    close(socket) { sockets.delete(socket); },
  },
});
