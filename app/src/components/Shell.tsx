import { motion } from "framer-motion";
import type { ReactNode } from "react";
import { NavLink } from "react-router-dom";
import type { Fund } from "../lib/chain";

type WalletState = { account: string | null; ready: boolean; connect: () => void; disconnect: () => void };

const links = [
  { to: "/", label: "Fund" },
  { to: "/deposit", label: "Deposit" },
  { to: "/redeem", label: "Redeem" },
  { to: "/auditor", label: "Viewing key" },
  { to: "/how", label: "How it works" },
];

export default function Shell({ fund, wallet, children }: { fund: Fund | null; wallet: WalletState; children: ReactNode }) {
  return (
    <div className="mx-auto flex min-h-screen max-w-7xl flex-col px-4 sm:px-8">
      <header className="flex items-center justify-between py-6">
        <NavLink to="/" className="flex items-baseline gap-3">
          <span className="font-display text-3xl tracking-tight text-bone">Charter</span>
          {fund && <span className="hidden text-sm text-fog sm:inline">{fund.name}</span>}
        </NavLink>
        <nav className="hidden items-center gap-1 md:flex">
          {links.map((l) => (
            <NavLink
              key={l.to}
              to={l.to}
              end={l.to === "/"}
              className={({ isActive }) => `relative rounded-full px-3.5 py-1.5 text-sm transition-colors ${isActive ? "text-ink" : "text-fog hover:text-paper"}`}
            >
              {({ isActive }) => (
                <>
                  {isActive && <motion.span layoutId="nav-pill" className="absolute inset-0 rounded-full bg-paper" transition={{ type: "spring", stiffness: 420, damping: 36 }} />}
                  <span className="relative">{l.label}</span>
                </>
              )}
            </NavLink>
          ))}
        </nav>
        <WalletButton wallet={wallet} />
      </header>

      <main className="flex-1 pb-16">{children}</main>

      <nav className="sticky bottom-0 -mx-4 flex justify-around border-t border-line bg-ink/90 px-2 py-2 backdrop-blur md:hidden">
        {links.map((l) => (
          <NavLink key={l.to} to={l.to} end={l.to === "/"} className={({ isActive }) => `px-2 py-1 text-xs ${isActive ? "text-wax" : "text-fog"}`}>
            {l.label}
          </NavLink>
        ))}
      </nav>

      <footer className="hidden items-center justify-between py-6 text-xs text-fog md:flex">
        <span>Positions stay private. Rules do not.</span>
        {fund && (
          <span className="num">
            {fund.symbol} · guardian {fund.guardian.hash.slice(0, 8)} · log head {fund.head.slice(0, 8)}
          </span>
        )}
      </footer>
    </div>
  );
}

function WalletButton({ wallet }: { wallet: WalletState }) {
  if (!wallet.ready) return <div className="h-9 w-28 rounded-full bg-panel" />;
  if (wallet.account) {
    return (
      <button onClick={wallet.disconnect} className="group flex items-center gap-2 rounded-full border border-line px-3.5 py-1.5 text-sm text-paper transition hover:border-line-strong">
        <span className="h-2 w-2 rounded-full bg-moss" />
        <span className="num max-w-[160px] truncate">{wallet.account}</span>
        <span className="text-fog group-hover:text-ember">out</span>
      </button>
    );
  }
  return (
    <motion.button whileTap={{ scale: 0.97 }} onClick={wallet.connect} className="rounded-full bg-wax px-4 py-1.5 text-sm font-medium text-ink transition hover:brightness-110">
      Connect wallet
    </motion.button>
  );
}
