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
  assert.throws(() => varEntries({ ...VAR, token: T, venue: v4, pool: P3 }), /pool id/);
  assert.throws(() => varEntries({ ...VAR, token: "VAR", venue: v4, pool: P4 }), /address/);
});
test("quotes go to the right Uniswap contract, and the old pairs are quoted exactly as before", () => {
  const p = varEntries({ ...VAR, token: T, venue: v4, pool: P4, ref: "binance", sym: "VARUSDC" }).pairs[0];
  assert.equal(venueCall(p, venueOf(p), true, 10n).to, QUOTER_V4);
  const w = PAIRS.find(x => x.id === "WETH"), c = venueCall(w, venueOf(w), true, 10000000n);
  assert.equal(c.to, QUOTER); assert.equal(c.qdec, 6);
  assert.ok(c.data.includes(USDC.slice(2)) && c.data.includes(w.token.slice(2)));
});
test("a full round still reads every pair in dollars", async () => {
  const w = n => BigInt(n).toString(16).padStart(64, "0"), real = globalThis.fetch;
  globalThis.fetch = async (u, o = {}) => {
    u = String(u);
    if (u.includes("binance")) { const x = u.includes("BTC") ? 80000 : 1600; return Response.json({ bidPrice: String(x), askPrice: String(x) }); }
    if (u.includes("coinbase")) return Response.json({ bid: "1.06", ask: "1.06" });
    const body = JSON.parse(o.body), one = m => {
      if (m.method === "eth_chainId") return "0x13b2"; if (m.method === "eth_gasPrice") return "0x4a817c800";
      const to = m.params[0].to.toLowerCase(), d = m.params[0].data;
      if (to !== QUOTER.toLowerCase()) return "0x" + w(0);
      const tokIn = "0x" + d.slice(34, 74), amt = BigInt("0x" + d.slice(138, 202)), weth = PAIRS[2].token;
      if (d.includes(weth.slice(2))) return "0x" + (tokIn === weth ? w(amt * 1600n / 10n ** 12n) : w(amt * 10n ** 12n / 1600n)) + w(0);
      return "0x" + w(0);
    };
    return Response.json(Array.isArray(body) ? body.map(m => ({ jsonrpc: "2.0", id: m.id, result: one(m) })) : { jsonrpc: "2.0", id: body.id, result: one(body) });
  };
  try {
    const r = (await sample()).find(x => x.pair === "WETH" && x.size === 1000);
    assert.equal(r.error, null); assert.ok(Math.abs(r.arc_buy - 1600) < 0.01, String(r.arc_buy)); assert.ok(Math.abs(r.arc_sell - 1600) < 0.01, String(r.arc_sell));
  } finally { globalThis.fetch = real; }
});
