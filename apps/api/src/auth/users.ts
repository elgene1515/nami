import { defaultCategoryRows, devUserId, isEmailIdentifier, normalizeEmail, normalizeUsername, nowIso, type AccountUser } from '@nami/shared';
import { eq, sql } from 'drizzle-orm';
import type { Db, Queryable, Tx } from '../db/client';
import { insertRow } from '../db/rows';
import { app_users, user_sync_counters } from '../db/schema';
import { ApiError } from '../errors';

/** A user row as stored, hashes included. Never sent to an app: see toAccountUser. */
export type UserRecord = typeof app_users.$inferSelect;

/** What the apps get: no hashes, no counters; has_pin and pin_locked instead. */
export function toAccountUser(u: UserRecord): AccountUser {
  return {
    id: u.id,
    email: u.email,
    display_name: u.display_name,
    username: u.username,
    first_name: u.first_name,
    middle_name: u.middle_name,
    last_name: u.last_name,
    suffix: u.suffix,
    birth_date: u.birth_date,
    mobile_number: u.mobile_number,
    address: u.address,
    has_pin: u.pin_hash !== null,
    pin_locked: u.pin_locked_at !== null,
  };
}

export async function loadUser(q: Queryable, id: string): Promise<UserRecord | null> {
  const [user] = await q.select().from(app_users).where(eq(app_users.id, id));
  return user ?? null;
}

export async function loadUserByEmail(q: Queryable, email: string): Promise<UserRecord | null> {
  const [user] = await q.select().from(app_users).where(eq(app_users.email, normalizeEmail(email)));
  return user ?? null;
}

export async function loadUserByUsername(q: Queryable, username: string): Promise<UserRecord | null> {
  const [user] = await q.select().from(app_users).where(eq(app_users.username, normalizeUsername(username)));
  return user ?? null;
}

/** "name@example.com" finds by email, anything else by username. */
export function loadUserByIdentifier(q: Queryable, identifier: string): Promise<UserRecord | null> {
  const id = identifier.trim();
  return isEmailIdentifier(id) ? loadUserByEmail(q, id) : loadUserByUsername(q, id);
}

export async function findUser(q: Queryable, id: string): Promise<AccountUser | null> {
  const user = await loadUser(q, id);
  return user ? toAccountUser(user) : null;
}

/** A new user's sync counter and default categories (fixed IDs, so the phone's copies never duplicate). */
export async function startUser(tx: Tx, userId: string): Promise<void> {
  await tx.insert(user_sync_counters).values({ user_id: userId }).onConflictDoNothing();
  for (const row of defaultCategoryRows(userId, nowIso())) {
    await insertRow(tx, 'categories', row, null);
  }
}

/**
 * Dev sign-in (tests only; no setting turns it on): finds or creates the
 * user for an email, already verified. A new user gets a sync counter and the
 * default categories, all in one transaction. An email with a password (an
 * account, or a sign-up waiting for its code) is never opened this way: only
 * its password, PIN or code does that. A user without a password can still
 * sign up with the same email later and keep the data (accounts.ts, register).
 */
export async function ensureDevUser(db: Db, email: string, displayName: string | null): Promise<UserRecord> {
  const clean = normalizeEmail(email);
  return db.transaction(async (tx) => {
    const existing = await loadUserByEmail(tx, clean);
    if (existing) {
      if (existing.password_hash) throw new ApiError(409, 'email_taken', 'This email has an account: sign in with its password or PIN.');
      if (existing.email_verified_at) return existing;
      // Tokens from before accounts (session version 0) must not come back to life (garp-stage4 S4).
      const [verified] = await tx
        .update(app_users)
        .set({ email_verified_at: nowIso(), session_version: sql`${app_users.session_version} + 1` })
        .where(eq(app_users.id, existing.id))
        .returning();
      return verified!;
    }
    const id = devUserId(clean);
    const [inserted] = await tx.insert(app_users).values({ id, email: clean, display_name: displayName, email_verified_at: nowIso() }).returning();
    await startUser(tx, id);
    return inserted!;
  });
}
