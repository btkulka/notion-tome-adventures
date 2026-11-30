import { beforeAll, describe, expect, it } from 'vitest';
import { verifyInteraction } from '../verify';

const hex = (bytes: ArrayBuffer) => Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, '0')).join('');

describe('verifyInteraction', () => {
  const timestamp = '1764460800';
  const body = '{"type":1}';
  let publicKey = '';
  let signature = '';
  let strangerKey = '';

  beforeAll(async () => {
    const pair = (await crypto.subtle.generateKey('Ed25519', true, ['sign', 'verify'])) as CryptoKeyPair;
    publicKey = hex((await crypto.subtle.exportKey('raw', pair.publicKey)) as ArrayBuffer);
    signature = hex(await crypto.subtle.sign('Ed25519', pair.privateKey, new TextEncoder().encode(timestamp + body)));
    const stranger = (await crypto.subtle.generateKey('Ed25519', true, ['sign', 'verify'])) as CryptoKeyPair;
    strangerKey = hex((await crypto.subtle.exportKey('raw', stranger.publicKey)) as ArrayBuffer);
  });

  it('accepts a body signed by the application key for that timestamp', async () => {
    expect(await verifyInteraction(publicKey, signature, timestamp, body)).toBe(true);
  });

  it('refuses a changed body, a changed timestamp or another key', async () => {
    expect(await verifyInteraction(publicKey, signature, timestamp, '{"type":2}')).toBe(false);
    expect(await verifyInteraction(publicKey, signature, '1764460801', body)).toBe(false);
    expect(await verifyInteraction(strangerKey, signature, timestamp, body)).toBe(false);
  });

  it('refuses a request with no signature, or one that is not hex', async () => {
    expect(await verifyInteraction(publicKey, null, timestamp, body)).toBe(false);
    expect(await verifyInteraction(publicKey, signature, null, body)).toBe(false);
    expect(await verifyInteraction(publicKey, 'not-a-signature', timestamp, body)).toBe(false);
    expect(await verifyInteraction('', signature, timestamp, body)).toBe(false);
  });
});
