import { test } from "node:test";
import assert from "node:assert/strict";
import { readings, crossings, compose, chordOffer, postAlerts, COOLDOWN } from "../src/alerts.js";

const row = (pair, size, o = {}) => ({ pair, size, error: null, alert: null, ref_src: "binance", gross_a: 0, gross_b: 0, arc_buy: 1, ...o });

test("readings: gap from the $1,000 row, impact from $10 vs $1,000 buys", () => {
  const [r] = readings([row("WETH", 10, { arc_buy: 100 }), row("WETH", 1000, { arc_buy: 107, gross_a: 0.041, gross_b: -0.05 })]);
  assert.equal(r.gap, 0.041); assert.equal(r.cheaper, true);
  assert.ok(Math.abs(r.impact - 0.07) < 1e-9);
});

test("readings skip watch-only and paused rows", () => {
  assert.equal(readings([row("FAZE", 1000, { alert: "watch only", gross_a: 0.5 })]).length, 0);
});

test("readings leave out empty pools (a $10 trade already >50% off both ways)", () => {
  const rows = [row("WETH", 10, { arc_buy: 10747, gross_a: -0.86, gross_b: -0.98 }), row("WETH", 1000, { arc_buy: 1074733, gross_a: -0.998, gross_b: -0.9998 })];
  assert.equal(readings(rows).length, 0);
});

test("compose: an impact of 100%+ is described, not printed as 9900%", () => {
  const m = compose({ kind: "thin", pair: "WETH", value: 99 }, null);
  assert.doesNotMatch(m.text + m.x, /9900/);
  assert.match(m.text, /more than double/);
});

test("crossings: alert only when a pair crosses the line, and not within the cooldown", () => {
  const list = [{ pair: "ARGUS", gap: 0.05, impact: 0.01 }];
  let c = crossings(list, {}, {}, 1000);
  assert.deepEqual(c.alerts.map(a => a.kind), ["gap"]);
  assert.equal(c.states["ARGUS:gap"], "1"); assert.equal(c.states["ARGUS:thin"], "0");
  c = crossings(list, { "ARGUS:gap": "1" }, {}, 2000);
  assert.equal(c.alerts.length, 0, "still over the line: no repeat");
  c = crossings(list, { "ARGUS:gap": "0" }, { "ARGUS:gap": 2000 }, 2000 + COOLDOWN - 1);
  assert.equal(c.alerts.length, 0, "inside cooldown");
});

test("compose: no links in the Telegram text, X post pre-filled, no cashtags", () => {
  const a = { kind: "thin", pair: "ARGUS", value: 0.072 };
  const m = compose(a, null);
  assert.doesNotMatch(m.text, /https?:|chordotc|\.com/);
  assert.match(m.x, /ARGUS on Arc: a \$1,000 buy moves the price 7\.2%/);
  assert.doesNotMatch(m.x, /\$ARGUS/);
  assert.deepEqual(m.markup.inline_keyboard[0].map(b => b.text), ["📈 Riptide", "𝕏 Post on X"]);
  assert.ok(m.markup.inline_keyboard[0][1].url.startsWith("https://x.com/intent/post?text="));
});

test("compose: Chord is mentioned only with a live offer", () => {
  const m = compose({ kind: "gap", pair: "WETH", value: 0.04, o: { cheaper: false, ref: "binance", vsPools: false } },
    { link: "https://chordotc.com/#offer=7", gives: "1 WETH", wants: "3,500 USDC" });
  assert.match(m.text, /Chord OTC has an open fixed-price WETH offer: 1 WETH for 3,500 USDC/);
  assert.match(m.x, /Chord OTC: https:\/\/chordotc\.com\/#offer=7/);
  assert.equal(m.markup.inline_keyboard[0][1].text, "🤝 Chord offer");
});

test("chordOffer: picks a fillable public offer, and any failure means none", async () => {
  const ok = async () => ({ ok: true, json: async () => ({ result: { content: [{ type: "text", text: JSON.stringify({ paused: false, open_offers: [
    { fillable_now: false, link: "a" }, { fillable_now: true, private_taker: "0x1", link: "b" }, { fillable_now: true, private_taker: null, link: "c", maker_gives: "x", maker_wants: "y" }] }) }] } }) });
  assert.equal((await chordOffer("0xt", ok)).link, "c");
  assert.equal(await chordOffer("0xt", async () => { throw new Error("1042"); }), null);
});

test("postAlerts: off without Telegram secrets; sends and saves state with them", async () => {
  assert.deepEqual(await postAlerts({}, 1, [], [], {}), []);
  const saved = [], sentBodies = [];
  const DB = { prepare: sql => ({ all: async () => ({ results: [] }), bind: (...v) => ({ sql, v }) }), batch: async s => saved.push(...s) };
  const fetchImpl = async (url, init) => { if (url.includes("telegram")) { sentBodies.push(JSON.parse(init.body)); return { ok: true }; } return { ok: false }; };
  const rows = [row("WETH", 10, { arc_buy: 100 }), row("WETH", 1000, { arc_buy: 101, gross_b: 0.05 })];
  const out = await postAlerts({ TELEGRAM_BOT_TOKEN: "t", TELEGRAM_CHAT_ID: "@c", DB }, 5000, rows, [], { WETH: "0xweth" }, { fetchImpl });
  assert.deepEqual(out, ["WETH gap"]);
  assert.match(sentBodies[0].text, /Price gap: WETH on Arc/);
  assert.ok(saved.some(s => s.v[0] === "alertst:WETH:gap" && s.v[1] === "1"));
  assert.ok(saved.some(s => s.v[0] === "alertts:WETH:gap" && s.v[1] === "5000"));
});
