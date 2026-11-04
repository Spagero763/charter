// Recomputes the fund's activity hash chain from public contract data and compares it with the stored head.
//   node verify-chain.mjs [fund.near]
import { createHash } from "node:crypto";

const fundId = process.argv[2] ?? "charter.spageroadmin.near";
const RPC = "https://rpc.mainnet.fastnear.com";
const ORDER = ["seq", "ts", "kind", "run", "account", "rule", "detail", "receipt", "signature", "sealed", "track", "usdc_e6", "shares", "price_e6", "nav_e6"];

async function view(method, args = {}) {
  const res = await fetch(RPC, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "query", params: { request_type: "call_function", finality: "final", account_id: fundId, method_name: method, args_base64: Buffer.from(JSON.stringify(args)).toString("base64") } }),
  });
  const json = await res.json();
  if (json.error) throw new Error(JSON.stringify(json.error));
  return JSON.parse(Buffer.from(json.result.result).toString());
}

const fund = await view("get_fund");
const entries = [];
for (let from = fund.entries; from > 0; from = Math.max(0, from - 200)) {
  const page = await view("get_log", { from, limit: Math.min(200, from) });
  entries.push(...page);
}
entries.sort((a, b) => a.seq - b.seq);

let head = Buffer.alloc(32);
for (const e of entries) {
  const canonical = JSON.stringify(Object.fromEntries(ORDER.map((k) => [k, e[k] === undefined ? null : e[k]])));
  const leaf = createHash("sha256").update(canonical).digest();
  head = createHash("sha256").update(Buffer.concat([head, leaf])).digest();
}

const ok = head.toString("hex") === fund.head;
console.log(`${fundId}: ${entries.length} entries`);
console.log(`recomputed head ${head.toString("hex")}`);
console.log(`on-chain head   ${fund.head}`);
console.log(ok ? "chain verifies" : "chain DOES NOT verify");
process.exit(ok ? 0 : 1);
