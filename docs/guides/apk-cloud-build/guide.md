# NAMI's APK from Expo's cloud (no Android Studio)

**First version, 2026-12-28.** Not tried yet. The facts come from Nami's own
files and Expo's public docs (checked 2026-12-28). Anything that couldn't be
confirmed is marked **(to verify)**. You do every step yourself.

This guide builds Nami's phone app as an APK on Expo's build servers (EAS
Build). You need no Android Studio, no Java and no signing setup on your PC.
It is another way to do the home guide's
[part 6, Build the APK](../home-guide.md#6-build-the-apk), not a
replacement: use whichever suits you. Do the parts in order and tick each box.

**Same NAMI either way**

- Same code, screens, design and features as the Android Studio build: the
  name NAMI, the app ID `local.nami.app`, version 0.5.0 (Android build 2),
  plain http to your PC, and no phone backups. Since 2026-12-29 the version
  is 0.6.0 (Android build 3): the title and items update needs a new APK
  that installs over the stage 5 one.
- Two things differ: **where** it is built (Expo's servers, not your PC) and
  the **signing key** (Expo makes one and keeps it for you; see step 2.2).
- **The profile matters.** Build with `--profile home`. The `online` profile
  (later, for NAMI online) leaves out plain http, so that APK can't reach the
  API on your PC.

**What you need**

- The Nami folder set up as in the home guide, parts 1 and 2 (Node 24 and
  `npm install` done).
- Internet, and a free Expo account (step 1.2).
- Git on the PC (step 1.1). It stays on this PC: no GitHub needed.
- For the first start: the API on your PC (home guide, part 3), and for the
  cable route `adb` from home guide step 4.2.
- Not needed: Android Studio, Java, or home guide steps 6.1 to 6.9.

**Parts**

1. [One-time setup](#1-one-time-setup)
2. [Build](#2-build)
3. [Install](#3-install)
4. [First start](#4-first-start)
5. [Back up the key](#5-back-up-the-key)
6. [Later versions](#6-later-versions)
7. [Switching to the online APK later](#7-switching-to-the-online-apk-later)
8. [If something goes wrong](#8-if-something-goes-wrong)
9. [Keep safe](#9-keep-safe)

---

## 1. One-time setup

Open PowerShell in the Nami folder (home guide step 2.3).

- [ ] **1.1 Check that git is installed.**
  EAS uses git to see which files belong to the project.

  ```powershell
  git --version
  ```

  You should see: `git version` and a number. If PowerShell says `git` is
  not recognized, install Git for Windows from git-scm.com (the default
  choices are fine), then open a new PowerShell window in the Nami folder
  and check again.

- [ ] **1.2 Make an Expo account.**
  The builds run under your own Expo account. Sign up at expo.dev. The free
  plan costs nothing: 15 Android builds a month, counted again from the 1st
  of each month, with no charges. Whether sign-up asks for a card: (to
  verify). Choose a strong password and keep it in your password manager.
  No command.
  You should see: you can sign in at expo.dev.

- [ ] **1.3 Install the EAS tool, from your user folder.**
  `eas` is Expo's command for cloud builds. Install it from your user
  folder, not the Nami folder: Nami's `.npmrc` has a `before=` date that
  would hold the tool back to an old version.

  ```powershell
  cd ~
  npm install --global eas-cli
  eas --version
  ```

  You should see: `added ... packages`, then `eas-cli/` and a version
  number. If PowerShell says `eas.ps1` cannot be loaded, use the fix from
  home guide step 2.1 (or type `eas.cmd` wherever this guide says `eas`).
  Then go back to the Nami folder with your own path, for example
  `cd "C:\dev\Nami"`.
  If you'd rather not install it, type `npx eas-cli@latest` wherever this
  guide says `eas` (to verify: inside the Nami folder, the `.npmrc` date may
  apply to it too).

- [ ] **1.4 Turn off Expo's usage data.**
  As in the home guide, Expo's usage data stays off. `eas` has its own
  switch, set once:

  ```powershell
  eas analytics off
  ```

  You should see: a line saying analytics are off (to verify: if it answers
  with an error, run `eas analytics --help` and use the status it lists).
  For the Expo tools that `eas` runs on your PC, part 2 starts with
  `$env:EXPO_NO_TELEMETRY = '1'`, and the `home` profile turns usage data
  off on the build server.

- [ ] **1.5 Sign in to Expo.**
  The tool needs your account to start builds.

  ```powershell
  eas login
  eas whoami
  ```

  Type your Expo email (or user name) and password when it asks, only in
  this window: never in a chat, a note or a file.
  You should see: `Logged in as ...`, then your Expo user name.

- [ ] **1.6 Keep `credentials.json` out of git.**
  Part 5 downloads your key with a file called `credentials.json`, which
  holds the key passwords. Nami's `.gitignore` doesn't list it yet. In the
  Nami folder:

  ```powershell
  notepad .gitignore
  ```

  Add this line at the end, on its own line, and save:

  ```
  credentials.json
  ```

  You should see: `credentials.json` as the last line of `.gitignore`. The
  file already keeps out `.env` files, the money data (`apps/api/.data`),
  `dev-outbox`, `android`, `*.keystore` and `*.jks`.

- [ ] **1.7 Copy the build settings into the phone app.**
  `eas.json` tells EAS how to build. Its `home` profile makes an APK file you
  install from a link (not the Play Store), keeps plain http on, and takes
  the version from `app.json`. First check that the phone app has no
  `eas.json` yet:

  ```powershell
  Test-Path apps\mobile\eas.json
  ```

  If it says `False`, copy the file:

  ```powershell
  Copy-Item docs\guides\apk-cloud-build\eas.json apps\mobile\eas.json
  ```

  If it says `True` (you made one with an `online` profile, code-and-apk
  step 5.4), don't copy over it. Open it (`notepad apps\mobile\eas.json`)
  and add the `home` block inside `"build"`, next to `online`, with a comma
  between the two blocks:

  ```json
  "home": {
    "distribution": "internal",
    "android": { "buildType": "apk" },
    "env": { "EXPO_NO_TELEMETRY": "1" }
  }
  ```

  You should see: `apps\mobile\eas.json` with a `home` profile, and
  `"appVersionSource": "local"` under `"cli"`.

- [ ] **1.8 Put the Nami folder in git (on this PC only).**
  EAS uploads your files as they are now, committed or not, and leaves out
  everything `.gitignore` lists. So the cloud builds the same files Android
  Studio would. First check whether the folder already uses git, and which
  folder git starts from:

  ```powershell
  git rev-parse --show-toplevel
  ```

  If it prints your Nami folder (git writes it with forward slashes), git is
  already set up: skip the rest of this step. If it prints a different
  folder, stop and ask for help. If it says `not a git repository`, run:

  ```powershell
  git init
  git add .
  git ls-files | Select-String '\.env$|/\.data/|dev-outbox|credentials\.json|\.keystore$|\.jks$'
  git commit -m "NAMI home copy"
  ```

  The third line lists any private file that git would keep.
  You should see: the third line prints nothing, and the commit ends with
  the number of files saved. Lines like `LF will be replaced by CRLF` are
  only warnings. If the third line prints a file name, stop before the
  commit and ask for help. If the commit says "Please tell me who you are",
  run these two lines, then the commit line again. Any name and email will
  do: git stores them in every commit, and the commits may travel in the
  upload (to verify).

  ```powershell
  git config --global user.name "Your Name"
  git config --global user.email "you@example.com"
  ```

  Why git: without it, EAS needs extra settings and, run from
  `apps\mobile`, would miss Nami's shared code (`packages\shared`). Don't
  skip this step. If `eas build` offers to run `git init`, answer No and do
  step 1.8 first.

---

## 2. Build

- [ ] **2.1 Open the phone app's folder.**
  Every `eas` command runs from `apps\mobile`. In a PowerShell window in the
  Nami folder:

  ```powershell
  $env:EXPO_NO_TELEMETRY = '1'
  cd apps\mobile
  git rev-parse --show-toplevel
  ```

  You should see: the prompt ends with `\mobile>`, and the last line prints
  your Nami folder (git writes it with forward slashes). If it shows a
  different folder, stop and ask for help: EAS uploads from the folder git
  starts from, and that must be the whole Nami folder (part 9). In a new
  window, run the first two lines again.

- [ ] **2.2 A NAMI APK from Android Studio on the phone? Decide first.**
  Android installs an app over another only when both are signed with the
  same key. EAS makes its own key, so a cloud APK won't install over an APK
  built with your home key (home guide step 6.5). No NAMI APK on the phone
  yet: nothing to decide. Otherwise pick one:

  - **Start fresh (simplest):** go on with step 2.3. Before installing, you
    sync and uninstall the old APK (step 3.1).
  - **Keep your home key:** upload it to Expo before the first build, so both
    builds share one key and the cloud APK installs as an update (to
    verify). Run `eas credentials`, choose Android, the `home` profile, and
    the keystore option to upload your own: `nami-release.keystore`, alias
    `nami`, its password typed only in that window. It may first ask to link
    the project, as in step 2.4: say yes. Step 2.4 then uses that key.

  You should see: you know which way you go.

- [ ] **2.3 See what will be uploaded (optional).**
  This builds the upload on your PC, into a folder in your user folder, so
  you can look inside before anything leaves the PC.

  ```powershell
  eas build:inspect --platform android --profile home --stage archive --output "$env:USERPROFILE\nami-upload-check"
  ```

  (to verify: the exact flags; check `eas build:inspect --help`.)
  You should see: a folder `nami-upload-check` in your user folder with the
  Nami files (`apps`, `packages`, `docs`, `package.json` and so on), but no
  `node_modules`, `.env`, `apps\api\.data`, `apps\api\dev-outbox` or key
  files. Delete the folder afterwards. If you run this step again, delete
  the old `nami-upload-check` folder first.

- [ ] **2.4 Build the APK.**

  ```powershell
  eas build -p android --profile home
  ```

  The first time, it asks two things:

  - To create or link an EAS project for Nami: say yes. It writes the
    project ID and owner into `app.json` (`extra.eas.projectId` and
    `owner`). Keep that change: later builds use it.
  - To generate a new Android keystore: say yes (unless you uploaded your
    home key in step 2.2). Expo keeps the key on its servers and uses it for
    every later build.

  Then it uploads the Nami folder and puts the build in Expo's queue.
  You should see: a link to the build page on expo.dev, and at the end a
  finished build with a link to the APK. On the free plan the queue can
  take a while (90 minutes or more at busy times), and one build may run
  for at most 45 minutes. Once the upload is done you can close the window:
  the build goes on at Expo, and the build page shows it.

---

## 3. Install

- [ ] **3.1 Only if a home-key NAMI APK is on the phone: sync, then uninstall.**
  Skip this if NAMI isn't on the phone, or if you uploaded your home key in
  step 2.2. On the phone, open NAMI while the API runs, and pull down on
  Wallets (or menu, Settings, Sync now) until Wallets says "All changes
  synced". Then uninstall NAMI.
  No command on the PC.
  You should see: NAMI gone from the phone. Its data is safe on the PC's API
  and syncs back after you sign in. Changes that hadn't synced would be
  lost (home guide step 6.12).

- [ ] **3.2 Install the APK from the link.**
  The APK link is at the end of the `eas build` output and on the build page
  (a QR code there: to verify). Get it onto the phone, for example by email
  to yourself, and keep the link to yourself.

  1. Open the link in the phone's browser and download the APK.
  2. Open the download. Android asks to allow "Install unknown apps" for the
     browser (Android 8 and newer): allow it.
  3. Android warns that the app wasn't reviewed by the Play Store: choose to
     install anyway.

  Or over the cable: download the APK on the PC, then run `adb install -r`
  followed by the APK file's name (adb from home guide step 4.2).
  You should see: NAMI among the phone's apps, with your logo as its icon.
  Afterwards you can turn "Install unknown apps" off again for the browser.

---

## 4. First start

- [ ] **4.1 First start (the same as home guide step 6.11).**
  Start the API on the PC (window 1, `npm run api` in the Nami folder). Then
  connect the phone one of two ways:

  - **Cable:** this needs `adb` (home guide step 4.2; no Android Studio
    needed, and inside `C:\platform-tools` you type `.\adb`) and USB
    debugging (home guide step 4.3). First check that the phone shows up as
    `device` (home guide step 4.5), then run the second line. Run both again
    after each reconnect, and use the address `http://127.0.0.1:8787` in
    the app:

    ```powershell
    adb devices
    adb reverse tcp:8787 tcp:8787
    ```

  - **Home Wi-Fi:** use route 2's settings (home guide steps 4.13 to 4.16)
    and the address `http://192.168.1.20:8787` with your PC's own number.

  Open NAMI, enter the address under "Server settings", tap "Check address"
  and sign in. No `npm run mobile` is needed.
  You should see: your data syncs onto the phone, and in the phone's
  Settings, Apps, NAMI, the version reads 0.5.0 (since 2026-12-29: 0.6.0).
  Keep the rule from home guide step 6.12: sync before you ever uninstall.

---

## 5. Back up the key

Expo keeps your key, so you can download it again as long as you have the
Expo account. Your own copy protects you if you lose the account: without
the key you can never update the installed app.

- [ ] **5.1 Download the key from Expo.**
  In `apps\mobile` (step 2.1):

  ```powershell
  eas credentials
  ```

  Choose Android, the `home` profile, then `credentials.json`, then
  "Download credentials from EAS to credentials.json".
  You should see: a new `credentials.json` and the keystore file it names
  under `keystorePath` (to verify: where both files land, probably in
  `apps\mobile`). Step 1.6 and `.gitignore` keep both out of git and out of
  the uploads.

- [ ] **5.2 Move it out of the Nami folder and back it up.**
  Move `credentials.json` and the keystore file out of the Nami folder, for
  example into a new folder `nami-eas` inside `.android-keys` in your user
  folder (the place for keys from home guide step 6.5). Then back them up
  like the home key: on a USB stick, with the passwords in your password
  manager.
  No command: you do this in File Explorer.
  You should see: both files gone from the Nami folder and safe in your own
  folder and backup.

---

## 6. Later versions

Raise `android.versionCode` in `apps\mobile\app.json` by one for every build
(4, 5, and so on; Android refuses an update with a lower number), and
`version` if you like (for example `0.6.1`).
`apps\mobile\test\polish-phone.test.ts` checks the exact `version` and
`versionCode`: change them there too, or `npm test` fails. Then run steps
2.1 and 2.4 again, and install from the new link (step 3.2). With the same key it
installs as an update, and the phone keeps its data. You don't need to
commit in git first: EAS uploads your files as they are. Each build counts
toward the 15 a month. Since 2026-12-29 `app.json` already says `0.6.0` and
3 (the title and items update needs a new APK that installs over the stage
5 one), so for the first 0.6.0 build skip the raise; the next raise is to 4.

---

## 7. Switching to the online APK later

When NAMI runs online ([deploy guide](../deploy-guide.md), step 6), the
phone needs an APK for the https address. Follow code-and-apk
[steps 5.2 to 5.4](../code-and-apk.md#5-the-phone-apk-from-expos-cloud-build-eas):
the `app.config.js` that leaves out plain http, the address, and the
`online` profile. In step 5.4, add the `online` block next to `home` in
`apps\mobile\eas.json` instead of making a new file. Its steps 5.1 and 5.5
are already done (part 1 here). For 5.6 to 5.8, use parts 2, 3 and 5 here
with `--profile online`.

Builds are signed with the key tied to `local.nami.app`, so the online APK
should install over the `home` APK without an uninstall (to verify). The
online APK can't reach `http://` addresses on your PC: for use at home, stay
with `home`.

---

## 8. If something goes wrong

**8.1 The build waits for a long time.**
The free plan uses a low-priority queue: at busy times the wait can pass 90
minutes. Nothing is wrong. Close the window if you like, and watch the build
page at expo.dev.

**8.2 The build failed.**
Open the build page and read the build log: find the first failed step and
its first error line. Note the error text (never passwords), then fix it or
ask for help with it. Each new try counts toward the 15 builds a month, and
on the free plan a build stops after 45 minutes.

**8.3 The phone says "App not installed".**

- A NAMI APK signed with another key is on the phone, usually your home
  build: see step 2.2 (sync and uninstall in step 3.1, or use your home
  key).
- The new APK's `versionCode` is lower than the installed one: raise it
  (part 6). Since 2026-12-29 the current build is 3, so the next raise is
  to 4.

**8.4 The app can't reach the PC.**

- The wrong profile: only `--profile home` allows your PC's `http://`
  address. Build again with `home`.
- The API isn't running: start it (`npm run api`).
- Cable: run `adb reverse tcp:8787 tcp:8787` again after every reconnect.
  The address must be `http://127.0.0.1:8787`.
- Wi-Fi: the API needs `HOST=0.0.0.0` (home guide step 4.14), and the phone
  and the PC must be on the same home network.
- More in [home guide 8.1](../home-guide.md#8-if-something-goes-wrong).

**8.5 The monthly limit is reached.**
The free plan allows 15 Android builds a month and starts again on the 1st.
It doesn't charge you. Wait for the 1st, or build with Android Studio (home
guide part 6) in the meantime. That APK is signed with your home key, so it
won't install over the cloud APK unless both use the same key (step 2.2).

**8.6 Something works in Expo Go but not in the APK.**
Expo SDK 58 shrinks release builds (R8), in the cloud and in Android Studio
alike, so a fault can show only in a built APK. Note what you did, what
happened and any error text, and ask for help: it needs a look at the code.

---

## 9. Keep safe

- **Keys and passwords:** never commit or share `credentials.json`, the
  keystore or their passwords, and never paste them into a chat. The only
  upload is the key itself, to Expo through `eas credentials` (step 2.2),
  and only if you choose that. `.gitignore` keeps out `credentials.json`
  (step 1.6), `*.keystore` and `*.jks`. Still, keep them outside the Nami
  folder (step 5.2).
- **Your data and settings:** EAS uploads the whole Nami folder (API, web,
  docs and shared code), not just the phone app; `node_modules` never goes
  up. `.env` files, the money data (`apps\api\.data`) and
  `apps\api\dev-outbox` stay out because `.gitignore` lists them. Keep those
  lines in `.gitignore`.
- **Check what goes up** with step 2.3 whenever you change `.gitignore` or
  add new kinds of files.
- **Your Expo password** goes only into `eas login` and your password
  manager.
- **Plain http:** use the `home` APK only over the cable or your home Wi-Fi
  (home guide, part 6).
