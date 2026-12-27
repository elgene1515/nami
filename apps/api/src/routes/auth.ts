// Account endpoints (stage 4, part B); the rules are in auth/accounts.ts.
// /auth/* needs no sign-in; /account/* needs a valid token (app.ts).
import { Hono, type Context } from 'hono';
import type { AppEnv } from '../app';
import {
  forgotPassword,
  login,
  register,
  removePin,
  resendCode,
  resetPassword,
  setPin,
  updateProfile,
  verifyEmail,
  type AccountDeps,
  type CodeCaller,
} from '../auth/accounts';
import { readJson } from '../errors';

/**
 * `isThisPc` says whether a request comes from the PC that runs the API
 * (garp-stage4 RS1): there, the per-email wrong-code window is twice as
 * large. Not given: no request is from the PC, and no answer mentions it.
 */
export function authRoutes(deps: AccountDeps, isThisPc?: (c: Context) => boolean) {
  const caller = (c: Context): CodeCaller => ({ onPc: isThisPc?.(c) ?? false, pcRule: isThisPc !== undefined });
  const r = new Hono<AppEnv>();
  r.post('/register', async (c) => c.json(await register(deps, await readJson(c.req), caller(c)), 201));
  r.post('/verify', async (c) => c.json(await verifyEmail(deps, await readJson(c.req), caller(c))));
  r.post('/resend', async (c) => c.json(await resendCode(deps, await readJson(c.req), caller(c))));
  r.post('/login', async (c) => c.json(await login(deps, await readJson(c.req))));
  r.post('/forgot', async (c) => c.json(await forgotPassword(deps, await readJson(c.req), caller(c))));
  r.post('/reset', async (c) => c.json(await resetPassword(deps, await readJson(c.req), caller(c))));
  return r;
}

export function accountRoutes(deps: AccountDeps) {
  const r = new Hono<AppEnv>();
  r.post('/profile', async (c) => c.json(await updateProfile(deps, c.var.userId, await readJson(c.req))));
  r.post('/pin', async (c) => c.json(await setPin(deps, c.var.userId, await readJson(c.req))));
  r.post('/pin/remove', async (c) => c.json(await removePin(deps, c.var.userId, await readJson(c.req))));
  return r;
}
