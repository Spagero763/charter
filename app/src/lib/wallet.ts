import { actionCreators, setupWalletSelector, type WalletSelector } from "@near-wallet-selector/core";
import { setupModal, type WalletSelectorModal } from "@near-wallet-selector/modal-ui";
import { setupMeteorWallet } from "@near-wallet-selector/meteor-wallet";
import { setupMyNearWallet } from "@near-wallet-selector/my-near-wallet";
import { setupHotWallet } from "@near-wallet-selector/hot-wallet";
import { FUND_ID } from "./config";

let selector: WalletSelector | null = null;
let modal: WalletSelectorModal | null = null;

export async function wallet() {
  if (!selector) {
    selector = await setupWalletSelector({
      network: "mainnet",
      modules: [setupMeteorWallet(), setupMyNearWallet(), setupHotWallet()],
    });
    modal = setupModal(selector, { contractId: FUND_ID });
  }
  return { selector, modal: modal! };
}

export async function accountId(): Promise<string | null> {
  const { selector } = await wallet();
  const { accounts } = selector.store.getState();
  return accounts.find((a) => a.active)?.accountId ?? accounts[0]?.accountId ?? null;
}

export async function signOut() {
  const { selector } = await wallet();
  const w = await selector.wallet();
  await w.signOut();
}

export type Call = { receiverId: string; methodName: string; args: Record<string, unknown>; gas?: bigint; deposit?: bigint };

export async function call(c: Call) {
  const { selector } = await wallet();
  const w = await selector.wallet();
  return w.signAndSendTransaction({
    receiverId: c.receiverId,
    actions: [actionCreators.functionCall(c.methodName, c.args, c.gas ?? 30_000_000_000_000n, c.deposit ?? 0n)],
  });
}

export async function callMany(calls: Call[]) {
  const { selector } = await wallet();
  const w = await selector.wallet();
  return w.signAndSendTransactions({
    transactions: calls.map((c) => ({
      receiverId: c.receiverId,
      actions: [actionCreators.functionCall(c.methodName, c.args, c.gas ?? 30_000_000_000_000n, c.deposit ?? 0n)],
    })),
  });
}
