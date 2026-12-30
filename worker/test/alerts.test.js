import { test } from "node:test";
import assert from "node:assert/strict";
import { readings, crossings, compose, chordOffer, postAlerts, COOLDOWN, digestLines, composeDigest, localClock } from "../src/alerts.js";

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
  assert.deepEqual(m.markup.inline_keyboard.map(r => r.length), [2, 2]);
});

test("compose: a Swap button on price gaps only, never under a rug alarm or a thin market", () => {
  const texts = m => m.markup.inline_keyboard.flat().map(b => b.text);
  const gap = p => compose({ kind: "gap", pair: p, value: 0.04, o: { cheaper: true, ref: "coinbase", vsPools: false } }, null);
  assert.ok(texts(gap("WETH")).includes("⇄ Swap WETH"));
  assert.match(gap("WETH").markup.inline_keyboard[0][1].url, /crescent\/swap\/\?from=USDC&to=WETH$/);
  assert.ok(!texts(gap("FAZE")).some(t => /Swap/.test(t)), "not a token the swap page lists");
  for (const a of [{ kind: "pool_empty", pair: "WETH", value: -1, pool: "Aero" }, { kind: "thin", pair: "WETH", value: 0.2 }]) assert.ok(!texts(compose(a, null)).some(t => /Swap/.test(t)));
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

// Rows like the live sample on 14 Dec 2026: calm pools, an empty WETH pool, FAZE watch-only.
const calm = [
  row("cirBTC", 10, { arc_buy: 100, gross_a: -0.0003, gross_b: 0.0006 }), row("cirBTC", 1000, { arc_buy: 100.05, gross_a: -0.0009, gross_b: 0.0005 }),
  row("EURC", 10, { ref_src: "coinbase", arc_buy: 1, gross_a: -0.001, gross_b: -0.0004 }), row("EURC", 1000, { ref_src: "coinbase", arc_buy: 1.002, gross_a: -0.009, gross_b: -0.718 }),
  row("ARGUS", 10, { ref_src: "arc-v3", arc_buy: 1, gross_a: -0.02, gross_b: -0.022 }), row("ARGUS", 1000, { ref_src: "arc-v3", arc_buy: 1.033, gross_a: -0.053, gross_b: -0.055 }),
  row("WETH", 10, { gross_a: -0.87, gross_b: -0.98 }), row("WETH", 1000, { gross_a: -0.999, gross_b: -0.9998 }),
  row("FAZE", 1000, { alert: "watch only", gross_a: 0.5 }),
];

test("digestLines: one plain line per pair; empty pools named; watch-only left out", () => {
  const lines = digestLines(calm);
  assert.equal(lines.length, 4);
  assert.match(lines[0], /cirBTC: 0\.05% vs Binance, under the 3% alert line/);
  assert.match(lines[1], /EURC: in line with Coinbase/);
  assert.match(lines[2], /ARGUS: in line with its other Arc pool; a \$1,000 buy moves the price 3\.3%/);
  assert.match(lines[3], /WETH: no usable liquidity/);
  assert.ok(!lines.some(l => /FAZE/.test(l)));
});

test("composeDigest: date, lines, and how many alerts went out", () => {
  const d = composeDigest(calm, "2026-12-14", 0);
  assert.match(d.text, /Riptide daily: Arc pools, 14 Dec/);
  assert.match(d.text, /No alerts in the last 24 hours/);
  assert.match(composeDigest(calm, "2026-12-14", 2).text, /2 alerts in the last 24 hours/);
  assert.equal(d.markup.inline_keyboard[0][0].text, "📈 Riptide");
});

test("localClock: Bangkok time", () => {
  assert.deepEqual(localClock(Date.UTC(2026, 11, 14, 2, 5) / 1000), { day: "2026-12-14", hour: 9 });
  assert.deepEqual(localClock(Date.UTC(2026, 11, 13, 20, 0) / 1000), { day: "2026-12-14", hour: 3 });
});

test("postAlerts: the digest goes out once a day, at or after 09:00, and resets the alert count", async () => {
  const meta = new Map([["alertdg:n", "2"]]), sent = [];
  const DB = { prepare: () => ({ all: async () => ({ results: [...meta].map(([k, v]) => ({ k, v })) }), bind: (k, v) => ({ k, v }) }),
    batch: async s => s.forEach(x => meta.set(x.k, x.v)) };
  const fetchImpl = async (url, init) => { if (url.includes("telegram")) { sent.push(JSON.parse(init.body).text); return { ok: true }; } return { ok: false }; };
  const env = { TELEGRAM_BOT_TOKEN: "t", TELEGRAM_CHAT_ID: "@c", DB };
  const at = (d, h, m) => Date.UTC(2026, 11, d, h - 7, m) / 1000;
  assert.deepEqual(await postAlerts(env, at(14, 8, 55), calm, [], {}, { fetchImpl }), []);          // 08:55: too early
  assert.deepEqual(await postAlerts(env, at(14, 9, 0), calm, [], {}, { fetchImpl }), ["daily digest"]);
  assert.match(sent[0], /2 alerts in the last 24 hours/);
  assert.equal(meta.get("alertdg:n"), "0"); assert.equal(meta.get("alertdg:day"), "2026-12-14");
  assert.deepEqual(await postAlerts(env, at(14, 9, 5), calm, [], {}, { fetchImpl }), []);           // same day: once only
  assert.deepEqual(await postAlerts(env, at(15, 9, 0), calm, [], {}, { fetchImpl }), ["daily digest"]);
  assert.match(sent[1], /No alerts in the last 24 hours/);
});

test("compose: thin alerts give the real prices, and every X post ends with the Arc tags", () => {
  const m = compose({ kind: "thin", pair: "EURC", value: 1.18, o: { buy10: 1.077781, buy1000: 2.353019 } }, null);
  assert.match(m.text, /A \$10 buy pays ~1\.08 USDC per EURC; a \$1,000 buy would pay ~2\.35\./);
  assert.match(m.x, /EURC on Arc: liquidity is very thin right now\. A \$10 buy pays ~1\.08 USDC per EURC; a \$1,000 buy would pay ~2\.35\./);
  assert.match(m.x, /fixed-price OTC swap beats a thin pool/);
  assert.ok(m.x.trimEnd().endsWith("@arc @BuildOnCircle #Stablecoins #OnchainFX"));
  const g = compose({ kind: "gap", pair: "WETH", value: 0.04, o: { cheaper: false, ref: "binance", vsPools: false } }, null);
  assert.ok(g.x.endsWith("@arc @BuildOnCircle #Stablecoins #OnchainFX"));
  assert.doesNotMatch(m.x + g.x, /\$EURC|\$WETH|#bdag|@1Bdag/);
  const big = compose({ kind: "thin", pair: "cirBTC", value: 0.08, o: { buy10: 95412.3, buy1000: 103044 } }, null);
  assert.match(big.x, /~95,400 USDC per cirBTC; a \$1,000 buy would pay ~103,000/);
});
