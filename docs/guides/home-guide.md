# Nami at home: step by step

This guide moves Nami from the work laptop to your PC at home, and takes you
through running it, testing it on your phone, email, the APK and the checks.
Do the parts in order. Tick each box when the step is done.

The steps follow the README; anything the README does not cover yet is
marked "Not covered in the README yet". If the README and this guide ever
disagree, follow the README.

**What you need at home**

- A Windows PC with internet (for installs and downloads).
- Your Android phone and a USB cable that carries data.
- Enough free disk space for the Nami folder, plus several GB for Android
  Studio (part 6 only).

**Parts**

0. [What this home setup is, and what isn't built yet](#0-what-this-home-setup-is-and-what-isnt-built-yet)
1. [At work, before copying](#1-at-work-before-copying)
2. [Set up the home PC](#2-set-up-the-home-pc)
3. [Start Nami at home](#3-start-nami-at-home)
4. [Phone test with Expo Go](#4-phone-test-with-expo-go)
5. [Email setup](#5-email-setup)
6. [Build the APK](#6-build-the-apk)
7. [What to test](#7-what-to-test)
8. [If something goes wrong](#8-if-something-goes-wrong)

---

## 0. What this home setup is, and what isn't built yet

Read this first. It has no steps.

**Works at home**

- Your Nami account: sign-up with an email code, and sign-in with your
  password or PIN.
- The web app. It works only while the API runs on your PC.
- The phone app, in Expo Go or as the APK (part 6). The APK is only the
  phone side: it still needs the Nami API running on your PC.
- The phone saves offline and syncs when it can reach the PC, over the USB
  cable or your home Wi-Fi. To sync, the PC must be on with the API running.

**Not built yet: Nami online, from anywhere**

Using Nami away from home needs a later "go online" step.
`docs/design/04-local-and-deploy.md` describes it as steps for later; none
of them has been run. It would need:

- a hosted database (PostgreSQL on Supabase) and a host for the API
  (docs/design/04, sections 3 and 3.1);
- a host for the web app (section 5);
- HTTPS, which those API and web hosts include;
- Supabase sign-in instead of the home accounts (sections 3 and 6);
- a new APK that points at the hosted API's https address (section 3).

Your home accounts and data would not go online with it. The plan in
docs/design/04 (section 3, step 7, decided on 2026-12-22) is to start
clean: the old data stays in the API's data folder and is not copied, and
phones choose "download fresh".

**Keep safe**

- **Your Nami data.** Back up the API's data folder, `apps\api\.data`:
  stop the API first, then copy the folder. Keep the backup private, like
  the copy in step 1.6.
- **The APK signing key and the app ID.** Keep the signing key backed up
  (step 6.5), and keep the app ID `local.nami.app` (in
  `apps\mobile\app.json`) as it is. docs/design/04 section 6 lists both before
  going online: the key backed up and the app ID final. Otherwise updates
  need an uninstall, and the phone's own data is lost.

**More detail:** [README, Build the APK at home](../../README.md#build-the-apk-at-home) ·
[docs/design/04, The PGlite data folder](../design/04-local-and-deploy.md#the-pglite-data-folder) ·
[docs/design/04, section 3](../design/04-local-and-deploy.md#3-switching-to-hosted-postgresql--supabase) ·
[docs/design/04, section 3.1](../design/04-local-and-deploy.md#31-where-the-api-runs) ·
[docs/design/04, section 5](../design/04-local-and-deploy.md#5-hosting-the-web-app) ·
[docs/design/04, section 6](../design/04-local-and-deploy.md#6-before-the-first-real-deployment-checklist)

---

## 1. At work, before copying

- [ ] **1.1 Let the phone sync (optional).**
  If you used the phone with Nami today, open the app while the API runs.
  Pull down on Wallets, or open the menu, Settings, Sync now.
  No command on the PC.
  You should see: Wallets says "All changes synced".

- [ ] **1.2 Write down the data ID (optional).**
  This lets you check at home that your data came along. While the API
  still runs, open this address in the browser:

  ```
  http://127.0.0.1:8787/health
  ```

  You should see: `"ok":true` and a `dataset_id` (a long ID with dashes).
  Write the `dataset_id` down.

- [ ] **1.3 Stop the API, the web app and the phone app's server.**
  The API keeps your data in `apps\api\.data`. Stop it first, so the data
  is not copied in the middle of a save. Press **Ctrl+C** in each Nami
  window: the API (`npm run api`), the web app (`npm run web`), and the
  phone app's server (`npm run mobile` or `npm run mobile:usb`) if it runs.
  No command: a key press.
  You should see: each window shows its prompt again. If a window asks
  `Terminate batch job (Y/N)?`, type `Y` and press Enter. Then close the
  windows.

- [ ] **1.4 Copy the Nami folder, without its top `node_modules` folder.**
  Copy everything in `Nami` except the `node_modules` folder directly
  inside it, for example to a USB drive: on the drive, make a new folder
  named `Nami`. Open the laptop's `Nami` folder, select everything
  (Ctrl+A), Ctrl+click `node_modules` so it is no longer selected, and
  copy the rest into the new folder. That takes along:

  - the names that start with a dot: `.npmrc`, `.gitignore`,
    `apps\api\.data` (your Nami data) and any `.env` file;
  - `apps\api\dev-outbox` (sign-up codes saved as files), if it is there;
  - the smaller `node_modules` folders inside `apps` and `packages`. They
    do no harm; step 2.4 brings them up to date.

  Why not the top `node_modules`: npm links Nami's own four parts there
  (in `node_modules\@nami`) with links that point to this laptop's exact
  folder. Copied, those links either point nowhere on the home PC, or the
  copy puts the four parts in a second time, with your data and settings
  inside. Step 2.4 installs the packages again at home and makes the links
  for the new folder.
  No command: you do this in File Explorer.
  You should see: a `Nami` folder on the drive with the same folders inside
  as on the laptop, except `node_modules`.

- [ ] **1.5 Check that the copy is complete.**
  In the laptop's `Nami` folder, keep the selection from step 1.4 (or make
  it again: everything except `node_modules`), right-click it and choose
  Properties.
  Note "Size" and the "Contains" line (files and folders). Then open the
  `Nami` folder on the drive, select everything (Ctrl+A), right-click and
  choose Properties.
  No command: you do this in File Explorer.
  You should see: the same "Size" and the same numbers of files and folders.
  Compare "Size", not "Size on disk" (that one depends on the drive).
  Counting takes a moment. If the numbers differ, delete the copy and copy
  again.

- [ ] **1.6 Keep the copy private.**
  The copy holds your Nami data with its sign-in secret (`apps\api\.data`)
  and your settings files (`apps\api\.env` and `apps\web\.env`), if you
  made them. After part 5, `apps\api\.env` also holds the email app
  password.

  - Do not put the copy on a shared drive or in a shared folder.
  - Once the home PC shows your data (step 3.2, the same `dataset_id`),
    delete the copy from the USB drive. Keep it until then: step 8.8 may
    need its `apps\api\.data`.

  No command.
  You should see: nothing; this is a rule to keep.

- [ ] **1.7 From now on, use Nami on one PC only.**
  After the copy, the laptop and the home PC each have a Nami API with the
  same data and the same `dataset_id`. The phone cannot tell the two
  apart, so what you save through one never reaches the other, and the
  phone can miss changes when it switches between them. Use the home PC
  from now on, and do not start the laptop's API again for this phone or
  account. To move back one day: stop both APIs, rename the laptop's
  `apps\api\.data` to `.data-old`, copy the home PC's `apps\api\.data` in
  its place, and then use only the laptop.
  No command.
  You should see: nothing; this is a rule to keep.

> **Not covered in the README yet:** moving Nami to another PC. This part
> follows the README's "Stop: Ctrl+C" and the backup rule in
> `docs/design/04-local-and-deploy.md` ("stop the API, copy the folder").

**More detail:** [README, Start the API](../../README.md#start-the-api) ·
[docs/design/04, The PGlite data folder](../design/04-local-and-deploy.md#the-pglite-data-folder)

---

## 2. Set up the home PC

- [ ] **2.1 Install Node.js 24.**
  Install Node.js 24 from nodejs.org (the laptop has 24.21.0). Node 22 or
  newer also works. npm comes with it. Then open a new PowerShell window and
  check the versions:

  ```powershell
  node -v
  npm -v
  ```

  You should see: `v24.` and more numbers (or `v22.` or higher), and an npm
  version of 10 or higher (the laptop has 11.19.0).

  If `npm -v` answers in red that `npm.ps1` cannot be loaded "because
  running scripts is disabled on this system", PowerShell is blocking
  npm's own start script (new Windows PCs often block script files). Allow
  script files saved on this PC, for your Windows account only, then open a
  new PowerShell window and run `npm -v` again:

  ```powershell
  Set-ExecutionPolicy -Scope CurrentUser RemoteSigned
  ```

  If it asks to confirm, type `Y` and press Enter. Scripts downloaded from
  the internet still need a signature. If you would rather not change this
  setting, type `npm.cmd` instead of `npm` (and `npx.cmd` instead of `npx`)
  in every command of this guide.

  > **Not covered in the README yet:** PowerShell blocking `npm`.

- [ ] **2.2 Put the Nami folder on the home PC and check it.**
  Copy the `Nami` folder from the USB drive to the home PC. Tip: pick a
  short path, for example `C:\dev\Nami`; very long paths can trouble tools
  that make deep folders, such as the APK build. Then open that `Nami`
  folder, select everything (Ctrl+A), right-click and choose Properties.
  No command: you do this in File Explorer.
  You should see: the same "Size" and the same numbers of files and folders
  as you noted in step 1.5.

- [ ] **2.3 Open PowerShell in the Nami folder.**
  In File Explorer, open the `Nami` folder, right-click an empty spot and
  choose "Open in Terminal". Or type this in PowerShell, with your own path:

  ```powershell
  cd "C:\dev\Nami"
  ```

  You should see: the prompt ends with `\Nami>`. Every command in this guide
  runs from this folder, unless a step says otherwise.

- [ ] **2.4 Install the packages.**
  The copy has no top `node_modules` folder (step 1.4), so install the
  packages once, as in the README's "Install". It needs the internet and
  takes a few minutes. In the Nami folder:

  ```powershell
  npm install
  ```

  You should see: a line like `added ... packages, and audited ... packages`,
  and no `npm error` lines (`npm warn` lines are only warnings). If it
  ends with a note about vulnerabilities, do not run the `npm audit fix` it
  suggests: that changes the installed versions.

  - It installs the versions written in `package-lock.json`, the same ones
    as on the laptop, checks each download against the checksum written
    there, and links Nami's own parts in the new folder.
  - The `.npmrc` file came along in the copy and works at home as it is: no
    package runs install scripts, versions stay exact, and everything comes
    from the public npm registry over https (README, "Install"). Its
    `before=` date matters only when you add packages later.
  - Nothing from the work laptop's own network setup (such as a proxy) is
    in the Nami folder, so there is nothing to undo at home.

- [ ] **2.5 Check the code and run the tests.**
  These two commands check the code and run the tests. They start no server
  and do not touch your data.

  ```powershell
  npm run typecheck
  npm test
  ```

  You should see: no errors from the first. The second shows every test
  passing (the README's "Tests" section has the current count).

- [ ] **2.6 Java and Android Studio: only for the APK.**
  You need them only to build the APK, and part 6 installs them. The phone
  test in part 4 needs only `adb` (step 4.2).
  No command.
  You should see: nothing to do yet.

**More detail:** [README, Prerequisites](../../README.md#prerequisites) ·
[README, Install](../../README.md#install) · [README, Tests](../../README.md#tests)

---

## 3. Start Nami at home

You use two PowerShell windows, both in the Nami folder. Leave both open
while you use Nami.

- [ ] **3.1 Start the API (window 1).**
  **The first start after an update that changes the database** (the
  2026-12-28 update does, for the transaction titles and items): before
  this step, copy the `apps\api\.data` folder somewhere safe outside the
  Nami folder, with the API stopped. The database update runs by itself on
  that start. Keep the copy private, like the copy in step 1.6.

  ```powershell
  npm run api
  ```

  You should see:

  ```
  Nami API on http://127.0.0.1:8787  (data: ...\Nami\apps\api\.data\pglite)
  ```

  The path after `data:` is in the Nami folder on the home PC, for example
  `C:\dev\Nami\apps\api\.data\pglite`. Two lines below, one says where
  email goes, for example `Email: no SMTP settings, so sign-up and reset
  codes are written to ...\Nami\apps\api\dev-outbox`. At every start the
  API updates its tables by itself (migrations). Your data stays.

- [ ] **3.2 Check that it is up.**
  Open this address in the browser:

  ```
  http://127.0.0.1:8787/health
  ```

  Or, in another PowerShell window:

  ```powershell
  Invoke-RestMethod http://127.0.0.1:8787/health
  ```

  You should see: `"ok":true` and a `dataset_id`. (PowerShell shows it as a
  list, with `ok` set to `True`.) If you wrote the `dataset_id` down in step
  1.2, it is the same: your data came along. A different `dataset_id` means
  the API started with an empty database: see 8.8.

- [ ] **3.3 Start the web app (window 2).**

  ```powershell
  npm run web
  ```

  You should see: a line like `Local: http://localhost:5173/`.

- [ ] **3.4 Open the web app and sign in.**
  Open this address in the browser:

  ```
  http://localhost:5173
  ```

  Sign in with your email or username, and your password or PIN.
  You should see: Home, with "Hi, *your first name*!" at the top, and your
  wallets and transactions from the laptop.
  No account yet? Choose "Create an account" and follow the README's "Stage
  4, part B checklist", steps 1 to 4. The code is in the newest file in
  `apps\api\dev-outbox`.

- [ ] **3.5 Stop when you are done.**
  Press **Ctrl+C** in window 2, then in window 1.
  No command: a key press.
  You should see: each window shows its prompt again.

**More detail:** [README, Start the API](../../README.md#start-the-api) ·
[README, Is it up?](../../README.md#is-it-up) ·
[README, Start the web app](../../README.md#start-the-web-app)

---

## 4. Phone test with Expo Go

The phone app runs inside **Expo Go**, Expo's app from the Play Store. It
keeps its own data on the phone and syncs with the API on your PC. There are
two routes:

| Route | When | What opens on the network |
|---|---|---|
| 1. USB cable | Always the first choice | Nothing: the API stays on this PC only |
| 2. Home Wi-Fi | Only on your home Wi-Fi or your own phone hotspot | The API (port 8787) and Expo's server (port 8081), over plain http |

### Route 1: USB cable (first choice)

**Once:**

- [ ] **4.1 Install Expo Go on the phone.**
  In the Play Store, install "Expo Go" (by Expo). Nami uses Expo SDK 58. If
  Expo Go later says the project is for another SDK, update Expo Go.
  No command on the PC.
  You should see: Expo Go among the phone's apps.

- [ ] **4.2 Get adb on the PC.**
  Download Google's "SDK Platform-Tools for Windows" (developer.android.com,
  Android SDK Platform-Tools). Unzip it, for example to `C:\platform-tools`.
  Run the `adb` commands below from that folder, or add it to PATH. Inside
  that folder, PowerShell needs `.\adb` instead of `adb`.
  If you build the APK later, Android Studio brings its own `adb`, and from
  then on you use that one (step 6.2).
  No command.
  You should see: `adb.exe` in `C:\platform-tools`.

- [ ] **4.3 Turn on USB debugging on the phone.**
  Settings, About phone, tap "Build number" seven times (Developer options
  appear). Then Settings, System, Developer options, turn on "USB
  debugging". Connect the cable. The phone asks "Allow USB debugging?" for
  this PC: tap Allow.
  No command on the PC.
  You should see: "USB debugging" turned on.

- [ ] **4.4 Check that the API has no Wi-Fi setting.**
  The cable route needs no settings. If `apps\api\.env` exists, open it
  yourself and look for a `HOST` line:

  ```powershell
  notepad apps\api\.env
  ```

  You should see: no `HOST` line, or `HOST=127.0.0.1`. If Notepad offers to
  create the file, choose No: there is nothing to check.

**Each time:**

Run the `adb` lines as set up in step 4.2: in a PowerShell window in
`C:\platform-tools`, type `.\adb` where a step says `adb`. Once that folder
is in PATH, `adb` works in any window.

- [ ] **4.5 Connect the phone and check that adb sees it.**

  ```powershell
  adb devices
  ```

  You should see: the phone listed as `device`. If it says `unauthorized`,
  accept the prompt on the phone and run the command again.

- [ ] **4.6 Let the phone reach the PC through the cable.**

  ```powershell
  adb reverse tcp:8787 tcp:8787
  adb reverse tcp:8081 tcp:8081
  ```

  You should see: no error message. Run both lines again after every
  reconnect of the cable.

- [ ] **4.7 Start the API (window 1).**

  ```powershell
  npm run api
  ```

  You should see: `Nami API on http://127.0.0.1:8787`.

- [ ] **4.8 Check from the phone.**
  Open the phone's browser at:

  ```
  http://127.0.0.1:8787/health
  ```

  You should see: `"ok":true`.

- [ ] **4.9 Start the phone app's server (window 2).**
  Use a third window if the web app runs too.

  ```powershell
  npm run mobile:usb
  ```

  You should see: a QR code for `exp://127.0.0.1:8081`. The first start
  takes a minute. If Windows Firewall asks about Node.js here, choose
  **Cancel** and leave both boxes unticked: the cable route does not need
  it. Windows may keep that Cancel as a "Block" rule for Node.js. Route 2
  needs it gone (step 4.17).

- [ ] **4.10 Open Nami in Expo Go.**
  Scan the QR code in Expo Go, or tap "Enter URL manually" and type:

  ```
  exp://127.0.0.1:8081
  ```

  You should see: a progress bar the first time, then the NAMI sign-in
  screen.

- [ ] **4.11 Sign in on the phone.**
  Under "Server settings" (open the first time), type the server address,
  tap "Check address", then enter your email or username and your password
  or PIN, and tap Sign in.

  ```
  http://127.0.0.1:8787
  ```

  You should see: "Check address" says "Connected to NAMI.". After you sign
  in, the phone shows the same data as the web. The phone keeps the address
  (next time "Server settings" stays folded); you can change it later in the
  menu, Settings, "Server address".

- [ ] **4.12 Stop.**
  Press **Ctrl+C** in both windows, then:

  ```powershell
  adb reverse --remove-all
  ```

  Or just unplug the cable.
  You should see: the phone keeps its data and keeps working offline. It
  syncs again the next time it reaches the API.

### Route 2: home Wi-Fi (home Wi-Fi or your own hotspot only)

> **Not encrypted on the Wi-Fi.** On this route your password, PIN and
> emailed codes cross the Wi-Fi as plain http, and any device on that
> network could read them. Use it only on your home Wi-Fi or your own phone
> hotspot, never on a company or public network. Give Nami a password you
> use nowhere else. Prefer route 1 when you can.

**Once:**

- [ ] **4.13 Same network, set to Private.**
  Put the phone and the PC on your home Wi-Fi, or connect the PC to the
  phone's own hotspot. Windows must treat that network as **Private**:
  Settings, Network & internet, Wi-Fi, that network, Network profile type.
  Change this only for your own home network or hotspot.
  No command.
  You should see: "Private network" selected.

- [ ] **4.14 Let the API answer on the Wi-Fi.**
  Open `apps\api\.env` yourself. If Notepad offers to create it, choose Yes.
  Keep any other lines in it.

  ```powershell
  notepad apps\api\.env
  ```

  Type this line and save:

  ```
  HOST=0.0.0.0
  ```

  If you use Save As, choose "Save as type: All files", or Windows names the
  file `.env.txt` and the API does not see it.
  You should see: a file named `.env` (not `.env.txt`) in `apps\api`.
  File Explorer may hide the `.txt` ending, so check the full name in
  PowerShell with `dir apps\api`.

- [ ] **4.15 Find the PC's address.**

  ```powershell
  ipconfig
  ```

  You should see: under "Wireless LAN adapter Wi-Fi", the line "IPv4
  Address", for example `192.168.1.20`. The API address for the phone is
  then `http://192.168.1.20:8787` (your number, port 8787). It can change
  when you join another network.

**Each time:**

- [ ] **4.16 Start the API (window 1).**

  ```powershell
  npm run api
  ```

  You should see: `Nami API on http://0.0.0.0:8787`. The first time, Windows
  Firewall asks whether Node.js may communicate on networks. Tick **Private
  networks** only (leave Public unticked), then Allow. This allows every
  Node.js program on the PC, not only Nami, until you remove it (step 4.21).

- [ ] **4.17 Check from the phone.**
  Open the phone's browser at your address, for example:

  ```
  http://192.168.1.20:8787/health
  ```

  You should see: `"ok":true`. If it does not load, first look for a
  "Block" rule left from route 1: Windows Security, Firewall & network
  protection, Advanced settings, Inbound Rules, entries named "Node.js
  JavaScript Runtime" with a red "Block" sign. Remove the ones made on the
  day you tested route 1, then try again. If it still does not load, use
  route 1.

- [ ] **4.18 Start the phone app's server (window 2).**

  ```powershell
  npm run mobile
  ```

  You should see: a QR code. Expo serves on port 8081.

- [ ] **4.19 Open Nami and sign in.**
  Scan the QR code in Expo Go. Under "Server settings", type your server
  address, for example:

  ```
  http://192.168.1.20:8787
  ```

  Tap "Check address", then sign in with your email or username and your
  password or PIN.
  You should see: "Check address" says "Connected to NAMI.", then your data.

- [ ] **4.20 Stop.**
  Press **Ctrl+C** in both windows.
  No command: a key press.
  You should see: each window shows its prompt again.

**Afterwards (when you are done testing on the Wi-Fi):**

- [ ] **4.21 Undo the Wi-Fi settings.**
  First, delete the `HOST` line from `apps\api\.env` (or set
  `HOST=127.0.0.1`):

  ```powershell
  notepad apps\api\.env
  ```

  Second, remove the firewall rule this test added: Windows Security,
  Firewall & network protection, "Allow an app through firewall", "Change
  settings", select the "Node.js JavaScript Runtime" entry this test added
  (Private ticked), Remove, OK. Leave entries the PC had before alone.
  Third, if you set the network to Private only for this test, set it back
  to Public.
  You should see: the next `npm run api` prints
  `Nami API on http://127.0.0.1:8787` again.

### If the phone cannot reach the PC

- **Cable route:** `adb devices` must list the phone as `device`. Run the
  two `adb reverse` lines again after every reconnect. The server address
  in the app ("Server settings") must be `http://127.0.0.1:8787`.
- **Wi-Fi route:** if `/health` does not open in the phone's browser, the
  network blocks traffic between devices (common on company and public
  Wi-Fi). Do not change that network's settings or the firewall for it: use
  the cable route.

**More detail:** [README, Test on your phone](../../README.md#test-on-your-phone-stage-3) ·
[README, Route 1](../../README.md#route-1-usb-cable-first-choice) ·
[README, Route 2](../../README.md#route-2-same-wi-fi-home-wi-fi-or-your-own-hotspot-only) ·
[README, If the phone cannot reach the PC](../../README.md#if-the-phone-cannot-reach-the-pc)

---

## 5. Email setup

Until you do this, every sign-up and reset code is written to a file in
`apps\api\dev-outbox`. These steps let the API send real emails. You type
every setting yourself.

- [ ] **5.1 Make a mailbox for Nami and its app password.**
  For example, make a new Gmail address just for Nami. Then:

  - turn on 2-Step Verification for that account (Google Account, Security);
  - create an **app password** (Google Account, Security, App passwords)
    and name it "Nami";
  - Google shows a 16-letter password once. That is your `SMTP_PASS`. Keep
    it somewhere safe, such as your password manager.

  Never use the account's normal password here.
  No command.
  You should see: the 16-letter app password on the screen.

- [ ] **5.2 Type the settings into the API's settings file.**
  Open `apps\api\.env` yourself. If Notepad offers to create it, choose Yes.
  Keep any other lines in it.

  ```powershell
  notepad apps\api\.env
  ```

  Add these six lines, with your own values in place of the examples:

  ```
  SMTP_HOST=smtp.gmail.com
  SMTP_PORT=587
  SMTP_SECURE=false
  SMTP_USER=yourapp@gmail.com
  SMTP_PASS=the-16-letter-app-password
  MAIL_FROM=Nami <yourapp@gmail.com>
  ```

  - `SMTP_HOST`: the email provider's sending server.
  - `SMTP_PORT` and `SMTP_SECURE`: `587` with `false` (the connection is
    switched to an encrypted one, and the API refuses to send without it),
    or `465` with `true` (encrypted from the start).
  - `SMTP_USER` and `SMTP_PASS`: the account and its app password (both, or
    neither).
  - `MAIL_FROM`: the sender people see, on one line.

  Save. If you use Save As, choose "Save as type: All files".
  Keep these values in `apps\api\.env` only. Never put them in `apps\web`
  (anything there is built into the page), and never paste them anywhere
  else.
  You should see: the six lines in `apps\api\.env`, with your own values.

- [ ] **5.3 Restart the API.**
  Press **Ctrl+C** in window 1, then:

  ```powershell
  npm run api
  ```

  You should see: `Email: sent through smtp.gmail.com; made-up addresses
  (like demo@nami.local) go to ...\dev-outbox`. If a setting is wrong, the
  API does not start and says which one: fix that line and start again.

- [ ] **5.4 Test with a sign-up code.**
  Start the web app (window 2, `npm run web`) and open
  `http://localhost:5173`. Sign out (press Sign out again in the "Sign out
  of NAMI?" box), choose "Create an account" and use a real address you own. (Or use "Forgot password?" for an account that has
  a real address.)
  No new command.
  You should see: the 6-digit code arrives by email; check the spam folder
  too. If sending fails, the page says the email could not be sent, and the
  API window shows why (the code itself is never printed). Made-up
  addresses such as `demo@nami.local` still go to `apps\api\dev-outbox`.

- [ ] **5.5 To stop sending emails (only when you want to).**
  Delete the six lines from `apps\api\.env`, then restart the API as in
  step 5.3.
  You should see: the start line says the codes are written to the dev
  outbox again.

> **Limits that protect the email account:** one device can make at most 60
> sign-in requests in 10 minutes, one email gets at most one code a minute,
> and no more codes are sent after 10 wrong ones in an hour (20 in a day).
> With `HOST=0.0.0.0` (route 2), any device on that network can ask for
> codes, and each email sent counts against the email account's own sending
> limits. Keep route 2 to your home Wi-Fi or your own hotspot.

**More detail:** [README, Email setup at home](../../README.md#email-setup-at-home)

---

## 6. Build the APK

**No Android Studio?** You can build the same APK in Expo's cloud instead: [apk-cloud-build/guide.md](apk-cloud-build/guide.md).

The APK is the phone app as a real app on the phone, without Expo Go. This
build is version **0.5.0** (Android build **2**). An APK built before stage 5
is asked to update, so it must be built again. Since 2026-12-28 the same
goes for an APK built before the transaction titles and items: build and
install a new one ("Later builds" at the end of this part); its unsynced
changes wait on the phone until then. Since 2026-12-29 this build is
version **0.6.0** (Android build **3**): the title and items update needs a
new APK that installs over the stage 5 one, and `app.json` already has
these numbers. The APK still needs the Nami
API running on your PC: it is only the phone side.

> **Plain http.** The API on your PC uses http, not https. Nami's APK allows
> plain http (`apps\mobile\plugins\with-plain-http.js`, listed in
> `app.json`). So your password, PIN and data are not encrypted between the
> phone and the PC. Over the USB cable they never leave your two devices.
> On Wi-Fi, use only your home Wi-Fi or your own hotspot.

> **Expo's usage data off.** Nami's own npm scripts turn off Expo's usage
> data for you. These steps run Expo directly, so every block that runs Expo
> or the build starts with `$env:EXPO_NO_TELEMETRY = '1'`. It turns the
> usage data off for that PowerShell window. In a new window, run that line
> first again.

**Once: the tools** (internet needed; this downloads a lot)

- [ ] **6.1 Install Android Studio.**
  Get it from developer.android.com/studio. Install it and open it once: its
  setup wizard installs the Android SDK and platform-tools (`adb`). It also
  brings its own Java (a JDK, in its `jbr` folder), which the build needs.
  No command.
  You should see: the setup wizard finishes.

- [ ] **6.2 Tell Windows where the tools are.**
  In PowerShell:

  ```powershell
  setx JAVA_HOME "C:\Program Files\Android\Android Studio\jbr"
  setx ANDROID_HOME "$env:LOCALAPPDATA\Android\Sdk"
  ```

  Then add `%LOCALAPPDATA%\Android\Sdk\platform-tools` to your PATH:
  Settings, System, About, Advanced system settings, Environment Variables,
  Path, Edit, New. If you added `C:\platform-tools` to Path in step 4.2,
  remove it in the same list (select it, Delete), so only one `adb` runs:
  two different `adb` versions keep stopping each other ("adb server
  version ... doesn't match this client"). Close PowerShell afterwards:
  the new settings only work in new windows.
  You should see: `SUCCESS: Specified value was saved.` after each `setx`
  line.

- [ ] **6.3 Check that adb works from anywhere.**
  In a new PowerShell window:

  ```powershell
  adb devices
  ```

  You should see: `List of devices attached`, with the phone listed as
  `device` if it is on the cable. The first time, two lines about the adb
  daemon starting come before it.

**Once: the Android project**

- [ ] **6.4 Make the Android project.**
  In a PowerShell window in the Nami folder:

  ```powershell
  $env:EXPO_NO_TELEMETRY = '1'
  cd apps\mobile
  npx expo prebuild --platform android --no-install
  ```

  You should see: a new folder `apps\mobile\android`, made from `app.json`
  (name, `local.nami.app`, icons, version, no backups, the plain-http
  plugin). It downloads Expo's Android template once; this needs the
  internet, and only the usage data is off. `--no-install` makes sure it
  installs no packages.
  The `android` folder is generated, and `.gitignore` keeps it out of git.
  Run the same block again after you change `app.json`.

**Once: your own signing key**

- [ ] **6.5 Make your signing key, outside the Nami folder.**
  Android installs and updates an app only when it is signed with the same
  key, so you make one key and keep it for good. If you already made a key
  for an earlier Nami APK, skip this step and keep using that key.
  In a new PowerShell window (so `JAVA_HOME` from step 6.2 is known):

  ```powershell
  mkdir $env:USERPROFILE\.android-keys
  & "$env:JAVA_HOME\bin\keytool.exe" -genkeypair -v -storetype PKCS12 -keystore $env:USERPROFILE\.android-keys\nami-release.keystore -alias nami -keyalg RSA -keysize 2048 -validity 10000
  ```

  You should see: `keytool` asks for a password for the key file and for
  your name. Choose a strong password. At the end, `nami-release.keystore`
  is in the `.android-keys` folder in your user folder.

  - **Never share** the key file or its passwords, and **never put them in
    the Nami folder**.
  - **Keep a backup** of the key file and its passwords, for example on a
    USB stick and in your password manager. If you lose the key, you can
    never update the installed app again: you would have to uninstall it,
    which deletes the phone's own data (sync first).

- [ ] **6.6 Put the key passwords in your own Gradle settings.**
  These go in your user folder, not in the project. In PowerShell (skip the
  `mkdir` line if the `.gradle` folder is already there):

  ```powershell
  mkdir $env:USERPROFILE\.gradle
  notepad $env:USERPROFILE\.gradle\gradle.properties
  ```

  Add these lines with your own values and forward slashes (`you` is your
  Windows user name):

  ```
  NAMI_RELEASE_STORE_FILE=C:/Users/you/.android-keys/nami-release.keystore
  NAMI_RELEASE_KEY_ALIAS=nami
  NAMI_RELEASE_STORE_PASSWORD=the-key-file-password
  NAMI_RELEASE_KEY_PASSWORD=the-key-file-password
  ```

  With the key from step 6.5, both passwords are the one you typed there.
  You should see: the four lines saved in `gradle.properties`.

**After each prebuild: the signing setup**

- [ ] **6.7 Point the release build at your key.**
  Open the build file in a text editor:

  ```powershell
  notepad apps\mobile\android\app\build.gradle
  ```

  **Edit 1.** Inside `signingConfigs { ... }`, next to `debug { ... }`, add:

  ```
  release {
      if (project.hasProperty('NAMI_RELEASE_STORE_FILE')) {
          storeFile file(NAMI_RELEASE_STORE_FILE)
          storePassword NAMI_RELEASE_STORE_PASSWORD
          keyAlias NAMI_RELEASE_KEY_ALIAS
          keyPassword NAMI_RELEASE_KEY_PASSWORD
      }
  }
  ```

  **Edit 2.** Inside `buildTypes { release { ... } }`, change
  `signingConfig signingConfigs.debug` to
  `signingConfig signingConfigs.release`.

  Save. The file names your settings, never the passwords themselves. A
  prebuild with `--clean` makes this file again: then redo both edits.
  You should see: both edits saved in `build.gradle`.

**Build and install**

- [ ] **6.8 Check the version (no change needed).**

  ```powershell
  notepad apps\mobile\app.json
  ```

  You should see: `"version": "0.5.0"` and `"versionCode": 2`. Stage 5
  already set them, so for this first stage 5 build change nothing. Since
  2026-12-29 you should see `"version": "0.6.0"` and `"versionCode": 3`
  instead (the title and items update needs a new APK that installs over
  the stage 5 one). They are already set too, so change nothing. Close
  Notepad without saving.

- [ ] **6.9 Build the APK.**
  In a PowerShell window in the Nami folder:

  ```powershell
  $env:EXPO_NO_TELEMETRY = '1'
  cd apps\mobile\android
  .\gradlew assembleRelease
  ```

  You should see: the first build downloads Gradle and its parts and takes a
  while. It ends with `BUILD SUCCESSFUL`. The APK is
  `apps\mobile\android\app\build\outputs\apk\release\app-release.apk`.

- [ ] **6.10 Install it on the phone.**
  Connect the phone by cable, with USB debugging on (step 4.3). In the same
  window, still in `apps\mobile\android`:

  ```powershell
  adb devices
  adb install -r app\build\outputs\apk\release\app-release.apk
  ```

  You should see: the phone listed as `device`, then
  `Performing Streamed Install` and `Success`. NAMI appears among the
  phone's apps, with your logo as its icon. If an older Nami APK
  signed with the same key is on the phone, this installs as an update and
  the phone keeps its data. (You can also copy the APK to the phone and open
  it there, once you allow installs from that app.)

- [ ] **6.11 First start.**
  Start the API on the PC (window 1, `npm run api`). Then connect the phone
  one of two ways:

  - **Cable:** run this (again after each reconnect), and use the API
    address `http://127.0.0.1:8787` in the app:

    ```powershell
    adb reverse tcp:8787 tcp:8787
    ```

  - **Home Wi-Fi:** use route 2's settings (steps 4.13 to 4.16) and the
    address `http://192.168.1.20:8787` with your PC's own number.

  Open NAMI on the phone, enter the server address under "Server
  settings", tap "Check address" and sign in. The APK needs no Expo server: no `npm run mobile`, no port 8081.
  You should see: your data syncs onto the phone. In the phone's Settings,
  Apps, NAMI, the version reads 0.5.0 (since 2026-12-29: 0.6.0).

- [ ] **6.12 Remember: sync before you uninstall.**
  The APK tells Android not to back up its data (`"allowBackup": false` in
  `app.json`), so the phone's money data never goes into the phone's cloud
  backup. Your data lives on the PC's API: after a reinstall, sign in and it
  syncs back. Changes on the phone that have not synced yet are lost when
  you uninstall.
  No command.
  You should see: nothing; this is a rule to keep.

**Later builds.** Raise `android.versionCode` in `apps\mobile\app.json` by
one (4, 5, and so on; Android refuses an update with a lower number, and
every new build gets a higher one anyway), and `version` if you like (for
example `0.6.1`). `apps\mobile\test\polish-phone.test.ts` checks the exact
`version` and `versionCode`: change them there too, or `npm test` fails.
Then run step 6.4 again, then steps 6.9 and 6.10. If you add `--clean` to the prebuild, redo
step 6.7. The phone keeps its data as long as the APK is signed with the
same key. Since 2026-12-29 `app.json` already says `0.6.0` and 3 (the
title and items update needs a new APK that installs over the stage 5
one), so for the first 0.6.0 build skip the raise and start at step 6.4;
the next raise is to 4.

**More detail:** [README, Build the APK at home](../../README.md#build-the-apk-at-home)

---

## 7. What to test

These are the most important checks from the README's stage 4 and stage 5
lists. The full lists are linked at the end of this part.

**Before you start:** the API and the web app run (part 3), and the phone is
connected (part 4, or the APK from part 6). The API applied the stage 5
update to its tables when it started. Reload the web page once with
**Ctrl+F5**. On the phone, reload the app in Expo Go, or close and open it
again.

**On the web**

- [ ] **7.1 The NAMI sign-in layout.**
  The browser tab says NAMI; the header and the menu show N<logo>MI (7.17).
  Sign out (and confirm, 7.18): the sign-in page shows a small logo piece
  with the logo only in the upper right corner, with the form wrapped around
  it (an even gap, rounded corners, no tagline, no server address). It
  widens to N<logo>MI when you point at it (7.16). "Create an account" and
  "Forgot password" look the same. In a narrow window the logo piece stays
  upper right. In Dark, the logo has a faint light edge.

- [ ] **7.2 The sign-in theme.**
  Signed out, the sign-in page has no theme picker: it follows Windows
  (Settings, Personalization, Colors, "Choose your mode"). Sign in: the
  theme you chose comes back.

- [ ] **7.3 Password and PIN.**
  Sign in with your username (or email) and your PIN. Sign out (and
  confirm), then sign in with your password. Both work. (No PIN yet? Settings, PIN sign-in, set
  one up.) Since 2026-12-28 each password and PIN box has an eye on its
  right that shows or hides what you typed; since 2026-12-29 the box hides
  again when you press Sign in (7.29).

- [ ] **7.4 Forgot password.**
  Sign out (and confirm), "Forgot password?", your email, "Send the code".
  The code is in the newest file in `apps\api\dev-outbox` ("Where's my
  code?" on the page names it; or in your mailbox, for a real address after
  part 5). Type it and a new password twice: you are signed
  in. If you had a PIN, the page says it was removed and offers to set a new
  one.

- [ ] **7.5 The Home greeting.**
  Home says "Hi, *your first name*!".

- [ ] **7.6 Costs.**
  In Transactions, add an expense of ₱100.00 with a Cost of ₱5.00: the
  wallet goes down by ₱105.00. An income of ₱1,000.00 with a Cost of ₱15.00:
  up by ₱985.00. A transfer of ₱200.00 with a Cost of ₱10.00: ₱210.00 out of
  the first wallet, ₱200.00 into the second. The totals show Costs, and the
  chart has a Costs column. The type "With a cost" shows only those.

- [ ] **7.7 Spending limits.**
  In Transactions, open Charts: "Spending limits" is its first card. Add a
  limit "Per week" of ₱500.00, then one for a single category. Each bar
  shows the amount spent, the limit and the %: amber from 80%, red over
  100%, always with words too. Home shows the same bars; a click opens
  Transactions with Charts open.

- [ ] **7.8 Folding and History pages.**
  In Transactions, "Charts" and "History" fold by their titles and stay as
  you left them after a reload. With more than 50 entries, History shows
  Prev, Next and "Page 1 of n". The totals, charts and search still cover
  every match. Since 2026-12-26, History shows the latest 20 entries,
  grouped by day; with more than 20 matches, "View all transactions (N)"
  opens All transactions, which shows Prev, Next and "Page 1 of n" in pages
  of 50 (7.20).

- [ ] **7.9 The Wallets page.**
  Wallets has two parts, "Your wallets" and "Charts", each folding by its
  title. In a narrow and a wide window, in Light and Dark, the cards and
  charts never touch.

- [ ] **7.10 Delete a stash.**
  Open a stash that holds money, Edit, Delete: the question names the money
  that goes back to each wallet. After OK, the stash and its history are
  gone, and the wallets' available amounts go up by that much.

- [ ] **7.11 Delete a category that has a limit.**
  Delete a category that has a spending limit: the limit moves with the
  transactions to the category you pick, or is deleted with "No category".

**On the phone**

- [ ] **7.12 Sign-in and your details.**
  Signed out, the sign-in screen shows the logo piece (it widens once to
  N<logo>MI, 7.16) and follows the phone's own dark mode. Under "Server
  settings" (open the first time), the server address, "Check address",
  sign in. The menu shows N<logo>MI and your name. Settings has "Your
  details" and "PIN sign-in", working like the web. Since 2026-12-28 the
  password and PIN boxes have the eye too (7.29).

- [ ] **7.13 Stage 5 on the phone.**
  Home greets you by name and shows the limits; a tap opens Activity with
  Charts open. Activity has the Cost field, and the limits card first inside
  Charts; Charts and History fold; History loads 50 more as you scroll.
  Stashes: Edit, Delete. Since 2026-12-26, Activity's History shows the
  latest 20 entries, grouped by day; with more than 20 matches, "View all
  transactions (N)" opens All transactions, which loads 50 more as you
  scroll, with no limit (7.20).

- [ ] **7.14 The same numbers on both.**
  Add a cost on the web, then sync the phone (pull down on Wallets, or the
  menu, Settings, Sync now): the cost and the balances are the same on both.

- [ ] **7.15 The APK (after part 6).**
  The launcher label says NAMI, with your logo as the icon. In the phone's
  Settings, Apps, NAMI, the version reads 0.5.0 (since 2026-12-29: 0.6.0).

**Final look, header and sign-out (web and phone; press Ctrl+F5 first on
the web)**

- [ ] **7.16 The sign-in logo piece.**
  Web: the piece holds the logo only. Point at it, or press Tab until it
  shows a ring: it widens smoothly to N<logo>MI and the form's notch
  follows; move away or Tab on, and it shrinks back. With Windows' animation
  effects off (Settings, Accessibility, Visual effects), it is wide and
  still. Phone: the piece starts small and widens once when the screen
  opens; tap the logo to play it again.

- [ ] **7.17 The header N<logo>MI.**
  Web: the header shows N<logo>MI, and a click on it opens Home; the menu in
  a narrow window shows the same at its top. Phone: the menu shows
  N<logo>MI at its top.

- [ ] **7.18 "Sign out of NAMI?"**
  Web: Sign out (in the header, the menu or Settings) opens a small box with
  Sign out and Cancel, focus on Cancel. Cancel, Escape or a click beside the
  box keeps you signed in; Sign out in the box signs you out. Phone: the
  menu's and Settings' Sign out ask "Sign out of NAMI?" with Cancel and
  Sign out.

- [ ] **7.20 History by day.**
  Web Transactions and phone Activity: the history is grouped by day ("Today",
  "Yesterday", "Thu, Dec 24"), each day with its count and net; a click or tap
  on a day's header folds it. With more than 20 matches, "View all
  transactions (N)" opens every match with the same filters; Back returns.

- [ ] **7.19 The rest of the final look.**
  No server address on the sign-in page (only "Can't reach NAMI right now"
  when the API is stopped); "Where's my code?" on the code pages; "Server
  settings" on the phone's sign-in; Sync issues in Settings with its count,
  and in the menu only while a change needs review.

- [ ] **7.21 "Where your money is": switch parts off.**
  Home, web and phone: click or tap a part under the donut (for example
  "Lent out"): it is struck through, leaves the donut, and the middle shows
  the money without it. The top follows: "Net worth · without Lent out",
  with Net worth and Have without it; Owe and this month's figures stay the
  same. "Show all" (under the list or at the top) brings every part back.
  [All the steps](../../README.md#where-your-money-is-switch-parts-off-2026-12-26)

- [ ] **7.22 Narrow screens: cards scroll sideways.**
  On the web at about 360 px wide (or the device toolbar), Home's "Income,
  expenses and costs" and "Recent activity", and each History day's rows,
  scroll sideways inside their card; the page itself does not.
  [All the steps](../../README.md#narrow-screens-cards-scroll-sideways-2026-12-26)

**Loans, Transactions and the eye, 2026-12-28 and 2026-12-29 (web and
phone; press Ctrl+F5 first on the web)**

Before the API's first start after the 2026-12-28 update, stop it and copy
`apps\api\.data` somewhere safe outside the Nami folder (step 3.1). On the
phone, reload the app in Expo Go, or install the APK 0.6.0 (part 6).

- [ ] **7.23 The Loans list.**
  Web and phone: a search (name, terms, amount, date) and filters for Start
  date, Type and Status; at first Open (overdue too), every date, Lent and
  borrowed. The list is split into Lent and Borrowed, one row per person
  with the total still owed; a row opens that person's page with all their
  loans on that side. "Add loan" at the top of the list (on the phone,
  "Add") opens an empty form; "Add loan" on a person's page fills in the
  name and the side. A loan's own page has no "Add loan". An archived loan
  is listed (Status "Archived" or "All statuses") but never counted in what
  is owed. On the web a loan's page has "← <their name>" at the top (such
  as "← Juan"), back to that person's page; from there, "← Loans" goes to
  the list. On the phone, Back from a loan goes to the person's screen.
  After deleting a loan, web and phone: that person's page while they still
  have loans on that side, else the Loans list.

- [ ] **7.24 The Loans badges.**
  Web and phone: Settled teal, Archived and "Archived, not counted" grey,
  Overdue amber. A loan's own page shows the same badge as the person's
  page (none while open). On the web an archived loan's row is faded, but
  its badge keeps its full colour.

- [ ] **7.25 The Transactions layout.**
  Under the filters, one box (on the phone, a card) on one line: the dates,
  "N found" while you search, In, Out and Costs. "Spending limits" is the
  first card inside Charts, with room under "Add limit". Pick Range with the
  "from" date after the "to" date: a yellow note, and no dates in the box
  or, on the web, in the "Top spending" note (never "All time").

- [ ] **7.26 "Clear filters".**
  Web and phone, on Transactions (Activity), All transactions and Loans: it
  shows only while a filter is changed. Transactions go back to this month,
  All wallets, All types and no search; Loans to Open, every start date,
  Lent and borrowed and no search. On the web the cursor then goes to the
  search box.

- [ ] **7.27 Titles and items.**
  Add an expense with a Title and two items ("+ Add item"): Amount shows
  their total and cannot be typed; the Cost stays separate. "Remove" both
  items: Amount can be typed again. The list shows the title on top, then
  the wallet, the category, "2 items", the cost and the note. A sync issue
  on such an entry shows the items in words, such as "fare ₱25.00, food
  ₱150.00".

- [ ] **7.28 The phone's filters and "Bring back".**
  Activity has "Wallet" (All wallets first) and "Type" (All types, Expense,
  Income, Transfer, With a cost), kept on All transactions; a choice with
  nothing in it says "No transactions for this choice." Back from All
  transactions returns to Activity with the filters as they were there
  (after "Clear filters" there, Activity starts again on this month). An
  archived wallet, stash, category or loan has "Bring back" on its edit
  screen.

- [ ] **7.29 The password eye.**
  Web and phone: every password and PIN box has an eye on its right; a
  click or tap shows what you typed, another hides it. A screen reader says
  "Show password" or "Hide password" ("Show PIN" or "Hide PIN" for a PIN).
  On the web the box hides again when its form is sent; on the phone a new
  screen starts hidden.
  [All the steps](../../README.md#loans-transactions-and-the-eye-checklist-2026-12-28-and-2026-12-29-for-the-user)

**More detail (the full lists):**
[README, Stage 4, part B checklist](../../README.md#stage-4-part-b-checklist-accounts-for-the-user) ·
[README, Stage 4 polish checklist](../../README.md#stage-4-polish-checklist-sign-in-theme-folding-logo-for-the-user) ·
[README, Stage 5 checklist](../../README.md#stage-5-checklist-costs-spending-limits-history-nami-for-the-user) ·
[README, Final look checklist](../../README.md#final-look-checklist-for-the-user) ·
[README, Header and sign-out](../../README.md#header-and-sign-out-2026-12-26) ·
[README, History by day](../../README.md#history-by-day-2026-12-26) ·
[README, Where your money is: switch parts off](../../README.md#where-your-money-is-switch-parts-off-2026-12-26) ·
[README, Narrow screens](../../README.md#narrow-screens-cards-scroll-sideways-2026-12-26) ·
[README, Loans, Transactions and the eye](../../README.md#loans-transactions-and-the-eye-checklist-2026-12-28-and-2026-12-29-for-the-user)

---

## 8. If something goes wrong

**8.1 The phone cannot reach the PC.**
Cable: `adb devices` must list the phone as `device`; run the two
`adb reverse` lines again after every reconnect (step 4.6); the app's server
address ("Server settings") must be `http://127.0.0.1:8787`. Wi-Fi: see step 4.17 and "If the
phone cannot reach the PC" in part 4. When in doubt, use the cable.

**8.2 The app says "update the app", or the web says "Reload the page
(Ctrl+F5)".**
The API refuses app versions from before stage 5, because they do not know
the cost and would show wrong balances. Since 2026-12-28 it also refuses
versions from before the transaction titles and items, which would drop
them.

- Web: press **Ctrl+F5**.
- Expo Go: reload the app, or close and open it again.
- An APK built before stage 5: build and install 0.5.0 (part 6). The old
  app keeps saving offline, and its changes sync once it is updated. Since
  2026-12-29 the build to install is 0.6.0.
- An APK built before 2026-12-28: build and install a new one, 0.6.0 (part
  6, "Later builds"). The same goes: its changes wait on the phone and sync
  once it is updated.

**8.3 The web page says it cannot reach the API.**
Start the API (window 1, `npm run api`) and reload the page. Open the web
app only at `http://localhost:5173` or `http://127.0.0.1:5173`: at any other
address the API refuses the page, and the page says it cannot reach the API.

**8.4 Port 5173 is in use.**
`npm run web` then stops with a message instead of picking another port (the
API allows only 5173). Close what uses the port, for example a second
`npm run web` window that is still open, and start again.

> **Not covered in the README yet:** how to find which program uses port
> 5173.

**8.5 The API does not start.**

- It names a setting: a line in `apps\api\.env` is wrong. Open the file
  yourself, fix that line, and start again.
- Another Nami API may still be running: only one program at a time may
  open the data folder (docs/design/04). Close the other API window and start
  again.

> **Not covered in the README yet:** what to do when another program uses
> port 8787.

**8.6 The API prints a note about `DEV_LOGIN_CODE`.**
That line in `apps\api\.env` is no longer used. You may delete it; until
then the API prints the note at every start.

**8.7 Packages are missing or broken after the copy.**
Install them again as in step 2.4:

```powershell
npm install
```

Then run step 2.5 again.

**8.8 The data did not come along (a new `dataset_id`, your account is
unknown).**
The API started without the copied `apps\api\.data` and made a new, empty
database. Phones then report that the server's data changed
(docs/design/04 names the choices "download fresh" and "upload this
phone's data"). Do not choose on the phone yet. Instead:

1. Stop the API on the home PC (Ctrl+C).
2. In the home PC's `apps\api`, rename `.data` to `.data-new`.
3. Copy `apps\api\.data` from the USB copy (step 1.4) into the home PC's
   `apps\api`. If you no longer have the USB copy, copy it from the
   laptop's Nami folder, with the laptop's API stopped.
4. Start the API again. `/health` then shows the old `dataset_id`.

If the phone already shows "The server database was reset or replaced"
(the menu, Settings), it keeps asking after the fix. Then choose "Download
fresh": the phone takes the data back from the PC. Changes saved only on
the phone since its last sync are lost. Do not choose "Upload this phone's
data": that is meant for a fresh, empty server.

**8.9 Expo Go says the project is for another SDK.**
Update Expo Go from the Play Store. Nami uses Expo SDK 58.

**8.10 The API ignores the settings file.**
Notepad may have saved it as `.env.txt`; `dir apps\api` shows the full
name. Save it again with "Save as type: All files", named exactly `.env`,
in `apps\api`, then delete the `.env.txt` file.

**8.11 No email arrives, or the code is refused.**

- Check the spam folder.
- If the page says the email could not be sent, the API window shows why.
- Made-up addresses (such as `demo@nami.local`) always go to
  `apps\api\dev-outbox`.
- "Too many wrong codes for this email in the last hour": wait about an
  hour, then ask for a new code.

**8.12 You are locked out of sign-in.**
5 wrong passwords lock password sign-in for 15 minutes: wait, or use
"Forgot password?". 5 wrong PINs lock PIN sign-in until you sign in once
with your password.

**8.13 `keytool` or `adb` is not found.**
Open a new PowerShell window after `setx` and the PATH change (step 6.2):
they only work in new windows. Inside the Platform-Tools folder, type
`.\adb` instead of `adb` (step 4.2).

**8.14 The phone refuses the new APK.**
Android refuses an update with a lower `versionCode`, and an update signed
with another key. Raise `versionCode` for every new build anyway.

- A lower number: raise `android.versionCode` ("Later builds" in part
  6). For the first stage 5 build, 2 is right. Since 2026-12-29, for the
  first 0.6.0 build, 3 is right.
- Another key: uninstall the old app first (sync first: uninstalling deletes
  the phone's own data), then install.

**8.15 The signing setup is gone after a prebuild.**
A prebuild with `--clean` makes `build.gradle` again. Redo step 6.7.

**8.16 The web still looks old (the logo piece does not widen, the header
says NAMI in plain letters, Sign out does not ask).**
The browser still has the old page and styles: press **Ctrl+F5** on the
page.

**More detail:** [README, If the phone cannot reach the PC](../../README.md#if-the-phone-cannot-reach-the-pc) ·
[README, Stage 5 checklist](../../README.md#stage-5-checklist-costs-spending-limits-history-nami-for-the-user) ·
[README, Start the web app](../../README.md#start-the-web-app) ·
[docs/design/04, The PGlite data folder](../design/04-local-and-deploy.md#the-pglite-data-folder) ·
[docs/design/04, Getting the phone to reach the API](../design/04-local-and-deploy.md#getting-the-phone-to-reach-the-api)
