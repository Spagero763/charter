// Creates the fund account, deploys the contract and initialises it.
// Usage: node deploy.mjs <fund.account.near> <guardian sha256> [near to fund, default 2.5]
import { readFileSync } from "node:fs";
import { Account, KeyPair, actions, parseNearAmount } from "near-api-js";
import { publicKeyOf } from "./box.mjs";

process.loadEnvFile(new URL("../.env", import.meta.url));

const [,, fundId, hash, nearAmount = "2.5"] = process.argv;
if (!fundId || !/^[0-9a-f]{64}$/.test(hash ?? "")) throw new Error("usage: node deploy.mjs <fund.near> <guardian sha256> [near]");

const RPC = "https://rpc.mainnet.fastnear.com";
const me = process.env.NEAR_ACCOUNT_ID;
const owner = new Account(me, RPC, process.env.NEAR_PRIVATE_KEY);
const code = readFileSync(new URL("../contract/target/near/charter.wasm", import.meta.url));

const USDC = "nep141:17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1";
const mandate = {
  allowed: ["nep141:wrap.near", "nep141:btc.omft.near", "nep141:eth.omft.near", USDC, "nep141:usdt.tether-token.near"],
  stable: [USDC, "nep141:usdt.tether-token.near"],
  max_position_bps: 4000,
  min_stable_bps: 2000,
  max_trade_bps: 2500,
  max_slippage_bps: 100,
  max_trades_per_day: 4,
  drawdown_stop_bps: 1500,
};

const init = {
  manager: me,
  manager_pk: publicKeyOf(process.env.MANAGER_VIEW_SK),
  secrets_owner: me,
  mandate,
  guardian: { url: `https://main.fastfs.io/${me}/outlayer.near/${hash}.wasm`, hash },
  name: "Charter Fund One",
  symbol: "CHF1",
};

const exists = await owner.provider.viewAccount({ accountId: fundId }).then(() => true).catch(() => false);
if (!exists) {
  const key = KeyPair.fromString(process.env.NEAR_PRIVATE_KEY);
  const r = await owner.signAndSendTransaction({
    receiverId: fundId,
    actions: [
      actions.createAccount(),
      actions.transfer(BigInt(parseNearAmount(nearAmount))),
      actions.addFullAccessKey(key.getPublicKey()),
      actions.deployContract(code),
      actions.functionCall("new", init, 30_000_000_000_000n, 0n),
    ],
  });
  console.log(`created + deployed + initialised: https://nearblocks.io/txns/${r.transaction.hash}`);
} else {
  const fund = new Account(fundId, RPC, process.env.NEAR_PRIVATE_KEY);
  const r = await fund.signAndSendTransaction({ receiverId: fundId, actions: [actions.deployContract(code)] });
  console.log(`redeployed code: https://nearblocks.io/txns/${r.transaction.hash}`);
}

const state = await owner.provider.callFunction({ contractId: fundId, method: "get_fund", args: {} });
console.log(JSON.stringify(state, null, 1).slice(0, 600));
