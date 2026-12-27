import { v5, v7 } from 'uuid';

/** Lowercase RFC 9562 UUID (any version 1-8). */
export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** Fixed namespace for Nami's deterministic (v5) IDs. Never change it. */
export const NAMI_NAMESPACE = 'c2a1f0e4-5b7d-4e3a-9c61-7f0d2b8e4a19';

export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_RE.test(value);
}

/**
 * New row ID, made on the device that creates the row (UUID v7, time-ordered).
 * The time part is never used for any logic. Needs crypto.getRandomValues
 * (built into Node and browsers; on React Native a polyfill is required).
 */
export function newId(): string {
  return v7();
}

/** Deterministic ID: the same parts always give the same UUID (v5). */
export function fixedId(...parts: string[]): string {
  return v5(parts.join('\u001f'), NAMI_NAMESPACE);
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/** Dev login: the user ID is derived from the email, so a reset database gives the same ID. */
export function devUserId(email: string): string {
  return fixedId('dev-user', normalizeEmail(email));
}

/** Default categories get fixed IDs per user, so two devices never create "Food" twice. */
export function defaultCategoryId(userId: string, slug: string): string {
  return fixedId('default-category', userId, slug);
}
