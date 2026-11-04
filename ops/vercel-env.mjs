// Copies ONECLICK_API_KEY from .env into the Vercel project's production environment without showing it.
import { spawnSync } from "node:child_process";

process.loadEnvFile(new URL("../.env", import.meta.url));
const key = process.env.ONECLICK_API_KEY;
if (!key) throw new Error("ONECLICK_API_KEY missing from .env");

const r = spawnSync(process.platform === "win32" ? "vercel.cmd" : "vercel", ["env", "add", "ONECLICK_API_KEY", "production", "--force"], {
  cwd: new URL("../app/", import.meta.url),
  input: key,
  stdio: ["pipe", "pipe", "pipe"],
  shell: process.platform === "win32",
});
const text = (r.stdout?.toString() ?? "") + (r.stderr?.toString() ?? "");
console.log(text.split(key).join("<key>").trim());
process.exit(r.status ?? 1);
