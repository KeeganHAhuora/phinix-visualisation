// Share-token handling and AES-GCM decryption of data/*.enc.
// Must match tools/export_tests.py: PBKDF2-SHA256(token, "phinix-viz-v1", 150000) -> AES-256-GCM,
// file = 12-byte IV || ciphertext+tag.
const KEY = 'phinix.shareToken';
const enc = new TextEncoder();

export const tokenStore = {
  get() { try { return localStorage.getItem(KEY) || ''; } catch { return ''; } },
  set(v) { try { localStorage.setItem(KEY, v); } catch { /* private mode */ } },
  clear() { try { localStorage.removeItem(KEY); } catch { /* ignore */ } },
};

/** Take #k=TOKEN from the address (kept out of server logs), save it, tidy the URL. */
export function tokenFromUrl() {
  const h = new URLSearchParams(location.hash.slice(1));
  const k = h.get('k');
  if (k) {
    tokenStore.set(k);
    h.delete('k');
    const rest = h.toString();
    history.replaceState(null, '', location.pathname + location.search + (rest ? `#${rest}` : ''));
  }
  return k || tokenStore.get();
}

export async function deriveKey(token) {
  const base = await crypto.subtle.importKey('raw', enc.encode(token), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode('phinix-viz-v1'), iterations: 150000 },
    base, { name: 'AES-GCM', length: 256 }, false, ['decrypt'],
  );
}

export async function fetchDecrypt(key, url) {
  const r = await fetch(url, { cache: 'no-cache' });
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  const buf = new Uint8Array(await r.arrayBuffer());
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: buf.slice(0, 12) }, key, buf.slice(12));
  return JSON.parse(new TextDecoder().decode(plain));
}
