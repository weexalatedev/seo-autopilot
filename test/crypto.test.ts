import { describe, it, expect } from 'vitest';
import { encryptSecret, decryptSecret, safeEqual } from '../src/crypto';

const KEY = 'dev-encryption-key-for-tests';

describe('crypto (WP app password protection)', () => {
  it('roundtrips an app password', async () => {
    const secret = 'abcd efgh ijkl mnop qrst uvwx';
    const blob = await encryptSecret(secret, KEY);
    expect(blob).toMatch(/^[A-Za-z0-9+/=]+\.[A-Za-z0-9+/=]+$/);
    expect(await decryptSecret(blob, KEY)).toBe(secret);
  });

  it('produces different ciphertexts for the same plaintext (random IV)', async () => {
    const a = await encryptSecret('same', KEY);
    const b = await encryptSecret('same', KEY);
    expect(a).not.toBe(b);
  });

  it('fails to decrypt with the wrong key', async () => {
    const blob = await encryptSecret('secret', KEY);
    await expect(decryptSecret(blob, 'wrong-key')).rejects.toThrow();
  });

  it('rejects malformed blobs', async () => {
    await expect(decryptSecret('not-a-blob', KEY)).rejects.toThrow('malformed');
  });

  it('safeEqual compares tokens without length leaks', () => {
    expect(safeEqual('abc', 'abc')).toBe(true);
    expect(safeEqual('abc', 'abd')).toBe(false);
    expect(safeEqual('abc', 'abcd')).toBe(false);
  });
});
