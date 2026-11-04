mod signing {
    wit_bindgen::generate!({ world: "signing-keys-host", path: "wit" });
}
mod sealing {
    wit_bindgen::generate!({ world: "encryption-keys-host", path: "wit-enc" });
}

use base64::{engine::general_purpose::STANDARD as B64, Engine};
use sealing::outlayer::encryption_keys::api as enc;
use signing::outlayer::signing_keys::api as keys;

pub const KEY: &str = "fund";
const SEAL: &str = "seal";

pub struct Signed {
    pub public_key: String,
    pub signature: String,
}

pub fn public_key() -> Result<Vec<u8>, String> {
    keys::public_key(KEY, None)
}

// Signs a NEP-413 message and returns the signature the way NEAR Intents wants it.
pub fn sign_nep413(message: &str, recipient: &str, nonce: &[u8]) -> Result<Signed, String> {
    let s = keys::sign_nep413(KEY, None, message, recipient, nonce, None)?;
    let raw = B64.decode(&s.signature).map_err(|e| format!("signature b64: {e}"))?;
    Ok(Signed { public_key: s.public_key, signature: format!("ed25519:{}", bs58::encode(raw).into_string()) })
}

pub fn seal(plaintext: &[u8], aad: &[u8]) -> Result<String, String> {
    enc::encrypt(SEAL, None, plaintext, aad).map(|c| B64.encode(c))
}

pub fn mac(data: &[u8]) -> Result<Vec<u8>, String> {
    enc::mac(SEAL, None, data)
}
