// Signing in (stage 4, part B): email or username with the password or the
// 6-digit PIN; creating an account (email, optional username, personal
// details); confirming the email with the emailed code; forgot password; and,
// right after confirming (or after a reset removed the PIN), an optional PIN
// for quicker sign-in.
// The rules are the shared ones (packages/shared/src/account.ts); the API
// checks them again.
import {
  ageOn,
  checkCode,
  checkEmail,
  checkPassword,
  checkPin,
  CODE_FOLDER,
  CODE_HELP_TITLE,
  codeHelp,
  emptyRegisterForm,
  isCalendarDate,
  registerValues,
  todayLocal,
  type Delivery,
  type ProfileForm,
  type RegisterForm,
} from '@nami/shared';
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { ApiRequestError, type NamiApi } from '../api/client';
import type { Session } from '../api/session';
import { errorText } from '../context';
import { Wordmark } from '../logo';
import { PasswordInput } from '../password';
import { Field, Notice, Segmented } from '../ui';

type Step =
  | { name: 'signin'; identifier?: string }
  | { name: 'register'; email?: string }
  | { name: 'verify'; email: string; delivery: Delivery | null; password?: string }
  | { name: 'forgot'; email?: string }
  | { name: 'reset'; email: string; delivery: Delivery }
  /** The optional PIN: right after confirming the email, or after a reset removed the PIN (garp-stage4 S2). */
  | { name: 'pin'; session: Session; password?: string; after?: 'verify' | 'reset' };

/** Signed out: no theme picker here, the page follows the device's setting (stage 4 polish). */
interface Props {
  api: NamiApi;
  notice: string | null;
  onSignedIn: (s: Session) => void;
}

/** The "field: message" details of a 400 as field errors. */
function serverFieldErrors(e: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (e instanceof ApiRequestError) {
    for (const d of e.details) {
      const i = d.indexOf(': ');
      if (i > 0) out[d.slice(0, i)] = d.slice(i + 2);
    }
  }
  return out;
}

/**
 * Where the code went: one short line, and the code-file details folded
 * under "Where's my code?" (final look; the texts are the shared codeHelp).
 */
function CodeWhere({ email, delivery }: { email: string; delivery: Delivery | null }) {
  const help = codeHelp(email, delivery);
  // The folder name in the details, set in code type.
  const [before, after] = help.where ? help.where.split(CODE_FOLDER) : ['', ''];
  return (
    <>
      <Notice kind="info">{help.line}</Notice>
      {help.where ? (
        <details className="code-help">
          <summary>{CODE_HELP_TITLE}</summary>
          <p className="muted small">
            {before}
            <code>{CODE_FOLDER}</code>
            {after}
          </p>
        </details>
      ) : null}
    </>
  );
}

export function AuthScreen({ api, notice, onSignedIn }: Props) {
  const [step, setStep] = useState<Step>({ name: 'signin' });
  const [health, setHealth] = useState<'checking' | 'up' | 'down'>('checking');
  /** Goes up with "Try again": the server is checked once more. */
  const [tries, setTries] = useState(0);
  /** "Try again" is checking (garp-final-look M1): the link says "Checking…" and waits. */
  const [rechecking, setRechecking] = useState(false);
  useEffect(() => {
    let alive = true;
    api
      .health()
      .then(
        () => alive && setHealth('up'),
        () => alive && setHealth('down'),
      )
      .finally(() => alive && setRechecking(false));
    return () => {
      alive = false;
    };
  }, [api, tries]);
  function tryAgain() {
    if (rechecking) return; // aria-disabled, not disabled: the button keeps keyboard focus
    setRechecking(true);
    setTries((t) => t + 1);
  }

  let body: ReactNode;
  switch (step.name) {
    case 'signin':
      body = <SignIn api={api} identifier={step.identifier} go={setStep} onSignedIn={onSignedIn} />;
      break;
    case 'register':
      body = <Register api={api} email={step.email} go={setStep} />;
      break;
    case 'verify':
      body = <Verify api={api} step={step} go={setStep} />;
      break;
    case 'forgot':
      body = <Forgot api={api} email={step.email} go={setStep} />;
      break;
    case 'reset':
      body = <Reset api={api} step={step} go={setStep} onSignedIn={onSignedIn} />;
      break;
    case 'pin':
      body = <PinOffer api={api} step={step} onDone={onSignedIn} />;
      break;
  }

  return (
    <main className={`login ${step.name === 'register' ? 'login-wide' : ''}`}>
      {notice && step.name === 'signin' ? <Notice kind="info">{notice}</Notice> : null}
      {/* Final look: no server address on this page; a friendly line only when the server cannot be reached. */}
      {health === 'down' ? (
        <Notice kind="error">
          Can't reach NAMI right now. Please try again.{' '}
          <button type="button" className="link" onClick={tryAgain} aria-disabled={rechecking}>
            {rechecking ? 'Checking…' : 'Try again'}
          </button>
        </Notice>
      ) : null}
      {/* Stage 5: the form is a rounded L around the logo piece in the upper-right corner; together one rounded rectangle (styles.css .auth-frame). */}
      <div className="auth-frame">
        <div className="auth-shape" aria-hidden="true">
          <span className="arm" />
          <span className="body" />
          <span className="fillet" />
          <span className="logo-bg" />
        </div>
        {/* Final look: the logo only; N and MI come in on hover or focus (styles.css .wordmark.expandable). */}
        <h1 className="auth-logo">
          <Wordmark expandable />
        </h1>
        {body}
      </div>
    </main>
  );
}

function useBusy() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function run(f: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await f();
    } catch (e) {
      setError(errorText(e));
      throw e;
    } finally {
      setBusy(false);
    }
  }
  return { busy, error, setError, run };
}

const swallow = () => {};

// ---- sign in ----------------------------------------------------------------------

function SignIn({ api, identifier: start, go, onSignedIn }: { api: NamiApi; identifier?: string; go: (s: Step) => void; onSignedIn: (s: Session) => void }) {
  const [identifier, setIdentifier] = useState(start ?? '');
  const [mode, setMode] = useState<'password' | 'pin'>('password');
  const [secret, setSecret] = useState('');
  const [problem, setProblem] = useState<'not_verified' | 'not_registered' | null>(null);
  /** The right password of a sign-up still waiting for its code (confirming needs it too). */
  const [pending, setPending] = useState('');
  const b = useBusy();

  function submit(e: FormEvent) {
    e.preventDefault();
    setProblem(null);
    if (!identifier.trim()) return b.setError('Enter your email or username.');
    if (!secret) return b.setError(mode === 'pin' ? 'Enter your 6-digit PIN.' : 'Enter your password.');
    const typed = secret;
    b.run(async () => {
      try {
        onSignedIn(await api.login(identifier, mode === 'pin' ? { pin: typed } : { password: typed }));
      } catch (err) {
        if (err instanceof ApiRequestError && (err.code === 'not_verified' || err.code === 'not_registered')) setProblem(err.code);
        if (err instanceof ApiRequestError && err.code === 'not_verified') setPending(typed);
        setSecret('');
        throw err;
      }
    }).catch(swallow);
  }

  const email = identifier.includes('@') ? identifier.trim() : '';
  return (
    <form onSubmit={submit} className="panel" noValidate>
      <h2 className="panel-title">Sign in</h2>
      <Field label="Email or username">
        {(id) => <input id={id} value={identifier} onChange={(e) => setIdentifier(e.target.value)} autoComplete="username" autoCapitalize="none" spellCheck={false} />}
      </Field>
      <Segmented
        label="Sign in with"
        value={mode}
        options={[
          { value: 'password', label: 'Password' },
          { value: 'pin', label: 'PIN' },
        ]}
        onChange={(m) => {
          setMode(m);
          setSecret('');
        }}
      />
      {/* The keys make each box a new one, so switching starts hidden again. */}
      {mode === 'password' ? (
        <Field key="password" label="Password">
          {(id) => <PasswordInput id={id} value={secret} onChange={(e) => setSecret(e.target.value)} autoComplete="current-password" />}
        </Field>
      ) : (
        <Field key="pin" label="PIN" hint="The 6-digit PIN you set up after signing up. 5 wrong PINs lock it until you sign in with your password.">
          {(id) => (
            <PasswordInput
              id={id}
              inputMode="numeric"
              maxLength={6}
              value={secret}
              onChange={(e) => setSecret(e.target.value.replace(/\D/g, ''))}
              autoComplete="off"
              className="pin-input"
            />
          )}
        </Field>
      )}
      {b.error ? <Notice kind="error">{b.error}</Notice> : null}
      {problem === 'not_verified' ? (
        <button type="button" className="ghost wide" onClick={() => go({ name: 'verify', email, delivery: null, password: pending || undefined })}>
          Enter the code from the email
        </button>
      ) : null}
      {problem === 'not_registered' ? (
        <button type="button" className="ghost wide" onClick={() => go({ name: 'register', email })}>
          Create an account with this email
        </button>
      ) : null}
      <button type="submit" className="primary wide" disabled={b.busy}>
        {b.busy ? 'Signing in…' : 'Sign in'}
      </button>
      <div className="auth-links">
        <button type="button" className="link" onClick={() => go({ name: 'register', email })}>
          Create an account
        </button>
        <button type="button" className="link" onClick={() => go({ name: 'forgot', email })}>
          Forgot password?
        </button>
      </div>
    </form>
  );
}

// ---- create an account ------------------------------------------------------------

export function PersonalFields({
  form,
  set,
  errors,
  today,
}: {
  form: Pick<ProfileForm, 'first_name' | 'middle_name' | 'last_name' | 'suffix' | 'birth_date' | 'mobile_number' | 'address'>;
  set: (patch: Partial<ProfileForm>) => void;
  errors: Record<string, string>;
  today: string;
}) {
  const age = isCalendarDate(form.birth_date) && form.birth_date <= today ? ageOn(form.birth_date, today) : null;
  return (
    <>
      <div className="form-grid">
        <Field label="First name" error={errors.first_name}>
          {(id) => <input id={id} value={form.first_name} onChange={(e) => set({ first_name: e.target.value })} autoComplete="given-name" />}
        </Field>
        <Field label="Middle name (optional)" error={errors.middle_name}>
          {(id) => <input id={id} value={form.middle_name} onChange={(e) => set({ middle_name: e.target.value })} autoComplete="additional-name" />}
        </Field>
        <Field label="Last name" error={errors.last_name}>
          {(id) => <input id={id} value={form.last_name} onChange={(e) => set({ last_name: e.target.value })} autoComplete="family-name" />}
        </Field>
        <Field label="Suffix (optional)" error={errors.suffix} hint="Jr., Sr., II, III">
          {(id) => <input id={id} value={form.suffix} onChange={(e) => set({ suffix: e.target.value })} autoComplete="honorific-suffix" />}
        </Field>
        <Field label="Birth date" error={errors.birth_date} hint={age !== null ? `Age: ${age}` : undefined}>
          {(id) => <input id={id} type="date" value={form.birth_date} max={today} min="1900-01-01" onChange={(e) => set({ birth_date: e.target.value })} autoComplete="bday" />}
        </Field>
        <Field label="Mobile number (optional)" error={errors.mobile_number}>
          {(id) => <input id={id} type="tel" inputMode="tel" value={form.mobile_number} onChange={(e) => set({ mobile_number: e.target.value })} autoComplete="tel" placeholder="0917 123 4567" />}
        </Field>
      </div>
      <Field label="Address (optional)" error={errors.address}>
        {(id) => <input id={id} value={form.address} onChange={(e) => set({ address: e.target.value })} autoComplete="street-address" />}
      </Field>
    </>
  );
}

function Register({ api, email, go }: { api: NamiApi; email?: string; go: (s: Step) => void }) {
  const [form, setForm] = useState<RegisterForm>(() => ({ ...emptyRegisterForm(), email: email ?? '' }));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const b = useBusy();
  const today = todayLocal();
  const set = (patch: Partial<RegisterForm>) => setForm((f) => ({ ...f, ...patch }));

  function submit(e: FormEvent) {
    e.preventDefault();
    const r = registerValues(form, today);
    if (!r.ok) {
      setErrors(r.errors);
      b.setError('Check the fields marked in red.');
      return;
    }
    setErrors({});
    b.run(async () => {
      try {
        const sent = await api.register(r.values);
        go({ name: 'verify', email: sent.email, delivery: sent.delivery, password: r.values.password });
      } catch (err) {
        if (err instanceof ApiRequestError && err.code === 'email_taken') setErrors({ email: err.message });
        else if (err instanceof ApiRequestError && err.code === 'username_taken') setErrors({ username: err.message });
        else setErrors(serverFieldErrors(err));
        throw err;
      }
    }).catch(swallow);
  }

  return (
    <form onSubmit={submit} className="panel" noValidate>
      <h2 className="panel-title">Create an account</h2>
      <p className="muted small">You confirm your email with a code before the first sign-in.</p>
      <div className="form-grid">
        <Field label="Email" error={errors.email}>
          {(id) => <input id={id} type="email" value={form.email} onChange={(e) => set({ email: e.target.value })} autoComplete="email" autoCapitalize="none" spellCheck={false} />}
        </Field>
        <Field label="Username (optional)" error={errors.username} hint="To sign in without typing the email.">
          {(id) => <input id={id} value={form.username} onChange={(e) => set({ username: e.target.value })} autoComplete="username" autoCapitalize="none" spellCheck={false} />}
        </Field>
        <Field label="Password" error={errors.password} hint="At least 8 characters, with a letter and a digit.">
          {(id) => <PasswordInput id={id} value={form.password} onChange={(e) => set({ password: e.target.value })} autoComplete="new-password" />}
        </Field>
        <Field label="Password again" error={errors.confirm}>
          {(id) => <PasswordInput id={id} value={form.confirm} onChange={(e) => set({ confirm: e.target.value })} autoComplete="new-password" />}
        </Field>
      </div>
      <h3 className="panel-subtitle">Personal details</h3>
      <PersonalFields form={form} set={set} errors={errors} today={today} />
      {b.error ? <Notice kind="error">{b.error}</Notice> : null}
      <button type="submit" className="primary wide" disabled={b.busy}>
        {b.busy ? 'Creating…' : 'Create account'}
      </button>
      <div className="auth-links">
        <button type="button" className="link" onClick={() => go({ name: 'signin', identifier: form.email })}>
          Already have an account? Sign in
        </button>
      </div>
    </form>
  );
}

// ---- confirm the email -------------------------------------------------------------

function Verify({ api, step, go }: { api: NamiApi; step: Extract<Step, { name: 'verify' }>; go: (s: Step) => void }) {
  const [email, setEmail] = useState(step.email);
  const [code, setCode] = useState('');
  const [typedPassword, setTypedPassword] = useState('');
  const [delivery, setDelivery] = useState<Delivery | null>(step.delivery);
  const [info, setInfo] = useState<string | null>(null);
  const b = useBusy();
  // Confirming needs the password chosen at sign-up; asked only when this page does not have it.
  const password = step.password ?? typedPassword;

  function submit(e: FormEvent) {
    e.preventDefault();
    setInfo(null);
    const bad = checkEmail(email) ?? checkCode(code) ?? (password ? null : 'Enter the password you chose when you signed up.');
    if (bad) return b.setError(bad);
    b.run(async () => {
      const session = await api.verifyEmail(email.trim(), code, password);
      go({ name: 'pin', session, password });
    }).catch(swallow);
  }

  function resend() {
    setInfo(null);
    const bad = checkEmail(email);
    if (bad) return b.setError(bad);
    b.run(async () => {
      const sent = await api.resendCode(email.trim());
      setDelivery(sent.delivery);
      setInfo('If this email is waiting to be confirmed, a new code is on its way. Older codes stop working.');
    }).catch(swallow);
  }

  return (
    <form onSubmit={submit} className="panel" noValidate>
      <h2 className="panel-title">Confirm your email</h2>
      {step.email ? <CodeWhere email={email} delivery={delivery} /> : <p className="muted small">Enter your email and the 6-digit code we sent to it.</p>}
      {!step.email ? (
        <Field label="Email">
          {(id) => <input id={id} type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" autoCapitalize="none" />}
        </Field>
      ) : null}
      <Field label="6-digit code">
        {(id) => (
          <input
            id={id}
            inputMode="numeric"
            maxLength={6}
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
            autoComplete="one-time-code"
            className="code-input"
            autoFocus
          />
        )}
      </Field>
      {step.password === undefined ? (
        <Field label="Your password" hint="The one you chose when you signed up.">
          {(id) => <PasswordInput id={id} value={typedPassword} onChange={(e) => setTypedPassword(e.target.value)} autoComplete="current-password" />}
        </Field>
      ) : null}
      {b.error ? <Notice kind="error">{b.error}</Notice> : null}
      {info ? <Notice kind="info">{info}</Notice> : null}
      <button type="submit" className="primary wide" disabled={b.busy}>
        {b.busy ? 'Checking…' : 'Confirm'}
      </button>
      <div className="auth-links">
        <button type="button" className="link" onClick={resend} disabled={b.busy}>
          Send a new code
        </button>
        <button type="button" className="link" onClick={() => go({ name: 'signin', identifier: email })}>
          Back to sign in
        </button>
      </div>
    </form>
  );
}

// ---- forgot password -----------------------------------------------------------------

function Forgot({ api, email: start, go }: { api: NamiApi; email?: string; go: (s: Step) => void }) {
  const [email, setEmail] = useState(start ?? '');
  const b = useBusy();
  function submit(e: FormEvent) {
    e.preventDefault();
    const bad = checkEmail(email);
    if (bad) return b.setError(bad);
    b.run(async () => {
      const sent = await api.forgotPassword(email.trim());
      go({ name: 'reset', email: sent.email, delivery: sent.delivery });
    }).catch(swallow);
  }
  return (
    <form onSubmit={submit} className="panel" noValidate>
      <h2 className="panel-title">Forgot password</h2>
      <p className="muted small">We send a code to your email. With it you choose a new password; other devices are signed out.</p>
      <Field label="Email">
        {(id) => <input id={id} type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" autoCapitalize="none" spellCheck={false} />}
      </Field>
      {b.error ? <Notice kind="error">{b.error}</Notice> : null}
      <button type="submit" className="primary wide" disabled={b.busy}>
        {b.busy ? 'Sending…' : 'Send the code'}
      </button>
      <div className="auth-links">
        <button type="button" className="link" onClick={() => go({ name: 'signin', identifier: email })}>
          Back to sign in
        </button>
      </div>
    </form>
  );
}

function Reset({ api, step, go, onSignedIn }: { api: NamiApi; step: Extract<Step, { name: 'reset' }>; go: (s: Step) => void; onSignedIn: (s: Session) => void }) {
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [delivery, setDelivery] = useState<Delivery>(step.delivery);
  const [info, setInfo] = useState<string | null>(null);
  const b = useBusy();

  function submit(e: FormEvent) {
    e.preventDefault();
    setInfo(null);
    const next: Record<string, string> = {};
    const codeError = checkCode(code);
    if (codeError) next.code = codeError;
    const pwError = checkPassword(password, { email: step.email });
    if (pwError) next.password = pwError;
    else if (confirm !== password) next.confirm = 'The two passwords are not the same';
    setErrors(next);
    if (Object.keys(next).length) return;
    b.run(async () => {
      try {
        const done = await api.resetPassword(step.email, code, password);
        // The reset removed the PIN: say so, and offer a new one (garp-stage4 S2).
        if (done.pinRemoved) go({ name: 'pin', session: done.session, password, after: 'reset' });
        else onSignedIn(done.session);
      } catch (err) {
        // The API checks more than this page can (a password equal to the username).
        setErrors(serverFieldErrors(err));
        throw err;
      }
    }).catch(swallow);
  }

  function resend() {
    setInfo(null);
    b.run(async () => {
      const sent = await api.forgotPassword(step.email);
      setDelivery(sent.delivery);
      setInfo('A new code is on its way. Older codes stop working.');
    }).catch(swallow);
  }

  return (
    <form onSubmit={submit} className="panel" noValidate>
      <h2 className="panel-title">Choose a new password</h2>
      <CodeWhere email={step.email} delivery={delivery} />
      <p className="muted small">If no code comes, check the email address, or that it has an account.</p>
      <Field label="6-digit code" error={errors.code}>
        {(id) => (
          <input
            id={id}
            inputMode="numeric"
            maxLength={6}
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
            autoComplete="one-time-code"
            className="code-input"
            autoFocus
          />
        )}
      </Field>
      <Field label="New password" error={errors.password} hint="At least 8 characters, with a letter and a digit.">
        {(id) => <PasswordInput id={id} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" />}
      </Field>
      <Field label="New password again" error={errors.confirm}>
        {(id) => <PasswordInput id={id} value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="new-password" />}
      </Field>
      {b.error ? <Notice kind="error">{b.error}</Notice> : null}
      {info ? <Notice kind="info">{info}</Notice> : null}
      <button type="submit" className="primary wide" disabled={b.busy}>
        {b.busy ? 'Saving…' : 'Save the new password and sign in'}
      </button>
      <div className="auth-links">
        <button type="button" className="link" onClick={resend} disabled={b.busy}>
          Send a new code
        </button>
        <button type="button" className="link" onClick={() => go({ name: 'signin', identifier: step.email })}>
          Back to sign in
        </button>
      </div>
    </form>
  );
}

// ---- optional PIN right after confirming ---------------------------------------------

export function PinFields({
  pin,
  confirm,
  setPin,
  setConfirm,
  errors,
}: {
  pin: string;
  confirm: string;
  setPin: (v: string) => void;
  setConfirm: (v: string) => void;
  errors: Record<string, string>;
}) {
  return (
    <div className="form-grid">
      <Field label="New PIN (6 digits)" error={errors.pin} hint="Not 111111 or 123456.">
        {(id) => (
          <PasswordInput id={id} inputMode="numeric" maxLength={6} value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} autoComplete="off" className="pin-input" />
        )}
      </Field>
      <Field label="PIN again" error={errors.confirm}>
        {(id) => (
          <PasswordInput id={id} inputMode="numeric" maxLength={6} value={confirm} onChange={(e) => setConfirm(e.target.value.replace(/\D/g, ''))} autoComplete="off" className="pin-input" />
        )}
      </Field>
    </div>
  );
}

/** Checks a new PIN typed twice (and the password when it is asked for). */
export function pinErrors(pin: string, confirm: string, password: string | null): Record<string, string> {
  const errors: Record<string, string> = {};
  if (password !== null && !password) errors.password = 'Enter your password';
  const pinError = checkPin(pin);
  if (pinError) errors.pin = pinError;
  else if (confirm !== pin) errors.confirm = 'The two PINs are not the same';
  return errors;
}

function PinOffer({ api, step, onDone }: { api: NamiApi; step: Extract<Step, { name: 'pin' }>; onDone: (s: Session) => void }) {
  const [pin, setPinText] = useState('');
  const [confirm, setConfirm] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const b = useBusy();
  const askPassword = !step.password;

  function submit(e: FormEvent) {
    e.preventDefault();
    const next = pinErrors(pin, confirm, askPassword ? password : null);
    setErrors(next);
    if (Object.keys(next).length) return;
    b.run(async () => {
      const user = await api.setPin(step.password ?? password, pin);
      onDone({ ...step.session, user });
    }).catch(swallow);
  }

  return (
    <form onSubmit={submit} className="panel" noValidate>
      <h2 className="panel-title">{step.after === 'reset' ? 'Your new password is saved' : 'Your email is confirmed'}</h2>
      {step.after === 'reset' ? (
        <Notice kind="info">
          Your PIN was removed with the password reset, so it no longer signs in. Set a new one now, or skip and set it later in Settings.
        </Notice>
      ) : null}
      <p>
        Set up a <strong>6-digit PIN</strong> for quicker sign-in (optional). You can then sign in with your email or username and either the PIN or
        the password, on any device. 5 wrong PINs lock PIN sign-in until you sign in with your password.
      </p>
      {askPassword ? (
        <Field label="Your password" error={errors.password}>
          {(id) => <PasswordInput id={id} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" />}
        </Field>
      ) : null}
      <PinFields pin={pin} confirm={confirm} setPin={setPinText} setConfirm={setConfirm} errors={errors} />
      {b.error ? <Notice kind="error">{b.error}</Notice> : null}
      <div className="form-buttons">
        <button type="button" className="ghost" onClick={() => onDone(step.session)} disabled={b.busy}>
          Skip for now
        </button>
        <span className="grow" />
        <button type="submit" className="primary" disabled={b.busy}>
          {b.busy ? 'Saving…' : 'Set the PIN'}
        </button>
      </div>
      <p className="muted small">You can set, change or remove the PIN later in Settings.</p>
    </form>
  );
}
