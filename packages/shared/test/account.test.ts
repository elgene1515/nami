// Stage 4 part B: the account rules both apps check before sending, and the
// API enforces (packages/shared/src/account.ts).
import { describe, expect, it } from 'vitest';
import {
  ageOn,
  checkBirthDate,
  checkCode,
  checkEmail,
  checkMobile,
  checkPassword,
  checkPin,
  checkUsername,
  displayNameOf,
  emptyRegisterForm,
  fullName,
  isEmailIdentifier,
  profileToForm,
  profileValues,
  registerValues,
} from '../src/index';

const TODAY = '2026-12-23';

describe('single fields', () => {
  it('email', () => {
    expect(checkEmail('juan@gmail.com')).toBeNull();
    expect(checkEmail(' demo@nami.local ')).toBeNull();
    for (const bad of ['', 'juan', 'juan@', 'juan@gmail', 'a b@c.d', 'x'.repeat(250) + '@a.bc']) expect(checkEmail(bad), bad).not.toBeNull();
  });

  it('username: 3 to 30, lower case kept, no spaces or @', () => {
    for (const ok of ['abc', 'Juan.DC', 'a-b_c', 'nami2026']) expect(checkUsername(ok), ok).toBeNull();
    for (const bad of ['ab', 'a'.repeat(31), '.abc', 'abc-', 'a b', 'a@b', 'ñandu']) expect(checkUsername(bad), bad).not.toBeNull();
  });

  it('password: 8+ characters with a letter and a digit, not the email or username', () => {
    expect(checkPassword('Secret1234')).toBeNull();
    expect(checkPassword('short1')).toMatch(/At least 8/);
    expect(checkPassword('onlyletters')).toMatch(/one letter and one digit/);
    expect(checkPassword('12345678')).toMatch(/one letter and one digit/);
    expect(checkPassword('x'.repeat(120) + '12345678x')).toMatch(/At most 128/);
    expect(checkPassword('juan.dc99', { username: 'Juan.DC99' })).toMatch(/not be your email or username/);
    expect(checkPassword('a1@b.cd', { email: 'a1@b.cd' })).toMatch(/At least 8/);
    expect(checkPassword('juan1@x.ph', { email: 'JUAN1@x.ph' })).toMatch(/not be your email/);
    expect(checkPassword('tab\there12')).toMatch(/letters, digits, spaces or symbols/);
  });

  it('PIN: exactly 6 digits, not all the same, not a straight run', () => {
    for (const ok of ['482915', '730264', '135790', '000123']) expect(checkPin(ok), ok).toBeNull();
    for (const bad of ['12345', '1234567', '12a456', ' 48291', '']) expect(checkPin(bad), bad).toMatch(/Exactly 6 digits/);
    for (const easy of ['111111', '000000', '123456', '654321', '234567', '987654', '012345']) expect(checkPin(easy), easy).toMatch(/Too easy/);
  });

  it('code: 6 digits', () => {
    expect(checkCode('048213')).toBeNull();
    expect(checkCode(' 048213 ')).toBeNull();
    expect(checkCode('48213')).not.toBeNull();
  });

  it('birth date and age', () => {
    expect(checkBirthDate('1990-05-15', TODAY)).toBeNull();
    expect(checkBirthDate('', TODAY)).toMatch(/Enter/);
    expect(checkBirthDate('1990-02-30', TODAY)).toMatch(/real date/);
    expect(checkBirthDate('1899-12-31', TODAY)).toMatch(/1900/);
    expect(checkBirthDate('2026-12-24', TODAY)).toMatch(/future/);
    expect(ageOn('1990-05-15', TODAY)).toBe(36);
    expect(ageOn('1990-12-23', TODAY)).toBe(36); // birthday today
    expect(ageOn('1990-12-24', TODAY)).toBe(35); // birthday tomorrow
    expect(ageOn('2000-02-29', '2027-02-28')).toBe(26);
    expect(ageOn('2026-12-23', TODAY)).toBe(0);
  });

  it('mobile number: digits, + in front, spaces, dashes and brackets while typing', () => {
    for (const ok of ['09171234567', '0917 123 4567', '+63 917 123 4567', '(02) 8123-4567', '']) expect(checkMobile(ok), ok).toBeNull();
    for (const bad of ['call me', '12345', '+63 917 123 4567 8901', '0917-123-4567 ext 2']) expect(checkMobile(bad), bad).not.toBeNull();
  });

  it('email or username at sign-in', () => {
    expect(isEmailIdentifier('juan@gmail.com')).toBe(true);
    expect(isEmailIdentifier('juan.dc')).toBe(false);
  });
});

describe('sign-up and personal details forms', () => {
  const form = () => ({
    ...emptyRegisterForm(),
    email: ' Juan@Gmail.com ',
    password: 'Secret1234',
    confirm: 'Secret1234',
    first_name: '  Juan  Miguel ',
    middle_name: 'Santos',
    last_name: 'dela Cruz',
    suffix: 'Jr.',
    birth_date: '1990-05-15',
  });

  it('gives clean values (email lower case, spaces tidied, empty optional fields null)', () => {
    const r = registerValues(form(), TODAY);
    expect(r).toEqual({
      ok: true,
      values: {
        email: 'juan@gmail.com',
        password: 'Secret1234',
        username: null,
        first_name: 'Juan Miguel',
        middle_name: 'Santos',
        last_name: 'dela Cruz',
        suffix: 'Jr.',
        birth_date: '1990-05-15',
        mobile_number: null,
        address: null,
      },
    });
  });

  it('one message per field', () => {
    const r = registerValues({ ...form(), email: 'nope', confirm: 'Secret12345', first_name: '', last_name: '3', username: 'a b', suffix: '!' }, TODAY);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(Object.keys(r.errors).sort()).toEqual(['confirm', 'email', 'first_name', 'last_name', 'suffix', 'username']);
    expect(r.errors.confirm).toBe('The two passwords are not the same');
  });

  it('names: letters from any language, apostrophes, dots and dashes; no digits or symbols', () => {
    for (const ok of ["O'Brien", 'Ma. Clara', 'Santo-Tomas', 'Peña', 'José María', 'Nguyễn']) {
      expect(profileValues({ first_name: ok, last_name: 'Cruz', birth_date: '1990-01-01' }, TODAY).ok, ok).toBe(true);
    }
    for (const bad of ['Juan2', 'J@n', '<b>', '...', 'a_b']) {
      expect(profileValues({ first_name: bad, last_name: 'Cruz', birth_date: '1990-01-01' }, TODAY).ok, bad).toBe(false);
    }
  });

  it('a JSON body with a number instead of text is refused, not crashed on', () => {
    const r = registerValues({ ...form(), first_name: 42 } as Record<string, unknown>, TODAY);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.first_name).toBe('Must be text');
  });

  it('names for the menu and the details page; details back into a form', () => {
    const p = { first_name: 'Juan', middle_name: 'Santos', last_name: 'dela Cruz', suffix: 'Jr.' };
    expect(displayNameOf(p)).toBe('Juan dela Cruz Jr.');
    expect(fullName(p)).toBe('Juan Santos dela Cruz Jr.');
    expect(fullName({ ...p, middle_name: null, suffix: '' })).toBe('Juan dela Cruz');
    expect(profileToForm({ first_name: 'Juan', middle_name: null, username: 'juan' })).toMatchObject({ first_name: 'Juan', middle_name: '', username: 'juan', address: '' });
  });
});
