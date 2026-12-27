// Loaded first (index.ts). React Native has no Web Crypto: uuid (IDs are UUID
// v7, made on the phone) needs crypto.getRandomValues, which expo-crypto gives.
import { getRandomValues } from 'expo-crypto';

const g = globalThis as { crypto?: { getRandomValues?: unknown } };
if (typeof g.crypto?.getRandomValues !== 'function') {
  Object.defineProperty(globalThis, 'crypto', {
    value: { ...(g.crypto ?? {}), getRandomValues },
    configurable: true,
    writable: true,
  });
}
