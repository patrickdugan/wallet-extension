/**
 * @jest-environment node
 */
import { isTrustedEndpoint } from './openapi';

describe('isTrustedEndpoint', () => {
  it('accepts HTTPS opcatlabs.io endpoints', () => {
    expect(isTrustedEndpoint('https://wallet-api.opcatlabs.io')).toBe(true);
    expect(isTrustedEndpoint('https://testnet-wallet-api.opcatlabs.io')).toBe(true);
    expect(isTrustedEndpoint('https://opcatlabs.io')).toBe(true);
  });

  it('rejects plaintext HTTP, arbitrary hosts, and suffix spoofing', () => {
    expect(isTrustedEndpoint('http://wallet-api.opcatlabs.io')).toBe(false);
    expect(isTrustedEndpoint('https://evil.example')).toBe(false);
    expect(isTrustedEndpoint('https://evilopcatlabs.io')).toBe(false);
    expect(isTrustedEndpoint('https://opcatlabs.io.evil.example')).toBe(false);
    expect(isTrustedEndpoint('javascript:alert(1)')).toBe(false);
    expect(isTrustedEndpoint('')).toBe(false);
  });
});
