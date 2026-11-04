import type { VercelRequest, VercelResponse } from "@vercel/node";

// Forwards quote requests to NEAR Intents with the partner key, which never reaches the browser.
export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== "POST") return res.status(405).end();
  const body = req.body ?? {};
  if (body.dry !== true && body.dry !== false) return res.status(400).json({ message: "dry flag required" });
  const key = process.env.ONECLICK_API_KEY;
  const upstream = await fetch("https://1click.chaindefuser.com/v0/quote", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(key ? { "X-API-Key": key } : {}) },
    body: JSON.stringify(body),
  });
  const json = await upstream.json().catch(() => ({}));
  res.status(upstream.status).json(json);
}
