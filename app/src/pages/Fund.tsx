import { motion } from "framer-motion";
import { Link } from "react-router-dom";
import Activity from "../components/Activity";
import Counter from "../components/Counter";
import MandateCard from "../components/MandateCard";
import Sparkline from "../components/Sparkline";
import Stat from "../components/Stat";
import type { Entry, Fund } from "../lib/chain";
import { price, shares, usd, when } from "../lib/format";

export default function FundPage({ fund, log, error }: { fund: Fund | null; log: Entry[]; error: string | null }) {
  if (error && !fund) return <p className="py-20 text-center text-sm text-ember">Could not reach the fund: {error}</p>;
  if (!fund) return <Skeleton />;

  const marks = [...log].reverse().map((e) => e.price_e6 / 1e6);
  const trades = log.filter((e) => e.kind === "trade").length;
  const drawdown = fund.hwm_price_e6 > 0 ? (fund.hwm_price_e6 - fund.price_e6) / fund.hwm_price_e6 : 0;

  return (
    <div className="grid gap-6 lg:grid-cols-[1.4fr_1fr]">
      <section className="space-y-6">
        <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} className="panel p-6 sm:p-8">
          <div className="flex flex-wrap items-end justify-between gap-6">
            <div>
              <div className="text-xs uppercase tracking-[0.14em] text-fog">Share price · USDC</div>
              <div className="num mt-2 font-display text-6xl text-bone sm:text-7xl"><Counter value={fund.price_e6} format={price} duration={1.2} /></div>
              <div className="mt-2 text-sm text-fog">
                {fund.marked_at ? `marked ${when(fund.marked_at)}` : "not marked yet"}
                {drawdown > 0 && <span className="text-ember"> · {(drawdown * 100).toFixed(2)}% below peak</span>}
              </div>
            </div>
            <div className="w-full sm:w-72">
              <Sparkline points={marks} />
            </div>
          </div>
          {fund.run && (
            <div className="mt-6 flex items-center gap-2 text-sm text-wax">
              <span className="h-2 w-2 animate-pulse rounded-full bg-wax" />
              The guardian is running ({fund.run.op}). Results land here when it reports.
            </div>
          )}
        </motion.div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Stat index={0} label="Net assets" value={<Counter value={fund.nav_e6} format={(v) => usd(v)} />} hint="liquidation value, signed quotes" />
          <Stat index={1} label="Shares" value={<Counter value={Number(fund.total_shares)} format={(v) => shares(Math.round(v))} />} hint={fund.symbol} />
          <Stat index={2} label="Trades" value={trades} hint={`${fund.trades_today} today`} tone="moss" />
          <Stat index={3} label="Rejected" value={fund.rejections} hint="blocked by the guardian" tone={fund.rejections ? "ember" : undefined} />
        </div>

        <div className="panel p-6">
          <div className="flex items-baseline justify-between">
            <h2 className="font-display text-2xl text-bone">Activity</h2>
            <span className="num text-xs text-fog">head {fund.head.slice(0, 12)}</span>
          </div>
          <p className="mt-1 text-sm text-fog">Every decision the guardian makes, chained by hash. Trades show a receipt, never a position.</p>
          <div className="mt-3">
            <Activity entries={log} compact />
          </div>
        </div>
      </section>

      <aside className="space-y-6">
        <MandateCard mandate={fund.mandate} hash={fund.guardian.hash.slice(0, 16)} />

        <div className="panel p-6">
          <h2 className="font-display text-2xl text-bone">What stays private</h2>
          <ul className="mt-3 space-y-2 text-sm text-paper">
            <li className="flex gap-3"><span className="text-wax">·</span>Positions and their sizes. They live in the fund's confidential balance on NEAR Intents.</li>
            <li className="flex gap-3"><span className="text-wax">·</span>Proposals. The manager seals each one to the guardian's key before it touches the chain.</li>
            <li className="flex gap-3"><span className="text-wax">·</span>Executed trades. Settled on the private shard; the public log keeps only a signed receipt hash.</li>
          </ul>
          <p className="mt-4 text-sm text-fog">
            Holders of a <Link to="/auditor" className="text-wax underline-offset-2 hover:underline">viewing key</Link> see the book. Nobody else does.
          </p>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <Link to="/deposit" className="rounded-2xl bg-wax px-5 py-4 text-center text-sm font-medium text-ink transition hover:-translate-y-px hover:brightness-110 active:scale-[0.98]">Deposit</Link>
          <Link to="/redeem" className="hairline rounded-2xl px-5 py-4 text-center text-sm text-paper transition hover:-translate-y-px hover:border-line-strong active:scale-[0.98]">Redeem</Link>
        </div>
      </aside>
    </div>
  );
}

function Skeleton() {
  return (
    <div className="grid gap-6 lg:grid-cols-[1.4fr_1fr]">
      <div className="space-y-6">
        <div className="panel h-56 animate-pulse" />
        <div className="grid grid-cols-4 gap-3">{[0, 1, 2, 3].map((i) => <div key={i} className="panel h-24 animate-pulse" />)}</div>
        <div className="panel h-72 animate-pulse" />
      </div>
      <div className="space-y-6">
        <div className="panel h-96 animate-pulse" />
        <div className="panel h-40 animate-pulse" />
      </div>
    </div>
  );
}
