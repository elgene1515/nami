// Settings: sync status, "Sync now" and the way in to Sync issues (final look:
// with its count), the choices after a server reset, the server address (saved
// on the phone), the theme, the account (personal details and PIN sign-in,
// stage 4 part B), and sign-out.
import { ageOn, fullName, profileToForm, profileValues, todayLocal, type ProfileForm } from '@nami/shared';
import { useEffect, useState } from 'react';
import { Alert } from 'react-native';
import { ApiError, type User } from '../sync/api';
import { useApp, useData } from '../state/AppContext';
import { useNav } from '../state/nav';
import { getState } from '../db/state';
import { unsyncedChanges } from '../sync/reset';
import { ENTITY_LABEL, errorText, when } from '../ui/format';
import { Actions, Badge, Button, Card, Choice, Field, Gap, H2, Notice, Row, Screen, Sheet, T } from '../ui/kit';
import { askSignOut } from '../ui/signout';
import { THEME_CHOICES, useTheme } from '../ui/theme';
import { syncLine } from './common';
import { PersonalFields, PinFields, pinErrors } from './SignIn';

export function SettingsScreen() {
  const app = useApp();
  const nav = useNav();
  const theme = useTheme();
  const issues = app.status?.conflicts ?? 0;
  const [url, setUrl] = useState(app.apiUrl ?? '');
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ kind: 'info' | 'err'; text: string } | null>(null);
  const unsynced = useData((db) => unsyncedChanges(db));
  const device = useData((db) => getState(db, 'device_id'));
  const problem = app.status?.problem ?? null;
  const [editing, setEditing] = useState<'details' | 'pin' | 'remove-pin' | null>(null);
  const user = app.session?.user;
  const signedIn = Boolean(app.session?.token);
  const today = todayLocal();

  // The newest details from the API (a sign-in saved by an older version has
  // only the name and email). Once each time Settings opens; editing waits
  // for them, so the form starts from what the server has.
  const account = app.account;
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    if (signedIn) {
      account((api) => api.me())
        .then(() => setLoaded(true))
        .catch(() => {});
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signedIn]);

  async function run(label: string, f: () => Promise<unknown>, done?: string) {
    setBusy(label);
    setMessage(null);
    try {
      await f();
      if (done) setMessage({ kind: 'info', text: done });
    } catch (e) {
      setMessage({ kind: 'err', text: errorText(e) });
    } finally {
      setBusy(null);
    }
  }

  /** "Upload this phone's data" asks first and says what happens to the open sync issues (Garp's review, N2). */
  function upload() {
    const issues = app.status?.conflicts ?? 0;
    const held =
      issues > 0
        ? ` The ${issues} open sync issue${issues === 1 ? ' is' : 's are'} closed: the records go up as this phone shows them now, and the change${issues === 1 ? '' : 's'} held in ${issues === 1 ? 'it is' : 'them are'} dropped.`
        : '';
    Alert.alert("Upload this phone's data?", `Every record on this phone is sent to the new server (meant for a fresh, empty one).${held}`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Upload', onPress: () => void run('upload', () => app.phone!.engine.uploadThisPhone(), 'Uploaded.') },
    ]);
  }

  function downloadFresh() {
    const lost = unsynced.reduce((n, u) => n + u.count, 0);
    const list = unsynced.map((u) => `${u.count} ${ENTITY_LABEL[u.entity] ?? u.entity} ${u.op}`).join(', ');
    Alert.alert(
      'Download fresh?',
      lost > 0 ? `This phone's data is replaced by the server's. These changes were not synced and will be lost: ${list}.` : "This phone's data is replaced by the server's.",
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Download fresh', style: 'destructive', onPress: () => void run('fresh', () => app.phone!.engine.downloadFresh(), 'Downloaded again.') },
      ],
    );
  }

  return (
    <Screen title="Settings">
      <H2>Sync</H2>
      <Card style={{ padding: 14 }}>
        <T>{syncLine(app.status)}</T>
        <Row
          title="Sync issues"
          subtitle={issues ? `${issues} ${issues === 1 ? 'change needs' : 'changes need'} your review` : 'Nothing needs your review'}
          onPress={() => nav.setTab('issues')}
          right={<Badge kind={issues ? 'review' : 'muted'}>{String(issues)}</Badge>}
        />
        {problem ? <Notice kind={problem.kind === 'offline' ? 'info' : 'warn'}>{problem.message}</Notice> : null}
        {problem?.kind === 'dataset_changed' ? (
          <>
            <Gap size={8} />
            <T muted style={{ fontSize: 13 }}>
              Upload: every record on this phone is sent to the new server (meant for a fresh, empty one). Download fresh: this phone takes the
              new server's data.
            </T>
            <Gap size={8} />
            <Actions>
              <Button title="Upload this phone's data" onPress={upload} busy={busy === 'upload'} disabled={busy !== null} />
              <Button title="Download fresh" kind="secondary" onPress={downloadFresh} busy={busy === 'fresh'} disabled={busy !== null} />
            </Actions>
          </>
        ) : null}
        {problem?.kind === 'resync_required' ? (
          <>
            <Gap size={8} />
            <T muted style={{ fontSize: 13 }}>
              This phone still has changes that are not on the server (or open sync issues). Resolve the sync issues, then tap Sync now: the
              phone sends its changes and downloads everything again on its own. Or download fresh now and lose them.
            </T>
            <Gap size={8} />
            <Actions>
              <Button title="Download fresh" onPress={downloadFresh} busy={busy === 'fresh'} disabled={busy !== null} />
            </Actions>
          </>
        ) : null}
        <Gap size={8} />
        <Actions>
          <Button title="Sync now" onPress={() => void run('sync', () => app.syncNow())} busy={busy === 'sync' || app.status?.running} disabled={busy !== null} />
        </Actions>
      </Card>

      <H2>Server address</H2>
      <Card style={{ padding: 14 }}>
        <Field
          label="Address"
          value={url}
          onChangeText={setUrl}
          autoCapitalize="none"
          keyboardType="url"
          placeholder="http://192.168.1.20:8787"
          hint="Where NAMI runs. Saved on this phone; a new address asks you to sign in again (your data stays)."
        />
        <Actions>
          <Button
            title="Check"
            kind="secondary"
            onPress={() =>
              void run('check', async () => {
                await app.checkApi(url);
                setMessage({ kind: 'info', text: 'Connected to NAMI.' });
              })
            }
            busy={busy === 'check'}
            disabled={busy !== null}
          />
          <Button title="Save address" onPress={() => void run('save', () => app.changeApiUrl(url), 'Saved.')} busy={busy === 'save'} disabled={busy !== null} />
        </Actions>
      </Card>

      <H2>Theme</H2>
      <Card style={{ padding: 14 }}>
        <Choice options={THEME_CHOICES} value={theme.choice} onChange={(t) => app.setTheme(t)} />
        <T muted style={{ fontSize: 13 }}>
          {theme.choice === 'system' ? `Follows the phone's setting (now ${theme.scheme}).` : `Always ${theme.choice}.`}
        </T>
      </Card>

      {message ? <Notice kind={message.kind}>{message.text}</Notice> : null}

      <H2>Your details</H2>
      <Card style={{ padding: 14 }}>
        <Detail label="Full name" value={user ? fullName(user) : ''} />
        <Detail label="Username" value={user?.username ?? ''} empty="None (sign in with the email)" />
        <Detail label="Email" value={user?.email ?? ''} />
        <Detail label="Birth date" value={user?.birth_date ? `${user.birth_date} (age ${ageOn(user.birth_date, today)})` : ''} />
        <Detail label="Mobile number" value={user?.mobile_number ?? ''} />
        <Detail label="Address" value={user?.address ?? ''} />
        <Gap size={8} />
        <Actions>
          <Button title="Edit details" kind="secondary" onPress={() => setEditing('details')} disabled={!signedIn || !loaded} />
        </Actions>
        {!signedIn ? (
          <T muted style={{ fontSize: 13 }}>
            Sign in again to change your details.
          </T>
        ) : null}
      </Card>

      <H2>PIN sign-in</H2>
      <Card style={{ padding: 14 }}>
        {user?.pin_locked ? (
          <Notice kind="warn">PIN sign-in is locked after 5 wrong PINs. Sign in once with your password to unlock it.</Notice>
        ) : (
          <T>{user?.has_pin ? 'On: you can sign in with your email or username and your 6-digit PIN.' : 'Off: you sign in with your password.'}</T>
        )}
        <Gap size={8} />
        <Actions>
          <Button title={user?.has_pin ? 'Change PIN' : 'Set up a PIN'} kind="secondary" onPress={() => setEditing('pin')} disabled={!signedIn} />
          {user?.has_pin ? <Button title="Remove PIN" kind="danger" onPress={() => setEditing('remove-pin')} disabled={!signedIn} /> : null}
        </Actions>
        <T muted style={{ fontSize: 13, marginTop: 6 }}>
          Both need your password. Forgot it? Sign out and use "Forgot password?".
        </T>
      </Card>

      <H2>Account</H2>
      <Card style={{ padding: 14 }}>
        <T>{app.session?.user.email ?? ''}</T>
        <T muted style={{ fontSize: 13, marginTop: 4 }}>
          {`Last sync ${app.status?.lastOkAt ? when(app.status.lastOkAt) : 'not yet'} · device ${device ? device.slice(-8) : 'new'}`}
        </T>
        <Gap size={8} />
        <Actions>
          <Button
            title="Sign out"
            kind="danger"
            onPress={() => askSignOut(() => void app.signOut())}
          />
        </Actions>
      </Card>
      {user ? <DetailsSheet visible={editing === 'details'} user={user} onClose={() => setEditing(null)} /> : null}
      <PinSheet visible={editing === 'pin' || editing === 'remove-pin'} remove={editing === 'remove-pin'} change={Boolean(user?.has_pin)} onClose={() => setEditing(null)} />
    </Screen>
  );
}

function Detail({ label, value, empty = 'Not set' }: { label: string; value: string; empty?: string }) {
  return (
    <>
      <T muted style={{ fontSize: 13, marginTop: 6 }}>
        {label}
      </T>
      <T muted={!value}>{value || empty}</T>
    </>
  );
}

function DetailsSheet({ visible, user, onClose }: { visible: boolean; user: User; onClose: () => void }) {
  const app = useApp();
  const [form, setForm] = useState<ProfileForm>(() => profileToForm(user));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const today = todayLocal();
  const set = (patch: Partial<ProfileForm>) => setForm((f) => ({ ...f, ...patch }));

  // Start from the stored details each time the sheet opens.
  useEffect(() => {
    if (visible) {
      setForm(profileToForm(user));
      setErrors({});
      setError(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  async function save() {
    const r = profileValues(form, today);
    if (!r.ok) {
      setErrors(r.errors);
      return;
    }
    setErrors({});
    setError(null);
    setBusy(true);
    try {
      await app.account((api) => api.updateProfile(r.values));
      app.notify('Your details are saved.');
      onClose();
    } catch (e) {
      if (e instanceof ApiError && e.code === 'username_taken') setErrors({ username: e.message });
      else setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet visible={visible} title="Your details" onClose={onClose}>
      <Field
        label="Username (optional)"
        value={form.username}
        onChangeText={(v) => set({ username: v })}
        error={errors.username}
        autoCapitalize="none"
        hint="Letters, digits, dots, dashes or underscores. Empty: sign in with the email only."
        autoComplete="username"
      />
      <PersonalFields form={form} set={set} errors={errors} today={today} />
      <T muted style={{ fontSize: 13 }}>{`The email (${user.email}) cannot be changed here.`}</T>
      {error ? <Notice kind="err">{error}</Notice> : null}
      <Gap size={8} />
      <Actions>
        <Button title="Save" onPress={() => void save()} busy={busy} disabled={busy} />
        <Button title="Cancel" kind="secondary" onPress={onClose} disabled={busy} />
      </Actions>
    </Sheet>
  );
}

function PinSheet({ visible, remove, change, onClose }: { visible: boolean; remove: boolean; change: boolean; onClose: () => void }) {
  const app = useApp();
  const [password, setPassword] = useState('');
  const [pin, setPin] = useState('');
  const [confirm, setConfirm] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Nothing typed stays behind when the sheet closes and opens again.
  useEffect(() => {
    setPassword('');
    setPin('');
    setConfirm('');
    setErrors({});
    setError(null);
  }, [visible, remove]);

  async function save() {
    const next = remove ? (password ? {} : { password: 'Enter your password' }) : pinErrors(pin, confirm, password);
    setErrors(next);
    if (Object.keys(next).length) return;
    setError(null);
    setBusy(true);
    try {
      await app.account((api) => (remove ? api.removePin(password) : api.setPin(password, pin)));
      app.notify(remove ? 'PIN sign-in is off.' : change ? 'Your PIN is changed.' : 'PIN sign-in is on.');
      onClose();
    } catch (e) {
      setError(errorText(e));
      setPassword('');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet visible={visible} title={remove ? 'Remove the PIN' : change ? 'Change the PIN' : 'Set up a PIN'} onClose={onClose}>
      <Field label="Your password" value={password} onChangeText={setPassword} error={errors.password} secure autoCapitalize="none" autoComplete="current-password" />
      {remove ? (
        <T muted style={{ fontSize: 13 }}>
          After this you sign in with your password only. You can set up a PIN again later.
        </T>
      ) : (
        <PinFields pin={pin} confirm={confirm} setPin={setPin} setConfirm={setConfirm} errors={errors} />
      )}
      {error ? <Notice kind="err">{error}</Notice> : null}
      <Gap size={8} />
      <Actions>
        <Button title={remove ? 'Remove PIN' : 'Save PIN'} kind={remove ? 'danger' : 'primary'} onPress={() => void save()} busy={busy} disabled={busy} />
        <Button title="Cancel" kind="secondary" onPress={onClose} disabled={busy} />
      </Actions>
    </Sheet>
  );
}
