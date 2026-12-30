// Signing in on the phone (stage 4, part B): email or username with the
// password or the 6-digit PIN; creating an account with personal details;
// confirming the email with the emailed code; forgot password; and, right
// after confirming, an optional PIN. Same rules as the web
// (packages/shared/src/account.ts). The server address (saved on the phone)
// sits under "Server settings", folded once an address is saved (final look).
import {
  ageOn,
  checkCode,
  checkEmail,
  checkPassword,
  checkPin,
  CODE_HELP_TITLE,
  codeHelp,
  emptyRegisterForm,
  isCalendarDate,
  registerValues,
  todayLocal,
  type Delivery,
  type ProfileForm,
  type RegisterForm,
  type SignedIn,
} from '@nami/shared';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useApp } from '../state/AppContext';
import { serverSettingsOpen } from '../state/serverSettings';
import { ApiError, PhoneApi } from '../sync/api';
import { errorText } from '../ui/format';
import { Actions, Button, Card, Choice, Field, FoldTitle, Gap, H2, Notice, T, TextLink } from '../ui/kit';
import { AuthFrame } from '../ui/authframe';
import { useTheme } from '../ui/theme';

type Step =
  | { name: 'signin'; identifier?: string }
  | { name: 'register'; email?: string }
  | { name: 'verify'; email: string; delivery: Delivery | null; password?: string }
  | { name: 'forgot'; email?: string }
  | { name: 'reset'; email: string; delivery: Delivery }
  /** The optional PIN: right after confirming the email, or after a reset removed the PIN (garp-stage4 S2). */
  | { name: 'pin'; url: string; signed: SignedIn; password?: string; after?: 'verify' | 'reset' };

type Go = (s: Step) => void;

/** Runs one call at a time; keeps its error for the screen. */
function useBusy() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function run(f: () => Promise<void>): Promise<void> {
    setBusy(true);
    setError(null);
    try {
      await f();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  return { busy, error, setError, run };
}

/** The "field: message" details of a 400 as field errors. */
function serverFieldErrors(e: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (e instanceof ApiError) {
    for (const d of e.details) {
      const i = d.indexOf(': ');
      if (i > 0) out[d.slice(0, i)] = d.slice(i + 2);
    }
  }
  return out;
}

export function SignInScreen() {
  const app = useApp();
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  const [url, setUrl] = useState(app.apiUrl ?? process.env.EXPO_PUBLIC_API_URL ?? 'http://192.168.');
  const [step, setStep] = useState<Step>({ name: 'signin', identifier: app.session?.user.email });
  const [check, setCheck] = useState<{ kind: 'info' | 'err'; text: string } | null>(null);
  const [checking, setChecking] = useState(false);
  /** NAMI did not answer at the address (the check when this screen opens, or a sign-in call): "Server settings" opens. */
  const [unreachable, setUnreachable] = useState(false);
  /** The user's own tap on "Server settings" (null: not tapped, the screen decides). */
  const [choice, setChoice] = useState<boolean | null>(null);
  const serverOpen = serverSettingsOpen({ saved: app.apiUrl, unreachable, choice });

  function cannotReach() {
    setUnreachable(true);
    setChoice(null);
    setCheck(null); // an older "Connected to NAMI." must not hide the warning
  }

  /** NAMI answered here since the screen opened (Check address or a sign-in call): a slower failed opening check is old news. */
  const answered = useRef(false);

  // A saved address: check once that NAMI answers there, so the address shows when it does not.
  const saved = app.apiUrl;
  useEffect(() => {
    if (!saved) return;
    let alive = true;
    app.checkApi(saved).catch(() => alive && !answered.current && cannotReach());
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [saved]);

  /** The API at the address in Server settings (checked first), for one call. */
  async function api(): Promise<{ url: string; api: PhoneApi }> {
    try {
      const r = await app.authApi(url);
      answered.current = true;
      setUrl(r.url);
      setUnreachable(false);
      return r;
    } catch (e) {
      cannotReach();
      throw e;
    }
  }

  async function checkAddress() {
    setChecking(true);
    setCheck(null);
    try {
      const r = await app.checkApi(url);
      answered.current = true;
      setUrl(r.url);
      setUnreachable(false);
      setChoice(true); // stays open while the user looks at the answer
      setCheck({ kind: 'info', text: 'Connected to NAMI.' });
    } catch (e) {
      setCheck({ kind: 'err', text: errorText(e) });
    } finally {
      setChecking(false);
    }
  }

  let panel: ReactNode;
  switch (step.name) {
    case 'signin':
      panel = <SignIn api={api} start={step.identifier} go={setStep} />;
      break;
    case 'register':
      panel = <Register api={api} email={step.email} go={setStep} />;
      break;
    case 'verify':
      panel = <Verify api={api} step={step} go={setStep} />;
      break;
    case 'forgot':
      panel = <Forgot api={api} email={step.email} go={setStep} />;
      break;
    case 'reset':
      panel = <Reset api={api} step={step} go={setStep} />;
      break;
    case 'pin':
      panel = <PinOffer step={step} />;
      break;
  }

  // Stage 5: the form sits in the L-shaped frame around the logo piece (ui/authframe.tsx); the tagline is gone.
  const title =
    step.name === 'pin'
      ? step.after === 'reset'
        ? 'Your new password is saved'
        : 'Your email is confirmed'
      : { signin: 'Sign in', register: 'Create an account', verify: 'Confirm your email', forgot: 'Forgot password', reset: 'Choose a new password' }[step.name];

  return (
    <ScrollView style={{ flex: 1, backgroundColor: c.bg }} contentContainerStyle={[s.body, { paddingTop: insets.top + 24 }]} keyboardShouldPersistTaps="handled">
      {app.session && !app.session.token && step.name === 'signin' ? (
        <Notice kind="warn">Please sign in again (the sign-in ended or the address changed). Your changes are still on this phone.</Notice>
      ) : null}
      <AuthFrame title={title}>{panel}</AuthFrame>
      <Gap />
      {step.name !== 'pin' ? (
        <Card style={{ padding: 16 }}>
          <FoldTitle title="Server settings" open={serverOpen} onToggle={setChoice} />
          {serverOpen ? (
            <>
              {unreachable && !check ? <Notice kind="warn">{"Can't reach NAMI at this address right now. Check the address, then try again."}</Notice> : null}
              <Field
                label="Server address"
                value={url}
                onChangeText={(v) => {
                  setUrl(v);
                  setCheck(null); // the last check was for the old address
                }}
                autoCapitalize="none"
                keyboardType="url"
                placeholder="http://192.168.1.20:8787"
                hint="Where NAMI runs. Saved on this phone after you sign in."
              />
              {check ? <Notice kind={check.kind}>{check.text}</Notice> : null}
              <Actions>
                <Button title="Check address" kind="secondary" small onPress={checkAddress} busy={checking} disabled={checking} />
              </Actions>
            </>
          ) : null}
        </Card>
      ) : null}
    </ScrollView>
  );
}

type ApiFor = () => Promise<{ url: string; api: PhoneApi }>;

// ---- sign in ---------------------------------------------------------------------

function SignIn({ api, start, go }: { api: ApiFor; start?: string; go: Go }) {
  const app = useApp();
  const [identifier, setIdentifier] = useState(start ?? '');
  const [mode, setMode] = useState<'password' | 'pin'>('password');
  const [secret, setSecret] = useState('');
  const [problem, setProblem] = useState<'not_verified' | 'not_registered' | null>(null);
  /** The right password of a sign-up still waiting for its code (confirming needs it too). */
  const [pending, setPending] = useState('');
  const b = useBusy();
  const email = identifier.includes('@') ? identifier.trim() : '';

  function submit() {
    setProblem(null);
    if (!identifier.trim()) return b.setError('Enter your email or username.');
    if (!secret) return b.setError(mode === 'pin' ? 'Enter your 6-digit PIN.' : 'Enter your password.');
    const typed = secret;
    void b.run(async () => {
      const { url, api: a } = await api();
      try {
        const signed = await a.login(identifier, mode === 'pin' ? { pin: typed } : { password: typed });
        await app.begin(url, signed);
      } catch (e) {
        if (e instanceof ApiError && (e.code === 'not_verified' || e.code === 'not_registered')) setProblem(e.code);
        if (e instanceof ApiError && e.code === 'not_verified') setPending(typed);
        setSecret('');
        throw e;
      }
    });
  }

  return (
    <>
      <Field label="Email or username" value={identifier} onChangeText={setIdentifier} autoCapitalize="none" keyboardType="email-address" autoComplete="username" />
      <Choice
        options={[
          { value: 'password', label: 'Password' },
          { value: 'pin', label: 'PIN' },
        ]}
        value={mode}
        onChange={(m) => {
          setMode(m);
          setSecret('');
        }}
      />
      {/* The keys make each box a new one, so switching starts hidden again (the eye in Field). */}
      {mode === 'password' ? (
        <Field key="password" label="Password" value={secret} onChangeText={setSecret} secure autoCapitalize="none" autoComplete="current-password" />
      ) : (
        <Field
          key="pin"
          label="PIN"
          value={secret}
          onChangeText={(v) => setSecret(v.replace(/\D/g, ''))}
          secure
          keyboardType="number-pad"
          maxLength={6}
          hint="The 6-digit PIN from Settings. 5 wrong PINs lock it until you sign in with your password."
        />
      )}
      {b.error ? <Notice kind="err">{b.error}</Notice> : null}
      {problem === 'not_verified' ? <Button title="Enter the code from the email" kind="secondary" onPress={() => go({ name: 'verify', email, delivery: null, password: pending || undefined })} /> : null}
      {problem === 'not_registered' ? <Button title="Create an account with this email" kind="secondary" onPress={() => go({ name: 'register', email })} /> : null}
      <Gap size={8} />
      <Actions>
        <Button title="Sign in" onPress={submit} busy={b.busy} disabled={b.busy} />
      </Actions>
      <View style={s.links}>
        <TextLink title="Create an account" onPress={() => go({ name: 'register', email })} />
        <TextLink title="Forgot password?" onPress={() => go({ name: 'forgot', email })} />
      </View>
    </>
  );
}

// ---- create an account -------------------------------------------------------------

/** Personal details (also in Settings): names, birth date with the age, mobile, address. */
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
      <Field label="First name" value={form.first_name} onChangeText={(v) => set({ first_name: v })} error={errors.first_name} autoCapitalize="words" autoComplete="name-given" />
      <Field label="Middle name (optional)" value={form.middle_name} onChangeText={(v) => set({ middle_name: v })} error={errors.middle_name} autoCapitalize="words" autoComplete="name-middle" />
      <Field label="Last name" value={form.last_name} onChangeText={(v) => set({ last_name: v })} error={errors.last_name} autoCapitalize="words" autoComplete="name-family" />
      <Field label="Suffix (optional)" value={form.suffix} onChangeText={(v) => set({ suffix: v })} error={errors.suffix} hint="Jr., Sr., II, III" autoComplete="name-suffix" />
      <Field
        label="Birth date (YYYY-MM-DD)"
        value={form.birth_date}
        onChangeText={(v) => set({ birth_date: v.trim() })}
        error={errors.birth_date}
        keyboardType="numbers-and-punctuation"
        autoCapitalize="none"
        placeholder="1990-05-15"
        maxLength={10}
        hint={age !== null ? `Age: ${age}` : undefined}
        autoComplete="birthdate-full"
      />
      <Field label="Mobile number (optional)" value={form.mobile_number} onChangeText={(v) => set({ mobile_number: v })} error={errors.mobile_number} keyboardType="phone-pad" placeholder="0917 123 4567" autoComplete="tel" />
      <Field label="Address (optional)" value={form.address} onChangeText={(v) => set({ address: v })} error={errors.address} autoComplete="street-address" />
    </>
  );
}

function Register({ api, email, go }: { api: ApiFor; email?: string; go: Go }) {
  const [form, setForm] = useState<RegisterForm>(() => ({ ...emptyRegisterForm(), email: email ?? '' }));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const b = useBusy();
  const today = todayLocal();
  const set = (patch: Partial<RegisterForm>) => setForm((f) => ({ ...f, ...patch }));

  function submit() {
    const r = registerValues(form, today);
    if (!r.ok) {
      setErrors(r.errors);
      b.setError('Check the fields marked in red.');
      return;
    }
    setErrors({});
    void b.run(async () => {
      try {
        const sent = await (await api()).api.register(r.values);
        go({ name: 'verify', email: sent.email, delivery: sent.delivery, password: r.values.password });
      } catch (e) {
        if (e instanceof ApiError && e.code === 'email_taken') setErrors({ email: e.message });
        else if (e instanceof ApiError && e.code === 'username_taken') setErrors({ username: e.message });
        else setErrors(serverFieldErrors(e));
        throw e;
      }
    });
  }

  return (
    <>
      <T muted style={{ fontSize: 13, marginBottom: 8 }}>
        You confirm your email with a code before the first sign-in.
      </T>
      <Field label="Email" value={form.email} onChangeText={(v) => set({ email: v })} error={errors.email} autoCapitalize="none" keyboardType="email-address" autoComplete="email" />
      <Field
        label="Username (optional)"
        value={form.username}
        onChangeText={(v) => set({ username: v })}
        error={errors.username}
        autoCapitalize="none"
        hint="To sign in without typing the email."
        autoComplete="username-new"
      />
      <Field
        label="Password"
        value={form.password}
        onChangeText={(v) => set({ password: v })}
        error={errors.password}
        secure
        autoCapitalize="none"
        hint="At least 8 characters, with a letter and a digit."
        autoComplete="password-new"
      />
      <Field label="Password again" value={form.confirm} onChangeText={(v) => set({ confirm: v })} error={errors.confirm} secure autoCapitalize="none" autoComplete="password-new" />
      <H2>Personal details</H2>
      <PersonalFields form={form} set={set} errors={errors} today={today} />
      {b.error ? <Notice kind="err">{b.error}</Notice> : null}
      <Actions>
        <Button title="Create account" onPress={submit} busy={b.busy} disabled={b.busy} />
      </Actions>
      <View style={s.links}>
        <TextLink title="Already have an account? Sign in" onPress={() => go({ name: 'signin', identifier: form.email })} />
      </View>
    </>
  );
}

// ---- confirm the email --------------------------------------------------------------

/**
 * Where the code went: one short line, and the code-file details folded
 * under "Where's my code?" (final look; the texts are the shared codeHelp).
 */
function CodeWhere({ email, delivery }: { email: string; delivery: Delivery | null }) {
  const help = codeHelp(email, delivery);
  const [open, setOpen] = useState(false);
  return (
    <>
      <Notice kind="info">{help.line}</Notice>
      {help.where ? (
        <View style={{ marginBottom: 8 }}>
          <FoldTitle title={CODE_HELP_TITLE} open={open} onToggle={setOpen} />
          {open ? (
            <T muted style={{ fontSize: 13 }}>
              {help.where}
            </T>
          ) : null}
        </View>
      ) : null}
    </>
  );
}

function Verify({ api, step, go }: { api: ApiFor; step: Extract<Step, { name: 'verify' }>; go: Go }) {
  const [email, setEmail] = useState(step.email);
  const [code, setCode] = useState('');
  const [typedPassword, setTypedPassword] = useState('');
  const [delivery, setDelivery] = useState<Delivery | null>(step.delivery);
  const [info, setInfo] = useState<string | null>(null);
  const b = useBusy();
  // Confirming needs the password chosen at sign-up; asked only when this screen does not have it.
  const password = step.password ?? typedPassword;

  function submit() {
    setInfo(null);
    const bad = checkEmail(email) ?? checkCode(code) ?? (password ? null : 'Enter the password you chose when you signed up.');
    if (bad) return b.setError(bad);
    void b.run(async () => {
      const { url, api: a } = await api();
      const signed = await a.verifyEmail(email, code, password);
      go({ name: 'pin', url, signed, password });
    });
  }

  function resend() {
    setInfo(null);
    const bad = checkEmail(email);
    if (bad) return b.setError(bad);
    void b.run(async () => {
      const sent = await (await api()).api.resendCode(email);
      setDelivery(sent.delivery);
      setInfo('If this email is waiting to be confirmed, a new code is on its way. Older codes stop working.');
    });
  }

  return (
    <>
      {step.email ? <CodeWhere email={email} delivery={delivery} /> : null}
      {!step.email ? <Field label="Email" value={email} onChangeText={setEmail} autoCapitalize="none" keyboardType="email-address" autoComplete="email" /> : null}
      <Field label="6-digit code" value={code} onChangeText={(v) => setCode(v.replace(/\D/g, ''))} keyboardType="number-pad" maxLength={6} autoComplete="sms-otp" />
      {step.password === undefined ? (
        <Field
          label="Your password"
          value={typedPassword}
          onChangeText={setTypedPassword}
          secure
          autoCapitalize="none"
          hint="The one you chose when you signed up."
          autoComplete="current-password"
        />
      ) : null}
      {b.error ? <Notice kind="err">{b.error}</Notice> : null}
      {info ? <Notice kind="info">{info}</Notice> : null}
      <Actions>
        <Button title="Confirm" onPress={submit} busy={b.busy} disabled={b.busy} />
      </Actions>
      <View style={s.links}>
        <TextLink title="Send a new code" onPress={resend} disabled={b.busy} />
        <TextLink title="Back to sign in" onPress={() => go({ name: 'signin', identifier: email })} />
      </View>
    </>
  );
}

// ---- forgot password ------------------------------------------------------------------

function Forgot({ api, email: start, go }: { api: ApiFor; email?: string; go: Go }) {
  const [email, setEmail] = useState(start ?? '');
  const b = useBusy();
  function submit() {
    const bad = checkEmail(email);
    if (bad) return b.setError(bad);
    void b.run(async () => {
      const sent = await (await api()).api.forgotPassword(email);
      go({ name: 'reset', email: sent.email, delivery: sent.delivery });
    });
  }
  return (
    <>
      <T muted style={{ fontSize: 13, marginBottom: 8 }}>
        We send a code to your email. With it you choose a new password; other devices are signed out.
      </T>
      <Field label="Email" value={email} onChangeText={setEmail} autoCapitalize="none" keyboardType="email-address" autoComplete="email" />
      {b.error ? <Notice kind="err">{b.error}</Notice> : null}
      <Actions>
        <Button title="Send the code" onPress={submit} busy={b.busy} disabled={b.busy} />
      </Actions>
      <View style={s.links}>
        <TextLink title="Back to sign in" onPress={() => go({ name: 'signin', identifier: email })} />
      </View>
    </>
  );
}

function Reset({ api, step, go }: { api: ApiFor; step: Extract<Step, { name: 'reset' }>; go: Go }) {
  const app = useApp();
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [delivery, setDelivery] = useState<Delivery>(step.delivery);
  const [info, setInfo] = useState<string | null>(null);
  const b = useBusy();

  function submit() {
    setInfo(null);
    const next: Record<string, string> = {};
    const codeError = checkCode(code);
    if (codeError) next.code = codeError;
    const pwError = checkPassword(password, { email: step.email });
    if (pwError) next.password = pwError;
    else if (confirm !== password) next.confirm = 'The two passwords are not the same';
    setErrors(next);
    if (Object.keys(next).length) return;
    void b.run(async () => {
      const { url, api: a } = await api();
      try {
        const done = await a.resetPassword(step.email, code, password);
        // The reset removed the PIN: say so, and offer a new one (garp-stage4 S2).
        if (done.pin_removed) go({ name: 'pin', url, signed: done, password, after: 'reset' });
        else await app.begin(url, done);
      } catch (e) {
        // The API checks more than this screen can (a password equal to the username).
        setErrors(serverFieldErrors(e));
        throw e;
      }
    });
  }

  function resend() {
    setInfo(null);
    void b.run(async () => {
      const sent = await (await api()).api.forgotPassword(step.email);
      setDelivery(sent.delivery);
      setInfo('A new code is on its way. Older codes stop working.');
    });
  }

  return (
    <>
      <CodeWhere email={step.email} delivery={delivery} />
      <Field label="6-digit code" value={code} onChangeText={(v) => setCode(v.replace(/\D/g, ''))} error={errors.code} keyboardType="number-pad" maxLength={6} autoComplete="sms-otp" />
      <Field
        label="New password"
        value={password}
        onChangeText={setPassword}
        error={errors.password}
        secure
        autoCapitalize="none"
        hint="At least 8 characters, with a letter and a digit."
        autoComplete="password-new"
      />
      <Field label="New password again" value={confirm} onChangeText={setConfirm} error={errors.confirm} secure autoCapitalize="none" autoComplete="password-new" />
      {b.error ? <Notice kind="err">{b.error}</Notice> : null}
      {info ? <Notice kind="info">{info}</Notice> : null}
      <Actions>
        <Button title="Save and sign in" onPress={submit} busy={b.busy} disabled={b.busy} />
      </Actions>
      <View style={s.links}>
        <TextLink title="Send a new code" onPress={resend} disabled={b.busy} />
        <TextLink title="Back to sign in" onPress={() => go({ name: 'signin', identifier: step.email })} />
      </View>
    </>
  );
}

// ---- optional PIN right after confirming -------------------------------------------------

/** Checks a new PIN typed twice (and the password when it is asked for). */
export function pinErrors(pin: string, confirm: string, password: string | null): Record<string, string> {
  const errors: Record<string, string> = {};
  if (password !== null && !password) errors.password = 'Enter your password';
  const pinError = checkPin(pin);
  if (pinError) errors.pin = pinError;
  else if (confirm !== pin) errors.confirm = 'The two PINs are not the same';
  return errors;
}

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
    <>
      <Field
        label="New PIN (6 digits)"
        value={pin}
        onChangeText={(v) => setPin(v.replace(/\D/g, ''))}
        error={errors.pin}
        secure
        keyboardType="number-pad"
        maxLength={6}
        hint="Not 111111 or 123456."
      />
      <Field label="PIN again" value={confirm} onChangeText={(v) => setConfirm(v.replace(/\D/g, ''))} error={errors.confirm} secure keyboardType="number-pad" maxLength={6} />
    </>
  );
}

function PinOffer({ step }: { step: Extract<Step, { name: 'pin' }> }) {
  const app = useApp();
  const [pin, setPin] = useState('');
  const [confirm, setConfirm] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const b = useBusy();
  const askPassword = !step.password;

  function save() {
    const next = pinErrors(pin, confirm, askPassword ? password : null);
    setErrors(next);
    if (Object.keys(next).length) return;
    void b.run(async () => {
      const token = step.signed.access_token;
      const { user } = await new PhoneApi({ baseUrl: step.url, token: () => token }).setPin(step.password ?? password, pin);
      await app.begin(step.url, { ...step.signed, user: { ...step.signed.user, ...user } });
    });
  }

  return (
    <>
      {step.after === 'reset' ? (
        <Notice kind="info">
          Your PIN was removed with the password reset, so it no longer signs in. Set a new one now, or skip and set it later in Settings.
        </Notice>
      ) : null}
      <T style={{ marginBottom: 8 }}>
        Set up a 6-digit PIN for quicker sign-in (optional). You can then sign in with your email or username and either the PIN or the password, on
        any device. 5 wrong PINs lock PIN sign-in until you sign in with your password.
      </T>
      {askPassword ? <Field label="Your password" value={password} onChangeText={setPassword} error={errors.password} secure autoCapitalize="none" autoComplete="current-password" /> : null}
      <PinFields pin={pin} confirm={confirm} setPin={setPin} setConfirm={setConfirm} errors={errors} />
      {b.error ? <Notice kind="err">{b.error}</Notice> : null}
      <Actions>
        <Button title="Set the PIN" onPress={save} busy={b.busy} disabled={b.busy} />
        <Button title="Skip for now" kind="secondary" onPress={() => void b.run(() => app.begin(step.url, step.signed))} disabled={b.busy} />
      </Actions>
      <T muted style={{ fontSize: 13, marginTop: 8 }}>
        You can set, change or remove the PIN later in Settings.
      </T>
    </>
  );
}

const s = StyleSheet.create({
  body: { padding: 16, paddingBottom: 40 },
  links: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: 8, marginTop: 8 },
});
