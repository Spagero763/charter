use crate::host;
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use chacha20poly1305::aead::{Aead, KeyInit};
use chacha20poly1305::{ChaCha20Poly1305, Nonce};
use hkdf::Hkdf;
use sha2::Sha256;
use x25519_dalek::{PublicKey, StaticSecret};

const INFO: &[u8] = b"charter-box-v1";

// The enclave's x25519 secret is derived from its sealed MAC key, so it exists only inside this build's runs.
fn secret() -> Result<StaticSecret, String> {
    let mac = host::mac(b"charter-x25519-v1")?;
    let bytes: [u8; 32] = mac.get(..32).ok_or("mac too short")?.try_into().map_err(|_| "mac")?;
    Ok(StaticSecret::from(bytes))
}

pub fn public_hex() -> Result<String, String> {
    Ok(hex::encode(PublicKey::from(&secret()?).to_bytes()))
}

fn key(shared: &[u8; 32], eph: &[u8; 32], pk: &[u8; 32]) -> [u8; 32] {
    let mut info = Vec::with_capacity(INFO.len() + 64);
    info.extend_from_slice(INFO);
    info.extend_from_slice(eph);
    info.extend_from_slice(pk);
    let mut okm = [0u8; 32];
    Hkdf::<Sha256>::new(None, shared).expand(&info, &mut okm).expect("hkdf");
    okm
}

pub fn open(sealed: &str) -> Result<Vec<u8>, String> {
    let buf = B64.decode(sealed).map_err(|e| format!("box b64: {e}"))?;
    if buf.len() < 32 + 12 + 16 {
        return Err("box too short".into());
    }
    let eph: [u8; 32] = buf[..32].try_into().unwrap();
    let nonce = Nonce::from_slice(&buf[32..44]);
    let me = secret()?;
    let pk = PublicKey::from(&me).to_bytes();
    let shared = me.diffie_hellman(&PublicKey::from(eph)).to_bytes();
    ChaCha20Poly1305::new((&key(&shared, &eph, &pk)).into())
        .decrypt(nonce, &buf[44..])
        .map_err(|_| "box does not open".into())
}

pub fn seal_to(pk_hex: &str, plaintext: &[u8]) -> Result<String, String> {
    let pk: [u8; 32] = hex::decode(pk_hex).map_err(|e| e.to_string())?.try_into().map_err(|_| "viewer key")?;
    let mut raw = [0u8; 44];
    getrandom::fill(&mut raw).map_err(|e| e.to_string())?;
    let eph_sk = StaticSecret::from(<[u8; 32]>::try_from(&raw[..32]).unwrap());
    let eph = PublicKey::from(&eph_sk).to_bytes();
    let shared = eph_sk.diffie_hellman(&PublicKey::from(pk)).to_bytes();
    let nonce = Nonce::from_slice(&raw[32..44]);
    let ct = ChaCha20Poly1305::new((&key(&shared, &eph, &pk)).into())
        .encrypt(nonce, plaintext)
        .map_err(|_| "seal")?;
    let mut out = Vec::with_capacity(44 + ct.len());
    out.extend_from_slice(&eph);
    out.extend_from_slice(&raw[32..44]);
    out.extend_from_slice(&ct);
    Ok(B64.encode(out))
}
