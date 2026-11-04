import { motion } from "framer-motion";
import { useEffect, useState } from "react";
import Activity from "../components/Activity";
import { waitForRun } from "../hooks/useFund";
import { getShares, type Entry, type Fund } from "../lib/chain";
import { FUND_ID } from "../lib/config";
import { shares as fmtShares, usd } from "../lib/format";
import { call } from "../lib/wallet";

type WalletState = { account: string | null; ready: boolean; connect: () => void };
const RUN_DEPOSIT = 20_000_000_000_000_000_000_000n;

export default function Redeem({ fund, refresh, wallet }: { fund: Fund | null; refresh: () => Promise<void>; wallet: WalletState }) {
  const [held, setHeld] = useState<string>("0");
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState<"idle" | "queue" | "settle" | "done">("idle");
  const [result, setResult] = useState<Entry[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (wallet.account) getShares(wallet.account).then(setHeld).catch(() => {});
  }, [wallet.account, busy]);

  const units = (() => {
    try {
      const [i, f = ""] = amount.split(".");
      return BigInt(i || "0") * 1_000_000n + BigInt((f + "000000").slice(0, 6));
    } catch {
      return 0n;
    }
  })();
  const estimate = fund ? Number(units) * fund.price_e6 / 1e6 : 0;

  async function go() {
    if (!fund || units <= 0n) return;
    setError(null);
    try {
      setBusy("queue");
      await call({ receiverId: FUND_ID, methodName: "redeem", args: { shares: units.toString() }, gas: 15_000_000_000_000n });
      setBusy("settle");
      const before = fund.entries;
      await call({ receiverId: FUND_ID, methodName: "settle", args: {}, deposit: RUN_DEPOSIT, gas: 200_000_000_000_000n });
      setResult(await waitForRun(before));
      await refresh();
      setBusy("done");
    } catch (e) {
      setError((e as Error).message);
      setBusy("idle");
    }
  }

  return (
    <div className="mx-auto max-w-2xl">
      <h1 className="font-display text-4xl text-bone">Redeem</h1>
      <p className="mt-2 text-sm text-fog">
        Shares are burned at the price the guardian marks in the same run, and USDC is paid to your NEAR account from the fund's stablecoin balance. If the stablecoin balance is short, the redemption waits for the next run.
      </p>
      {!wallet.account ? (
        <div className="panel mt-8 p-8 text-center">
          <button onClick={wallet.connect} className="rounded-full bg-wax px-5 py-2 text-sm font-medium text-ink">Connect wallet</button>
        </div>
      ) : (
        <div className="panel mt-8 p-6">
          <div className="flex items-baseline justify-between">
            <span className="text-xs uppercase tracking-[0.14em] text-fog">Your shares</span>
            <button onClick={() => setAmount((Number(held) / 1e6).toString())} className="num text-sm text-wax">{fmtShares(held)} {fund?.symbol}</button>
          </div>
          <input value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0.00" inputMode="decimal" disabled={busy !== "idle" && busy !== "done"} className="num mt-3 w-full rounded-xl border border-line bg-well px-3 py-2.5 text-lg text-bone outline-none focus:border-line-strong" />
          {units > 0n && fund && <div className="mt-1 text-xs text-fog">about {usd(estimate)} at the last mark</div>}
          <motion.button whileTap={{ scale: 0.98 }} disabled={units <= 0n || units > BigInt(held) || (busy !== "idle" && busy !== "done")} onClick={go} className="mt-6 w-full rounded-xl bg-wax py-3 text-sm font-medium text-ink disabled:opacity-50">
            {busy === "queue" ? "Queuing" : busy === "settle" ? "Guardian paying out" : "Redeem"}
          </motion.button>
          {error && <p className="mt-3 text-sm text-ember">{error}</p>}
          {result.length > 0 && (
            <div className="mt-6 border-t border-line pt-4">
              <Activity entries={result} />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
