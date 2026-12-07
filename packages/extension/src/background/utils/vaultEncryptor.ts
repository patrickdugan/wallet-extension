import legacyEncryptor from 'browser-passworder';

const VAULT_VERSION = 2;
export const PBKDF2_ITERATIONS = 600_000;
const SALT_BYTE_LENGTH = 32;
const IV_BYTE_LENGTH = 16;

interface VaultV2Payload {
  v: 2;
  alg: 'AES-GCM';
  kdf: 'PBKDF2-SHA256';
  iterations: number;
  salt: string;
  iv: string;
  data: string;
}

function getCrypto(): Crypto {
  const c = globalThis.crypto;
  if (!c?.subtle || !c?.getRandomValues) {
    throw new Error('WebCrypto API is not available');
  }
  return c;
}

function bytesToBase64(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64');
}

function base64ToBytes(b64: string): Uint8Array {
  return new Uint8Array(Buffer.from(b64, 'base64'));
}

async function deriveKey(password: string, salt: Uint8Array, iterations: number): Promise<CryptoKey> {
  const cryptoApi = getCrypto();
  const keyMaterial = await cryptoApi.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveKey']
  );

  return cryptoApi.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: salt as BufferSource,
      iterations,
      hash: 'SHA-256'
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

function tryParseV2(blob: string): VaultV2Payload | null {
  try {
    const parsed = JSON.parse(blob);
    if (
      parsed &&
      parsed.v === VAULT_VERSION &&
      parsed.alg === 'AES-GCM' &&
      parsed.kdf === 'PBKDF2-SHA256' &&
      typeof parsed.iterations === 'number' &&
      Number.isInteger(parsed.iterations) &&
      parsed.iterations >= 10_000 &&
      typeof parsed.salt === 'string' &&
      typeof parsed.iv === 'string' &&
      typeof parsed.data === 'string'
    ) {
      return parsed as VaultV2Payload;
    }
  } catch {
    // Legacy or malformed blob
  }
  return null;
}

/**
 * Encrypts a JSON-serializable payload with AES-256-GCM + PBKDF2-HMAC-SHA256 (600,000 iterations).
 */
export async function encrypt(password: string, dataObj: unknown): Promise<string> {
  const cryptoApi = getCrypto();
  const salt = cryptoApi.getRandomValues(new Uint8Array(SALT_BYTE_LENGTH));
  const iv = cryptoApi.getRandomValues(new Uint8Array(IV_BYTE_LENGTH));
  const key = await deriveKey(password, salt, PBKDF2_ITERATIONS);
  const plaintext = new TextEncoder().encode(JSON.stringify(dataObj));
  const ciphertext = new Uint8Array(
    await cryptoApi.subtle.encrypt({ name: 'AES-GCM', iv: iv as BufferSource }, key, plaintext)
  );

  const payload: VaultV2Payload = {
    v: VAULT_VERSION,
    alg: 'AES-GCM',
    kdf: 'PBKDF2-SHA256',
    iterations: PBKDF2_ITERATIONS,
    salt: bytesToBase64(salt),
    iv: bytesToBase64(iv),
    data: bytesToBase64(ciphertext)
  };
  return JSON.stringify(payload);
}

/**
 * Decrypts both v2 (600k PBKDF2) vaults and legacy browser-passworder v1 (10k PBKDF2) vaults.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function decrypt(password: string, blob: string): Promise<any> {
  const v2 = tryParseV2(blob);
  if (!v2) {
    return legacyEncryptor.decrypt(password, blob);
  }

  const cryptoApi = getCrypto();
  const salt = base64ToBytes(v2.salt);
  const iv = base64ToBytes(v2.iv);
  const ciphertext = base64ToBytes(v2.data);
  const key = await deriveKey(password, salt, v2.iterations);

  try {
    const plaintext = await cryptoApi.subtle.decrypt(
      { name: 'AES-GCM', iv: iv as BufferSource },
      key,
      ciphertext as BufferSource
    );
    return JSON.parse(new TextDecoder().decode(plaintext));
  } catch {
    throw new Error('Incorrect password');
  }
}

/**
 * True if the stored vault blob uses legacy parameters (e.g. 10k-iteration browser-passworder v2)
 * and should be re-encrypted with current KDF parameters on next unlock.
 */
export function needsUpgrade(blob: string | undefined): boolean {
  if (!blob) return false;
  const v2 = tryParseV2(blob);
  return !v2 || v2.iterations < PBKDF2_ITERATIONS;
}

export default {
  encrypt,
  decrypt,
  needsUpgrade,
  PBKDF2_ITERATIONS
};
