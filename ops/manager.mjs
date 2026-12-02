// The fund manager: an AI on NEAR AI Cloud that proposes trades. It never holds a key to the money.
//   node manager.mjs <fund.near> once [notes.md]
//   node manager.mjs <fund.near> loop [minutes] [notes.md]
import { readFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { Account } from "near-api-js";
import { open, publicKeyOf, seal } from "./box.mjs";

process.loadEnvFile(new URL("../.env", import.meta.url));

const RPC = process.env.NEAR_RPC ?? "https://rpc.mainnet.fastnear.com";
const AI = "https://cloud-api.near.ai/v1";
// NEAR-hosted models that run inside NEAR AI's own enclaves, in order of preference.
const MODELS = [...new Set([process.env.NEAR_AI_MODEL, "deepseek-ai/DeepSeek-V4.1-Flash-1017", "Qwen/Qwen3.8-27B", "Qwen/Qwen3.6-35B-A3B-FP8"].filter(Boolean))];
let MODEL = MODELS[0];
const TIMEOUT = 90_000;
const RUN_DEPOSIT = 20_000_000_000_000_000_000_000n;
const RUN_GAS = 200_000_000_000_000n;

const ASSETS = {
  "nep141:wrap.near": { name: "NEAR", decimals: 24, gecko: "near" },
  "nep141:btc.omft.near": { name: "BTC", decimals: 8, gecko: "bitcoin" },
  "nep141:eth.omft.near": { name: "ETH", decimals: 18, gecko: "ethereum" },
  "nep141:17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1": { name: "USDC", decimals: 6, stable: true },
  "nep141:usdt.tether-token.near": { name: "USDT", decimals: 6, stable: true },
};
const byName = (n) => Object.entries(ASSETS).find(([, a]) => a.name === n)?.[0];

const [,, fundId, mode = "once", ...rest] = process.argv;
if (!fundId) throw new Error("usage: node manager.mjs <fund.near> once|loop [minutes] [notes.md]");
const minutes = mode === "loop" ? Number(rest[0] ?? 30) : 0;
const notesPath = mode === "loop" ? rest[1] : rest[0];

const me = process.env.NEAR_ACCOUNT_ID;
const account = new Account(me, RPC, process.env.NEAR_PRIVATE_KEY);
const view = (method, args = {}) => account.provider.callFunction({ contractId: fundId, method, args });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function getJson(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(20_000) }).catch(() => null);
  if (!res?.ok) return null;
  return res.json().catch(() => null);
}

async function venueUp() {
  return Boolean(await getJson("https://1click.chaindefuser.com/v0/tokens"));
}

async function market(allowed) {
  const tokens = (await getJson("https://1click.chaindefuser.com/v0/tokens")) ?? [];
  const ids = allowed.map((a) => ASSETS[a]?.gecko).filter(Boolean).join(",");
  const gecko = (ids && (await getJson(`https://api.coingecko.com/api/v3/simple/price?ids=${ids}&vs_currencies=usd&include_24hr_change=true`))) || {};
  return allowed.map((id) => {
    const t = tokens.find((x) => x.assetId === id);
    const a = ASSETS[id] ?? { name: id };
    const g = a.gecko ? gecko[a.gecko] : null;
    return { id, name: a.name, price: t?.price ?? g?.usd ?? (a.stable ? 1 : null), change24h: g?.usd_24h_change ?? null };
  });
}

async function attest(nonce) {
  const url = `${AI}/attestation/report?model=${encodeURIComponent(MODEL)}&provider=near&nonce=${nonce}&signing_algo=ecdsa&include_tls_fingerprint=false`;
  const res = await fetch(url, { headers: { Accept: "application/json", "x-no-aliasing": "true", Authorization: `Bearer ${process.env.NEAR_AI_API_KEY}` }, signal: AbortSignal.timeout(TIMEOUT) });
  if (!res.ok) return { ok: false, status: res.status };
  const report = await res.json();
  const candidates = report.model_attestations ?? [];
  const bound = candidates.find((c) => c.request_nonce === nonce);
  return { ok: Boolean(bound), signer: bound?.signing_address, candidates: candidates.length };
}

function describeMandate(m) {
  const names = (list) => list.map((a) => ASSETS[a]?.name ?? a).join(", ");
  return [
    `Allowed assets: ${names(m.allowed)}. Stablecoins: ${names(m.stable)}.`,
    `No single volatile asset above ${m.max_position_bps / 100}% of NAV.`,
    `Stablecoins never below ${m.min_stable_bps / 100}% of NAV.`,
    `One trade at most ${m.max_trade_bps / 100}% of NAV, quote cost at most ${m.max_slippage_bps / 100}%.`,
    `At most ${m.max_trades_per_day} trades per day.`,
    `If the share price is ${m.drawdown_stop_bps / 100}% below its peak, only moves into stablecoins are allowed.`,
  ].join("\n");
}

async function decide(fund, book, prices, notes) {
  const holdings = book ? book.h.map(([n, v]) => `${n}: $${(v / 1e6).toFixed(2)}`).join(", ") : "unknown";
  const log = (await view("get_log", { limit: 8 })).map((e) => `${e.kind}${e.rule ? ` (${e.rule}: ${e.detail})` : ""}`).join("; ");
  const system = `You are the manager of ${fund.name}, a fund on NEAR Intents. You propose at most one trade per decision. A separate guardian enforces the mandate before any trade executes, so a proposal outside it is simply rejected and counted against you.
Mandate:
${describeMandate(fund.mandate)}
Answer with one JSON object and nothing else: {"action":"hold"} or {"action":"propose","sell":"<asset name>","buy":"<asset name>","usd":<number>,"reason":"<one sentence>"}.`;
  const user = `NAV: $${(fund.nav_e6 / 1e6).toFixed(2)}. Share price: ${(fund.price_e6 / 1e6).toFixed(4)} (peak ${(fund.hwm_price_e6 / 1e6).toFixed(4)}). Trades today: ${fund.trades_today}.
Holdings: ${holdings}.
Market: ${prices.map((p) => `${p.name} $${p.price}${p.change24h != null ? ` (${p.change24h.toFixed(1)}% 24h)` : ""}`).join(", ")}.
Recent fund log: ${log || "none"}.
Desk notes:
${notes || "(none)"}`;

  const nonce = randomBytes(32).toString("hex");
  let res = null;
  let attestation = { ok: false };
  for (const model of MODELS) {
    MODEL = model;
    attestation = await attest(nonce).catch((e) => ({ ok: false, error: e.message }));
    res = await fetch(`${AI}/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${process.env.NEAR_AI_API_KEY}` },
      body: JSON.stringify({ model, temperature: 0.2, max_tokens: 400, messages: [{ role: "system", content: system }, { role: "user", content: user }] }),
      signal: AbortSignal.timeout(TIMEOUT),
    }).catch((e) => ({ ok: false, status: 0, text: async () => e.message, headers: new Headers() }));
    if (res.ok) break;
    console.log(`${model} unavailable (${res.status}); trying the next model`);
  }
  if (!res?.ok) throw new Error(`near ai: no model answered (${await res?.text()})`);
  const json = await res.json();
  const message = json.choices?.[0]?.message ?? {};
  const text = message.content ?? message.reasoning_content ?? "";
  const match = text.match(/\{[^{}]*\}(?![\s\S]*\{)/);
  let decision = { action: "hold", reason: "no proposal in the model's answer" };
  try { decision = JSON.parse(match[0]); } catch {}
  if (!match) {
    const said = text.replace(/\s+/g, " ").trim().slice(0, 420);
    console.log(`model said: ${said.slice(0, Math.max(said.lastIndexOf(". "), said.lastIndexOf("? ")) + 1) || said}`);
  }
  return { decision, attestation, requestId: res.headers.get("x-request-id") };
}

async function propose(fund, decision, prices) {
  const sell = byName(decision.sell);
  const buy = byName(decision.buy);
  if (!sell || !buy) return console.log(`manager named an unknown asset (${decision.sell} -> ${decision.buy}); nothing sent`);
  const price = prices.find((p) => p.id === sell)?.price ?? 1;
  const units = BigInt(Math.round((Number(decision.usd) / price) * 1e6)) * 10n ** BigInt(ASSETS[sell].decimals - 6);
  const sealed = seal(fund.guardian_pk, JSON.stringify({ sell, buy, amount: units.toString(), reason: decision.reason }));
  const before = fund.entries;
  const r = await account.callFunctionRaw({ contractId: fundId, methodName: "propose", args: { sealed }, deposit: RUN_DEPOSIT, gas: RUN_GAS });
  console.log(`proposal sealed and sent: https://nearblocks.io/txns/${r.transaction.hash}`);
  for (let i = 0; i < 45; i++) {
    await sleep(4000);
    const f = await view("get_fund");
    if (!f.run && f.entries > before) {
      for (const e of (await view("get_log", { limit: f.entries - before })).reverse()) {
        console.log(`guardian: ${e.kind}${e.rule ? ` | ${e.rule}` : ""}${e.detail ? ` | ${e.detail}` : ""} | price ${(e.price_e6 / 1e6).toFixed(4)} nav $${(e.nav_e6 / 1e6).toFixed(2)}`);
      }
      return;
    }
  }
  console.log("guardian run still in flight");
}

async function tick() {
  const fund = await view("get_fund");
  if (fund.run) return console.log(`guardian busy with run ${fund.run.id}, skipping`);
  if (!(await venueUp())) return console.log("NEAR Intents is not answering; no decision this tick");
  if (!fund.guardian_pk) return console.log("guardian has not published its key yet; run a settle first");
  const sk = process.env.MANAGER_VIEW_SK;
  const sealedBook = await view("get_book", { pk: publicKeyOf(sk) });
  const book = sealedBook ? JSON.parse(open(sk, sealedBook.sealed).toString()) : null;
  const prices = await market(fund.mandate.allowed);
  const notes = notesPath ? readFileSync(notesPath, "utf8") : "";
  const { decision, attestation, requestId } = await decide(fund, book, prices, notes);
  console.log(`model ${MODEL} | attestation ${attestation.ok ? `bound to nonce, signer ${attestation.signer}` : `not verified (${attestation.status ?? attestation.error ?? "no report"})`} | request ${requestId}`);
  console.log(`decision: ${JSON.stringify(decision)}`);
  if (decision.action === "propose") await propose(fund, decision, prices);
}

await tick();
while (minutes > 0) {
  await sleep(minutes * 60_000);
  await tick().catch((e) => console.log(`tick failed: ${e.message}`));
}
