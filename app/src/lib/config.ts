export const FUND_ID = import.meta.env.VITE_FUND_ID ?? "charter.spageroadmin.near";
export const RPCS = ["https://rpc.mainnet.fastnear.com", "https://rpc.mainnet.near.org", "https://near.lava.build"];
export const ONECLICK = "https://1click.chaindefuser.com/v0";
export const USDC = "nep141:17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1";
export const USDC_CONTRACT = USDC.slice(7);

export const ASSETS: Record<string, { name: string; decimals: number; stable?: boolean }> = {
  "nep141:wrap.near": { name: "NEAR", decimals: 24 },
  "nep141:btc.omft.near": { name: "BTC", decimals: 8 },
  "nep141:eth.omft.near": { name: "ETH", decimals: 18 },
  [USDC]: { name: "USDC", decimals: 6, stable: true },
  "nep141:usdt.tether-token.near": { name: "USDT", decimals: 6, stable: true },
};

export const assetName = (id: string) => ASSETS[id]?.name ?? id.replace("nep141:", "").slice(0, 10);
