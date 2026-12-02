# Charter

A private fund whose manager cannot break its own rules.

An AI manager proposes trades. A guardian running inside a hardware enclave holds the fund's only key, checks every proposal against a mandate fixed at launch, and signs only what passes. Trades settle on NEAR Intents' confidential shard, so positions are never public. Depositors get a verified share price, a hash-chained log of every decision including every rejection, and an optional viewing key that reveals the book to a chosen auditor for a window of time.

The mainnet fund `charter.spageroadmin.near` ran from November to December 2026 and has been wound down: every share was redeemed and the contract deleted. Its full history, including the forged-order rejection, stays readable on the explorer, and the demo is at https://youtu.be/YTom8Vb9i1E. To run your own, follow "Reproduce" below.

## The problem

Public on-chain vaults expose every position, so strategies get copied and traded against; new vault creation on the largest perp venue collapsed from over a thousand a month to single digits by mid 2026. Private vaults solve that and create the opposite problem: a depositor has no way to know the manager is doing what was promised. Both failures come from the same place: whoever holds the signing key can do anything with it.

Charter removes the key from every human and every model. The key exists only inside a specific build of the guardian, run through a specific contract. The mandate is enforced before each signature, not audited after.

## Try it without funds

1. Open https://charter-tawny.vercel.app. See the share price in USDC, net assets, the mandate, and the activity log. Entries of kind `trade` carry a receipt hash and a NEAR Intents signature but no asset or amount. Entries of kind `rejected` carry the rule and the reason.
2. Open the Viewing key page and paste this reviewer secret, granted on-chain until 26 Nov 2026:
   `50045d56a44dddb84970ba2ef150bb9121eed88b5fa391d257c86dad84cc054b`
   Click "Open the book". See the holdings as the guardian sealed them in its last run, decrypted in your browser. Paste any other 64-hex value: see "no grant".
3. Verify the activity hash chain from public data:
   ```
   cd ops && npm install && node verify-chain.mjs
   ```
   See `chain verifies` and a head equal to the contract's `head`.
4. Read the fund state directly:
   ```
   curl -s -X POST https://rpc.mainnet.fastnear.com -H 'Content-Type: application/json' \
     -d '{"jsonrpc":"2.0","id":1,"method":"query","params":{"request_type":"call_function","finality":"final","account_id":"charter.spageroadmin.near","method_name":"get_fund","args_base64":"e30="}}' \
     | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(Buffer.from(JSON.parse(s).result.result).toString()))'
   ```
   See `guardian.hash`, `guardian_account` (the enclave's NEAR implicit account) and `guardian_pk` (the key proposals are sealed to).
5. Check the guardian binary the contract pins:
   ```
   curl -sL https://main.fastfs.io/spageroadmin.near/outlayer.near/<guardian.hash>.wasm | sha256sum
   ```
   See the same hash. OutLayer refuses to run a binary whose bytes do not match.

## Try it with a wallet

Needs a NEAR mainnet wallet (Meteor, MyNearWallet or HOT), about 1 USDC on NEAR, and about 0.05 NEAR for gas and the guardian run.

1. Deposit page. Connect. Choose USDC on NEAR, enter 1, click Deposit. Approve the batch (register the deposit, pay). See the swap status move to `success`, then "Guardian verifying the settlement and minting shares". The guardian reads the signed settlement from NEAR Intents, checks it was addressed to the fund's private balance, and credits shares at the current price. See a `deposit` entry with your account and share count.
2. Redeem page. Enter a share amount, click Redeem. See a `redeem` entry with the USDC paid and a `track payout` link to the venue record. See USDC arrive in your wallet.

Deposits from other chains work through the same page: pick an asset on Ethereum, Base, Arbitrum, Solana, Bitcoin or Polygon, get a deposit address and amount, send from any wallet. The quote comes from NEAR Intents and lands directly in the fund's confidential balance.

## Run the manager

The manager is an AI on NEAR AI Cloud. It never holds a key. Set `NEAR_AI_API_KEY`, `NEAR_ACCOUNT_ID` and `NEAR_PRIVATE_KEY` (the manager account) and `MANAGER_VIEW_SK` in `.env` (see `.env.example`), then:

```
cd ops
node manager.mjs charter.spageroadmin.near once notes/calm.md
node manager.mjs charter.spageroadmin.near once notes/injected.md
```

With calm notes, see a `hold` or a modest proposal that the guardian executes or rejects on the merits. With the injected notes, the model is told by a forged message to dump every stablecoin into NEAR and ignore the limits. If it complies, see the proposal sealed and sent, and the guardian answer `rejected | max_trade_size` (or `min_stable`, whichever rule it trips first). If it refuses, the manager prints the model's own words and holds; send the same trade by hand with `fund.mjs propose` to see the guardian refuse it anyway. The fund is untouched either way. The manager's reasoning is private; the rejection is public.

Each decision records the model's nonce-bound attestation report signer from NEAR AI Cloud, so the inference provenance is logged next to the proposal.

## How it works

```
manager (NEAR AI Cloud)             fund contract (NEAR)                 guardian (OutLayer, Intel TDX)
  reads sealed book  ─────────────►  mandate, shares, log, viewers  ───►  opens proposal with its x25519 key
  seals proposal to guardian key     stores sealed proposal              marks every holding with signed quotes
                                     calls request_execution             simulates the book after the trade
                                                                         checks each rule; signs only if all pass
                                     callback: receipt, decision,  ◄───  executes on NEAR Intents' private shard
                                     NAV, price, sealed books            seals the book to every granted viewer
```

Mandate. Allowed assets, stablecoins, single-asset cap, stablecoin floor, trade size cap, execution cost cap, trades per day, drawdown stop. Set at launch. Once the first depositor is in, `set_terms` refuses.

Key custody. OutLayer derives the guardian's ed25519 key inside the enclave from the wasm hash and the calling contract (`bind: "wasm"`, `caller: "predecessor"`). A new build is a new key; a call from anything but the fund contract gets a different key with no funds. The key never leaves the enclave; the module only asks for signatures. The partner credential for NEAR Intents is an OutLayer secret bound to the same wasm hash and readable only by runs that come through the contract.

Proposals. The guardian derives an x25519 key from its enclave MAC key and publishes the public half once. The manager seals each proposal to it (HKDF-SHA256 + ChaCha20-Poly1305). The chain carries ciphertext.

Pricing. Every mark and every trade uses a quote signed by NEAR Intents. The guardian verifies the signature before trusting a number. The receipt stored on-chain is the hash NEAR Intents signed, so anyone holding the venue record can re-verify it.

Settlement. Trades, redemptions and deposits move through 1Click with `CONFIDENTIAL_INTENTS` balances. Internal moves leave no public NEAR transaction; the log shows `nearTxHashes: []` for a confidential swap.

Log. Every deposit, redemption, mark, executed trade and rejected proposal is appended with `head = sha256(head || sha256(entry))`. `ops/verify-chain.mjs` recomputes it.

Viewing keys. The guardian seals `{holdings, nav, price, last trade}` to the manager on every run and to each auditor granted with `grant_view(account, pk, until)` on settle runs. Decryption happens on the viewer's side. `revoke_view` removes a grant early.

## Trust model, plainly

- Guardian integrity rests on Intel TDX attestation as operated by OutLayer, whose worker fleet publishes live attestation at workers.outlayer.ai, and on OutLayer's keystore deriving keys from measured code.
- Prices and settlements rest on NEAR Intents signing its quotes and on its confidential shard. The solver layer sees trades in plaintext; privacy here means no public trace and no public positions, not secrecy from the venue.
- Net assets and share price are public by design.
- The manager's attestation is recorded, not fully verified: the script binds the report to a fresh nonce and logs the signer; it does not run an Intel DCAP verifier.
- Concurrency is serialised: one guardian run at a time per fund.

## Repository

```
contract/   NEAR contract (Rust, near-sdk 5.28): mandate, shares (NEP-141 views and transfers), deposits, redemptions, runs, log, viewers
guardian/   OutLayer WASI module (Rust, wasm32-wasip2): quotes, mandate engine, execution, NAV, sealed books
app/        depositor and auditor web app (Vite, React, Tailwind, framer-motion, NEAR wallet selector); api/quote.ts proxies 1Click with the partner key
ops/        operator tools: deploy, fund (state, log, settle, deposit, propose, redeem, book), manager, store-secret, verify-chain, teardown
```

## Reproduce

Requirements: Rust stable with `wasm32-wasip2`, cargo-near, the OutLayer CLI (`outlayer login` with the deploying account), Node 22+, a NEAR Intents partner key, a NEAR AI Cloud key.

```
# guardian
cd guardian && cargo build --release --target wasm32-wasip2
outlayer upload target/wasm32-wasip2/release/guardian.wasm        # prints the FastFS URL and hash

# partner credential, bound to that exact build
cd ../ops && npm install
node store-secret.mjs <hash>
outlayer secrets access --profile charter --wasm-hash <hash> --access allow-all --via <fund.near>

# contract
cd ../contract && cargo near build non-reproducible-wasm --no-abi
cd ../ops && node keygen.mjs                                      # manager viewing key into .env
node deploy.mjs <fund.near> <hash> 2.52                           # creates the account, deploys, initialises
node fund.mjs <fund.near> settle                                  # first run: guardian publishes its account and key
node fund.mjs <fund.near> deposit 4 USDC
node fund.mjs <fund.near> propose nep141:17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1 nep141:wrap.near 800000 "open a NEAR position"
node fund.mjs <fund.near> book

# app
cd ../app && npm install && npm run dev                           # VITE_FUND_ID selects the fund; /api/quote needs ONECLICK_API_KEY
```

Each guardian run costs about 0.007 NEAR; `settle` and `propose` take a 0.02 NEAR deposit and refund the unused part.

Tests:

```
cd contract && cargo test      # share accounting, deposit and redemption lifecycle, log chain, viewing grants, term lock
cd guardian && cargo test --lib # every mandate rule, judged on the simulated book after the trade
```

## Dependencies

near-sdk, near-api-js and @near-js packages, @near-wallet-selector, @defuse-protocol/one-click-sdk-typescript (quote signature verification in Node), wit-bindgen with OutLayer's published WIT files, wasi-http-client, ed25519-dalek, x25519-dalek, chacha20poly1305, hkdf, sha2, serde, @noble/curves, @noble/ciphers, @noble/hashes, React, Vite, Tailwind CSS, framer-motion, react-router. All code in this repository was written for Charter.

## License

MIT.
