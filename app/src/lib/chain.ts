import { FUND_ID, RPCS } from "./config";

export type Mandate = {
  allowed: string[];
  stable: string[];
  max_position_bps: number;
  min_stable_bps: number;
  max_trade_bps: number;
  max_slippage_bps: number;
  max_trades_per_day: number;
  drawdown_stop_bps: number;
};

export type Fund = {
  name: string;
  symbol: string;
  manager: string;
  mandate: Mandate;
  guardian: { url: string; hash: string };
  guardian_account: string | null;
  guardian_pk: string | null;
  viewers: { account: string; pk: string; role: string; until: number }[];
  total_shares: string;
  nav_e6: number;
  price_e6: number;
  hwm_price_e6: number;
  marked_at: number;
  head: string;
  entries: number;
  rejections: number;
  trades_today: number;
  run: { id: number; op: string; payer: string; ts: number } | null;
  pending_deposits: number;
  pending_redemptions: number;
};

export type Entry = {
  seq: number;
  ts: number;
  kind: string;
  run: number;
  account: string | null;
  rule: string | null;
  detail: string | null;
  receipt: string | null;
  signature: string | null;
  sealed: string | null;
  track: string | null;
  usdc_e6: number | null;
  shares: string | null;
  price_e6: number;
  nav_e6: number;
};

export type Book = { sealed: string; ts: number; run: number };

let id = 0;
const rpcs = [...RPCS];

// Asks each RPC in turn, giving a slow one a few seconds before moving on; the one that answers goes to the front.
export async function view<T>(contractId: string, method: string, args: Record<string, unknown> = {}): Promise<T> {
  const body = JSON.stringify({
    jsonrpc: "2.0",
    id: ++id,
    method: "query",
    params: { request_type: "call_function", finality: "final", account_id: contractId, method_name: method, args_base64: btoa(JSON.stringify(args)) },
  });
  let lastError: Error = new Error("no rpc answered");
  for (const rpc of [...rpcs]) {
    try {
      const res = await fetch(rpc, { method: "POST", headers: { "Content-Type": "application/json" }, body, signal: AbortSignal.timeout(7000) });
      const json = await res.json();
      if (json.error) throw new Error(json.error.data ?? json.error.message ?? "rpc error");
      if (rpcs[0] !== rpc) rpcs.splice(0, 0, ...rpcs.splice(rpcs.indexOf(rpc), 1));
      return JSON.parse(new TextDecoder().decode(new Uint8Array(json.result.result)));
    } catch (e) {
      lastError = e as Error;
      if (!(e instanceof TypeError) && (e as Error).name !== "TimeoutError" && (e as Error).name !== "AbortError" && !/rpc error|unavailable|rate/i.test((e as Error).message)) throw e;
    }
  }
  throw lastError;
}

export const getFund = () => view<Fund>(FUND_ID, "get_fund");
export const getLog = (limit = 60, from?: number) => view<Entry[]>(FUND_ID, "get_log", { limit, from });
export const getBook = (pk: string) => view<Book | null>(FUND_ID, "get_book", { pk });
export const getShares = (account: string) => view<string>(FUND_ID, "ft_balance_of", { account_id: account });
export const getTokenBalance = (token: string, account: string) => view<string>(token, "ft_balance_of", { account_id: account });
export const isRegistered = (token: string, account: string) => view<unknown>(token, "storage_balance_of", { account_id: account }).then(Boolean);
