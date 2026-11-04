// Sealed boxes shared with the guardian: x25519 + HKDF-SHA256 + ChaCha20-Poly1305.
// Wire format: ephemeral public key (32) | nonce (12) | ciphertext | tag (16), base64.
import { createCipheriv, createDecipheriv, createPrivateKey, createPublicKey, diffieHellman, generateKeyPairSync, hkdfSync, randomBytes } from "node:crypto";

const PKCS8 = Buffer.from("302e020100300506032b656e04220420", "hex");
const SPKI = Buffer.from("302a300506032b656e032100", "hex");
const INFO = Buffer.from("charter-box-v1");

const priv = (raw) => createPrivateKey({ key: Buffer.concat([PKCS8, raw]), format: "der", type: "pkcs8" });
const pub = (raw) => createPublicKey({ key: Buffer.concat([SPKI, raw]), format: "der", type: "spki" });
const rawPub = (key) => key.export({ format: "der", type: "spki" }).subarray(SPKI.length);
const rawPriv = (key) => key.export({ format: "der", type: "pkcs8" }).subarray(PKCS8.length);

function derive(shared, eph, pk) {
  return Buffer.from(hkdfSync("sha256", shared, Buffer.alloc(0), Buffer.concat([INFO, eph, pk]), 32));
}

export function keygen() {
  const { publicKey, privateKey } = generateKeyPairSync("x25519");
  return { sk: rawPriv(privateKey).toString("hex"), pk: rawPub(publicKey).toString("hex") };
}

export function publicKeyOf(skHex) {
  return rawPub(createPublicKey(priv(Buffer.from(skHex, "hex")))).toString("hex");
}

export function seal(pkHex, plaintext) {
  const pk = Buffer.from(pkHex, "hex");
  const { publicKey, privateKey } = generateKeyPairSync("x25519");
  const eph = rawPub(publicKey);
  const shared = diffieHellman({ privateKey, publicKey: pub(pk) });
  const key = derive(shared, eph, pk);
  const nonce = randomBytes(12);
  const cipher = createCipheriv("chacha20-poly1305", key, nonce, { authTagLength: 16 });
  const ct = Buffer.concat([cipher.update(Buffer.from(plaintext)), cipher.final(), cipher.getAuthTag()]);
  return Buffer.concat([eph, nonce, ct]).toString("base64");
}

export function open(skHex, sealed) {
  const buf = Buffer.from(sealed, "base64");
  const eph = buf.subarray(0, 32);
  const nonce = buf.subarray(32, 44);
  const ct = buf.subarray(44, buf.length - 16);
  const tag = buf.subarray(buf.length - 16);
  const sk = priv(Buffer.from(skHex, "hex"));
  const pk = rawPub(createPublicKey(sk));
  const shared = diffieHellman({ privateKey: sk, publicKey: pub(eph) });
  const key = derive(shared, eph, pk);
  const decipher = createDecipheriv("chacha20-poly1305", key, nonce, { authTagLength: 16 });
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ct), decipher.final()]);
}

if (process.argv[1] && process.argv[1].endsWith("box.mjs")) {
  const k = keygen();
  const msg = "round trip";
  const out = open(k.sk, seal(k.pk, msg)).toString();
  console.log(out === msg ? "box round trip ok" : "box round trip FAILED");
}
