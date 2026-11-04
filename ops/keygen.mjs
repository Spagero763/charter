// Creates the manager's viewing keypair once and keeps the private half in .env.
import { appendFileSync, readFileSync } from "node:fs";
import { keygen, publicKeyOf } from "./box.mjs";

const envPath = new URL("../.env", import.meta.url);
const env = readFileSync(envPath, "utf8");
const existing = env.match(/^MANAGER_VIEW_SK=([0-9a-f]{64})/m);
if (existing) {
  console.log(`manager viewing public key: ${publicKeyOf(existing[1])}`);
} else {
  const k = keygen();
  appendFileSync(envPath, `${env.endsWith("\n") ? "" : "\n"}MANAGER_VIEW_SK=${k.sk}\n`);
  console.log(`manager viewing public key: ${k.pk}`);
}
