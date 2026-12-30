// VAR's place in the config: nothing runs until the official address is in, and both kinds of pool work once it is.
import { test } from "node:test";
import assert from "node:assert/strict";
import { VAR, varEntries, PAIRS, WATCH, USDC, QUOTER, QUOTER_V4, NATIVE } from "../src/config.js";
import { sample, venueCall, venueOf } from "../src/index.js";

const T = "0x" + "ab".repeat(20), P3 = "0x" + "cd".repeat(20), P4 = "0x" + "ef".repeat(32), HOOK0 = "0x" + "00".repeat(20);
const v4 = { kind: "v4", quote: USDC, qdec: 6, fee: 3000, tickSpacing: 60, hooks: HOOK0 };

test("off until token, venue and pool are all there", () => {
  if (!VAR.token) { assert.ok(!PAIRS.some(p => p.id === "VAR")); assert.ok(!WATCH.some(w => w.pair === "VAR")); }
  assert.deepEqual(varEntries({ ...VAR, token: T }), { pairs: [], watch: [] });
  assert.deepEqual(PAIRS.slice(0, 3).map(p => p.id), ["cirBTC", "EURC", "WETH"]);
});
test("a v3 pool and a v4 pool each give the right watch entry, and the wrong kind of id is refused", () => {
  const a = varEntries({ ...VAR, token: T, venue: { kind: "v3", fee: 3000 }, pool: P3, ref: "coinbase", sym: "VAR-USD" });
  assert.equal(a.watch[0].address, P3); assert.equal(a.watch[0].pool, "v3 0.3%"); assert.equal(a.pairs[0].poolFee, 3000);
  const b = varEntries({ ...VAR, token: T, venue: v4, pool: P4, ref: "binance", sym: "VARUSDC" });
  assert.equal(b.watch[0].id, P4); assert.equal(b.watch[0].quote, USDC); assert.ok(b.watch[0].show);
  assert.equal(varEntries({ ...VAR, token: T, venue: v4, pool: P4 }).pairs.length, 0, "no exchange: only watched");
  const r = varEntries({ ...VAR, token: T, ref: "coinbase", sym: "VAR-USD" });
  assert.equal(r.pairs[0].route, true, "an exchange but no single pool: best route"); assert.equal(r.watch.length, 0);
  assert.throws(() => varEntries({ ...VAR, token: T, venue: v4, pool: P3 }), /pool id/);
  assert.throws(() => varEntries({ ...VAR, token: "VAR", venue: v4, pool: P4 }), /address/);
});
test("quotes go to the right Uniswap contract, and the old pairs are quoted exactly as before", () => {
  const p = varEntries({ ...VAR, token: T, venue: v4, pool: P4, ref: "binance", sym: "VARUSDC" }).pairs[0];
  assert.equal(venueCall(p, venueOf(p), true, 10n).to, QUOTER_V4);
  const w = PAIRS.find(x => x.id === "cirBTC"), c = venueCall(w, venueOf(w), true, 10000000n);
  assert.equal(c.to, QUOTER); assert.equal(c.qdec, 6);
  assert.ok(c.data.includes(USDC.slice(2)) && c.data.includes(w.token.slice(2)));
});
const w = n => BigInt(n).toString(16).padStart(64, "0"), real = globalThis.fetch;
// A pretend world: bitcoin 80,000, ether 1,600, euro 1.06. The router pays 0.1% less than those prices.
function world({ router = q => ({ code: 200, data: { amount_in: q.get("amount"), expect_amount_out: String(route(q)), gas: 700000 } }) } = {}) {
  const asked = [];
  globalThis.fetch = async (u, o = {}) => {
    u = String(u);
    if (u.includes("binance")) { const x = u.includes("BTC") ? 80000 : 1600; return Response.json({ bidPrice: String(x), askPrice: String(x) }); }
    if (u.includes("coinbase")) return Response.json({ bid: "1.06", ask: "1.06" });
    if (u.includes("peach.ag")) { const q = new URL(u).searchParams; asked.push(q); return Response.json(router(q)); }
    const body = JSON.parse(o.body), one = m => {
      if (m.method === "eth_chainId") return "0x13b2"; if (m.method === "eth_gasPrice") return "0x4a817c800";
      const to = m.params[0].to.toLowerCase(), d = m.params[0].data, btc = PAIRS[0].token.slice(2);
      if (to !== QUOTER.toLowerCase() || !d.includes(btc)) return "0x" + w(0);
      const amt = BigInt("0x" + d.slice(138, 202));
      return "0x" + (d.slice(34, 74) === btc ? w(amt * 800n) : w(amt / 800n)) + w(0);
    };
    return Response.json(Array.isArray(body) ? body.map(m => ({ jsonrpc: "2.0", id: m.id, result: one(m) })) : { jsonrpc: "2.0", id: body.id, result: one(body) });
  };
  return asked;
}
function route(q) {
  const eth = [q.get("from"), q.get("target")].includes(PAIRS[2].token), dec = eth ? 18 : 6, px = eth ? 1600 : 1.06, amt = Number(q.get("amount"));
  return BigInt(Math.floor((q.get("from") === USDC ? amt / 1e6 / px * 10 ** dec : amt / 10 ** dec * px * 1e6) * 0.999));
}
test("a full round: cirBTC from its Uniswap pool, WETH and EURC from the best route, all in dollars", async () => {
  const asked = world();
  try {
    const rows = await sample(), at = (p, n) => rows.find(x => x.pair === p && x.size === n);
    for (const [p, px, slip] of [["cirBTC", 80000, 0], ["WETH", 1600, 0.001], ["EURC", 1.06, 0.001]]) for (const n of [10, 1000]) {
      const r = at(p, n); assert.equal(r.error, null, p);
      assert.ok(Math.abs(r.arc_buy / px - 1 / (1 - slip)) < 1e-4, `${p} buy ${r.arc_buy}`); assert.ok(Math.abs(r.arc_sell / px - (1 - slip)) < 1e-4, `${p} sell ${r.arc_sell}`);
    }
    assert.ok(at("WETH", 10).gas_usd > at("cirBTC", 10).gas_usd, "a route's own gas estimate is used");
    assert.equal(asked.length, 8); assert.ok(asked.every(q => !q.has("custom_fee_bps") && /dEaD$/.test(q.get("executor"))));
  } finally { globalThis.fetch = real; }
});
test("no route, or only part of the amount: the row says so and has no price", async () => {
  for (const router of [() => ({ code: 400, msg: "liquidity is not enough" }), q => ({ code: 200, data: { amount_in: "1", expect_amount_out: "5" } })]) {
    world({ router });
    try {
      const r = (await sample()).find(x => x.pair === "WETH" && x.size === 1000);
      assert.match(r.error, /^arc: no route/); assert.equal(r.arc_buy, null); assert.equal(r.would_trade, 0);
    } finally { globalThis.fetch = real; }
  }
});
