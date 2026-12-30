// libsodium's "sealed box" (crypto_box_seal), which GitHub asks for when a secret is saved through its API.
// Built from tweetnacl (box) and blakejs (the nonce): nonce = blake2b(ephemeral public key ‖ recipient public key, 24 bytes).
import { blake2b } from '../vendor/nacl/blake2b.mjs';

let naclP = null;
function nacl() {
  if (!naclP) naclP = new Promise((ok, no) => {
    if (window.nacl) return ok(window.nacl);
    const s = document.createElement('script'); s.src = new URL('../vendor/nacl/nacl-fast.min.js', import.meta.url).href;
    s.onload = () => ok(window.nacl); s.onerror = () => { naclP = null; no(new Error('encryption library')); };
    document.head.appendChild(s);
  });
  return naclP;
}
const b64 = (u8) => btoa(String.fromCharCode(...u8));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/** Seal a text for the holder of a public key (base64), as GitHub's secrets API wants it: base64 of epk ‖ box. */
export async function seal(text, publicKeyB64) {
  const n = await nacl();
  const pk = unb64(publicKeyB64), eph = n.box.keyPair();
  const nonce = blake2b(new Uint8Array([...eph.publicKey, ...pk]), null, 24);
  const box = n.box(new TextEncoder().encode(text), nonce, pk, eph.secretKey);
  const out = new Uint8Array(eph.publicKey.length + box.length); out.set(eph.publicKey); out.set(box, eph.publicKey.length);
  return b64(out);
}
