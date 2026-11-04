import { x25519 } from "@noble/curves/ed25519.js";
import { chacha20poly1305 } from "@noble/ciphers/chacha.js";
import { hkdf } from "@noble/hashes/hkdf.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, hexToBytes, randomBytes } from "@noble/hashes/utils.js";

const INFO = new TextEncoder().encode("charter-box-v1");

function concat(...parts: Uint8Array[]) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

const derive = (shared: Uint8Array, eph: Uint8Array, pk: Uint8Array) => hkdf(sha256, shared, undefined, concat(INFO, eph, pk), 32);

const b64 = {
  decode: (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0)),
  encode: (b: Uint8Array) => btoa(String.fromCharCode(...b)),
};

export function keygen() {
  const sk = randomBytes(32);
  return { sk: bytesToHex(sk), pk: bytesToHex(x25519.getPublicKey(sk)) };
}

export const publicKeyOf = (skHex: string) => bytesToHex(x25519.getPublicKey(hexToBytes(skHex)));

export function open(skHex: string, sealed: string): Uint8Array {
  const buf = b64.decode(sealed);
  const eph = buf.slice(0, 32);
  const nonce = buf.slice(32, 44);
  const sk = hexToBytes(skHex);
  const pk = x25519.getPublicKey(sk);
  const shared = x25519.getSharedSecret(sk, eph);
  return chacha20poly1305(derive(shared, eph, pk), nonce).decrypt(buf.slice(44));
}

export function seal(pkHex: string, plaintext: Uint8Array): string {
  const pk = hexToBytes(pkHex);
  const ephSk = randomBytes(32);
  const eph = x25519.getPublicKey(ephSk);
  const shared = x25519.getSharedSecret(ephSk, pk);
  const nonce = randomBytes(12);
  const ct = chacha20poly1305(derive(shared, eph, pk), nonce).encrypt(plaintext);
  return b64.encode(concat(eph, nonce, ct));
}

export type BookData = {
  h: [string, number][];
  n: number;
  p: number;
  t: number;
  x?: { a: string; s: string; b: string; i: string; o: string };
};

export const openBook = (skHex: string, sealed: string): BookData => JSON.parse(new TextDecoder().decode(open(skHex, sealed)));
