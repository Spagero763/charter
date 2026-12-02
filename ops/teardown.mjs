// Deletes a fund account and returns its NEAR to the owner. Only for funds that are already empty.
import { Account, actions } from "near-api-js";

process.loadEnvFile(new URL("../.env", import.meta.url));

const [,, fundId] = process.argv;
if (!fundId) throw new Error("usage: node teardown.mjs <fund.near>");

const RPC = process.env.NEAR_RPC ?? "https://rpc.mainnet.fastnear.com";
const me = process.env.NEAR_ACCOUNT_ID;
const fund = new Account(fundId, RPC, process.env.NEAR_PRIVATE_KEY);
const state = await fund.provider.callFunction({ contractId: fundId, method: "get_fund", args: {} });
if (Number(state.nav_e6) > 500_000) throw new Error(`fund still holds $${state.nav_e6 / 1e6}; redeem first`);
if (state.run) throw new Error("a guardian run is in flight");

const r = await fund.signAndSendTransaction({ receiverId: fundId, actions: [actions.deleteAccount(me)] });
console.log(`deleted ${fundId}, balance returned to ${me}: https://nearblocks.io/txns/${r.transaction.hash}`);
