import { AnimatePresence, motion } from "framer-motion";
import { useEffect, useMemo, useState } from "react";
import Activity from "../components/Activity";
import { waitForRun } from "../hooks/useFund";
import { getTokenBalance, isRegistered, type Entry, type Fund } from "../lib/chain";
import { FUND_ID, USDC_CONTRACT } from "../lib/config";
import { depositQuote, notifyDeposit, swapStatus, tokens, type Quote, type SwapStatus, type Token } from "../lib/oneclick";
import { callMany, call } from "../lib/wallet";

type WalletState = { account: string | null; ready: boolean; connect: () => void };
type Step = "idle" | "quoting" | "paying" | "waiting" | "settling" | "done";

const STORAGE = 1_250_000_000_000_000_000_000n;
const CHAINS: Record<string, string> = { near: "NEAR", eth: "Ethereum", base: "Base", arb: "Arbitrum", sol: "Solana", btc: "Bitcoin", pol: "Polygon" };
const chainName = (c: string) => CHAINS[c] ?? c;
const RUN_DEPOSIT = 20_000_000_000_000_000_000_000n;

// Wallets that sign by redirecting the page come back here with the flow forgotten, so the part that matters is kept.
type Saved = { addr: string; asset: string; before: number; stage: "paid" | "settling" };
const KEY = "charter:deposit";
const save = (s: Saved | null) => { try { s ? localStorage.setItem(KEY, JSON.stringify(s)) : localStorage.removeItem(KEY); } catch {} };
const load = (): Saved | null => { try { return JSON.parse(localStorage.getItem(KEY) ?? "null"); } catch { return null; } };

export default function Deposit({ fund, refresh, wallet }: { fund: Fund | null; refresh: () => Promise<void>; wallet: WalletState }) {
  const [list, setList] = useState<Token[]>([]);
  const [asset, setAsset] = useState(`nep141:${USDC_CONTRACT}`);
  const [amount, setAmount] = useState("5");
  const [step, setStep] = useState<Step>("idle");
  const [quote, setQuote] = useState<Quote | null>(null);
  const [status, setStatus] = useState<SwapStatus | null>(null);
  const [result, setResult] = useState<Entry[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [balance, setBalance] = useState<string | null>(null);

  useEffect(() => {
    const chains = ["near", "eth", "base", "arb", "sol", "btc", "pol"];
    const symbols = ["USDC", "USDT", "NEAR", "wNEAR", "BTC", "ETH", "SOL", "POL"];
    const rank = (t: Token) => chains.indexOf(t.blockchain) * 10 + Math.max(symbols.indexOf(t.symbol), 0);
    tokens()
      .then((t) => setList(t.filter((x) => chains.includes(x.blockchain) && symbols.includes(x.symbol)).sort((a, b) => rank(a) - rank(b))))
      .catch(() => {});
  }, []);

  const token = useMemo(() => list.find((t) => t.assetId === asset), [list, asset]);
  const onNear = token?.blockchain === "near";

  useEffect(() => {
    if (wallet.account && onNear && token) getTokenBalance(token.assetId.replace("nep141:", ""), wallet.account).then(setBalance).catch(() => setBalance(null));
    else setBalance(null);
  }, [wallet.account, onNear, token]);

  const units = useMemo(() => {
    if (!token || !amount) return null;
    try {
      const [i, f = ""] = amount.split(".");
      return BigInt(i || "0") * 10n ** BigInt(token.decimals) + BigInt((f + "0".repeat(token.decimals)).slice(0, token.decimals));
    } catch {
      return null;
    }
  }, [amount, token]);

  async function finish(addr: string, before: number, stage: Saved["stage"]) {
    if (stage === "paid") {
      setStep("waiting");
      for (let i = 0; i < 120; i++) {
        const s = await swapStatus(addr);
        setStatus(s);
        if (s === "SUCCESS") break;
        if (s === "FAILED" || s === "REFUNDED") throw new Error(`the swap ${s.toLowerCase()}; funds return to your wallet`);
        await new Promise((r) => setTimeout(r, 5000));
      }
      setStep("settling");
      save({ addr, asset, before, stage: "settling" });
      await call({ receiverId: FUND_ID, methodName: "settle", args: {}, deposit: RUN_DEPOSIT, gas: 200_000_000_000_000n });
    } else {
      setStep("settling");
    }
    const entries = await waitForRun(before);
    save(null);
    setResult(entries);
    await refresh();
    setStep("done");
  }

  useEffect(() => {
    const saved = load();
    if (!saved || !wallet.account || step !== "idle") return;
    setAsset(saved.asset);
    finish(saved.addr, saved.before, saved.stage).catch((e) => {
      save(null);
      setError((e as Error).message);
      setStep("idle");
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wallet.account]);

  async function start() {
    if (!fund?.guardian_account || !wallet.account || !token || !units) return;
    setError(null);
    setStep("quoting");
    try {
      const q = await depositQuote({ originAsset: token.assetId, amount: units.toString(), refundTo: wallet.account, fundAccount: fund.guardian_account, dry: false });
      setQuote(q);
      const addr = q.quote.depositAddress!;
      const before = fund.entries;
      if (onNear) {
        setStep("paying");
        const contract = token.assetId.replace("nep141:", "");
        const registered = await isRegistered(contract, addr);
        const calls = [
          { receiverId: FUND_ID, methodName: "register_deposit", args: { deposit_address: addr }, gas: 15_000_000_000_000n },
          ...(registered ? [] : [{ receiverId: contract, methodName: "storage_deposit", args: { account_id: addr, registration_only: true }, deposit: STORAGE, gas: 15_000_000_000_000n }]),
          { receiverId: contract, methodName: "ft_transfer", args: { receiver_id: addr, amount: units.toString() }, deposit: 1n, gas: 15_000_000_000_000n },
        ];
        save({ addr, asset, before, stage: "paid" });
        const outcome = await callMany(calls);
        const last = Array.isArray(outcome) ? outcome[outcome.length - 1] : null;
        if (last?.transaction?.hash) notifyDeposit(last.transaction.hash, addr);
      } else {
        save({ addr, asset, before, stage: "paid" });
        await call({ receiverId: FUND_ID, methodName: "register_deposit", args: { deposit_address: addr }, gas: 15_000_000_000_000n });
      }
      await finish(addr, before, "paid");
    } catch (e) {
      save(null);
      setError((e as Error).message);
      setStep("idle");
    }
  }

  const busy = step !== "idle" && step !== "done";

  return (
    <div className="mx-auto max-w-2xl">
      <h1 className="font-display text-4xl text-bone">Deposit</h1>
      <p className="mt-2 text-sm text-fog">
        Your money lands in the fund's private balance through NEAR Intents. The guardian verifies the signed settlement, then mints shares at the current price. Nothing about the fund's positions is revealed to you or anyone else.
      </p>

      {!wallet.account ? (
        <div className="panel mt-8 p-8 text-center">
          <p className="text-sm text-fog">Shares are issued to a NEAR account.</p>
          <button onClick={wallet.connect} className="mt-4 rounded-full bg-wax px-5 py-2 text-sm font-medium text-ink">Connect wallet</button>
        </div>
      ) : (
        <div className="panel mt-8 p-6">
          <label className="block text-xs uppercase tracking-[0.14em] text-fog">Pay with</label>
          <select value={asset} onChange={(e) => setAsset(e.target.value)} disabled={busy} className="mt-2 w-full rounded-xl border border-line bg-well px-3 py-2.5 text-sm text-paper outline-none focus:border-line-strong">
            {list.map((t) => (
              <option key={t.assetId} value={t.assetId}>
                {t.symbol} · {chainName(t.blockchain)}
              </option>
            ))}
          </select>
          <label className="mt-5 block text-xs uppercase tracking-[0.14em] text-fog">Amount</label>
          <div className="mt-2 flex items-center gap-3">
            <input value={amount} onChange={(e) => setAmount(e.target.value)} disabled={busy} inputMode="decimal" className="num w-full rounded-xl border border-line bg-well px-3 py-2.5 text-lg text-bone outline-none focus:border-line-strong" />
            <span className="text-sm text-fog">{token?.symbol}</span>
          </div>
          {balance && token && <div className="num mt-1 text-xs text-fog">balance {(Number(balance) / 10 ** token.decimals).toFixed(4)}</div>}
          {token?.price && units && (
            <div className="mt-1 text-xs text-fog">about ${(Number(amount) * token.price).toFixed(2)} · minimum 1 USDC worth</div>
          )}

          <motion.button whileTap={{ scale: 0.98 }} disabled={busy || !units || !fund?.guardian_account} onClick={start} className="mt-6 w-full rounded-xl bg-wax py-3 text-sm font-medium text-ink disabled:opacity-50">
            {step === "idle" || step === "done" ? (onNear ? "Deposit" : "Get a deposit address") : "Working"}
          </motion.button>
          {!fund && <p className="mt-2 text-xs text-fog">Reading the fund from the chain, one moment.</p>}
          {fund && !fund.guardian_account && <p className="mt-2 text-xs text-ember">The fund has not opened yet.</p>}
          {list.length === 0 && <p className="mt-2 text-xs text-fog">Loading the token list from NEAR Intents.</p>}
          {error && <p className="mt-3 text-sm text-ember">{error}</p>}

          <AnimatePresence>
            {quote && !onNear && step === "waiting" && (
              <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="mt-6 rounded-xl border border-line bg-well p-4 text-sm">
                <p className="text-paper">Send exactly <span className="num text-bone">{quote.quote.amountInFormatted} {token?.symbol}</span> on {chainName(token?.blockchain ?? "")} to</p>
                <p className="num mt-2 break-all text-xs text-wax">{quote.quote.depositAddress}</p>
                <p className="mt-2 text-xs text-fog">Quote valid until {quote.quote.deadline?.slice(11, 16)} UTC. Refunds go back to your NEAR account if it expires.</p>
              </motion.div>
            )}
          </AnimatePresence>

          <Steps step={step} status={status} />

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

function Steps({ step, status }: { step: Step; status: SwapStatus | null }) {
  if (step === "idle") return null;
  const items: [Step, string][] = [
    ["quoting", "Signed quote from NEAR Intents"],
    ["paying", "Registering the deposit and paying"],
    ["waiting", status ? `Swap ${status.toLowerCase().replace("_", " ")}` : "Waiting for the swap"],
    ["settling", "Guardian verifying the settlement and minting shares"],
    ["done", "Shares issued"],
  ];
  const order = items.map((i) => i[0]);
  const at = order.indexOf(step);
  return (
    <ol className="mt-6 space-y-2 text-sm">
      {items.map(([s, text], i) => (
        <li key={s} className={`flex items-center gap-3 ${i <= at ? "text-paper" : "text-fog"}`}>
          <span className={`h-2 w-2 rounded-full ${i < at ? "bg-moss" : i === at ? "animate-pulse bg-wax" : "bg-line"}`} />
          {text}
        </li>
      ))}
    </ol>
  );
}
