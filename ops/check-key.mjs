import { Account, KeyPair } from "near-api-js";

process.loadEnvFile(new URL("../.env", import.meta.url));

const id = process.env.NEAR_ACCOUNT_ID;
const pub = KeyPair.fromString(process.env.NEAR_PRIVATE_KEY).getPublicKey().toString();
const { keys } = await new Account(id, "https://rpc.mainnet.fastnear.com").getAccessKeyList();
const match = keys.find((k) => k.public_key === pub);

console.log(`account: ${id}`);
console.log(match ? `key matches (${match.access_key.permission === "FullAccess" ? "full access" : "limited"})` : "key does NOT match this account");
