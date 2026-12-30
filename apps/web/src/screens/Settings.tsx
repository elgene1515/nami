// Settings (stage 4): who is signed in, personal details, PIN sign-in, the
// theme, sync issues (final look: the way in to Sync issues, with its count),
// sign out.
import { ageOn, fullName, profileToForm, profileValues, todayLocal, type ProfileForm } from '@nami/shared';
import { initials } from '@nami/shared/design';
import { useState, type FormEvent } from 'react';
import { ApiRequestError } from '../api/client';
import type { User } from '../api/types';
import { Icon } from '../charts';
import { errorText, useApp, useConflicts, useLoad } from '../context';
import { PasswordInput } from '../password';
import { THEME_LABEL, type ThemeChoice } from '../theme';
import { Field, FormButtons, Loading, Notice, Segmented, Sheet } from '../ui';
import { PersonalFields, PinFields, pinErrors } from './Auth';

/** `onSignOut` asks first ("Sign out of NAMI?", 2026-12-26); it gets the button, so focus can go back to it on Cancel. */
export function SettingsScreen({ theme, onTheme, onSignOut }: { theme: ThemeChoice; onTheme: (c: ThemeChoice) => void; onSignOut: (from: HTMLElement | null) => void }) {
  const { api, user: stored } = useApp();
  const issues = useConflicts().length;
  // The newest details from the API (a sign-in saved by an older page has only the name and email).
  const me = useLoad(() => api.me(), []);
  const user: User = me.data?.user ?? stored;
  const name = user.display_name?.trim() || user.email;
  const [editing, setEditing] = useState<'details' | 'pin' | 'remove-pin' | null>(null);
  const today = todayLocal();

  return (
    <section>
      <div className="screen-head">
        <h1>Settings</h1>
      </div>
      <div className="dash">
        <section className="chart-card">
          <h2>Account</h2>
          <div className="drawer-user" style={{ padding: '0.5rem 0', border: 0 }}>
            <span className="avatar big" aria-hidden="true">
              {initials(name)}
            </span>
            <span className="grow">
              <span className="name">{name}</span>
              {name !== user.email ? <span className="muted small"> {user.email}</span> : null}
            </span>
          </div>
          <button className="ghost" onClick={(e) => onSignOut(e.currentTarget)}>
            Sign out
          </button>
        </section>

        <section className="chart-card">
          <h2>Your details</h2>
          <Loading error={me.error} loading={me.loading && !me.data} />
          <dl className="details">
            <dt>Full name</dt>
            <dd>{fullName(user) || <span className="muted">Not set</span>}</dd>
            <dt>Username</dt>
            <dd>{user.username || <span className="muted">None (sign in with the email)</span>}</dd>
            <dt>Email</dt>
            <dd>{user.email}</dd>
            <dt>Birth date</dt>
            <dd>{user.birth_date ? `${user.birth_date} (age ${ageOn(user.birth_date, today)})` : <span className="muted">Not set</span>}</dd>
            <dt>Mobile number</dt>
            <dd>{user.mobile_number || <span className="muted">Not set</span>}</dd>
            <dt>Address</dt>
            <dd>{user.address || <span className="muted">Not set</span>}</dd>
          </dl>
          <button className="ghost" onClick={() => setEditing('details')} disabled={!me.data}>
            Edit details
          </button>
        </section>

        <section className="chart-card">
          <h2>PIN sign-in</h2>
          {user.pin_locked ? (
            <Notice kind="warn">PIN sign-in is locked after 5 wrong PINs. Sign in once with your password to unlock it.</Notice>
          ) : (
            <p>{user.has_pin ? 'On: you can sign in with your email or username and your 6-digit PIN.' : 'Off: you sign in with your password.'}</p>
          )}
          <div className="inline">
            <button className="ghost" onClick={() => setEditing('pin')} disabled={!me.data}>
              {user.has_pin ? 'Change PIN' : 'Set up a PIN'}
            </button>
            {user.has_pin ? (
              <button className="ghost danger" onClick={() => setEditing('remove-pin')} disabled={!me.data}>
                Remove PIN
              </button>
            ) : null}
          </div>
          <p className="muted small">Both need your password. Forgot it? Sign out and use "Forgot password".</p>
        </section>

        <section className="chart-card">
          <h2>Appearance</h2>
          <Segmented
            label="Theme"
            value={theme}
            options={(['system', 'light', 'dark'] as const).map((c) => ({ value: c, label: THEME_LABEL[c] }))}
            onChange={onTheme}
          />
          <p className="muted small">Kept in this browser. "System default" follows your device's light or dark setting.</p>
        </section>
        <section className="chart-card">
          <h2>Sync</h2>
          <a className="settings-row" href="#/sync">
            <Icon name="sync" size={18} />
            <span className="grow">Sync issues</span>
            <span className={`badge count ${issues ? '' : 'zero'}`}>{issues}</span>
          </a>
          <p className="muted small">
            {issues ? `${issues} ${issues === 1 ? 'change needs' : 'changes need'} your review.` : 'Nothing needs your review.'}
          </p>
        </section>
      </div>
      {editing === 'details' ? <DetailsSheet user={user} onClose={() => setEditing(null)} onSaved={me.reload} /> : null}
      {editing === 'pin' || editing === 'remove-pin' ? (
        <PinSheet remove={editing === 'remove-pin'} change={Boolean(user.has_pin)} onClose={() => setEditing(null)} onSaved={me.reload} />
      ) : null}
    </section>
  );
}

function DetailsSheet({ user, onClose, onSaved }: { user: User; onClose: () => void; onSaved: () => void }) {
  const { api, setUser, notify } = useApp();
  const [form, setForm] = useState<ProfileForm>(() => profileToForm(user));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const today = todayLocal();
  const set = (patch: Partial<ProfileForm>) => setForm((f) => ({ ...f, ...patch }));

  async function submit(e: FormEvent) {
    e.preventDefault();
    const r = profileValues(form, today);
    if (!r.ok) {
      setErrors(r.errors);
      return;
    }
    setErrors({});
    setError(null);
    setBusy(true);
    try {
      setUser(await api.updateProfile(r.values));
      notify('Your details are saved.');
      onSaved();
      onClose();
    } catch (err) {
      if (err instanceof ApiRequestError && err.code === 'username_taken') setErrors({ username: err.message });
      else setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet title="Your details" onClose={onClose} busy={busy}>
      <form onSubmit={submit} noValidate>
        <Field label="Username (optional)" error={errors.username} hint="Letters, digits, dots, dashes or underscores. Empty: sign in with the email only.">
          {(id) => <input id={id} value={form.username} onChange={(e) => set({ username: e.target.value })} autoCapitalize="none" spellCheck={false} autoComplete="username" />}
        </Field>
        <PersonalFields form={form} set={set} errors={errors} today={today} />
        <p className="muted small">The email ({user.email}) cannot be changed here.</p>
        {error ? <Notice kind="error">{error}</Notice> : null}
        <FormButtons busy={busy} onCancel={onClose} />
      </form>
    </Sheet>
  );
}

function PinSheet({ remove, change, onClose, onSaved }: { remove: boolean; change: boolean; onClose: () => void; onSaved: () => void }) {
  const { api, setUser, notify } = useApp();
  const [password, setPassword] = useState('');
  const [pin, setPin] = useState('');
  const [confirm, setConfirm] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const next = remove ? (password ? {} : { password: 'Enter your password' }) : pinErrors(pin, confirm, password);
    setErrors(next);
    if (Object.keys(next).length) return;
    setError(null);
    setBusy(true);
    try {
      setUser(remove ? await api.removePin(password) : await api.setPin(password, pin));
      notify(remove ? 'PIN sign-in is off.' : change ? 'Your PIN is changed.' : 'PIN sign-in is on.');
      onSaved();
      onClose();
    } catch (err) {
      setError(errorText(err));
      setPassword('');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet title={remove ? 'Remove the PIN' : change ? 'Change the PIN' : 'Set up a PIN'} onClose={onClose} busy={busy}>
      <form onSubmit={submit} noValidate>
        <Field label="Your password" error={errors.password}>
          {(id) => <PasswordInput id={id} value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" autoFocus />}
        </Field>
        {remove ? (
          <p className="muted small">After this you sign in with your password only. You can set up a PIN again later.</p>
        ) : (
          <PinFields pin={pin} confirm={confirm} setPin={setPin} setConfirm={setConfirm} errors={errors} />
        )}
        {error ? <Notice kind="error">{error}</Notice> : null}
        <FormButtons busy={busy} onCancel={onClose} submit={remove ? 'Remove PIN' : 'Save PIN'} />
      </form>
    </Sheet>
  );
}
