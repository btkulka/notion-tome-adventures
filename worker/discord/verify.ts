// Discord signs every interaction it sends with the application's Ed25519 key
// (its Public Key in the developer portal). A request that fails this check never
// reaches a handler: the signature is the only thing that says it came from Discord.

function hexBytes(hex: string): Uint8Array | null {
  if (!/^(?:[0-9a-f]{2})+$/i.test(hex)) return null;
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

/** Whether `body`, exactly as received, was signed by the application's key for this timestamp. */
export async function verifyInteraction(publicKey: string, signature: string | null | undefined, timestamp: string | null | undefined, body: string): Promise<boolean> {
  const key = hexBytes(publicKey.trim());
  const sig = signature ? hexBytes(signature) : null;
  if (!key || key.length !== 32 || !sig || sig.length !== 64 || !timestamp) return false;
  try {
    const cryptoKey = await crypto.subtle.importKey('raw', key, { name: 'Ed25519' }, false, ['verify']);
    return await crypto.subtle.verify('Ed25519', cryptoKey, sig, new TextEncoder().encode(timestamp + body));
  } catch {
    return false;
  }
}
