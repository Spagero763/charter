import type { VercelRequest, VercelResponse } from "@vercel/node";

// Confidential swaps report their status only to the partner that quoted them, so the browser asks through here.
export default async function handler(req: VercelRequest, res: VercelResponse) {
  const address = typeof req.query.depositAddress === "string" ? req.query.depositAddress : "";
  if (!/^[0-9a-zA-Z.\-_]{20,120}$/.test(address)) return res.status(400).json({ message: "deposit address required" });
  const key = process.env.ONECLICK_API_KEY;
  const upstream = await fetch(`https://1click.chaindefuser.com/v0/status?depositAddress=${encodeURIComponent(address)}`, {
    headers: key ? { "X-API-Key": key } : {},
  });
  const json = await upstream.json().catch(() => ({}));
  res.setHeader("Cache-Control", "no-store");
  res.status(upstream.status).json({ status: json.status ?? null });
}
