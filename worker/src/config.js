// Riptide configuration: everything chain-specific lives here.
// The values below are the live Arc mainnet setup (chain 5042), kept as a working example.
// To point Riptide at another EVM chain with Uniswap v3 (and optionally v4) pools, change this file only.
// Check every address on the chain's explorer before deploying; scripts/check-pool.js helps with v4 pools.

// The chain. chainId is checked against every RPC before its answers are trusted.
// nativeUsd: price of the gas token in USD. A number (Arc pays gas in USDC, so 1), or a Coinbase product
// such as "ETH-USD" to read the live price each run.
export const CHAIN = {
  name: "Arc",
  chainId: 5042,
  rpc: "https://rpc.mainnet.arc.io",   // public fallback; set the RPC_URL secret for a private endpoint
  // Arc's other public endpoints (docs.arc.io "RPC endpoints"); no key needed. Each run starts on a different one,
  // so no single endpoint takes all the load and the private RPC_URL is only used when all of them refuse.
  rpcs: ["https://rpc.drpc.mainnet.arc.io", "https://rpc.quicknode.mainnet.arc.io", "https://rpc.blockdaemon.mainnet.arc.io"],
  nativeDecimals: 18,
  nativeUsd: 1,
  explorer: null,                       // block explorer URL, optional
};

// The USD stablecoin every pair is quoted against.
export const USDC = "0x3600000000000000000000000000000000000000"; // USDC ERC-20 interface on Arc
export const USDC_DEC = 6;
// The chain's native currency as a Uniswap v4 currency (address zero). On Arc this is native USDC (18 decimals).
export const NATIVE = "0x0000000000000000000000000000000000000000";

// Uniswap contracts on this chain.
export const QUOTER = "0x7dfd4f31be6814d2906bde155c3e1b146eac1468";     // v3 QuoterV2
export const QUOTER_V4 = "0x8dc178efb8111bb0973dd9d722ebeff267c98f94";  // v4 V4Quoter (null if the chain has no v4)
export const STATE_VIEW = "0xf3334192d15450cdd385c8b70e03f9a6bd9e673b"; // v4 StateView (null if the chain has no v4)

// Best-route quotes, from the public API of Peach's aggregator on Arc (no key needed). Read only: Riptide reads the
// amounts and ignores the transaction that comes with them. Set to null on a chain without one.
export const ROUTER = "https://api.peach.ag/arc/router/allowance/swap";

// Where the "Swap" links and buttons go, and for which pairs (a swap page for this chain). null: no such links.
export const SWAP = { url: "https://chordotc.com/crescent/swap/", pairs: ["cirBTC", "EURC", "WETH", "ARGUS"] };
export const swapLink = pair => (SWAP && SWAP.pairs.includes(pair) ? `${SWAP.url}?from=USDC&to=${pair}` : null);

export const SIZES = [10, 1000];      // trade sizes in USD
export const GAS_UNITS = 110000n;     // typical v3 single swap; read QuoterV2's gasEstimate on your chain
export const COINBASE_FEE = 0.006;    // assumed Coinbase taker fee
export const RETENTION_DAYS = 30;     // raw samples kept in D1

// Pairs compared with a centralised exchange.
// cexFee is the assumed taker fee per trade (fraction). Shown on the dashboard as an assumption.
// ref: "binance" (sym like BTCUSDC; cb is the Coinbase fallback, since Binance blocks some Cloudflare regions)
//   or "coinbase" (sym like EURC-USDC). poolFee is the Uniswap v3 fee tier (100 = 0.01%, 500, 3000, 10000).
// route: true asks for the best route across the chain's exchanges (ROUTER below) instead of one Uniswap pool. For
// tokens whose money moves between exchanges: on 30 Dec 2026 every Uniswap v3 WETH pool on Arc was empty.
const LISTED = [
  { id: "cirBTC", token: "0x171a4217b86a807a64eb94757db6849fb4bdbaa0", dec: 8,  poolFee: 100, ref: "binance",  sym: "BTCUSDC",   cexFee: 0.001, cb: "BTC-USD" },
  { id: "EURC",   token: "0xbef5f6d51cb62b58e6a8f77868681825c6fe21c1", dec: 6,  route: true, ref: "coinbase", sym: "EURC-USDC", cexFee: 0.006 },
  { id: "WETH",   token: "0x128cc466b61f542da60c70e3aa11c10e19b84edb", dec: 18, route: true, ref: "binance", sym: "ETHUSDC",   cexFee: 0.001, cb: "ETH-USD" },
];

// VAR (Variational's token), due on Arc on 20 January 2027. Everything stays off until `token` is filled in.
// On launch day: take the token address from Variational's own docs (docs.variational.io/token/usdvar) and nowhere
// else, find its deepest USDC pool, check it (scripts/check-pool.js for a v4 pool), then fill in:
//   v3 pool: venue: { kind: "v3", fee: 3000 }, pool: "0x… (the pool's address)"
//   v4 pool: venue: { kind: "v4", quote: USDC or NATIVE, qdec: 6 or 18, fee, tickSpacing, hooks }, pool: "0x… (pool id)"
//   exchange: ref "binance" with sym like "VARUSDC", or "coinbase" with sym like "VAR-USD"; null if neither lists it
//   (then it's only watched: price, liquidity and the rug alarm). With an exchange but no single pool, the comparison
//   uses the best route instead.
export const VAR = { token: null, dec: 18, venue: null, pool: null, ref: null, sym: null, cexFee: 0.001 };
export function varEntries(v) {
  if (!v.token) return { pairs: [], watch: [] };
  if (!/^0x[0-9a-fA-F]{40}$/.test(v.token)) throw new Error("VAR: token must be an address");
  const base = { id: "VAR", token: v.token, dec: v.dec, ref: v.ref, sym: v.sym, cexFee: v.cexFee };
  if (!v.venue || !v.pool) return { pairs: v.ref && v.sym ? [{ ...base, route: true }] : [], watch: [] };
  const { venue } = v, v3 = venue.kind === "v3";
  if (!(v3 ? /^0x[0-9a-fA-F]{40}$/ : /^0x[0-9a-fA-F]{64}$/).test(v.pool)) throw new Error(v3 ? "VAR: a v3 pool is an address" : "VAR: a v4 pool is a pool id (64 digits)");
  return {
    pairs: v.ref && v.sym ? [{ ...base, poolFee: venue.fee, venue }] : [],
    watch: [{ pair: "VAR", pool: v3 ? `v3 ${venue.fee / 10000}%` : "v4", kind: venue.kind, ...(v3 ? { address: v.pool } : { id: v.pool, quote: venue.quote, qdec: venue.qdec }), token: v.token, dec: v.dec, show: true }],
  };
}
const forVar = varEntries(VAR);
export const PAIRS = [...LISTED, ...forVar.pairs];

// Same-chain pairs: the same token in two or more pools. Riptide buys in the "home" pool and sells the same tokens
// in each other pool (and the reverse), using chained real quotes. For tokens with no exchange listing.
// v3 venues: { kind: "v3", fee }. v4 venues: { kind: "v4", quote, qdec, fee, tickSpacing, hooks }.
// watchOnly: true logs and shows the pair but it never counts as a trade (no hits, no paper result). Use it when
// one side is too shallow to give a meaningful price. FAZE is watch-only: its plain v4 pool is too thin at $1,000.
// ARGUS: home is the Uniswap v3 1% pool; the others are the v4 ARGUS/USDC pools with real liquidity and sane fees.
// FAZE: home is Faze's own graduated pool (native USDC against FAZE, through Faze's launchpad hook);
// the other is the deepest plain v4 FAZE/USDC pool.
const ZERO_HOOK = "0x0000000000000000000000000000000000000000";
const FAZE_HOOK = "0x47e7936ae9891e61c5123db720593c05de7120cc";  // Faze LaunchpadHook
export const VENUE_PAIRS = [
  { id: "ARGUS", token: "0xece5ca8bf9220718e5727754026757512212cb3c", dec: 18,
    home: { kind: "v3", fee: 10000, label: "v3 1%" },
    others: [ { kind: "v4", quote: USDC, qdec: 6, fee: 9850, tickSpacing: 99, hooks: ZERO_HOOK, label: "v4 0.985%" },
              { kind: "v4", quote: USDC, qdec: 6, fee: 40000, tickSpacing: 200, hooks: ZERO_HOOK, label: "v4 4%" } ] },
  { id: "FAZE", token: "0x394d38f807ee0027a182216f5e67a15ae441fa2e", dec: 18, watchOnly: true,
    home: { kind: "v4", quote: NATIVE, qdec: 18, fee: 0, tickSpacing: 200, hooks: FAZE_HOOK, label: "Faze pool" },
    others: [ { kind: "v4", quote: USDC, qdec: 6, fee: 50000, tickSpacing: 100, hooks: ZERO_HOOK, label: "v4 5%" } ] },
];

// Rug alarm watch list: every pool to read each run (every 5 minutes). v3 pools by address; v4 pools by pool id.
// quote/qdec default to USDC/USDC_DEC. show: true lists the coin in the dashboard's coin watch table.
// noAlarm: true reads the pool for prices but never raises alarms (FAZE's pools, as FAZE is watch-only).
export const WATCH = [
  { pair: "cirBTC", pool: "v3 0.01%", kind: "v3", address: "0x82916bee18fcef517b26c72d7cb5f13694e1db41", token: "0x171a4217b86a807a64eb94757db6849fb4bdbaa0", dec: 8 },
  // WETH and EURC: Aero's concentrated liquidity pools, read exactly like Uniswap v3 ones. The Uniswap pools watched
  // before 30 Dec 2026 had emptied out.
  { pair: "EURC",   pool: "Aero", kind: "v3", address: "0xbe080ac37ad1305dfcc9521f5e6f68cfdc41b7fa", token: "0xbef5f6d51cb62b58e6a8f77868681825c6fe21c1", dec: 6 },
  { pair: "WETH",   pool: "Aero", kind: "v3", address: "0x6f302decb49fb30b2d2c609bdd16e04e7dd096fc", token: "0x128cc466b61f542da60c70e3aa11c10e19b84edb", dec: 18 },
  { pair: "ARGUS",  pool: "v3 1%",    kind: "v3", address: "0x6a3bacaa6493734c1ac221ebf42cf530a96c1e02", token: "0xece5ca8bf9220718e5727754026757512212cb3c", dec: 18 },
  { pair: "ARGUS",  pool: "v4 0.985%", kind: "v4", id: "0xb3f441e8871840ecfcb284e5cbb5b9c21a50e961e1c50109bdced25e429f00cc", token: "0xece5ca8bf9220718e5727754026757512212cb3c", dec: 18 },
  { pair: "ARGUS",  pool: "v4 4%",    kind: "v4", id: "0xebde8959fac1a0a1f837189e7f00f40566f4c1fc6efa3b3c987222222fd31455", token: "0xece5ca8bf9220718e5727754026757512212cb3c", dec: 18 },
  // Faze (faze.fun) coins. Their main pools are the graduated Faze pools: native USDC (18 decimals) against the coin,
  // through Faze's launchpad hook, which takes the trading fee. Pool ids checked on Arc mainnet, 2 Nov 2026.
  { pair: "FAZE",   pool: "Faze pool", kind: "v4", id: "0xd9133187331e20885fd1b4ff2f18b892f94793ddaf808b1db6d4ef29ca58b943", token: "0x394d38f807ee0027a182216f5e67a15ae441fa2e", dec: 18, quote: NATIVE, qdec: 18, faze: true, noAlarm: true },
  { pair: "FAZE",   pool: "v4 5%",     kind: "v4", id: "0xcb4925117715e6983ee6e03d491d90bbc498776b761714c447a9ea80265ca846", token: "0x394d38f807ee0027a182216f5e67a15ae441fa2e", dec: 18, noAlarm: true },
  // ArcStocks (ASTOCK), added 4 Nov 2026: no exchange listing and one Uniswap v4 ASTOCK/USDC pool, so it is watched
  // (price, liquidity, rug alarm) rather than compared. Pool and quote currency checked with scripts/check-pool.js.
  // show: listed in the dashboard's coin watch table.
  { pair: "ASTOCK", pool: "v4",        kind: "v4", id: "0x1bb5c22ae4560dc887164d96ebeaa756130948314ce132fee3c8d14e5b95758b", token: "0x4c9b47dbd5933aa4574b2c27f82419e4dbbd0222", dec: 18, show: true },
  { pair: "AF",     pool: "Faze pool", kind: "v4", id: "0x1c0523377296238f6a2fd25cb3b15f75e280eb330ad29f843b974eec264dfe31", token: "0x75d658f8101fbe6dc217fbba7e20a0312af5fa2e", dec: 18, quote: NATIVE, qdec: 18, faze: true },
  ...forVar.watch,
];

// Faze (faze.fun) launchpad watch, Arc only. Set to null on any other chain (or to turn it off):
// the dashboard hides the Faze sections when it is null.
export const FAZE = {
  bondingCurve: "0x6a62919ccbf0c19e0c4e084f986b582b4492dda4",
  migrator: "0x7c8de42426a058b778dce8530537cd62ef0178c4",
  launchpadHook: FAZE_HOOK,
  token: "0x394d38f807ee0027a182216f5e67a15ae441fa2e",
  chunk: 1900,          // Arc's public RPC refuses log ranges much over 2,000 blocks
  chunksPerRun: 3,      // catch up at most ~5,700 blocks per run (a 5-minute run is ~600 blocks)
  backfillDays: 3,      // on the first run, start this far back
  blocksPerSecond: 2,   // Arc makes ~2 blocks a second
  watchDays: 7,         // watch each graduated pool this long
};
