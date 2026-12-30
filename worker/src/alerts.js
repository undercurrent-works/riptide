// Alert channel: posts notable moments on Arc to a Telegram channel, each with a one-tap "Post on X" button
// (a pre-filled X post that the owner reviews and sends by hand: nothing is ever posted to X automatically).
//   - rug alarm events from rug.js (sudden price drop, liquidity pulled, pool emptied)
//   - a sudden price gap: at $1,000 the Arc price moves >= GAP away from its reference (exchange or another pool)
//   - thin liquidity: a $1,000 buy costs >= THIN more per token than a $10 buy
// Gap and thin alerts fire only when a pair crosses the line (was fine last run, isn't now), and at most once per
// COOLDOWN per pair and kind, so a pool that is always thin doesn't post every 5 minutes.
// Chord OTC is mentioned only when Chord has an open, fillable offer in that token right now.
// Off unless TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID are set (npx wrangler secret put ...).
import { SWAP, swapLink } from "./config.js";

export const GAP = 0.03;
export const THIN = 0.05;
export const COOLDOWN = 6 * 3600;
export const MAX_PER_RUN = 3;
// Daily digest: one summary post a day so the channel shows it's alive even when nothing crosses a line.
export const DIGEST_HOUR = 9;      // local hour it goes out (first run at or after it)
export const DIGEST_TZ = 7;        // hours ahead of UTC (Asia/Bangkok)
export const DASHBOARD = "https://chordotc.com/riptide/";
export const CHORD_MCP = "https://mcp.chordotc.com/mcp";

const pct = (x, d = 1) => (Math.abs(x) * 100).toFixed(d) + "%";
// A price per token in USDC, to 3 significant figures: 1.08, 2.35, 95,400.
const px = v => Number(v).toLocaleString("en-US", { maximumSignificantDigits: 3 });
// Every pre-filled X post ends with the Arc tags (no cashtags: X attaches the wrong token's chart).
export const X_TAGS = "@arc @BuildOnCircle #Stablecoins #OnchainFX";
const esc = s => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// Readings per pair from one run's rows: price gap and $1,000 price impact. Watch-only and paused pairs are skipped.
export function readings(rows, chainName = "Arc") {
  const out = new Map();
  for (const r of rows) {
    if (r.error || (r.alert && r.alert !== null)) continue;
    const o = out.get(r.pair) || { pair: r.pair };
    if (r.size === 1000) {
      const g = Math.max(r.gross_a ?? -1, r.gross_b ?? -1);
      if (g > -1 && (o.gap === undefined || g > o.gap)) {
        o.gap = g; o.cheaper = (r.gross_a ?? -1) >= (r.gross_b ?? -1); // true: Arc price is below the reference
        o.ref = r.ref_src || "";
        o.vsPools = !!(r.ref_src && r.ref_src.toLowerCase().startsWith(chainName.toLowerCase()));
      }
      if (r.arc_buy && o.buy1000 === undefined) o.buy1000 = r.arc_buy;
    }
    if (r.size === 10 && r.arc_buy && o.buy10 === undefined) o.buy10 = r.arc_buy;
    // An empty pool: even a $10 trade is more than 50% off the reference both ways. Nothing to alert on there
    // (every reading is extreme), so the pair is left out until someone adds liquidity.
    if (r.size === 10 && r.gross_a !== null && r.gross_b !== null && Math.max(r.gross_a, r.gross_b) < -0.5) o.dead = true;
    out.set(r.pair, o);
  }
  for (const o of out.values()) if (o.buy10 && o.buy1000) o.impact = o.buy1000 / o.buy10 - 1;
  return [...out.values()].filter(o => !o.dead);
}

// Which gap/thin alerts to raise, given last run's states. Returns { alerts, states } (states to save).
export function crossings(list, prev, lastSent, now) {
  const alerts = [], states = {};
  for (const o of list) {
    for (const [kind, v, line] of [["gap", o.gap, GAP], ["thin", o.impact, THIN]]) {
      if (v === undefined || v === null) continue;
      const key = `${o.pair}:${kind}`, on = v >= line;
      states[key] = on ? "1" : "0";
      if (on && prev[key] !== "1" && !(lastSent[key] && now - lastSent[key] < COOLDOWN)) alerts.push({ kind, pair: o.pair, value: v, o });
    }
  }
  return { alerts, states };
}

// The local date (YYYY-MM-DD) and hour for a unix time, in the digest's time zone.
export function localClock(ts, tz = DIGEST_TZ) {
  const d = new Date((ts + tz * 3600) * 1000);
  return { day: d.toISOString().slice(0, 10), hour: d.getUTCHours() };
}

const refName = r => { const s = String(r || "").replace(/-mirror$/, ""); return s.charAt(0).toUpperCase() + s.slice(1); };

// One line per pair from this run's rows. Watch-only and paused pairs are left out; empty pools are named as such.
export function digestLines(rows, chainName = "Arc") {
  const live = readings(rows, chainName), seen = new Set(live.map(o => o.pair)), lines = [];
  for (const o of live) {
    if (o.gap === undefined) continue;
    const where = o.vsPools ? "its other Arc pool" : refName(o.ref);
    let l = o.gap <= 0 ? `✅ ${o.pair}: in line with ${where}`
      : o.gap < GAP ? `〰️ ${o.pair}: ${pct(o.gap, o.gap < 0.01 ? 2 : 1)} vs ${where}, under the ${pct(GAP, 0)} alert line`
      : `🌊 ${o.pair}: ${pct(o.gap)} price gap vs ${where}`;
    if (o.impact >= THIN) l += `; 💧 thin: a $1,000 buy costs ${pct(o.impact)} more than a $10 buy`;
    else if (o.impact >= 0.01) l += `; a $1,000 buy moves the price ${pct(o.impact)}`;
    lines.push(l);
  }
  const empty = new Set();
  for (const r of rows) if (!r.error && !r.alert && !seen.has(r.pair)) empty.add(r.pair);
  for (const p of empty) lines.push(`▫️ ${p}: no usable liquidity`);
  return lines;
}

export function composeDigest(rows, day, sentCount, chainName = "Arc") {
  const date = new Date(day + "T00:00:00Z").toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
  const lines = digestLines(rows, chainName);
  const tail = sentCount === 0 ? "No alerts in the last 24 hours." : `${sentCount} alert${sentCount === 1 ? "" : "s"} in the last 24 hours.`;
  const text = `<b>🌊 Riptide daily: ${esc(chainName)} pools, ${esc(date)}</b>\n` + lines.map(esc).join("\n")
    + `\n\n${tail} Riptide checks every 5 minutes and posts here when a price gap, thin liquidity or a rug shows up.`;
  return { text, markup: { inline_keyboard: [[{ text: "📈 Riptide", url: DASHBOARD }, ...(SWAP ? [{ text: "⇄ Swap on Arc", url: SWAP.url }] : [])]] } };
}

// Rug events (rug.js) become alerts too; they're already sudden by definition.
export const fromEvents = events => events.map(e => ({ kind: e.kind, pair: e.w.pair, value: e.change, pool: e.w.pool, token: e.w.token }));

// Telegram text (HTML, no links: links go in buttons) and the X post text for one alert.
export function compose(a, offer) {
  const sym = a.pair;
  let head, line, x;
  if (a.kind === "gap") {
    const where = a.o.vsPools ? "between its Arc pools" : `vs ${a.o.ref.replace(/-mirror$/, "")}`;
    head = `🌊 Price gap: ${sym} on Arc`;
    line = `${sym} on Arc is ${pct(a.value)} ${a.o.vsPools ? "apart" : a.o.cheaper ? "below" : "above"} ${where} for a $1,000 trade.`;
    x = `🌊 ${sym} on Arc: a ${pct(a.value)} price gap ${where} for a $1,000 trade right now.`;
  } else if (a.kind === "thin") {
    head = `💧 Thin liquidity: ${sym} on Arc`;
    const big = a.value >= 1; // 100%+: the pool can barely take $1,000
    const p10 = a.o && a.o.buy10, p1k = a.o && a.o.buy1000;
    const prices = p10 && p1k ? ` A $10 buy pays ~${px(p10)} USDC per ${sym}; a $1,000 buy would pay ~${px(p1k)}.` : "";
    line = big ? `A $1,000 buy of ${sym} on Arc would cost more than double the price of a $10 buy: the pool can barely take it.${prices}`
      : `A $1,000 buy of ${sym} on Arc pays ${pct(a.value)} more per token than a $10 buy.${prices}`;
    x = big ? `💧 ${sym} on Arc: liquidity is very thin right now.${prices || " A $1,000 buy would more than double the price."}`
      : `💧 ${sym} on Arc: a $1,000 buy moves the price ${pct(a.value)} right now.${prices}`;
    x += `\n\nFor size, a fixed-price OTC swap beats a thin pool.`;
  } else {
    const what = a.kind === "pool_empty" ? "the pool was emptied" : a.kind === "liquidity_drop" ? `liquidity fell ${pct(a.value, 0)}` : `the price fell ${pct(a.value, 0)}`;
    head = `🚨 ${sym} on Arc: ${what}`;
    line = `Riptide saw this in the ${esc(a.pool || "")} pool within the last 5 minutes. Trading is paused in Riptide's figures for an hour.`;
    x = `🚨 ${sym} on Arc: ${what} in the last 5 minutes (${a.pool || "pool"}).`;
  }
  let text = `<b>${esc(head)}</b>\n${esc(line)}`;
  if (offer) {
    text += `\n\nChord OTC has an open fixed-price ${esc(sym)} offer: ${esc(offer.gives)} for ${esc(offer.wants)}, filled in one transaction with no slippage.`;
    x += ` Fixed-price ${sym} offer open on Chord OTC: ${offer.link}`;
  }
  x += `\n\nLive data: ${DASHBOARD}\n\n${X_TAGS}`;
  const buttons = [{ text: "📈 Riptide", url: DASHBOARD }, { text: "𝕏 Post on X", url: "https://x.com/intent/post?text=" + encodeURIComponent(x) }];
  // Only on price gaps: never under a rug alarm, and not where the market is too thin to trade well.
  const swap = a.kind === "gap" && swapLink(a.pair);
  if (swap) buttons.splice(1, 0, { text: `⇄ Swap ${sym}`, url: swap });
  if (offer) buttons.splice(1, 0, { text: "🤝 Chord offer", url: offer.link });
  return { text, x, markup: { inline_keyboard: buttons.length > 3 ? [buttons.slice(0, 2), buttons.slice(2)] : [buttons] } }; // four in a row get cut off on phones
}

// The newest open, fillable Chord offer in this token, or null. Any failure means "no mention".
export async function chordOffer(token, fetchImpl = fetch) {
  try {
    const r = await fetchImpl(CHORD_MCP, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "chord_offers", arguments: { token, limit: 20 } } }) });
    if (!r.ok) return null;
    const j = await r.json();
    const res = j.result?.structuredContent || JSON.parse(j.result?.content?.[0]?.text || "{}");
    if (res.paused) return null;
    const o = (res.open_offers || []).find(x => x.fillable_now === true && !x.private_taker && x.link);
    return o ? { link: o.link, gives: o.maker_gives, wants: o.maker_wants } : null;
  } catch (_) { return null; }
}

// Runs after each sample. tokens: pair id -> token address (for the Chord lookup).
export async function postAlerts(env, ts, rows, events, tokens, { chainName = "Arc", fetchImpl = fetch } = {}) {
  if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_CHAT_ID) return [];
  const meta = await env.DB.prepare(`SELECT k, v FROM meta WHERE k LIKE 'alert%'`).all();
  const prev = {}, lastSent = {};
  let digestDay = "", digestCount = 0;
  for (const m of meta.results || []) {
    if (m.k.startsWith("alertst:")) prev[m.k.slice(8)] = m.v;
    else if (m.k.startsWith("alertts:")) lastSent[m.k.slice(8)] = Number(m.v);
    else if (m.k === "alertdg:day") digestDay = m.v;
    else if (m.k === "alertdg:n") digestCount = Number(m.v) || 0;
  }
  const tg = (text, markup) => fetchImpl(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`, { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ chat_id: env.TELEGRAM_CHAT_ID, text, parse_mode: "HTML", disable_web_page_preview: true, reply_markup: markup }) })
    .catch(e => ({ ok: false, status: String(e.message || e) }));
  const { alerts, states } = crossings(readings(rows, chainName), prev, lastSent, ts);
  const queue = fromEvents(events).concat(alerts);
  const all = queue.slice(0, MAX_PER_RUN);
  // Alerts that don't go out this run (over the cap, or Telegram failed) keep their old state, so they're tried again.
  const retry = a => { if (a.kind === "gap" || a.kind === "thin") states[`${a.pair}:${a.kind}`] = prev[`${a.pair}:${a.kind}`] || "0"; };
  queue.slice(MAX_PER_RUN).forEach(retry);
  const sent = [];
  for (const a of all) {
    const token = a.token || tokens[a.pair];
    const offer = token ? await chordOffer(token, fetchImpl) : null;
    const m = compose(a, offer);
    const r = await tg(m.text, m.markup);
    if (!r.ok) { console.log("telegram failed: " + r.status); retry(a); continue; }
    sent.push(`${a.pair} ${a.kind}`);
    digestCount++;
    if (a.kind === "gap" || a.kind === "thin") lastSent[`${a.pair}:${a.kind}`] = ts;
  }
  // Daily digest: the first run at or after DIGEST_HOUR local time, once per local day.
  const clock = localClock(ts);
  if (clock.hour >= DIGEST_HOUR && digestDay !== clock.day) {
    const d = composeDigest(rows, clock.day, digestCount, chainName);
    const r = await tg(d.text, d.markup);
    if (r.ok) { sent.push("daily digest"); digestDay = clock.day; digestCount = 0; }
    else console.log("telegram digest failed: " + r.status);
  }
  const up = env.DB.prepare(`INSERT INTO meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v`);
  const stmts = Object.entries(states).map(([k, v]) => up.bind("alertst:" + k, v))
    .concat(Object.entries(lastSent).map(([k, v]) => up.bind("alertts:" + k, String(v))))
    .concat([up.bind("alertdg:day", digestDay), up.bind("alertdg:n", String(digestCount))]);
  if (stmts.length) await env.DB.batch(stmts);
  return sent;
}
