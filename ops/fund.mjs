// Operator tool for a Charter fund.
//   node fund.mjs <fund.near> state
//   node fund.mjs <fund.near> log [n]
//   node fund.mjs <fund.near> settle
//   node fund.mjs <fund.near> deposit <usdt amount>
//   node fund.mjs <fund.near> propose <sell> <buy> <amount> [reason]
//   node fund.mjs <fund.near> redeem <shares>
import { Account } from "near-api-js";
import { verifyQuoteSignature } from "@defuse-protocol/one-click-sdk-typescript";
import { open, publicKeyOf, seal } from "./box.mjs";

process.loadEnvFile(new URL("../.env", import.meta.url));

const RPC = process.env.NEAR_RPC ?? "https://rpc.mainnet.fastnear.com";
const API = "https://1click.chaindefuser.com/v0";
const USDT = "usdt.tether-token.near";
const USDC = "nep141:17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1";
const STORAGE = 1_250_000_000_000_000_000_000n;
const RUN_DEPOSIT = 20_000_000_000_000_000_000_000n;
const RUN_GAS = 200_000_000_000_000n;
const GAS = 10_000_000_000_000n;

const [,, fundId, cmd, ...rest] = process.argv;
if (!fundId || !cmd) throw new Error("usage: node fund.mjs <fund.near> <state|log|settle|deposit|propose|redeem> ...");

const me = process.env.NEAR_ACCOUNT_ID;
const account = new Account(me, RPC, process.env.NEAR_PRIVATE_KEY);
const view = (method, args = {}) => account.provider.callFunction({ contractId: fundId, method, args });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const link = (r) => `https://nearblocks.io/txns/${r.transaction.hash}`;

async function oneclick(path, body) {
  const res = await fetch(API + path, {
    method: body ? "POST" : "GET",
    headers: { "Content-Type": "application/json", "X-API-Key": process.env.ONECLICK_API_KEY },
    body: body && JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${path} ${res.status}: ${JSON.stringify(json).slice(0, 200)}`);
  return json;
}

function show(entry) {
  const when = new Date(entry.ts).toISOString().slice(11, 19);
  const bits = [entry.kind, entry.rule, entry.detail, entry.usdc_e6 != null ? `$${(entry.usdc_e6 / 1e6).toFixed(2)}` : null, entry.shares ? `${Number(entry.shares) / 1e6} shares` : null, entry.track ? `track ${entry.track.slice(0, 10)}…` : null].filter(Boolean);
  console.log(`#${entry.seq} ${when} run ${entry.run} | ${bits.join(" | ")} | price ${(entry.price_e6 / 1e6).toFixed(4)} nav $${(entry.nav_e6 / 1e6).toFixed(2)}`);
}

// The guardian fails closed when the venue is unreachable; checking first saves the run and keeps the log clean.
async function venueUp() {
  const res = await fetch(`${API}/tokens`, { signal: AbortSignal.timeout(15_000) }).catch(() => null);
  return Boolean(res?.ok);
}

async function startRun(method, args) {
  const before = await view("get_fund");
  if (before.run) throw new Error(`guardian busy with run ${before.run.id}`);
  if (!(await venueUp())) throw new Error("NEAR Intents is not answering right now; try again in a few minutes");
  const r = await account.callFunctionRaw({ contractId: fundId, methodName: method, args, deposit: RUN_DEPOSIT, gas: RUN_GAS });
  console.log(`${method}: ${link(r)}`);
  for (let i = 0; i < 45; i++) {
    await sleep(4000);
    const fund = await view("get_fund");
    if (!fund.run && fund.entries > before.entries) {
      const log = await view("get_log", { limit: fund.entries - before.entries });
      for (const e of log.reverse()) show(e);
      return;
    }
  }
  console.log("run still in flight");
}

switch (cmd) {
  case "state": {
    const f = await view("get_fund");
    console.log(JSON.stringify(f, null, 1));
    break;
  }
  case "log": {
    const log = await view("get_log", { limit: Number(rest[0] ?? 20) });
    for (const e of log.reverse()) show(e);
    break;
  }
  case "settle": {
    await startRun("settle", {});
    break;
  }
  case "deposit": {
    const amount = BigInt(Math.round(Number(rest[0]) * 1e6));
    const symbol = (rest[1] ?? "USDT").toUpperCase();
    const token = symbol === "USDC" ? USDC.slice(7) : USDT;
    const fund = await view("get_fund");
    if (!fund.guardian_account) throw new Error("fund has no guardian account yet; run settle first");
    const q = await oneclick("/quote", {
      dry: false, swapType: "EXACT_INPUT", slippageTolerance: 100,
      originAsset: `nep141:${token}`, depositType: "ORIGIN_CHAIN",
      destinationAsset: USDC, amount: amount.toString(),
      refundTo: me, refundType: "ORIGIN_CHAIN",
      recipient: fund.guardian_account, recipientType: "CONFIDENTIAL_INTENTS",
      deadline: new Date(Date.now() + 15 * 60_000).toISOString(),
    });
    if (!verifyQuoteSignature(q)) throw new Error("quote signature");
    const { depositAddress } = q.quote;
    console.log(`quote: ${q.quote.amountInFormatted} ${symbol} -> ${q.quote.amountOutFormatted} USDC into the fund's private balance`);
    const id = await account.callFunction({ contractId: fundId, methodName: "register_deposit", args: { deposit_address: depositAddress }, gas: GAS });
    console.log(`registered deposit #${id}`);
    if (!(await account.provider.callFunction({ contractId: token, method: "storage_balance_of", args: { account_id: depositAddress } }))) {
      await account.callFunction({ contractId: token, methodName: "storage_deposit", args: { account_id: depositAddress, registration_only: true }, deposit: STORAGE, gas: GAS });
      await sleep(5000);
    }
    const r = await account.callFunctionRaw({ contractId: token, methodName: "ft_transfer", args: { receiver_id: depositAddress, amount: amount.toString() }, deposit: 1n, gas: GAS });
    console.log(`paid: ${link(r)}`);
    await oneclick("/deposit/submit", { txHash: r.transaction.hash, depositAddress }).catch(() => {});
    for (let i = 0; i < 30; i++) {
      const { status } = await oneclick(`/status?depositAddress=${depositAddress}`);
      console.log(`  swap: ${status}`);
      if (status === "SUCCESS") break;
      if (status === "FAILED" || status === "REFUNDED") throw new Error(status);
      await sleep(5000);
    }
    await startRun("settle", {});
    break;
  }
  case "propose": {
    const [sell, buy, amount, reason = "operator"] = rest;
    const fund = await view("get_fund");
    if (!fund.guardian_pk) throw new Error("guardian has not published its key yet; run settle first");
    const sealed = seal(fund.guardian_pk, JSON.stringify({ sell, buy, amount, reason }));
    await startRun("propose", { sealed });
    break;
  }
  case "book": {
    const pk = publicKeyOf(process.env.MANAGER_VIEW_SK);
    const book = await view("get_book", { pk });
    if (!book) throw new Error("no book sealed for the manager yet");
    const data = JSON.parse(open(process.env.MANAGER_VIEW_SK, book.sealed).toString());
    console.log(`book from run ${book.run} at ${new Date(book.ts).toISOString().slice(11, 19)}: nav $${(data.n / 1e6).toFixed(2)} price ${(data.p / 1e6).toFixed(4)}`);
    for (const [asset, value] of data.h) console.log(`  ${asset.padEnd(6)} $${(value / 1e6).toFixed(2)}`);
    if (data.x) console.log(`  last trade: ${data.x.s} -> ${data.x.b}, ${data.x.i} -> ${data.x.o}, track ${data.x.a.slice(0, 12)}…`);
    break;
  }
  case "redeem": {
    const shares = BigInt(Math.round(Number(rest[0]) * 1e6)).toString();
    const id = await account.callFunction({ contractId: fundId, methodName: "redeem", args: { shares }, gas: GAS });
    console.log(`redemption #${id} queued`);
    await startRun("settle", {});
    break;
  }
  default:
    throw new Error(`unknown command ${cmd}`);
}
