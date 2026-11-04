import { AnimatePresence, motion } from "framer-motion";
import type { Entry } from "../lib/chain";
import { price, shares, shortHash, usd, when } from "../lib/format";

const label: Record<string, string> = {
  trade: "Trade executed",
  rejected: "Proposal rejected",
  failed: "Run failed",
  deposit: "Deposit credited",
  deposit_dropped: "Deposit dropped",
  redeem: "Redemption paid",
  redeem_dropped: "Redemption returned",
  mark: "Book marked",
};

const tone: Record<string, string> = {
  trade: "bg-moss/15 text-moss",
  rejected: "bg-ember/15 text-ember",
  failed: "bg-ember/15 text-ember",
  deposit: "bg-sky/15 text-sky",
  redeem: "bg-sky/15 text-sky",
  mark: "bg-line text-fog",
};

const ruleText: Record<string, string> = {
  allowed_assets: "asset outside the mandate",
  max_trades_per_day: "daily trade limit",
  max_slippage: "quote too expensive",
  max_trade_size: "trade too large",
  drawdown_stop: "drawdown stop active",
  max_position: "concentration limit",
  min_stable: "stablecoin floor",
  balance: "insufficient holdings",
  quote: "no usable quote",
  proposal: "unreadable proposal",
  size: "bad size",
};

export default function Activity({ entries, compact = false }: { entries: Entry[]; compact?: boolean }) {
  const rows = entries.filter((e) => compact ? e.kind !== "mark" : true);
  return (
    <ul className="divide-y divide-line">
      <AnimatePresence>
        {rows.map((e, i) => (
          <motion.li
            key={e.seq}
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: Math.min(i, 12) * 0.045, duration: 0.4, ease: [0.22, 1, 0.36, 1] }}
            className="grid grid-cols-[1fr_auto] gap-x-4 py-3.5"
          >
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${tone[e.kind] ?? "bg-line text-fog"}`}>{label[e.kind] ?? e.kind}</span>
                {e.rule && <span className="text-xs text-ember">{ruleText[e.rule] ?? e.rule}</span>}
                {e.account && <span className="num truncate text-xs text-fog">{e.account}</span>}
              </div>
              {e.detail && <p className="mt-1 text-sm text-paper">{e.detail}</p>}
              <div className="num mt-1 flex flex-wrap gap-x-4 text-[11px] text-fog">
                {e.usdc_e6 != null && <span>{usd(e.usdc_e6)}</span>}
                {e.shares && <span>{shares(e.shares)} shares</span>}
                {e.receipt && <span title={e.receipt}>receipt {shortHash(e.receipt)}</span>}
                {e.signature && <span>signed by NEAR Intents</span>}
                {e.sealed && <span>venue sealed</span>}
                {e.track && (
                  <a className="underline decoration-line underline-offset-2 hover:text-paper" href={`https://explorer.near-intents.org/transactions/${e.track}`} target="_blank" rel="noreferrer">
                    track payout
                  </a>
                )}
              </div>
            </div>
            <div className="num text-right text-xs text-fog">
              <div>{when(e.ts)}</div>
              <div className="mt-1">{price(e.price_e6)}</div>
              <div className="text-[11px]">{usd(e.nav_e6)}</div>
            </div>
          </motion.li>
        ))}
      </AnimatePresence>
      {rows.length === 0 && <li className="py-6 text-sm text-fog">Nothing recorded yet.</li>}
    </ul>
  );
}
