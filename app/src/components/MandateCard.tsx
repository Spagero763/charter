import { motion } from "framer-motion";
import type { Mandate } from "../lib/chain";
import { assetName } from "../lib/config";
import { pct } from "../lib/format";

export default function MandateCard({ mandate, hash }: { mandate: Mandate; hash: string }) {
  const rules = [
    ["Universe", mandate.allowed.map(assetName).join(" · ")],
    ["Stablecoins", mandate.stable.map(assetName).join(" · ")],
    ["Single asset cap", `no volatile asset above ${pct(mandate.max_position_bps)} of NAV`],
    ["Stable floor", `stablecoins never below ${pct(mandate.min_stable_bps)} of NAV`],
    ["Trade size", `one trade at most ${pct(mandate.max_trade_bps)} of NAV`],
    ["Execution cost", `a quote may cost at most ${pct(mandate.max_slippage_bps)}`],
    ["Cadence", `${mandate.max_trades_per_day} trades a day`],
    ["Drawdown stop", `${pct(mandate.drawdown_stop_bps)} below the peak price, only moves into stablecoins`],
  ];
  return (
    <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }} className="panel p-6">
      <div className="flex items-baseline justify-between">
        <h2 className="font-display text-2xl text-bone">The mandate</h2>
        <span className="text-xs text-fog">fixed at launch</span>
      </div>
      <p className="mt-2 text-sm text-fog">Every proposal is checked against these rules inside the guardian before a single signature is made. There is no override.</p>
      <dl className="mt-5 divide-y divide-line">
        {rules.map(([k, v], i) => (
          <motion.div
            key={k}
            initial={{ opacity: 0, x: -6 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ delay: 0.25 + i * 0.05, duration: 0.35 }}
            className="grid grid-cols-[120px_1fr] gap-4 py-2.5 text-sm sm:grid-cols-[160px_1fr]"
          >
            <dt className="text-fog">{k}</dt>
            <dd className="text-paper">{v}</dd>
          </motion.div>
        ))}
      </dl>
      <div className="num mt-4 text-xs text-fog">guardian build {hash}</div>
    </motion.div>
  );
}
