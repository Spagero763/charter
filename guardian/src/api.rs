use crate::clock;
use crate::host;
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use serde_json::{json, Value};
use std::collections::BTreeMap;
use wasi_http_client::Client;

const ONECLICK: &str = "https://1click.chaindefuser.com/v0";
const RPC: &str = "https://rpc.mainnet.fastnear.com";
const INTENTS: &str = "intents.near";
const NONCE_MAGIC: [u8; 4] = [86, 40, 246, 198];

pub struct Api {
    key: Option<String>,
    session: Option<String>,
    pub account: String,
}

pub struct QuoteSpec<'a> {
    pub dry: bool,
    pub origin: &'a str,
    pub destination: &'a str,
    pub amount: &'a str,
    pub slippage_bps: u16,
    pub deposit_type: &'a str,
    pub recipient: &'a str,
    pub recipient_type: &'a str,
    pub refund_to: &'a str,
    pub refund_type: &'a str,
}

impl Api {
    pub fn new(account: String) -> Self {
        Self { key: std::env::var("ONECLICK_API_KEY").ok().filter(|k| !k.is_empty()), session: None, account }
    }

    pub fn has_key(&self) -> bool {
        self.key.is_some()
    }

    fn call(&self, method: &str, path: &str, body: Option<&Value>, user: bool) -> Result<Value, String> {
        let client = Client::new();
        let url = format!("{ONECLICK}{path}");
        let mut req = if method == "POST" { client.post(&url) } else { client.get(&url) };
        if user {
            let s = self.session.as_ref().ok_or("no session")?;
            req = req.header("Authorization", format!("Bearer {s}"));
        } else if let Some(k) = &self.key {
            req = req.header("X-API-Key", k.clone());
        }
        if let Some(b) = body {
            req = req.json(b);
        }
        let res = req.send().map_err(|e| format!("{path}: {e}"))?;
        let status = res.status();
        let bytes = res.body().map_err(|e| format!("{path} body: {e}"))?;
        let v: Value = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
        if !(200..300).contains(&status) {
            let msg = v["message"].as_str().unwrap_or("").chars().take(90).collect::<String>();
            return Err(format!("{path} {status} {msg}"));
        }
        Ok(v)
    }

    pub fn quote(&self, s: &QuoteSpec, deadline_ms: u64) -> Result<Value, String> {
        let body = json!({
            "dry": s.dry,
            "swapType": "EXACT_INPUT",
            "slippageTolerance": s.slippage_bps,
            "originAsset": s.origin,
            "depositType": s.deposit_type,
            "destinationAsset": s.destination,
            "amount": s.amount,
            "refundTo": s.refund_to,
            "refundType": s.refund_type,
            "recipient": s.recipient,
            "recipientType": s.recipient_type,
            "deadline": clock::iso(deadline_ms),
        });
        self.call("POST", "/quote", Some(&body), false)
    }

    pub fn status(&self, deposit_address: &str) -> Result<Value, String> {
        self.call("GET", &format!("/status?depositAddress={deposit_address}"), None, false)
    }

    // Executes a quote funded from the confidential balance: generate, sign, submit.
    pub fn execute(&self, deposit_address: &str) -> Result<String, String> {
        let gen = self.call("POST", "/generate-intent", Some(&json!({
            "type": "swap_transfer", "standard": "nep413", "signerId": self.account, "depositAddress": deposit_address,
        })), false)?;
        let payload = &gen["intent"]["payload"];
        let message = payload["message"].as_str().ok_or("intent message")?;
        let recipient = payload["recipient"].as_str().ok_or("intent recipient")?;
        let nonce_b64 = payload["nonce"].as_str().ok_or("intent nonce")?;
        let nonce = B64.decode(nonce_b64).map_err(|e| e.to_string())?;
        let signed = host::sign_nep413(message, recipient, &nonce)?;
        let sub = self.call("POST", "/submit-intent", Some(&json!({
            "type": "swap_transfer",
            "signedData": {
                "standard": "nep413",
                "payload": { "message": message, "recipient": recipient, "nonce": nonce_b64 },
                "public_key": signed.public_key,
                "signature": signed.signature,
            },
        })), false)?;
        Ok(sub["intentHash"].as_str().unwrap_or("").to_string())
    }

    pub fn login(&mut self) -> Result<(), String> {
        let now = clock::now_ms();
        let deadline = now + 5 * 60_000;
        let nonce = self.versioned_nonce(deadline, now)?;
        let message = json!({ "deadline": clock::iso(deadline), "intents": [], "signer_id": self.account }).to_string();
        let signed = host::sign_nep413(&message, INTENTS, &nonce)?;
        let auth = self.call("POST", "/auth/authenticate", Some(&json!({
            "signedData": {
                "standard": "nep413",
                "payload": { "message": message, "recipient": INTENTS, "nonce": B64.encode(nonce) },
                "public_key": signed.public_key,
                "signature": signed.signature,
            },
        })), false)?;
        self.session = Some(auth["accessToken"].as_str().ok_or("no access token")?.to_string());
        Ok(())
    }

    pub fn balances(&self) -> Result<BTreeMap<String, u128>, String> {
        let v = self.call("GET", "/account/balances", None, true)?;
        let mut out = BTreeMap::new();
        for b in v["balances"].as_array().cloned().unwrap_or_default() {
            if let (Some(t), Some(a)) = (b["tokenId"].as_str(), b["available"].as_str()) {
                if let Ok(n) = a.parse::<u128>() {
                    if n > 0 {
                        out.insert(t.to_string(), n);
                    }
                }
            }
        }
        Ok(out)
    }

    fn versioned_nonce(&self, deadline_ms: u64, now_ms: u64) -> Result<[u8; 32], String> {
        let salt_hex: String = {
            let res = Client::new()
                .post(RPC)
                .json(&json!({ "jsonrpc": "2.0", "id": 1, "method": "query", "params": { "request_type": "call_function", "finality": "final", "account_id": INTENTS, "method_name": "current_salt", "args_base64": "e30=" } }))
                .send()
                .map_err(|e| format!("rpc: {e}"))?;
            let v: Value = serde_json::from_slice(&res.body().map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
            let bytes: Vec<u8> = v["result"]["result"].as_array().ok_or("salt")?.iter().filter_map(|b| b.as_u64().map(|n| n as u8)).collect();
            serde_json::from_slice(&bytes).map_err(|e| e.to_string())?
        };
        let salt = hex::decode(&salt_hex).map_err(|e| e.to_string())?;
        if salt.len() != 4 {
            return Err("salt length".into());
        }
        let mut n = [0u8; 32];
        n[..4].copy_from_slice(&NONCE_MAGIC);
        n[4] = 0;
        n[5..9].copy_from_slice(&salt);
        n[9..17].copy_from_slice(&(deadline_ms as u64 * 1_000_000).to_le_bytes());
        n[17..25].copy_from_slice(&(now_ms as u64 * 1_000_000).to_le_bytes());
        let seed = sha2::Sha256::digest(format!("{}{}", self.account, now_ms).as_bytes());
        n[25..32].copy_from_slice(&seed[..7]);
        Ok(n)
    }
}

use sha2::Digest;
