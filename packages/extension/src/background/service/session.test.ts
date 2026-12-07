/**
 * @jest-environment node
 */
import sessionService from './session';

describe('sessionService per-port isolation', () => {
  afterEach(() => {
    sessionService.deleteSession(42);
  });

  it('createSession replaces a previous origin session on same-tab navigation', () => {
    const first = sessionService.createSession(42, {
      origin: 'https://trusted.example',
      name: 'Trusted',
      icon: ''
    });
    expect(sessionService.getSession(42)?.origin).toBe('https://trusted.example');

    const second = sessionService.createSession(42, {
      origin: 'https://attacker.example',
      name: '',
      icon: ''
    });
    expect(sessionService.getSession(42)).toBe(second);
    expect(sessionService.getSession(42)?.origin).toBe('https://attacker.example');
    expect(first).not.toBe(second);
  });

  it('deleteSession with expectedSession does not wipe a newer navigation session on late disconnect', () => {
    const oldSession = sessionService.createSession(42, {
      origin: 'https://old.example',
      name: '',
      icon: ''
    });
    const newSession = sessionService.createSession(42, {
      origin: 'https://new.example',
      name: '',
      icon: ''
    });

    // Late disconnect from old port must not delete newSession
    sessionService.deleteSession(42, oldSession);
    expect(sessionService.getSession(42)).toBe(newSession);

    // Disconnect from active port clears the tab session
    sessionService.deleteSession(42, newSession);
    expect(sessionService.getSession(42)).toBeUndefined();
  });
});
