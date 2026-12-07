/**
 * @jest-environment node
 */
import legacyEncryptor from 'browser-passworder';

import vaultEncryptor, { PBKDF2_ITERATIONS } from './vaultEncryptor';

describe('vaultEncryptor', () => {
  it('encrypts and decrypts payloads with v2 600k-iteration PBKDF2-SHA256', async () => {
    const secret = [{ type: 'HD Key Tree', data: { mnemonic: 'abandon about' } }];
    const blob = await vaultEncryptor.encrypt('StrongPass!234', secret);
    const parsed = JSON.parse(blob);

    expect(parsed.v).toBe(2);
    expect(parsed.kdf).toBe('PBKDF2-SHA256');
    expect(parsed.iterations).toBe(PBKDF2_ITERATIONS);
    expect(vaultEncryptor.needsUpgrade(blob)).toBe(false);

    const decrypted = await vaultEncryptor.decrypt('StrongPass!234', blob);
    expect(decrypted).toEqual(secret);
  });

  it('rejects an incorrect password on v2 blobs', async () => {
    const blob = await vaultEncryptor.encrypt('CorrectPassword1!', { secret: 'abc' });
    await expect(vaultEncryptor.decrypt('WrongPassword1!', blob)).rejects.toThrow('Incorrect password');
  });

  it('decrypts legacy browser-passworder v1 blobs and flags them for upgrade', async () => {
    const legacyBlob = await legacyEncryptor.encrypt('LegacyPass123!', { key: 'val' });
    expect(vaultEncryptor.needsUpgrade(legacyBlob)).toBe(true);

    const decrypted = await vaultEncryptor.decrypt('LegacyPass123!', legacyBlob);
    expect(decrypted).toEqual({ key: 'val' });
  });
});
