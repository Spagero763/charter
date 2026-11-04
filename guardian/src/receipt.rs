use ed25519_dalek::{Signature, Verifier, VerifyingKey};
use serde_json::{Map, Value};
use sha2::{Digest, Sha256};

// NEAR Intents signs base58(sha256(stable json)) of these fields; see the 1Click SDK.
const MANAGER_KEY: &str = "reYaWhvwu8Jzo3WUM3zhn6VrhuMEF4eADL17qtRVifc";

pub struct Receipt {
    pub hash: String,
    pub signature: String,
}

pub fn verify(quote: &Value) -> Result<Receipt, String> {
    let req = &quote["quoteRequest"];
    let q = &quote["quote"];
    let dry = req["dry"].as_bool().unwrap_or(false);

    let mut m = Map::new();
    for k in ["dry", "swapType", "slippageTolerance", "originAsset", "depositType", "destinationAsset", "amount", "refundTo", "refundType", "recipient", "recipientType", "deadline"] {
        m.insert(k.into(), req[k].clone());
    }
    for k in ["quoteWaitingTimeMs", "referral", "virtualChainRecipient", "virtualChainRefundRecipient", "customRecipientMsg"] {
        if truthy(&req[k]) {
            m.insert(k.into(), req[k].clone());
        }
    }
    for k in ["amountIn", "amountInFormatted", "amountInUsd", "minAmountIn", "amountOut", "amountOutFormatted", "amountOutUsd", "minAmountOut"] {
        m.insert(k.into(), q[k].clone());
    }
    if !dry {
        for k in ["depositAddress", "depositMemo", "deadline", "timeWhenInactive", "timeEstimate", "refundFee", "withdrawFee"] {
            if truthy(&q[k]) {
                m.insert(k.into(), q[k].clone());
            }
        }
    }
    m.insert("timestamp".into(), quote["timestamp"].clone());

    let data = serde_json::to_string(&Value::Object(m)).map_err(|e| e.to_string())?;
    let digest = Sha256::digest(data.as_bytes());
    let message = bs58::encode(digest).into_string();

    let sig_b58 = quote["signature"].as_str().ok_or("quote has no signature")?.trim_start_matches("ed25519:");
    let sig = Signature::from_slice(&bs58::decode(sig_b58).into_vec().map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    let pk_bytes: [u8; 32] = bs58::decode(MANAGER_KEY).into_vec().map_err(|e| e.to_string())?.try_into().map_err(|_| "manager key")?;
    VerifyingKey::from_bytes(&pk_bytes).map_err(|e| e.to_string())?.verify(message.as_bytes(), &sig).map_err(|_| "quote signature does not verify")?;

    Ok(Receipt { hash: hex::encode(digest), signature: format!("ed25519:{sig_b58}") })
}

fn truthy(v: &Value) -> bool {
    match v {
        Value::Null => false,
        Value::Bool(b) => *b,
        Value::Number(n) => n.as_f64().map(|f| f != 0.0).unwrap_or(true),
        Value::String(s) => !s.is_empty(),
        _ => true,
    }
}
