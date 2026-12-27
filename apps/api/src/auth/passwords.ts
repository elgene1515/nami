// Passwords, PINs and email codes are stored only as scrypt hashes (Node's
// built-in crypto, no package). Format: scrypt$N$r$p$salt$hash (base64url),
// so the cost can go up later without breaking stored hashes.
import { randomBytes, scrypt as scryptCb, timingSafeEqual, type ScryptOptions } from 'node:crypto';

// The cost stays at N=16384 for now (garp-stage4 N4, decided in
// docs/reviews/judai-fixes-stage4.md): N=131072 takes 128 MB per check, and
// /auth may run several at once on the PC. A 6-digit PIN hash can be broken
// offline at any cost, so guarding the database file matters more. To raise
// it later: change N and MAX_MEMORY, and rehash at the next good sign-in.
const N = 16384;
const R = 8;
const P = 1;
const KEY_LENGTH = 32;
const SALT_BYTES = 16;
/** Room for N=16384, r=8 (16 MB) with margin. */
const MAX_MEMORY = 64 * 1024 * 1024;

function scrypt(secret: string, salt: Buffer, keylen: number, options: ScryptOptions): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scryptCb(secret.normalize('NFC'), salt, keylen, options, (err, key) => (err ? reject(err) : resolve(key)));
  });
}

export async function hashSecret(secret: string): Promise<string> {
  const salt = randomBytes(SALT_BYTES);
  const key = await scrypt(secret, salt, KEY_LENGTH, { N, r: R, p: P, maxmem: MAX_MEMORY });
  return ['scrypt', N, R, P, salt.toString('base64url'), key.toString('base64url')].join('$');
}

/** True when `secret` matches `stored`. A missing or unreadable hash never matches (and costs the same time). */
export async function verifySecret(secret: string, stored: string | null | undefined): Promise<boolean> {
  const parts = stored?.split('$') ?? [];
  const [kind, n, r, p, saltText, keyText] = parts;
  const cost = { N: Number(n), r: Number(r), p: Number(p) };
  const readable =
    parts.length === 6 &&
    kind === 'scrypt' &&
    [cost.N, cost.r, cost.p].every((x) => Number.isInteger(x) && x > 0) &&
    cost.N <= 1 << 20 &&
    cost.r <= 32 &&
    cost.p <= 16;
  if (!readable) {
    await dummyVerify(secret);
    return false;
  }
  const expected = Buffer.from(keyText!, 'base64url');
  const key = await scrypt(secret, Buffer.from(saltText!, 'base64url'), expected.length || KEY_LENGTH, { ...cost, maxmem: MAX_MEMORY });
  return expected.length === key.length && timingSafeEqual(expected, key);
}

/** Spends the time of one check, so "no such account" answers as slowly as "wrong password". */
export async function dummyVerify(secret: string): Promise<void> {
  await scrypt(secret, Buffer.alloc(SALT_BYTES), KEY_LENGTH, { N, r: R, p: P, maxmem: MAX_MEMORY });
}
