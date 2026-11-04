import { motion } from "framer-motion";
import type { Fund } from "../lib/chain";
import { FUND_ID } from "../lib/config";

const steps = [
  {
    title: "A mandate, written once",
    body: "The fund launches with its rules in the contract: which assets, how concentrated, how large a trade, how much a quote may cost, how many trades a day, and a drawdown stop. After the first depositor arrives, nothing about the rules or the guardian can change.",
  },
  {
    title: "A manager with no key",
    body: "The manager is an AI on NEAR AI Cloud. It reads the market and its sealed copy of the book, and proposes one trade at a time. It cannot move a cent: the fund's signing key is not in its hands, or in anyone's.",
  },
  {
    title: "A guardian that holds the key",
    body: "The key lives inside an OutLayer enclave and is derived from the exact guardian build and the fund contract, so only this code, called through this contract, can ever use it. The guardian opens the sealed proposal, prices it with quotes signed by NEAR Intents, simulates the book after the trade, and checks every rule. Then, and only then, it signs.",
  },
  {
    title: "Execution on the private shard",
    body: "Trades settle on NEAR Intents' confidential shard. The deposit and the trade cannot be linked on the public chain. What the chain records is a receipt hash, the venue's signature over it, and a sealed copy of the venue record.",
  },
  {
    title: "A log that cannot be edited",
    body: "Deposits, redemptions, marks, executed trades and rejected proposals are appended to a hash chain in the contract, with the reason for every rejection. Receipts can be re-verified by anyone holding the venue record.",
  },
  {
    title: "Viewing keys",
    body: "Each run, the guardian seals the current holdings to every granted key. The manager reads its copy to manage; an auditor reads theirs during the grant window. Everyone else sees a share price and a conscience, never a position.",
  },
];

export default function How({ fund }: { fund: Fund | null }) {
  return (
    <div className="mx-auto max-w-3xl">
      <h1 className="font-display text-4xl text-bone">How it works</h1>
      <p className="mt-3 text-base text-fog">
        Public vaults die because everyone can copy and front-run them. Private vaults die because nobody can trust them. Charter keeps the positions private and makes the rules impossible to break.
      </p>

      <ol className="mt-10 space-y-8">
        {steps.map((s, i) => (
          <motion.li key={s.title} initial={{ opacity: 0, y: 10 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true }} transition={{ delay: i * 0.04 }} className="grid grid-cols-[48px_1fr] gap-4">
            <span className="num pt-1 text-sm text-wax">0{i + 1}</span>
            <div>
              <h2 className="font-display text-2xl text-bone">{s.title}</h2>
              <p className="mt-2 text-sm leading-relaxed text-paper">{s.body}</p>
            </div>
          </motion.li>
        ))}
      </ol>

      <div className="panel mt-12 p-6">
        <h2 className="font-display text-2xl text-bone">Trust, stated plainly</h2>
        <ul className="mt-3 space-y-2 text-sm text-paper">
          <li className="flex gap-3"><span className="text-wax">·</span>The guardian's guarantees rest on Intel TDX attestation as operated by OutLayer, and on NEAR Intents signing its quotes and settlements.</li>
          <li className="flex gap-3"><span className="text-wax">·</span>The solver layer of NEAR Intents sees trades in plaintext. Privacy here means no public trace, not secrecy from the venue.</li>
          <li className="flex gap-3"><span className="text-wax">·</span>Net assets and share price are public by design. They are what a depositor is owed.</li>
        </ul>
        <div className="num mt-5 space-y-1 text-xs text-fog">
          <div>contract {FUND_ID}</div>
          {fund && <div>guardian {fund.guardian.hash}</div>}
          {fund?.guardian_account && <div>enclave account {fund.guardian_account}</div>}
        </div>
      </div>
    </div>
  );
}
