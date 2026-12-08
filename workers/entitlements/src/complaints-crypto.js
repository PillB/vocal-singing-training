/**
 * Field encryption for the Libro de Reclamaciones.
 *
 * A Hoja de Reclamación holds a consumer's name, identity-document number,
 * home address, phone and email, and the provider must keep it for two years
 * (DS 011-2011-PCM art. 12). D1 already encrypts its storage at rest; this adds
 * a second lock that the database alone does not open, so a D1 export, a
 * backup copied somewhere, a read-only API token or a query typed into the
 * dashboard shows only ciphertext. The key is a Worker secret, which only the
 * deployed worker reads.
 *
 * What it does NOT protect against, stated so nobody claims more: anybody who
 * can deploy code to the worker can read the secret, and so the Hojas. That is
 * the Cloudflare account itself, and its protection is the account's own
 * (2FA, few members).
 *
 * AES-256-GCM, a fresh 96-bit IV per value, and the row's id as additional
 * data, so a ciphertext copied onto another row does not open there. The
 * envelope names the key it was sealed under (`kid`), so the key can be
 * rotated: put the new key in COMPLAINTS_KEY and the old one in
 * COMPLAINTS_KEY_PREVIOUS, and old rows still open.
 *
 * Losing the key loses every Hoja sealed under it, and keeping them is a legal
 * duty. That is the price of the second lock, and the reason the admin window
 * can export the book in clear text for a backup kept outside Cloudflare
 * (docs/70-LIBRO-DE-RECLAMACIONES.md).
 */

"use strict";

import { base64UrlToBytes, bytesToBase64Url } from "./license.js";

const ENVELOPE = "v1";
const encoder = new TextEncoder();
const decoder = new TextDecoder();

/**
 * Thirty-two key bytes from a secret written in base64 or base64url, or null
 * when it is missing or is not exactly 32 bytes (a 16-byte key is refused, not
 * accepted as AES-128: the secret is meant to be 256 bits).
 * @param {unknown} value Secret text.
 * @returns {Uint8Array|null} Key bytes.
 */
export function decodeKeySecret(value) {
  const text = typeof value === "string" ? value.trim() : "";
  if (!text || !/^[A-Za-z0-9+/_-]+={0,2}$/.test(text)) {
    return null;
  }
  try {
    const bytes = base64UrlToBytes(text.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""));
    return bytes.length === 32 ? bytes : null;
  } catch {
    return null;
  }
}

/** Eight hex characters naming a key without revealing it. */
async function keyId(raw) {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", raw));
  return [...digest.slice(0, 4)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * The keys this deployment holds: the one new values are sealed under, and
 * every key an old value may name.
 * @param {Object} env Worker env bindings.
 * @returns {Promise<{current: {kid: string, key: CryptoKey}|null, byId: Map<string, CryptoKey>}>} Keys.
 */
export async function complaintKeys(env) {
  const byId = new Map();
  let current = null;
  const secrets = [
    ["current", env && env.COMPLAINTS_KEY],
    ["previous", env && env.COMPLAINTS_KEY_PREVIOUS]
  ];
  for (const [role, secret] of secrets) {
    const raw = decodeKeySecret(secret);
    if (!raw) {
      continue;
    }
    const kid = await keyId(raw);
    const key = await crypto.subtle.importKey("raw", raw, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
    byId.set(kid, key);
    if (role === "current") {
      current = { kid, key };
    }
  }
  return { current, byId };
}

/**
 * Seal a string under the current key, bound to `aad`.
 * @param {{current: {kid: string, key: CryptoKey}|null}} keys From complaintKeys.
 * @param {string} plaintext Text to seal.
 * @param {string} aad The row it belongs to.
 * @returns {Promise<string>} `v1.<kid>.<iv>.<ciphertext>`.
 */
export async function sealText(keys, plaintext, aad) {
  if (!keys || !keys.current) {
    throw new Error("complaints key not configured");
  }
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const sealed = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: encoder.encode(aad) },
    keys.current.key,
    encoder.encode(plaintext)
  );
  return [ENVELOPE, keys.current.kid, bytesToBase64Url(iv), bytesToBase64Url(new Uint8Array(sealed))].join(".");
}

/**
 * Open a sealed string, or say why not. Never throws: a row that cannot be
 * opened must still be listed, so a key problem is seen and not hidden.
 * @param {{byId: Map<string, CryptoKey>}} keys From complaintKeys.
 * @param {unknown} envelope Stored value.
 * @param {string} aad The row it must belong to.
 * @returns {Promise<{ok: true, text: string}|{ok: false, reason: string}>} Result.
 */
export async function openText(keys, envelope, aad) {
  const parts = typeof envelope === "string" ? envelope.split(".") : [];
  if (parts.length !== 4 || parts[0] !== ENVELOPE) {
    return { ok: false, reason: "malformed" };
  }
  const key = keys && keys.byId ? keys.byId.get(parts[1]) : null;
  if (!key) {
    return { ok: false, reason: "unknown_key" };
  }
  try {
    const plain = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: base64UrlToBytes(parts[2]), additionalData: encoder.encode(aad) },
      key,
      base64UrlToBytes(parts[3])
    );
    return { ok: true, text: decoder.decode(plain) };
  } catch {
    return { ok: false, reason: "does_not_open" };
  }
}
