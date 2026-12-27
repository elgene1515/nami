// Final look (2026-12-26): what the code screens say about where the code
// went, the same on the web and the phone. One short line always; the
// code-file details folded under "Where's my code?" whenever the code may be
// in the file (no email set up, or a made-up address).
import { describe, expect, it } from 'vitest';
import { CODE_FOLDER, CODE_HELP_TITLE, codeHelp } from '../src';

describe('codeHelp', () => {
  it('an emailed code: one line with the address, no file details', () => {
    const h = codeHelp('ana@example.ph', 'email');
    expect(h.line).toBe('We emailed a 6-digit code to ana@example.ph. It works for 15 minutes; check the spam folder too.');
    expect(h.where).toBeNull();
  });

  it('a code saved as a file: a short line pointing at the toggle, and the folder in the details', () => {
    const h = codeHelp('demo@nami.local', 'outbox');
    expect(h.line).toContain('demo@nami.local');
    expect(h.line).toContain(CODE_HELP_TITLE);
    expect(h.line).not.toContain(CODE_FOLDER);
    expect(h.where).toContain(CODE_FOLDER);
    expect(h.where).toContain('newest file');
    // Both reasons stay true: no email set up, and made-up addresses (always the file, even with email set up).
    expect(h.where).toContain('while email is not set up');
    expect(h.where).toContain('always for made-up addresses');
  });

  it('not known where it went (from the sign-in page): the line asks for the code, the details keep the file', () => {
    const h = codeHelp('ana@example.ph', null);
    expect(h.line).toContain('ana@example.ph');
    expect(h.line).toContain('Send a new one');
    expect(h.where).toContain('spam folder');
    expect(h.where).toContain(CODE_FOLDER);
  });

  it('the lines are short and use no developer words', () => {
    for (const d of ['email', 'outbox', null] as const) {
      const h = codeHelp('ana@example.ph', d);
      expect(h.line.length).toBeLessThanOrEqual(120);
      expect(`${h.line} ${h.where ?? ''}`).not.toMatch(/\b(API|PC|server|localhost|port)\b/);
    }
    expect(CODE_FOLDER).toBe('apps\\api\\dev-outbox');
  });
});
