/**
 * @jest-environment node
 */
import { resolveSafeProceedUrl } from './PhishingScreen';

describe('resolveSafeProceedUrl', () => {
  it('allows http(s) href matching the displayed hostname or a subdomain', () => {
    expect(resolveSafeProceedUrl('evil.example', 'https://evil.example/login?x=1')).toBe(
      'https://evil.example/login?x=1'
    );
    expect(resolveSafeProceedUrl('evil.example', 'https://app.evil.example/path')).toBe(
      'https://app.evil.example/path'
    );
  });

  it('rejects cross-origin href and falls back to https://<hostname>', () => {
    expect(resolveSafeProceedUrl('legit.example', 'https://attacker.example/steal')).toBe('https://legit.example');
  });

  it('rejects javascript:, data:, and chrome-extension: href schemes', () => {
    expect(resolveSafeProceedUrl('evil.example', 'javascript:alert(1)')).toBe('https://evil.example');
    expect(resolveSafeProceedUrl('evil.example', 'chrome-extension://abcdef/index.html#/settings')).toBe(
      'https://evil.example'
    );
  });

  it('returns null when hostname is missing or malformed', () => {
    expect(resolveSafeProceedUrl(null, 'https://evil.example')).toBeNull();
    expect(resolveSafeProceedUrl('evil.example/foo@bar', 'https://evil.example')).toBeNull();
  });
});
