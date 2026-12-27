// Sign-in is behind one small interface: dev tokens now, Supabase Auth later
// (01-structure.md, "Auth"). Only the dev version exists in v1.
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { SignJWT, jwtVerify } from 'jose';

/** What a valid token says. */
export interface TokenClaims {
  userId: string;
  /** The user's session version when the token was issued (0 for tokens from before stage 4 part B). */
  sessionVersion: number;
}

export interface AuthVerifier {
  /** Returns what the token says, or null if the token is not valid. */
  verify(token: string): Promise<TokenClaims | null>;
}

const ISSUER = 'nami-dev';
const AUDIENCE = 'nami-api';

export class DevAuth implements AuthVerifier {
  private readonly key: Uint8Array;

  constructor(
    secret: string,
    private readonly ttlDays: number,
  ) {
    this.key = new TextEncoder().encode(secret);
  }

  async issue(userId: string, sessionVersion = 0): Promise<{ token: string; expiresIn: number }> {
    const expiresIn = this.ttlDays * 24 * 60 * 60;
    const token = await new SignJWT({ sv: sessionVersion })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(userId)
      .setIssuer(ISSUER)
      .setAudience(AUDIENCE)
      .setIssuedAt()
      .setExpirationTime(`${expiresIn}s`)
      .sign(this.key);
    return { token, expiresIn };
  }

  async verify(token: string): Promise<TokenClaims | null> {
    try {
      const { payload } = await jwtVerify(token, this.key, {
        issuer: ISSUER,
        audience: AUDIENCE,
        algorithms: ['HS256'],
      });
      if (typeof payload.sub !== 'string') return null;
      const sv = payload.sv === undefined ? 0 : payload.sv;
      if (typeof sv !== 'number' || !Number.isInteger(sv) || sv < 0) return null;
      return { userId: payload.sub, sessionVersion: sv };
    } catch {
      return null;
    }
  }
}

/**
 * The dev signing secret when DEV_JWT_SECRET is not set: a random value kept
 * in a file inside the PGlite data folder's parent, so tokens survive a
 * restart and are reset together with the data.
 */
export function devSecretFromFile(dataDir: string): string {
  const file = path.join(path.dirname(dataDir), 'dev-jwt-secret');
  if (fs.existsSync(file)) {
    const existing = fs.readFileSync(file, 'utf8').trim();
    if (existing.length >= 32) return existing;
  }
  const secret = randomBytes(32).toString('hex');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${secret}\n`, { encoding: 'utf8', mode: 0o600 });
  return secret;
}
