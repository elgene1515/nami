import { describe, expect, it } from 'vitest';
import { buildCreate, buildDelete, buildRestore, buildUpdate, cleanMutation, validateField } from '../src';

const at = '2026-12-22T05:00:00.000Z';
const user = '0193e000-0000-7000-8000-00000000000a';
const W = {
  id: '0193e000-0000-7000-8000-0000000000c1',
  user_id: user,
  name: 'GCash',
  kind: 'ewallet',
  currency_code: 'PHP',
  opening_balance_minor: 100000,
  icon: null,
  color: null,
  sort_order: 0,
  archived_at: null,
  created_at: at,
  updated_at: at,
  deleted_at: null,
};

describe('validateField', () => {
  it('cleans and checks one field', () => {
    expect(validateField('wallets', 'name', '  Bank  ')).toEqual({ ok: true, value: 'Bank' });
    expect(validateField('wallets', 'name', '').ok).toBe(false);
    expect(validateField('wallets', 'nope', 1)).toEqual({ ok: false, error: 'nope: unknown field' });
  });
});

describe('cleanMutation', () => {
  it('accepts what the shared builders make', () => {
    expect(cleanMutation(buildCreate('wallets', W), user).ok).toBe(true);
    expect(cleanMutation(buildUpdate('wallets', W, { name: 'Maya', color: '#ff0000' }, at)!, user).ok).toBe(true);
    expect(cleanMutation(buildDelete('wallets', W, at), user).ok).toBe(true);
    expect(cleanMutation(buildRestore('wallets', { ...W, deleted_at: at }, at, { name: 'Back' }), user).ok).toBe(true);
  });

  it('a create gets defaults for missing optional fields and must belong to the user', () => {
    const m = buildCreate('wallets', W);
    delete m.set.icon;
    delete m.set.sort_order;
    const ok = cleanMutation(m, user);
    expect(ok).toMatchObject({ ok: true, set: { icon: null, sort_order: 0 } });
    const other = cleanMutation(m, '0193e000-0000-7000-8000-00000000000b');
    expect(other.ok).toBe(false);
  });

  it('a create may not carry expect, an id inside set, or unknown fields', () => {
    const m = buildCreate('wallets', W);
    expect(cleanMutation({ ...m, expect: { name: 'x' } }).ok).toBe(false);
    expect(cleanMutation({ ...m, set: { ...m.set, id: W.id } }).ok).toBe(false);
    expect(cleanMutation({ ...m, set: { ...m.set, server_seq: 1 } }).ok).toBe(false);
  });

  it('an update needs expect for every money/meaning field it changes, not for display fields', () => {
    const onlyColor = { mutation_id: 'm', entity: 'wallets' as const, op: 'update' as const, id: W.id, set: { color: '#ff0000' }, expect: {} };
    expect(cleanMutation(onlyColor).ok).toBe(true);
    const name = { ...onlyColor, set: { name: 'X' }, expect: {} };
    expect(cleanMutation(name)).toEqual({ ok: false, errors: ['expect: missing name'] });
  });

  it('an update cannot change identity fields, delete, or be empty', () => {
    const base = { mutation_id: 'm', entity: 'wallets' as const, op: 'update' as const, id: W.id };
    expect(cleanMutation({ ...base, set: { user_id: user }, expect: {} }).ok).toBe(false);
    expect(cleanMutation({ ...base, set: { created_at: at }, expect: {} }).ok).toBe(false);
    expect(cleanMutation({ ...base, set: { deleted_at: at }, expect: { deleted_at: null } }).ok).toBe(false);
    expect(cleanMutation({ ...base, set: { updated_at: at }, expect: {} }).ok).toBe(false);
    expect(cleanMutation({ ...base, set: { name: 'X' }, expect: { name: 'GCash', server_seq: 1 } }).ok).toBe(false);
  });

  it('a delete sets only deleted_at/updated_at and expects every money/meaning field', () => {
    const d = buildDelete('wallets', W, at);
    expect(cleanMutation({ ...d, set: { ...d.set, name: 'X' } }).ok).toBe(false);
    expect(cleanMutation({ ...d, set: { updated_at: at } }).ok).toBe(false);
    const { name: _n, ...partial } = d.expect!;
    expect(cleanMutation({ ...d, expect: partial })).toEqual({ ok: false, errors: ['expect: missing name'] });
  });
});
