// Stores the partner key in OutLayer's encrypted secrets, bound to one guardian build.
// Usage: node store-secret.mjs <guardian sha256> [reader.near,...]
import { spawnSync } from "node:child_process";

process.loadEnvFile(new URL("../.env", import.meta.url));

const [,, hash, readers] = process.argv;
if (!/^[0-9a-f]{64}$/.test(hash ?? "")) throw new Error("usage: node store-secret.mjs <guardian sha256> [reader.near,...]");

const key = process.env.ONECLICK_API_KEY;
if (!key) throw new Error("ONECLICK_API_KEY missing from .env");

const access = `whitelist:${readers ?? process.env.NEAR_ACCOUNT_ID}`;
const args = ["secrets", "set", "--profile", "charter", "--wasm-hash", hash, "--access", access, JSON.stringify({ ONECLICK_API_KEY: key })];
const exe = process.platform === "win32" ? "outlayer.exe" : "outlayer";
const r = spawnSync(exe, args, { stdio: ["ignore", "pipe", "pipe"] });
if (r.error) throw r.error;
const text = (r.stdout?.toString() ?? "") + (r.stderr?.toString() ?? "");
console.log(text.split(key).join("<key>").trim());
process.exit(r.status ?? 1);
