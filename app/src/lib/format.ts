export const usd = (e6: number | null | undefined, digits = 2) =>
  e6 == null ? "" : `$${(e6 / 1e6).toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;

export const price = (e6: number) => (e6 / 1e6).toFixed(4);

export const shares = (units: string | number | null | undefined) => (units == null ? "" : (Number(units) / 1e6).toLocaleString("en-US", { maximumFractionDigits: 6 }));

export const pct = (bps: number) => `${(bps / 100).toLocaleString("en-US", { maximumFractionDigits: 2 })}%`;

export const shortHash = (h: string, n = 6) => `${h.slice(0, n)}…${h.slice(-n)}`;

export const when = (ms: number) => {
  const d = new Date(ms);
  const diff = Date.now() - ms;
  if (diff < 60_000) return "just now";
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} min ago`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} h ago`;
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
};

export const stamp = (ms: number) => new Date(ms).toISOString().replace("T", " ").slice(0, 19) + " UTC";
