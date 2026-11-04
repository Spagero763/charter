import { ONECLICK, USDC } from "./config";

export type Quote = {
  quote: { amountIn: string; amountInFormatted: string; amountOut: string; amountOutFormatted: string; depositAddress?: string; deadline?: string };
  quoteRequest: Record<string, unknown>;
  signature: string;
  timestamp: string;
};

export type SwapStatus = "PENDING_DEPOSIT" | "INCOMPLETE_DEPOSIT" | "PROCESSING" | "SUCCESS" | "REFUNDED" | "FAILED";

// Asks for a deposit address that lands the swap output in the fund's private balance.
export async function depositQuote(params: { originAsset: string; amount: string; refundTo: string; fundAccount: string; dry: boolean }): Promise<Quote> {
  const res = await fetch("/api/quote", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      dry: params.dry,
      swapType: "EXACT_INPUT",
      slippageTolerance: 100,
      originAsset: params.originAsset,
      depositType: "ORIGIN_CHAIN",
      destinationAsset: USDC,
      amount: params.amount,
      refundTo: params.refundTo,
      refundType: "ORIGIN_CHAIN",
      recipient: params.fundAccount,
      recipientType: "CONFIDENTIAL_INTENTS",
      deadline: new Date(Date.now() + 20 * 60_000).toISOString(),
    }),
  });
  const json = await res.json().catch(() => ({}));
  if (res.status >= 500) throw new Error("NEAR Intents is not answering right now. Nothing was sent; try again in a few minutes.");
  if (!res.ok) throw new Error(json.message ?? `quote failed (${res.status})`);
  return json;
}

export async function swapStatus(depositAddress: string): Promise<SwapStatus> {
  const res = await fetch(`/api/status?depositAddress=${depositAddress}`, { cache: "no-store" });
  if (!res.ok) return "PENDING_DEPOSIT";
  const json = await res.json();
  return json.status ?? "PENDING_DEPOSIT";
}

export async function notifyDeposit(txHash: string, depositAddress: string) {
  await fetch(`${ONECLICK}/deposit/submit`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ txHash, depositAddress }),
  }).catch(() => {});
}

export type Token = { assetId: string; symbol: string; blockchain: string; decimals: number; price: number };

export async function tokens(): Promise<Token[]> {
  const res = await fetch(`${ONECLICK}/tokens`);
  return res.json();
}
