import { AnimatePresence, motion } from "framer-motion";
import { useState } from "react";
import { getBook, type Fund } from "../lib/chain";
import { keygen, openBook, publicKeyOf, type BookData } from "../lib/box";
import { usd, stamp } from "../lib/format";

export default function Auditor({ fund }: { fund: Fund | null }) {
  const [sk, setSk] = useState("");
  const [book, setBook] = useState<(BookData & { run: number; at: number }) | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fresh, setFresh] = useState<{ sk: string; pk: string } | null>(null);

  const pk = /^[0-9a-f]{64}$/i.test(sk) ? publicKeyOf(sk) : null;
  const grant = pk && fund ? fund.viewers.find((v) => v.pk === pk) : null;

  async function reveal() {
    if (!pk) return;
    setError(null);
    try {
      const sealed = await getBook(pk);
      if (!sealed) throw new Error(grant ? "The guardian has not sealed a book to this key yet. It does so on its next settle run." : "No viewing grant exists for this key.");
      setBook({ ...openBook(sk, sealed.sealed), run: sealed.run, at: sealed.ts });
    } catch (e) {
      setError((e as Error).message);
      setBook(null);
    }
  }

  return (
    <div className="mx-auto max-w-2xl">
      <h1 className="font-display text-4xl text-bone">Viewing key</h1>
      <p className="mt-2 text-sm text-fog">
        The book is sealed by the guardian, inside its enclave, to each key the fund has granted. The manager always holds one. An auditor, a regulator or a large depositor can be granted one for a window of time. Decryption happens here, in your browser.
      </p>

      <div className="panel mt-8 p-6">
        <label className="block text-xs uppercase tracking-[0.14em] text-fog">Your viewing secret</label>
        <input value={sk} onChange={(e) => setSk(e.target.value.trim())} placeholder="64 hex characters, never leaves this page" className="num mt-2 w-full rounded-xl border border-line bg-well px-3 py-2.5 text-sm text-bone outline-none focus:border-line-strong" />
        {pk && (
          <div className="mt-2 text-xs text-fog">
            public key <span className="num text-paper">{pk.slice(0, 16)}…</span>{" "}
            {grant ? <span className="text-moss">· granted{grant.until ? ` until ${stamp(grant.until)}` : ""}</span> : <span className="text-ember">· no grant</span>}
          </div>
        )}
        <button disabled={!pk} onClick={reveal} className="mt-5 w-full rounded-xl bg-wax py-3 text-sm font-medium text-ink disabled:opacity-50">Open the book</button>
        {error && <p className="mt-3 text-sm text-ember">{error}</p>}

        <AnimatePresence>
          {book && (
            <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="mt-6 rounded-xl border border-line bg-well p-5">
              <div className="flex items-baseline justify-between">
                <span className="font-display text-xl text-bone">Holdings</span>
                <span className="num text-xs text-fog">run {book.run} · {stamp(book.at)}</span>
              </div>
              <ul className="mt-3 space-y-2">
                {book.h.map(([name, v]) => (
                  <li key={name} className="flex items-center gap-3 text-sm">
                    <span className="w-14 text-paper">{name}</span>
                    <div className="h-1.5 flex-1 rounded-full bg-line">
                      <motion.div initial={{ width: 0 }} animate={{ width: `${(v / book.n) * 100}%` }} className="h-1.5 rounded-full bg-wax" />
                    </div>
                    <span className="num w-20 text-right text-paper">{usd(v)}</span>
                    <span className="num w-12 text-right text-xs text-fog">{((v / book.n) * 100).toFixed(0)}%</span>
                  </li>
                ))}
              </ul>
              <div className="num mt-3 text-xs text-fog">NAV {usd(book.n)} · price {(book.p / 1e6).toFixed(4)}</div>
              {book.x && (
                <div className="mt-4 border-t border-line pt-3 text-sm">
                  <div className="text-fog">Last trade in this run</div>
                  <div className="mt-1 text-paper">
                    {book.x.s} → {book.x.b}
                  </div>
                  <a className="num mt-1 block truncate text-xs text-wax" href={`https://explorer.near-intents.org/transactions/${book.x.a}`} target="_blank" rel="noreferrer">
                    venue record {book.x.a}
                  </a>
                </div>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      <div className="panel mt-6 p-6">
        <h2 className="font-display text-2xl text-bone">Need a key?</h2>
        <p className="mt-2 text-sm text-fog">Generate a pair here and hand the public half to the manager. The grant is made on-chain with an expiry; it can be revoked earlier.</p>
        <button onClick={() => setFresh(keygen())} className="hairline mt-4 rounded-xl px-4 py-2 text-sm text-paper hover:border-line-strong">Generate a viewing keypair</button>
        {fresh && (
          <div className="num mt-4 space-y-2 break-all text-xs">
            <div><span className="text-fog">secret (keep) </span><span className="text-paper">{fresh.sk}</span></div>
            <div><span className="text-fog">public (share) </span><span className="text-wax">{fresh.pk}</span></div>
          </div>
        )}
      </div>
    </div>
  );
}
