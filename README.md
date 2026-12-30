# Nami

A practice personal-finance app: wallets, income and expenses, transfers,
savings stashes and loans (lent and borrowed). Works offline on the phone and
syncs with a small server. Design: `docs/design/01-structure.md` to
`docs/design/04-local-and-deploy.md`. Progress: `docs/progress/progress.md`.

| Part | Folder | State |
|---|---|---|
| Shared rules (money, IDs, contracts, conflict rule, balances) | `packages/shared` | stage 1, done |
| Sync + read API (Hono, PGlite, Drizzle) | `apps/api` | stage 1, done |
| Web app (React + Vite, online only) | `apps/web` | stage 2, done |
| Phone app (Expo SDK 58, offline first, runs in Expo Go) | `apps/mobile` | stage 3, done |
| Layout, Home, charts, filters and search, wallet numbers (web and phone) | all | stage 4 part A, done |
| Accounts: sign up, email verification, password or PIN sign-in, personal details | all | stage 4 part B, done |
| Transaction costs, spending limits, History pages, deleting stashes, the NAMI sign-in layout (web and phone) | all | stage 5, built (see "Stage 5 checklist") |
| Final look: sign-in without the server address, "Where's my code?", Server settings on the phone, Sync issues in Settings, plain words, the logo piece, quiet links (web and phone) | all | built 2026-12-26 (see "Final look checklist") |
| Header and menu brand N<logo>MI; sign-out asks first (web dialog, phone question) | all | built 2026-12-26 (see "Header and sign-out" in the Final look checklist) |
| History by day: day groups that fold, the latest 20 and "View all transactions", the All transactions page (web and phone) | all | built 2026-12-26 (see "History by day" in the Final look checklist) |
| Home, "Where your money is": switch parts off to see the money without them (web and phone) | all | built 2026-12-26 (see "Where your money is: switch parts off" in the Final look checklist) |
| Narrow screens: Home's chart and Recent activity, and History's days, scroll sideways inside their card (web) | all | built 2026-12-26 (see "Narrow screens" in the Final look checklist) |
| Loans search, filters and person pages; the Transactions totals box and the limits inside Charts; transaction titles and item rows; the eye on password and PIN boxes; one badge rule on Loans, "Clear filters", the phone's Wallet and Type filters; APK 0.6.0 (web and phone) | all | built 2026-12-28 and 2026-12-29 (see "Loans, Transactions and the eye checklist") |

Not in v1: Supabase, more than one currency (pesos only), split
transactions, sync while the app is closed.

## Prerequisites

- Node.js 22 or newer (built and tested with Node 24.21.0) and npm 10 or
  newer (tested with npm 11.19.0).
- Nothing else: the database (PGlite) is PostgreSQL running inside Node.
  No database server to install, no account needed.

## Install

From the `Nami` folder:

```bash
npm install
```

The project's `.npmrc` keeps installs careful:
- `ignore-scripts=true`: no package runs install scripts on your PC. Nothing
  in v1 needs them.
- `save-exact=true`: exact versions, no surprise upgrades.
- `before=2026-12-15`: new packages are picked from versions at least a few
  days old (freshly published versions are skipped). Move the date forward
  when you add packages later.
- `registry=https://registry.npmjs.org/`: always over https.

The safety check of the installed packages is in
`docs/security/security-check.md`.

## Start the API

```bash
npm run api
```

(The same as `npm run start -w apps/api`.) You should see:

```
Nami API on http://127.0.0.1:8787  (data: ...\Nami\apps\api\.data\pglite)
```

- First start: creates the data folder `apps/api/.data/pglite` and sets up
  the tables (migrations run automatically at every start).
- After an update that changes the database (the 2026-12-28 update does:
  migration `0007_title_items`, for the transaction titles and items):
  before its first start, stop the API and copy the folder
  `apps/api/.data` somewhere safe, outside the Nami folder. The update runs
  by itself on that start. Existing entries stay as they are.
- Stop: `Ctrl+C` in that window.
- Start over with an empty database: stop the API, delete the folder
  `apps/api/.data`, start again (the server gets a new `dataset_id`).

**Settings.** None are needed. To change one, create `apps/api/.env` (or
copy `apps/api/.env.example` to `apps/api/.env`) and put the lines you need
in it. The main ones:

| Setting | Default | Meaning |
|---|---|---|
| `HOST` | `127.0.0.1` | This PC only (the phone's cable route needs nothing more). `0.0.0.0` lets a phone on the same Wi-Fi reach it: home Wi-Fi or your own hotspot only, never a company or public network (see "Test on your phone", route 2) |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM` | empty | The email account that sends the sign-up and password reset codes. Empty: no email is sent, and each code is written to a file in the dev outbox instead. See "Email setup at home" |
| `DEV_OUTBOX_DIR` | `./dev-outbox` | Where those code emails are saved as files while no email account is set up (and always for made-up addresses such as `demo@nami.local`), relative to `apps/api` |
| `DEV_LOGIN_CODE` | (not used) | No longer used: no setting turns on the old sign-in without a password (only the API's tests use it). If your `apps\api\.env` still has this line, you may delete it; until then the API prints a note at start |
| `PORT` | `8787` | Port |
| `PGLITE_DATA_DIR` | `./.data/pglite` | Data folder, relative to `apps/api` |
| `DEV_JWT_SECRET` | empty | Empty: a random secret is kept in `apps/api/.data/dev-jwt-secret` |
| `CORS_ORIGINS` | `http://localhost:5173,http://127.0.0.1:5173` | Browser pages allowed to call the API; pages of any other site get `403` (see "Web pages" under "Limits on `/auth`") |

### Is it up?

Open http://127.0.0.1:8787/health in a browser. Expected:

```json
{"ok":true,"dataset_id":"<a UUID>","schema_version":4,"min_schema_version":4,"dev_login_code_required":false}
```

Or in PowerShell: `Invoke-RestMethod http://127.0.0.1:8787/health`

### Try it by hand (PowerShell, optional)

Sign in with your account (create it first on the web, see "Stage 4, part B
checklist"), list the default categories, create a wallet through the sync
endpoint, then list wallets with their balances. The password is typed at
the prompt, so it stays out of the command history:

```powershell
$api = 'http://127.0.0.1:8787'
$pw = Read-Host 'Your Nami password'
$login = Invoke-RestMethod -Method Post -Uri "$api/auth/login" -ContentType 'application/json' -Body (@{ identifier = 'demo@nami.local'; password = $pw } | ConvertTo-Json)
Remove-Variable pw
$h = @{ Authorization = "Bearer $($login.access_token)" }
(Invoke-RestMethod "$api/api/categories" -Headers $h).categories | Select-Object name, kind

$now = (Get-Date).ToUniversalTime().ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'")
$body = @{
  device_id = [guid]::NewGuid().ToString()
  platform = 'web'
  schema_version = 4
  mutations = @(@{
    mutation_id = [guid]::NewGuid().ToString()
    entity = 'wallets'; op = 'create'; id = [guid]::NewGuid().ToString()
    set = @{ user_id = $login.user.id; name = 'Cash'; kind = 'cash'; opening_balance_minor = 50000; created_at = $now; updated_at = $now }
    expect = $null
  })
} | ConvertTo-Json -Depth 6
(Invoke-RestMethod -Method Post -Uri "$api/sync/push" -Headers $h -ContentType 'application/json' -Body $body).results
(Invoke-RestMethod "$api/api/wallets" -Headers $h).wallets | Select-Object name, balance_minor, available_minor
```

Amounts are whole centavos: `50000` is ₱500.00.

## Start the web app

The web app talks to the API, so start the API first and keep it running.
Use two terminal windows, both in the `Nami` folder:

| Window | Command | Leave it open |
|---|---|---|
| 1 | `npm run api` | yes |
| 2 | `npm run web` | yes |

Window 2 prints a line like `Local: http://localhost:5173/`. Open
http://localhost:5173 in your browser. The first time, choose "Create an
account" (see "Stage 4, part B checklist"); after that, sign in with your
email or username and your password or PIN. Stop each with `Ctrl+C`.

- The web app only works while the API runs: it keeps nothing of its own
  except the sign-in, this browser's device ID and its open sync issues
  (in the browser's local storage).
- Two browsers (for example Edge and Chrome, or a normal and a private
  window) signed in with the same email act as two devices. That is the
  easy way to see a sync conflict.
- Port 5173 is fixed: if something else uses it, `npm run web` stops with
  a message instead of picking another port (the API allows only 5173).

**Settings.** None are needed. To point the web app at another API address,
copy `apps/web/.env.example` to `apps/web/.env` and edit
`VITE_API_URL` (default `http://127.0.0.1:8787`). Anything starting with
`VITE_` is built into the page, so never put a secret there.

**Production build** (optional; makes files, starts nothing):

```bash
npm run web:build
```

The result is in `apps/web/dist` (ignored by `.gitignore`).

### What the web app has

| Screen | What you can do |
|---|---|
| Home (stage 4, the start page) | Net worth (what you have minus what you owe); a donut of where your money is (free money per wallet, in stashes, lent out; at most 6 slices, the rest as "Other"), each slice with its name, amount and share; what you owe (wallets below zero such as credit cards, and borrowed money still owed), listed apart, never as slices; income and expenses of the last six months (chart and table); recent activity. Stage 5: "Hi, <first name>!" as the title (else the username, else the part of the email before the @); costs in the month figures and the chart; the spending limits as bars (read only, a click opens Transactions with Charts open, where the limits are; nothing shown when there are none) |
| Wallets | Add, edit, archive and bring back wallets. Each shows its balance, how much is in stashes, and what is available. Total at the top. Stage 4: charts by wallet and by type; bank, e-wallet and credit card wallets can keep their account or card number, shown as •••• and the last 4 until you press the eye. Stage 5: two parts that fold by their titles, "Your wallets" and "Charts" (By wallet and By type together, like the Charts part of Transactions) |
| Transactions | Add, edit and delete expenses, income and transfers. Stage 4: dates by year, month, day or a range (from, to, or both); search over the note, amount ("1,250.50", "1250"), date ("Dec 22", "2026-12-22"), category and wallet (since 2026-12-28 also the title, the item names and the item amounts); filter by wallet and type; totals in and out of what is shown; charts of income and expenses (six months up to the period's end) and the top expense categories of the period. Stage 5: an optional Cost (a fee) after the Amount on every kind; a "With a cost" type filter; totals In, Out and Costs; the spending limits (add, edit, delete); "Charts" and "History" fold by their titles; History shows 50 entries a page with Prev, Next and "Page x of y", while the search, filters, totals and charts always cover every match. Since 2026-12-26: History groups the entries by day and shows the latest 20; with more matches, "View all transactions (N)" opens the All transactions page with the same filters, and the pages of 50 with Prev, Next and "Page x of y" are there (see "History by day (2026-12-26)"). Since 2026-12-28: the dates, "N found" (while searching), In, Out and Costs sit on one line in their own box under the filters, here and on All transactions; the spending limits are the first card inside Charts (add, edit and delete them there), with a note that each limit counts its own period, not the filters; an expense or income can have a Title (optional, up to 100 characters; the box shows "Camping Adventure" as an example) and item rows (optional, up to 50, each a name of up to 100 characters and an amount above 0, no minus sign): with items, Amount is their exact total, fills itself and cannot be typed, while the Cost stays separate; without items you type the amount as before; a transfer has neither, and picking Transfer clears them; a row shows the title on top (else the category, else "Expense" or "Income") and below it the wallet, the category (when the title is on top), "N items", the cost and the note. Since 2026-12-29: "Clear filters" at the end of the filter row, here and on All transactions, shows only while a filter differs from the start and puts back this month, All wallets, All types and no search (then the cursor is in the search box); the dates in the totals box and in the "Top spending" note show only while the chosen dates can be used, so a wrong range or a missing month, year or day shows no dates there (never "All time") |
| Stashes | Add a stash (target and date optional). Set money aside from a wallet or take it out; progress bar; where the money is held; history. Stage 4: each stash's share, and progress to all targets together. Stage 5: delete a stash together with its movements (the question names the money that goes back to each wallet's available balance) |
| Loans | Money you lent and money you borrowed. Add collections or repayments, charges (interest, fees) and write-offs; outstanding amount; settled badge; delete a loan together with its entries. Stage 4: owed to you and owed by you, and how much of each side is settled. Since 2026-12-28: a search over the name, the terms, the amounts (the loan, and what is still owed) and the dates (start and due), where every word must match; filters for Start date (All, Year, Month, Day, Range), Type (Lent and borrowed, Lent, Borrowed) and Status (Open at first, overdue loans included; Overdue, Settled, Archived, All statuses). The old "Show settled and archived" tick box is gone. The filters stay while you open a person or a loan and come back (until the browser tab closes). The list is split into Lent and Borrowed, one row per person: the name, how many matching loans, and the total still owed. A person's row opens their page: all their loans on that side, newest first, with Settled, Overdue and "Archived, not counted" badges. "Add loan" on a person's page, and on a loan's page next to Collection (or Repayment), Charge and Write-off, opens a new loan with the name and the side filled in; the list's own "Add loan" opens an empty form. The tiles and the chart follow the filters. Archived loans never count in what is owed (the rows, the Lent and Borrowed totals, a person's page, the tiles and the chart); where every loan is archived, "Archived" shows instead of ₱0.00. Since 2026-12-29: a loan's own page has no "Add loan" (it stays at the top of the list and on a person's page); the loan's page shows the same status badge as the person's page (Overdue, Settled or "Archived, not counted"; none while open); the badges follow one colour rule on every Loans page, on the web and the phone: Settled teal, Archived and "Archived, not counted" grey, Overdue amber; an archived loan's row is faded, but its badge keeps its full colour; "Clear filters" at the end of the filter row shows only while a filter differs from the start and puts back Open, all start dates, Lent and borrowed and no search |
| Sign in (stage 4 part B) | Sign in with your email or username and your password or 6-digit PIN; create an account (email, optional username, password, personal details); confirm the email with the 6-digit code; forgot password; right after confirming, an optional PIN. Stage 5: the form wraps around the NAMI logo piece in the upper right corner. Since 2026-12-28: every password and PIN box (here and in Settings, on the web and the phone) has an eye on its right that shows or hides what was typed; a screen reader hears "Show password" or "Hide password" ("Show PIN" or "Hide PIN" for a PIN). Since 2026-12-29 the web hides the box again when its form is sent |
| Settings (stage 4) | Theme, who is signed in, Sync issues (with the count of changes that need review), sign out. Part B: your details (full name, username, email, birth date with the age, mobile number, address; Edit), and PIN sign-in (set up, change or remove, each with your password) |
| Categories | Expense and income categories: add, rename, archive, delete. Deleting one that is in use first asks where its transactions go (another category of the same kind, or "No category"). Stage 5: its spending limits go with the transactions to the category picked, or are deleted with "No category" |
| Sync issues | Saves that clashed with another device. Each one shows both versions side by side, with two choices |

**The phone app since 2026-12-29.** Activity has the web's Wallet and Type
filters (Wallet: All wallets or one wallet; Type: All types, Expense,
Income, Transfer, With a cost), and "View all transactions" carries them to
All transactions. A choice with nothing in it says "No transactions for
this choice." Activity, All transactions and the Loans list have "Clear
filters", as on the web. An archived wallet, stash, category or loan has
"Bring back" (was "Unarchive") on its edit screen.

On a narrow window (below 640 px wide, such as a phone's browser) the tabs,
your name, the theme, Settings and Sign out move into the menu (the three
lines at the top left). The phone app always has that menu. Charts use the
same colours on the web and the phone, in light and dark, and every slice or
bar also shows its name and amount, so colour is never the only key.

Warnings never block a save: a wallet going below zero, taking out more than
a stash holds in that wallet, or paying more than a loan's outstanding
amount all show a yellow note, and the save still works.

## Test on your phone (stage 3)

The phone app runs inside **Expo Go** (Expo's app from the Play Store): no
APK build and no Expo account. It keeps its data in SQLite on the phone and
syncs with the API on your PC. There are two ways to connect the phone to
the PC. Use the first one; the second is only for your home Wi-Fi or your
own phone hotspot.

| Route | What opens on the network | When |
|---|---|---|
| **1. USB cable + `adb reverse`** | Nothing. The API stays on `127.0.0.1` (this PC only); the phone reaches it through the cable. No `.env` file, no firewall rule | Always the first choice, also at work |
| 2. Same Wi-Fi | The API (port 8787) and Expo's development server (port 8081, which serves the app's code) can be reached by every device on that Wi-Fi while they run. Plain `http`: your password or PIN, the sign-in token and your data cross the Wi-Fi unencrypted | **Only on your home Wi-Fi or your own phone hotspot. Never on a company or public network** |

About Expo: `npm run mobile` (and `npm run mobile:usb`) runs Expo's command line on the PC with
telemetry off and offline mode on (`EXPO_NO_TELEMETRY=1`, `EXPO_OFFLINE=1`),
so the command line sends nothing to Expo and asks for no login. Expo Go
itself is Expo's app on the phone; what it contacts is up to that app and
outside Nami's code.

### Route 1: USB cable (first choice)

**Once:**

1. **Expo Go.** On the phone, install "Expo Go" (by Expo) from the Play
   Store. It only runs projects made for the newest Expo SDK; Nami uses SDK
   58. If Expo Go later says the project is for another SDK, update Expo Go.
2. **adb on the PC.** Download Google's "SDK Platform-Tools for Windows"
   (developer.android.com, Android SDK Platform-Tools), unzip it, for
   example to `C:\platform-tools`, and run the `adb` commands below from
   that folder (or add it to PATH). This project does not install it.
3. **USB debugging on the phone.** Settings, About phone, tap "Build number"
   seven times (Developer options appear), then Settings, System, Developer
   options, turn on "USB debugging". Connect the cable; the phone asks
   "Allow USB debugging?" for this PC: Allow.
4. **No HOST setting.** Leave `apps\api\.env` without a `HOST` line (or
   `HOST=127.0.0.1`). The API stays on this PC only.

**Each time:**

1. Connect the phone with the cable. In PowerShell: `adb devices` shows the
   phone as `device` (if it says `unauthorized`, accept the prompt on the
   phone).
2. Let the phone reach the PC's API and Expo server through the cable:

   ```
   adb reverse tcp:8787 tcp:8787
   adb reverse tcp:8081 tcp:8081
   ```

   (Again after every reconnect of the cable.)
3. **Start the API** (terminal 1, `Nami` folder): `npm run api`. It prints
   `Nami API on http://127.0.0.1:8787`.
4. **Check from the phone:** open the phone's browser at
   `http://127.0.0.1:8787/health`. It shows `"ok":true`.
5. **Start the phone app's server** (terminal 2, `Nami` folder):
   `npm run mobile:usb` (Expo with `--localhost`). It shows a QR code for
   `exp://127.0.0.1:8081`. The first start takes a minute. If Windows
   Firewall asks about Node.js here, choose **Cancel** (leave both boxes
   unticked): the cable route does not need it. Windows may keep that
   Cancel as a "Block" rule for Node.js; route 2 later needs it gone (see
   route 2, step 2).
6. **Open it in Expo Go:** scan the QR code in Expo Go, or tap "Enter URL
   manually" and type `exp://127.0.0.1:8081`. The first load builds the app
   (a progress bar), then the Nami sign-in screen shows.
7. **Sign in:** under "Server settings" (open the first time), Server address
   `http://127.0.0.1:8787`, tap "Check address" (it says "Connected to NAMI."), then your email or username and your password or
   PIN (the same account as on the web shows the same data), then Sign in.
   "Create an account", the code and "Forgot password?" work on the phone
   too. The address is saved on the phone; change it later in the menu,
   Settings (a new address asks you to sign in again; the data stays).
8. **Stop:** `Ctrl+C` in both terminals; `adb reverse --remove-all` (or just
   unplug). The phone keeps its data and keeps working offline; it syncs
   again the next time it reaches the API.

### Route 2: same Wi-Fi (home Wi-Fi or your own hotspot only)

Read the table above first. On a work PC, use this route only on your home
Wi-Fi or your phone's own hotspot, **never on a company or public network**,
and do not change a company network's profile or firewall settings.

> **Not encrypted on the Wi-Fi.** On this route the phone talks to the API
> over plain `http`, so your password, PIN and emailed codes cross the
> Wi-Fi unencrypted, and any device on that network could read them. Use it
> only at home or on your own hotspot, give Nami a password you use nowhere
> else, and prefer route 1 (the cable) when you can.

**Once:**

1. **Expo Go** as in route 1.
2. **Same network.** The phone and the PC on your home Wi-Fi, or the PC
   connected to the phone's own hotspot. Windows must treat that network as
   **Private** (Settings, Network & internet, Wi-Fi, that network, Network
   profile type). Change this only for your own home network or hotspot.
3. **API settings file.** In the folder `apps\api`, create a file named
   exactly `.env` (if you already have one, open it and keep its other
   lines) with this line:

   ```
   HOST=0.0.0.0
   ```

   - `HOST=0.0.0.0`: the API also answers on the Wi-Fi, so the phone can
     reach it. Signing in still needs your password or PIN; the old
     sign-in without a password stays off on the Wi-Fi.
   - If an older `.env` still has a `DEV_LOGIN_CODE` line, you may delete
     it: it is no longer used (the API prints a note at start while it is
     there).
   - Notepad tip: choose "Save as type: All files", or Windows names it
     `.env.txt` and the API does not see it.
4. **The PC's address.** In PowerShell run `ipconfig`. Under "Wireless LAN
   adapter Wi-Fi", the line "IPv4 Address" shows it, for example
   `192.168.1.20`. The API address for the phone is then
   `http://192.168.1.20:8787` (your number, port 8787). It can change when
   you join another network.

**Each time:**

1. **Start the API** (terminal 1, `Nami` folder): `npm run api`. It prints
   `Nami API on http://0.0.0.0:8787`. The first time, Windows Firewall asks
   whether Node.js may communicate on networks: tick **Private networks**
   only (leave Public unticked), then Allow. This allows every Node.js
   program on the PC, not only Nami, until you remove it (see "Afterwards").
2. **Check from the phone:** the phone's browser at
   `http://192.168.1.20:8787/health` (your address) shows `"ok":true`. If it
   does not load, either a firewall rule blocks Node.js or the network blocks
   phone-to-PC traffic. First look for a "Block" rule left from route 1:
   Windows Security, Firewall & network protection, Advanced settings,
   Inbound Rules, entries named "Node.js JavaScript Runtime" with a red
   "Block" sign; remove the ones made on the day you tested route 1, then
   try again. If it still does not load, use route 1.
3. **Start the phone app's server** (terminal 2): `npm run mobile`. It shows
   a QR code and serves on port 8081.
4. **Open it in Expo Go:** scan the QR code.
5. **Sign in:** under "Server settings", Server address
   `http://192.168.1.20:8787` (your address), "Check address" (it says
   "Connected to NAMI."), then your email or username
   and your password or PIN, then Sign in.
6. **Stop:** `Ctrl+C` in both terminals.

**Afterwards (when you are done testing on the Wi-Fi):**

1. Delete the `HOST` line from `apps\api\.env` (or set `HOST=127.0.0.1`):
   the API is back to this PC only.
2. Remove the firewall rule this test added: Windows Security, Firewall &
   network protection, "Allow an app through firewall", "Change settings",
   select the "Node.js JavaScript Runtime" entry this test added (Private
   ticked), Remove, OK. Leave entries the PC had before the test alone.
3. If you changed a network to Private only for this test, set it back to
   Public.

### Stage 3 checklist

Start the web app too (terminal 3, see "Start the web app"), and sign in
there with the same email.

1. `npm run typecheck` shows no errors; `npm test` shows every test passing
   (the current count is in "Tests"); `npm run bundle-check -w apps/mobile`
   ends with `Exported: dist` (it builds the phone bundle on the PC, no
   server).
2. Sign in on the phone as above. Wallets shows "All changes synced", and
   what you added on the web is there. The menu, Categories shows the
   default categories.
3. **Offline add:** take the phone offline. Cable route:
   `adb reverse --remove tcp:8787` (the phone loses the API; the web keeps
   it). Wi-Fi route: airplane mode. Add a wallet "Phone cash" with ₱500 and
   an expense of ₱120 from it. Both show at once with "Waiting to sync";
   the wallet shows ₱380.00; the top of Wallets says the phone cannot reach
   the API.
4. **Back online:** cable route: `adb reverse tcp:8787 tcp:8787`; Wi-Fi
   route: airplane mode off. Pull down on Wallets (or the menu, Settings,
   Sync now): the badges go away and Wallets says "All changes synced". Reload
   the web app: the wallet and the expense are there.
5. **Conflict:** pick one transaction. Phone offline: change its amount to
   ₱130 and save. On the web, change the same transaction to ₱150. Phone
   online again and synced: the phone shows ₱150.00 with "Needs review",
   and Wallets shows "1 change needs your review". Tap it: Sync issues
   shows the amount (marked "changed on both") with ₱130.00 (this phone)
   against ₱150.00 (another device). Tap "Keep this phone's": after the
   sync, the phone and the web (after a reload) show ₱130.00.
6. **A form left open:** on the phone, open a transaction's edit sheet and
   leave it open. On the web, change that transaction's amount. On the
   phone, switch to another app and back (the phone syncs when it comes
   back to the front; or wait a minute), then change only the note and
   Save: the amount keeps the web's value, the note is the
   phone's, and no sync issue appears.
7. **Delete conflict:** phone offline, delete a transaction; on the web,
   change that transaction's amount; phone online: Sync issues says
   "Changed on another device after you deleted it", with "Delete anyway"
   and "Keep it".
8. **Category delete:** the menu, Categories, open a category that has
   transactions, "Delete...": it says how many use it; pick where to move
   them (or "No category"), then "Delete category". Same rule as the web.
9. **Theme:** the menu, Settings, Theme. Dark: every screen and form turns
   dark. Light: light again. System default: switch the phone's dark theme
   on and off (Android quick settings): the app follows right away.
10. **Kept on the phone:** close Expo Go completely and open the project
    again (Expo Go lists it under recently opened while terminal 2 runs):
    still signed in, data still there.
11. **Sign out and in:** the menu, Settings, Sign out: the sign-in screen shows
    without an "expired" note. Sign in again: the data is still there.
12. A wrong address says it cannot reach the API; a wrong password says
    "The email, username or password is wrong."
13. **Settled loans:** on the web Loans tab, set Status to "Settled" (or
    "All statuses"; the list starts on "Open", so settled loans are hidden
    until then). A person whose loans are all settled shows a small
    "Settled" pill on the right of their row, and on their page each settled
    loan has one too, also in a narrow window and in both themes. On the
    loan's page the pill sits next to the "They still owe ₱0.00" tile
    instead of stretching into a bar. On the phone, Loans hides settled
    loans at first too: pick Status "Settled" or "All" to see them, with the
    same pill on the person's row and on their loans; the loan's page shows
    it under the amount.

### If the phone cannot reach the PC

- Cable route: `adb devices` must list the phone as `device`; run the two
  `adb reverse` lines again after every reconnect; the server address in the
  app (sign-in screen, "Server settings") must be `http://127.0.0.1:8787`.
- Wi-Fi route: if `/health` does not open in the phone's browser, the
  network blocks traffic between devices (common on company and public
  Wi-Fi). Do not change the network or firewall settings: use the cable
  route.

## Endpoints

| Method and path | Sign-in | What |
|---|---|---|
| `GET /health` | no | Up check, `dataset_id`, sync version, `dev_login_code_required` |
| `POST /auth/register` | no | Stage 4 part B: `email`, `password`, `first_name`, `last_name`, `birth_date` (and optional `username`, `middle_name`, `suffix`, `mobile_number`, `address`). Sends the 6-digit code; answers `delivery`: `email` or `outbox`. Stage 5: while an earlier sign-up for the email is still waiting with a code that works, only the PC that runs the API may replace it; other devices get `409 signup_waiting` (enter the code from the email, or sign up again after it expires, at most 15 minutes) |
| `POST /auth/verify` | no | `email`, `code` and `password` (the one chosen at sign-up, so someone who signs up again with your email cannot use your code): confirms the email and signs in (token). The code is checked first and the password only for the right code, so someone without the code can neither guess the password nor lock it |
| `POST /auth/resend` | no | `email`: a new code (at most one a minute; older codes stop working; none after too many wrong codes, see below) |
| `POST /auth/login` | no | `identifier` (email or username) with `password` or `pin`: a token. 5 wrong passwords lock password sign-in for 15 minutes; 5 wrong PINs lock PIN sign-in until a password sign-in |
| `POST /auth/forgot` | no | `email`: a reset code (the same answer whether or not the email has an account) |
| `POST /auth/reset` | no | `email`, `code`, `password`: new password, signs in, and signs other devices out. It also removes the PIN; the answer's `pin_removed` says whether there was one, and both apps then offer to set a new one |
| `POST /account/profile` | yes | Personal details and username |
| `POST /account/pin` | yes | `password`, `pin`: set up or change the PIN |
| `POST /account/pin/remove` | yes | `password`: PIN sign-in off |
| `POST /auth/dev-login` | no | Tests only: the tests turn it on when they build the app; no setting does (`DEV_LOGIN_CODE` is no longer used), so the running API answers 404. Never opens an email that has a password. The screens never use it |
| `POST /sync/push` | yes | Send changes (`docs/design/03-sync.md`, sections 5 and 6) |
| `GET /sync/pull` | yes | Get changes after a cursor (section 7) |
| `GET /api/me` | yes | The signed-in user with the personal details, `has_pin` and `pin_locked` (never a password or PIN) |
| `GET /api/wallets` | yes | Wallets with `balance_minor`, `stashed_minor`, `available_minor` |
| `GET /api/categories?kind=` | yes | Categories |
| `GET /api/transactions?from=&to=&wallet_id=&category_id=&kind=&limit=` | yes | Newest first, up to 1000 a page. Stage 5: `has_cost=1` (only those with a cost) and `after=<occurred_on>\|<created_at>\|<id>` of the last row for the next page (the web app reads every page) |
| `GET /api/stashes` | yes | Stashes with `saved_minor` and the amount per wallet |
| `GET /api/stashes/:id/movements` | yes | Allocations and withdrawals of one stash |
| `GET /api/loans` | yes | Loans with `outstanding_minor`, `settled`, and (stage 4) `charged_minor` and `settled_minor` |
| `GET /api/summary?from=&to=` | yes | Stage 4: income and expenses added up per month and category (transfers left out), for the charts. Stage 5: plus one `cost` row per month (the costs of every kind, transfers too) |
| `GET /api/spending-limits?today=` | yes | Stage 5: the spending limits, each with its window (`from`, `to`) for that day and `spent_minor` (expense amounts plus every cost, in the limit's category when it has one) |
| `GET /api/loans/:id/entries` | yes | Payments, charges and write-offs of one loan |

Changes always go through `/sync/push`, from the web too, so every device
follows the same conflict rules.

**Limits on `/auth`** (stage 4 review):

- **Wrong codes, per email:** sign-up codes and reset codes are counted
  separately, across every code sent, so a new code gives no new guesses.
  After 10 wrong codes in an hour, or 20 in a day, no new code is sent and
  even the right code is refused on other devices ("Too many wrong codes
  for this email in the last hour. Wait about an hour, then ask for a new
  code."). Each code still has its own 5 tries and 15 minutes. A code's
  tries count until an hour after its last possible try, so the wait can be
  up to 75 minutes. The count never starts over, not even with a new
  sign-up, and every wrong code counts for every device, the PC included.
- **On the PC the limit is twice as high** (20 an hour, 40 a day). Other
  devices stop at their own limit, so even when someone else filled the
  window, the PC always has at least 10 an hour and 20 a day left. "The
  PC" means the PC that runs the API: its web app (opened at
  `localhost:5173`, calling the API at its default `127.0.0.1:8787`), or
  the phone on the USB cable through `adb reverse`. The API knows it by
  the connection's own address (loopback), which another device cannot
  fake. Web pages of other sites open in the PC's browser do not count as
  the PC (the API checks the page's origin), nor does the web app if you
  point it (`VITE_API_URL`) at the PC's Wi-Fi address. Every app on a phone
  using `adb reverse`, and anyone else signed in on the same PC, does count
  as the PC: they get its limit too, which is why it still has one.
- **The trade-off:** anyone who can reach the API from another device (the
  Wi-Fi route) and knows an email can fill its reset window with wrong
  codes; and someone who signs up first with your email, with a password of
  their own, can fill its sign-up window. Then "Forgot password?" or the
  sign-up for that email is blocked on other devices for up to a day.
  Signing in with the password or PIN still works, and on the PC sign-up
  and reset keep a share of their own; the answers say so. That share has
  a limit too, which someone on the PC itself could use up. On the cable
  route no other device reaches the API, and web pages of other sites get
  nothing (see "Web pages" below), so only a program on the PC or an app on
  the cabled phone could fill the window.
- **Signing up again with the same email** (decided in stage 5): while a
  sign-up still waits for its code (the code is unused, has tries left and
  has not expired, so at most 15 minutes), only the PC that runs the API
  may replace it with a new sign-up. Other devices get `409
  signup_waiting` ("A sign-up for this email is waiting for its code,
  which works for N more minutes..."). One way is left: someone on another
  device can use up the code's 5 tries with wrong codes; the sign-up then
  no longer waits, and they may replace it. The wrong-code window above
  caps that: 5 wrong codes per code means at most 2 replacements an hour
  and 4 a day from other devices, and none once their window is full (no
  new code is sent). On the cable route only a program on the PC or an app
  on the cabled phone could try it.
- **Requests, per device:** at most 60 calls to `/auth` in 10 minutes
  from one address ("Too many sign-in requests from this device..."). Kept
  in memory: restarting the API clears it. Everything on the PC (its web
  app, the cabled phone, other programs) has the same address, so it
  shares one count.
- **Web pages:** a browser tells the API which site a page comes from (its
  origin), and a page cannot change that. A page of a site not in
  `CORS_ORIGINS` gets `403` ("Web pages of this site may not use the
  Nami API.") for every request that names its site, before anything else:
  every POST, and every read whose answer a page could see. Plain loads
  such as an image name no site; they get through, but the page cannot read
  the answer, and they do not count against the `/auth` limit (only POSTs
  do). So a page open in the PC's browser cannot use up the PC's count.
  The web app itself must be opened at an address in `CORS_ORIGINS`
  (`localhost:5173` or `127.0.0.1:5173`): anywhere else the browser hides
  the 403, and the page says it cannot reach the API. Every request body
  must also be sent as `application/json`, as both apps do; then a
  browser always asks first, and the API says no to other sites.

**What the answers reveal** (chosen on purpose): sign-up says when an email
or username is taken, and sign-in says when an email has data from before
accounts; both are needed to use the app. The PIN sign-in counts down the
tries left, so the owner does not lock themselves out by mistake; that
shows an account has a PIN, which the lock after 5 wrong PINs would show
anyway. "Forgot password?" answers the same for any email, and the reset
checks the password rules before it looks the email up.

## Tests

```bash
npm run typecheck
npm test
```

The API tests run the real app inside the test process (`app.request`) on
an in-memory PGlite: no port is opened, no data folder is written, no other
database is used. The web tests check the forms, the API client (with a
fake server) and the conflict handling, and run the web client against the
real API the same in-process way. The phone tests run the phone's real
repo and sync code on an in-memory SQLite (Node's built-in `node:sqlite`
under Drizzle's expo-sqlite driver; nothing to install) against the same
in-process API: the outbox rules, push and pull, every conflict choice,
retries, server resets, and two simulated phones making random offline
edits (`NAMI_SIM_SEEDS=40 npm test` runs 40 random runs instead of 3).

Current count (2026-12-29): 78 test files, 1053 tests. The phone bundle check
(`npm run bundle-check -w apps/mobile`) builds the Android bundle into
`apps/mobile/dist` (git-ignored) without starting any server.

## Stage 1 checklist (for the user)

1. `npm install` ends without errors.
2. `npm run typecheck` shows no errors.
3. `npm test` shows every test passing (the current count is in "Tests").
4. `npm run api` prints `Nami API on http://127.0.0.1:8787`.
5. http://127.0.0.1:8787/health shows `"ok":true`.
6. The PowerShell steps above list 13 categories, then the push answers
   `status: applied`, and the wallet shows `balance_minor 50000`.
7. `Ctrl+C`, start again: `/health` shows the same `dataset_id`, and the
   wallet is still there.
8. Stop, delete `apps/api/.data`, start: a new `dataset_id`, no wallets.

## Stage 2 checklist (for the user)

Start the API and the web app as in "Start the web app", then:

1. `npm run typecheck` shows no errors; `npm test` shows every test
   passing (the current count is in "Tests"); `npm run web:build` ends with
   `built in ...`.
2. http://localhost:5173 shows the sign-in page without a red "Can't reach
   NAMI right now" note. Sign in with `demo@nami.local`.
3. Wallets: add "Cash" with ₱1,000 and "GCash" with ₱0. The total shows
   ₱1,000.00.
4. Transactions: add an expense of ₱150.25 from Cash (category Food). Cash
   shows ₱849.75. Add an income of ₱500 into GCash. Add a transfer of ₱200
   from Cash to GCash: Cash ₱649.75, GCash ₱700.00. The month filter and
   the wallet filter narrow the list.
5. Stashes: add "Trip" with a target of ₱1,000. Open it, "Set aside" ₱300
   from Cash: progress 30%. Wallets: Cash still has a balance of ₱649.75 but
   ₱349.75 available. "Take out" ₱400 from Cash: a yellow note says only
   ₱300.00 is there; cancel.
6. Loans: add "I lent" ₱500 to a made-up name, paid out of Cash. Cash drops
   by ₱500. Open the loan (click the name, then the loan), add a collection
   of ₱200 into Cash: outstanding ₱300. Add a charge of ₱50: ₱350. Add a
   write-off of ₱350: the loan shows "Settled". Try a collection bigger than
   what is open: a yellow "overpaid" note, and the save still works if you
   go ahead. Back on Loans, the name is gone from the list: the list starts
   on Status "Open". Pick "Settled" or "All statuses" to see it again.
7. Edit and delete: change an amount, delete a transaction (asks first),
   archive a wallet ("Show archived" brings it back into view).
8. Conflict: open a second browser (or a private window) at
   http://localhost:5173 and sign in with the same email. In both, open the
   same transaction. Save ₱130 in the first, then ₱120 in the second: the
   second says it changed on another device, and a "1 change needs your
   review" badge appears. Open Sync issues: it shows ₱120.00 (this browser)
   against ₱130.00 (the other device). Choose "Keep this browser's": the
   issue goes away and both browsers show ₱120.00 after a reload.
9. Delete conflict: in browser 1 change a transaction's amount; in browser 2
   (still showing the old amount) delete it. Sync issues offers "Delete
   anyway" or "Keep it".
10. Sign out and in again: the data is still there. Stop the API (Ctrl+C):
    a reload of the web app shows the "Can't reach NAMI right now" note on
    the sign-in page or an error on the screen; start the API again and reload.

## Themes and category delete (checklist for the user)

With the API and the web app running (see "Start the web app"):

1. Theme: the picker at the top right (signed in; since the stage 4 polish
   the sign-in page follows the system setting instead) offers
   System default, Light and Dark. Pick Dark: every screen, form and sheet
   turns dark and stays readable. Reload: still dark, with no white flash.
2. Pick System default, then switch Windows between light and dark mode
   (Settings, Personalization, Colors): the page follows right away.
3. The choice is kept per browser: another browser keeps its own.
4. Categories: open one no transaction uses (for example "Education"),
   press Delete: it says no transactions use it; Delete category removes it.
5. Add two expenses with the category "Groceries". Open Groceries, press
   Delete: it says 2 transactions use it and asks where to move them. Pick
   "Transport", press Move and delete: Groceries is gone, both expenses now
   show Transport, and the wallet balances did not change.
6. Do it again with "No category": the expenses keep their amounts and show
   no category.
7. Archive is still there: it keeps a category for old transactions and
   hides it from new ones.

## Stage 4, part A checklist (layout, Home, charts, filters; for the user)

**Before you start:** stop the API if it is running (Ctrl+C) and start it
again with `npm run api`. On start it adds one empty column (the wallet
number) to your data in `apps\api\.data`; every wallet, transaction, stash
and loan stays as it was. Then start the web app (`npm run web`) and sign in
(with part B in place, the first sign-in is "Create an account" with
`demo@nami.local`: see "Stage 4, part B checklist", steps 1 to 4). The phone
app adds the same column to its own copy the next time it opens.

On the web (today):

1. Home opens first: net worth at the top, then "Where your money is" (a
   donut with each part's name, amount and share; hover a slice to see its
   figures), "What you owe", "Income and expenses" (six months, chart and
   table) and "Recent activity". Add a credit card wallet with an opening
   balance of -2,000: it shows under "What you owe", not in the donut.
2. Make the window narrow (below 640 px, or the browser's phone view with
   F12 and the device button): the tabs, your name, the theme and Sign out
   disappear from the top; the menu button (three lines, top left) opens a
   panel with all of them plus Settings (and Sync issues while a change
   needs review). Escape or a click
   outside closes it; picking a page closes it too.
3. Wallets: "By wallet" bars and "By type" bar under the list. Edit a bank
   wallet: an "Account number" field. Type `1234 5678 9012`, save: the
   card shows "Account number •••• 9012" with an eye; press it to see the
   full number, press again to hide it. Change a wallet's type to Cash in
   the form: the number field goes away (and the number is cleared).
4. Transactions: the search box finds by note, amount (`250`, `1,250.50`),
   date (`Dec 22`, `2026-12-22`), category or wallet; every word must
   match. Since 2026-12-28 it also finds titles, item names and item
   amounts; the box says "Search title, item, note, amount, cost, date,
   category or wallet" (on the phone: "Search title, item, note, amount,
   cost, date, category, wallet"). Dates: All, Year, Month, Day or Range
   (one or both ends). The totals count what is shown. "Charts" shows income and expenses and the
   top expense categories; click "Charts" to fold them away.
5. Stashes: each stash's share, and progress to the targets. Loans: owed to
   you and owed by you, and how much of each side is settled. Since
   2026-12-28 these tiles and the chart follow the Loans filters and leave
   archived loans out.
6. Settings (top right, or in the menu): theme, who is signed in, Sync
   issues with its count, sign out.
7. Switch the theme to Dark and back: the charts stay readable in both.

On the phone (at home, same steps as "Test on your phone (stage 3)"):

8. Every page has the menu button at the top left (no bottom tabs any
   more). The menu shows your name and email, the pages (Sync issues only while a
   change needs review; it is always in Settings, with its count), the theme,
   and Sign out. The Android back button goes back to Home.
9. Home, Wallets (eye on the number), Activity (search, Year/Month/Day with
   the ‹ › arrows, Range with typed dates, "Hide charts"), Stashes and Loans
   show the same numbers as the web after a sync.
10. Add a wallet number on the phone, sync: the web shows it (masked) after a
    reload, and the other way round.

## Stage 4, part B checklist (accounts; for the user)

**After the stage 4 review fixes:** if your API was already running with
the part B code, stop it (Ctrl+C) and start it once more with `npm run
api`. It adds migration 0005, which switches on row-level security for
the codes table (no data changes). If `apps\api\.env` still has a
`DEV_LOGIN_CODE` line, you may delete it: it is no longer used (the API
prints a note at start while it is there).

**Before you start:** stop the API if it is running (Ctrl+C) and start it
again with `npm run api`. On start it adds the account columns and a table
for the codes to your data in `apps\api\.data`; every wallet, transaction,
stash and loan stays as it was. It prints where email goes, for example
`Email: no SMTP settings, so sign-up and reset codes are written to
...\Nami\apps\api\dev-outbox`. Reload the web app (the page reloads by
itself when its files change, but the API does not).

On the web (today):

1. The page shows the new sign-in. Your old sign-in has ended: the API no
   longer accepts sign-ins from before accounts existed. Your data is still
   there.
2. Sign in with `demo@nami.local` and any password: it says "This email has
   data from before accounts existed. Choose "Create account" with this
   same email to keep it." Press "Create an account with this email".
3. Fill in the form: email `demo@nami.local`, a username if you like (for
   example `demo`), a password (8 or more characters with a letter and a
   digit) twice, first and last name, birth date (the age shows under it),
   and the rest if you like. Create account.
4. "Confirm your email": `demo@nami.local` is a made-up address, so the
   email is saved as a file (the page says so; "Where's my code?" shows
   where). Open the folder `apps\api\dev-outbox` in the
   Nami folder, open the newest file (Notepad), and type its 6-digit code.
   Confirm. Every wallet, transaction, stash and loan from before is there.
5. "Set up a PIN": type 6 digits twice (not `111111` or `123456`), or
   "Skip for now".
6. The menu (and Settings) shows your name. Settings, "Your details": Edit,
   change the middle name, Save: the menu name and the details follow.
7. Sign out. Sign in with the username (or email) and the PIN: it works.
   Sign out, sign in with the password: it works.
8. **PIN lock:** sign in with a wrong PIN: "Wrong PIN. 4 tries left before
   PIN sign-in locks." After the 5th wrong PIN, PIN sign-in is locked, even
   with the right PIN. Sign in with the password once: the PIN works again.
9. **Password lock:** 5 wrong passwords lock password sign-in for 15
   minutes ("Too many wrong passwords..."). Wait, or use "Forgot password?".
10. **Forgot password:** sign out, "Forgot password?", your email, "Send the
    code". The newest file in `apps\api\dev-outbox` has the reset code.
    Type it and a new password twice: you are signed in. A second browser
    that was signed in as you is signed out (its data stays on the server).
    If you had a PIN, the reset removes it: the page says "Your PIN was
    removed with the password reset, so it no longer signs in." and offers
    to set a new one (or "Skip for now"). The old PIN no longer works.
11. Settings, PIN sign-in: "Change PIN" and "Remove PIN" ask for your
    password; a wrong password says "The password is wrong." and keeps you
    signed in.
12. A second account: sign out, "Create an account" with another made-up
    email (for example `test@nami.local`): it starts empty, with the default
    categories. The same email or username twice is refused.
13. Codes: a wrong code says how many tries are left (5 in all); a code
    older than 15 minutes says it expired; "Send a new code" works once a
    minute. New codes do not give new guesses: on another device (the
    phone over Wi-Fi, route 2), after 10 wrong codes in an hour for the same
    email, even the right code is refused with "Too many wrong codes for
    this email in the last hour. Wait about an hour, then ask for a new
    code.", followed by a line saying it still works on the PC. On the PC
    (this web app) the limit is twice as high (see "Limits on `/auth`"),
    and its wrong codes count for the other devices too. (Optional to try:
    it blocks that email's codes for an hour, on other devices first.)

On the phone (at home; start the API and the phone app as in "Test on your
phone (stage 3)"):

14. The phone shows the new sign-in screen (its old sign-in has ended; its
    data and any unsynced changes stay on the phone). If the server address
    is not saved yet, "Server settings" is open: Server address, "Check
    address". Then sign in with your username or email and your password or
    PIN. The data is the same as before, and it syncs.
15. The menu shows your name. Settings: "Your details" (Edit) and "PIN
    sign-in" (set up, change, remove) work like on the web; the web shows
    the same details after a reload.
16. "Create an account" on the phone: the birth date is typed as
    YYYY-MM-DD (for example `1990-05-15`) and shows the age. The code is in
    `apps\api\dev-outbox` on the PC (or in your email, once "Email setup at
    home" is done and the address is a real one).

## Stage 4 polish checklist (sign-in theme, folding, logo; for the user)

On the web (today; reload the page once, the API needs no restart for this):

1. Sign out. The sign-in page has no theme picker any more: it follows
   Windows (Settings, Personalization, Colors, "Choose your mode"). Sign
   in: the theme you chose in the header or the menu comes back.
2. The browser tab shows your Nami logo, without its white background. The
   header and the sign-in page show it next to "Nami". Try Dark as well: no
   white edge around it.
3. Wallets: "Your wallets (n)" folds the list away (tap its title) and
   shows it again. "By wallet" and "By type" fold by their titles too.
   Reload the page: each part stays as you left it (on this browser only).
4. Wallets: there is now space between the last wallet card and the
   charts. Make the window narrow (one column) and wide (two columns), in
   Light and Dark: the cards and charts never touch.

On the phone (at home, as in "Test on your phone (stage 3)"):

5. Signed out, the sign-in screen follows the phone's own dark mode
   setting; signed in, your chosen theme applies.
6. The sign-in screen shows the logo. Wallets: the list and the two charts
   fold by their titles; close and reopen the app: they stay folded.
7. Optional, when you are ready: build the APK (next sections). Its icon
   on the home screen is the new logo.

## Stage 5 checklist (costs, spending limits, History, NAMI; for the user)

**First, restart the API** (Ctrl+C in its window, then `npm run api`).
At start it applies the new migration `0006_stage5_cost_limits`: every
transaction gets a cost of 0, and the spending limits table is added;
nothing else changes. Then reload the web page (Ctrl+F5). On the phone,
reload the app in Expo Go (or close and open it again): it applies its own
migration `0002_stage5_cost_limits` the same way.

**Older app versions are refused.** The sync version is now 3. The API
answers any app or web page older than stage 5 with "update the app" (an
old web page says "Reload the page (Ctrl+F5)"). They do not know the cost,
so they would show wrong balances. An old phone keeps saving offline; its
changes sync once the app is updated (deletes it queued before the update
go through too). An APK built before stage 5 must be built again: stage 5
is version `0.5.0`, Android `versionCode` 2 in `apps\mobile\app.json`
(stage 4 was `0.4.0` / 1), so the phone can tell the two builds apart and
installs it as an update ("Update it later" under "Build the APK at
home"). Since 2026-12-28 the sync version is 4 (the transaction titles and
items): apps and pages from before then get the same answer ("Please
update the app"), their unsynced changes wait on the phone until the
update, and an APK built before then must be built again ("Update it
later"). Since 2026-12-29 that build is version `0.6.0`, Android
`versionCode` 3: the title and items update needs a new APK, and the higher
number lets it install over the stage 5 one (`0.5.0` / 2).

**Costs.** Every expense, income and transfer can have an optional Cost (a
fee), right after the Amount; empty means none. An expense takes amount +
cost out of its wallet; an income puts amount − cost in; a transfer takes
amount + cost out of the first wallet and puts the amount into the second.
Costs count as spending (in the charts, "Costs (fees)" in Top spending, and
in the spending limits).

**Spending limits.** Managed in Transactions (web) and Activity (phone),
in the "Spending limits" card: since 2026-12-28 the first card inside
Charts (open Charts to see it). Add limit, or tap a limit to edit or delete
it. Each has a period (per day, week, month, year, or your own dates), an
amount, optionally one expense category (otherwise all spending) and an
optional name. Spending = expense amounts plus every cost in the period.
Each limit counts its own period, not the page's filters (the card says
so). **Weeks run Monday to Sunday.** Home shows the same bars, read only;
a click (a tap on the phone) opens Transactions (Activity) with Charts
open.

On the web:

1. The browser tab, the header and the menu say NAMI. Sign out: the
   sign-in page shows the NAMI logo piece (N, your logo as the A, MI) in
   the upper right corner, with the form wrapped around it: an even gap,
   rounded corners, no teeth, and no tagline. Open Create an account and
   Forgot password: the same. Make the window narrow: the logo piece stays
   upper right. In Dark, the logo has a faint light edge; in Light it looks
   as before.
2. Home says "Hi, <your first name>!".
3. Transactions, Add: an expense of ₱100.00 with a Cost of ₱5.00: the
   wallet goes down by ₱105.00. An income of ₱1,000.00 with a Cost of
   ₱15.00: up by ₱985.00. A transfer of ₱200.00 with a Cost of ₱10.00:
   ₱210.00 out of the first wallet, ₱200.00 into the second. The totals show
   Costs, the chart has a Costs column. Type "With a cost": only those.
   Search "fee": the ones with a cost.
4. Spending limits (Transactions, inside Charts): add "Per week" ₱500.00,
   then one for a single category. Each bar shows the amount spent, the
   limit and the %; amber from 80%, red over 100%, always with the words
   too. Home shows them; click one to open Transactions with Charts open.
5. Transactions: "Charts" and "History" fold by their titles and stay as
   you left them after a reload. With more than 50 entries, History shows
   Prev, Next and "Page 1 of n"; the totals, the charts and the search
   always cover every match, on every page. Since 2026-12-26, History shows
   the latest 20 entries, grouped by day; with more than 20 matches, "View
   all transactions (N)" opens All transactions, which shows Prev, Next and
   "Page 1 of n" in pages of 50 (see "History by day (2026-12-26)").
6. Wallets: two parts, "Your wallets" and "Charts" (By wallet and By type
   together), each folding by its title. If both charts were folded
   before, Charts starts folded.
7. Stashes: open a stash that holds money, Edit, Delete: the question
   names the money that goes back to each wallet. After OK, the stash and
   its history are gone, and the wallets' available amounts go up by that
   much.
8. Categories: delete a category that has a spending limit: the limit
   moves with the transactions to the category you pick, or is deleted
   with "No category".
9. Signing up again: on the PC, create an account and, before entering the
   code, create it again with the same email: allowed (the new code
   replaces the old one). From another device, while the first code still
   works (up to 15 minutes), the answer says a sign-up is waiting for its
   code.

On the phone (at home, as in "Test on your phone (stage 3)"):

10. The menu and the sign-in screens show NAMI and the same layout (scaled
    on a narrow phone). Home greets you by name and shows the limits (a tap
    opens Activity with Charts open). Activity: the Cost field, the limits
    card (the first card inside Charts), Charts and History fold, and
    History loads 50 more as you scroll (no 300 limit). Stashes: Edit,
    Delete. Since 2026-12-26, Activity's History shows the latest 20
    entries, grouped by day; with more than 20 matches, "View all
    transactions (N)" opens All transactions, which loads 50 more as you
    scroll, with no limit.
11. Add a cost on the web, sync the phone: the cost and the balances are
    the same on both.
12. The launcher label NAMI appears with the next APK build
    (`app.json` `name`). In the phone's Settings, Apps, NAMI, the version
    reads 0.5.0. Since 2026-12-29 the APK is version 0.6.0 (Android build
    3), so a new build reads 0.6.0.

## Final look checklist (for the user)

Built 2026-12-26: NAMI looks like a finished app. Nothing changed in how it
works or in the data. Start the API and the web app as usual; for the phone,
see "Test on your phone (stage 3)".

On the web (http://localhost:5173; press Ctrl+F5 once so the page loads the
newest styles):

1. The sign-in page shows no server address and no "(running)" line.
2. Stop the API (Ctrl+C) and reload the page: one red line, "Can't reach
   NAMI right now. Please try again.", with "Try again". Press it: it says
   "Checking…" for a moment, and the line stays while the API is stopped.
   Start the API, press "Try again": the line goes away.
3. The logo piece (top right of the form) is small and holds the logo only;
   the form wraps around it with the same even gap. Point at it with the
   mouse: the piece widens smoothly to the left, the form's notch follows,
   and N and MI slide in on both sides (N<logo>MI). Move the mouse away: it
   shrinks back to the logo. The title beside it is never covered.
4. Keyboard: press Tab until the logo piece is focused (a ring around it):
   it widens the same way; Tab on to the next field: it shrinks back.
5. With reduced motion on (Windows: Settings, Accessibility, Visual
   effects, Animation effects off), the logo piece is wide with N<logo>MI
   right away and does not move. A narrow window (below 420 px) works the
   same, smaller.
6. "Create an account" and "Forgot password?" are grey text links (pale in
   the dark theme), underlined when you point at them; "Sign in" is the only
   solid button. The same on Create an account ("Already have an account?
   Sign in"), Confirm your email and Forgot password ("Back to sign in",
   "Send a new code").
7. Create an account with `demo2@nami.local`: "Confirm your email" shows one
   short line. Click "Where's my code?": it opens and names the folder
   `apps\api\dev-outbox`; the newest file there has the code.
8. Signed in: the menu (narrow window) has no "Sync issues" while nothing
   needs review. Settings, "Sync": "Sync issues" with 0. Make a sync issue
   (as in the Stage 2 checklist, step 8): "Sync issues" appears in the menu
   with the count, and Settings shows the same count. Resolve it: it leaves
   the menu again.

On the phone:

9. The first time (no saved address), "Server settings" is open: Server
   address, "Check address" says "Connected to NAMI.". Sign in.
10. Sign out: the sign-in screen shows "Server settings" folded (the
    address is saved). Tap it to open it. Stop the API and open the sign-in
    screen again: "Server settings" opens with "Can't reach NAMI at this
    address right now."
11. The logo piece starts small with the logo only, then widens while N
    and MI slide in, once, and stays wide; the form's notch follows. Tap the
    logo: it plays again. With the phone's reduced motion on (Settings,
    Accessibility, Remove animations), the piece is wide with N<logo>MI at
    once.
12. "Create an account" and "Forgot password?" are grey text links; the
    other sign-in screens' "Back to sign in", "Send a new code" and "Already
    have an account? Sign in" too. Each is easy to tap.
13. On the code screen, "Where's my code?" opens the folder details.
14. The menu has no "Sync issues" while nothing needs review; Settings,
    "Sync" has "Sync issues" with its count (tap it to open the list). With
    an issue it is in the menu too, with the count.
15. Settings, "Server address" (was "API address"): "Check" says
    "Connected to NAMI.".

### Header and sign-out (2026-12-26)

On the web (Ctrl+F5 once):

1. The header shows the full N<logo>MI (in the dark theme with the dark
   logo); clicking it opens Home. It does not move or grow on hover. The menu
   (narrow window) shows the same at its top.
2. Header "Sign out": a small "Sign out of NAMI?" box opens, with "You'll
   need your password or PIN to sign in again.", **Sign out** (red) and
   **Cancel**. Focus is on Cancel; Tab only moves between the two buttons.
3. Cancel, Escape, or a click beside the box: it closes, you stay signed in,
   and focus is back on the header's Sign out.
4. Open it again and press **Sign out**: you are signed out.
5. Narrow window: the menu's Sign out closes the menu first, then shows the
   same box (on top of everything). Settings' "Sign out" shows it too.

On the phone:

6. The menu shows N<logo>MI at its top, in teal.
7. The menu's Sign out and Settings' Sign out ask "Sign out of NAMI?" ("Your
   data and any unsynced changes stay on this phone for your next sign-in."),
   with Cancel and Sign out (red on an iPhone; Android shows its usual
   buttons).

### History by day (2026-12-26)

On the web (Ctrl+F5 once), Transactions:

1. History groups the entries by day. Each day's header shows "Today",
   "Yesterday" or a short date such as "Thu, Dec 24" (with the year for
   another year), the number of entries and the day's net (income minus
   spending and costs; a transfer counts only its cost). The 3 most recent
   days are open, older days folded.
2. Click a day's header (or Tab to it and press Enter): the day folds or
   opens. It stays that way while the page is open; a reload starts again
   with the 3 most recent days open.
3. With more than 20 matches, History shows the latest 20 and "View all
   transactions (N)". With 20 or fewer, no "View all".
4. Pick a wallet, a type, dates or a search, then "View all": the All
   transactions page opens with the same choice, every match in pages of 50
   (Prev / Next). A day split by a page keeps its whole-day number and net,
   and the later page says "(continued)". The totals at the top cover every
   match, as on the tab.
5. "← Back to Transactions" (or the browser's Back button) returns to the
   tab.
5b. Leave Transactions (for example to Wallets) and open it again from the
   menu: it comes back with the filters and search you last used in this
   browser tab. Close the tab, or sign in as someone else, and it starts
   again on this month. A link for one wallet (Wallets, "Transactions")
   opens with that wallet.

On the phone, Activity:

6. The same day groups; tap a day's header to fold or open it.
7. With more than 20 matches, "View all transactions (N)" opens All
   transactions with the same dates and search; it loads more as you scroll,
   to the last entry. Back (or Android's back button) returns to Activity.
   Since 2026-12-29 the wallet and the type go along too, and Back keeps
   what you changed on All transactions: Activity shows the dates, search,
   wallet and type as they were there, as the web's "← Back to
   Transactions" does. After "Clear filters" on All transactions, Activity
   starts again on this month.

### Where your money is: switch parts off (2026-12-26)

Only what Home shows changes; nothing is saved or changed in your data. On
the web (Ctrl+F5 once), Home:

1. Under "Where your money is", click "Lent out (owed to you)" in the list
   beside the donut. It turns grey and is struck through, its colour square
   goes hollow, and its slice leaves the donut. The middle says "Without
   Lent out" (a short name, so it fits), the amount without it, and "of"
   the full amount. The other shares (%) are now of that smaller amount.
2. Click it again: it comes back. Clicking a slice of the donut hides that
   part too.
3. The top follows: while a part is hidden, the label at the top reads
   "Net worth · without Lent out" (in bold), the big Net worth is what is
   shown minus what you owe, and Have is what is shown. Owe stays the real
   total (the same as under What you owe), and this month's in, out and
   costs don't change. If you owe more than what is shown, the big Net worth
   has a minus sign. "Show all" under the top figures brings every part
   back, in the chart too. With nothing hidden, the top looks exactly as
   before (no "without", no Show all).
4. Hide two parts: the middle says "Without 2 parts" and the top says
   "Net worth · without 2 parts". "Show all" (under the list, or at the top)
   brings every part back.
5. Hide every part: the middle says "Everything is hidden", the ring is
   empty, Have at the top is ₱0.00 and the big Net worth is minus what you
   owe, with "Show all" in both places.
6. With more than 6 parts, the smallest ones are one line, "Other (n)";
   it hides and shows as one part. "Other" always counts what is in it: a
   part folded into "Other" has no switch of its own until it is big enough
   for its own line again. If you hid a part and it later folds into
   "Other", or goes away (a loan paid off), it is no longer hidden: when it
   gets its own line again, it shows. So whatever is hidden is always struck
   through in the list, with "Show all" under it.
7. Owe at the top, this month's figures, and the line "Free in wallets ·
   In stashes · Lent out" under What you owe never change: they are always
   the real figures.
8. Leave Home and come back: the same parts are still hidden. Reload the
   page, close the tab, or sign in as someone else: every part shows again.
9. Keyboard: Tab to a part in the list (a focus ring shows) and press Enter
   or Space to hide or show it. A screen reader says "(hidden)" and, after
   each change, reads the new middle line and the new net worth. The top's
   "Show all" is reached with Tab too; after it the keyboard stays on the
   top figures, and the real ones are read out.

On the phone, Home:

10. Tap a part in the list under the donut (each line is a big tap
    target): it greys out, is struck through and leaves the donut; the
    middle line changes as on the web, and the top card follows the same
    way: "Net worth · without Lent out", the big net worth and Have without
    it, Owe and this month's line unchanged, and "Show all" at the bottom of
    the top card. Tapping a slice hides that part too. Tap the line again,
    or either "Show all", to bring it back.
11. Switch to another page and back: the parts stay hidden; close the app:
    every part shows again. While a sync is still bringing data in (for
    example after "Download fresh"), nothing you hid is forgotten (so on a
    phone that has not finished its first sync, step 6's tidying waits). With
    TalkBack or VoiceOver, each line is read as a switch (on = shown), the
    new middle line and net worth are read out, and after the top card's
    "Show all" the real net worth is read.

### Narrow screens: cards scroll sideways (2026-12-26)

On the web (Ctrl+F5 once), make the window narrow: drag it to about 360 px
wide, or open the browser's device toolbar (F12, then Ctrl+Shift+M) and pick
a phone of 360 to 420 px.

1. Home, "Income, expenses and costs": the chart keeps its size and starts
   with the newest month in view; swipe it (or Shift+wheel, or a trackpad)
   to see the older months. The table under it scrolls on its own; its Month
   column stays in place while the figures move. Every figure is on one
   line, none is cut.
2. Home, "Recent activity": the list scrolls sideways inside its card, so
   each name, date and amount can be read.
3. Transactions, History (the tab, and All transactions): each day's rows
   scroll sideways; the day's header (date, count, net) stays where it is
   and still folds and opens the day.
4. A soft fade at a side shows there is more to see that way. It never gets
   in the way: click or tap a row under it and it opens as usual.
5. The page itself never scrolls sideways: only these boxes do.
6. Keyboard: Tab reaches a box that scrolls (a focus ring shows, and a
   screen reader says its name with "scrolls sideways"); the Left and Right
   arrow keys scroll it.
7. Make the window wide again: everything looks as before, with no extra
   Tab stops.
8. The phone app needs nothing here: its Home and Activity already fit a
   narrow screen (the text side of a row gets shorter and the amount keeps
   its place; the table's columns share the width).

## Loans, Transactions and the eye checklist (2026-12-28 and 2026-12-29; for the user)

Built 2026-12-28 and 2026-12-29: the Loans list's search, filters and
person pages; the Transactions totals box and the spending limits inside
Charts; transaction titles and item rows; the eye on password and PIN
boxes; then one badge rule on Loans, "Clear filters", and the phone's
Wallet and Type filters. Before the API's first start after the 2026-12-28
update, stop it and copy `apps\api\.data` somewhere safe outside the Nami
folder ("Start the API"). On the phone, reload the app in Expo Go, or build
and install the APK 0.6.0 ("Build the APK at home"): an older app is asked
to update.

On the web (Ctrl+F5 once), Loans:

1. In a new browser tab, the list starts on Status "Open" (overdue loans
   included), every start date, "Lent and borrowed" and no search, with no
   "Clear filters" button. It is split into Lent and Borrowed, one row per
   person: the name, how many matching loans, and the total still owed.
2. Search a name, an amount ("1,250.50" or "1250") or a date
   ("2026-12-20" or "Dec"): only the loans that match every word stay. Try
   the Start date (All, Year, Month, Day, Range), Type and Status filters:
   the tiles and the "Owed vs settled" chart follow them.
3. Change any filter: "Clear filters" appears at the end of the filter row.
   Press it: Open, every start date, Lent and borrowed and an empty search
   come back, the button goes away, and the cursor is in the search box.
4. Click a person's row: their page lists all their loans on that side,
   newest first, with what they still owe. Open a loan: the top of its page
   says "← <their name>" (such as "← Juan"), not "← Loans"; it opens their
   page again (no link shows while the page is still loading). Rename the
   person with Edit: the link follows the new name. On their page,
   "← Loans" goes back to the list, with the filters as you left them
   (until the browser tab closes).
5. "Add loan" at the top of the list opens an empty form. "Add loan" on a
   person's page opens a new loan with the name and the side filled in. A
   loan's own page has no "Add loan": only Collection (or Repayment),
   Charge and Write-off.
6. The badges have the same colours everywhere: Settled teal, Archived and
   "Archived, not counted" grey, Overdue amber. On a person's page each
   loan shows its badge (none while open), and the loan's own page shows
   the same badge inside the "They still owe" (or "I still owe") box: in a
   window 640 px or wider, at the right end of the box, centred between its
   top and bottom; in a narrower window, on its own line under the amount.
7. Open a loan, Edit, Archive. On the list, pick Status "Archived": that
   person's row is faded, but its grey "Archived" badge is not. On the
   person's page the loan's row is faded too, and its "Archived, not
   counted" badge keeps its full colour. The loan no longer counts in what
   is owed: not in the person's row, the Lent or Borrowed total, the
   person's page, the tiles or the chart. Where every loan is archived,
   "Archived" shows instead of ₱0.00. Edit, "Bring back" puts it back.
7b. Delete a loan (open it, Edit, Delete) of a person who has other loans
   on that side (archived ones count): you land on their page. Delete their
   last loan on that side: you land on the Loans list, never an empty
   person page. Press the browser's Back: "This loan was deleted or is not
   on the server." with "← Loans".

On the web, Transactions:

8. Under the filters, one box on one line: the dates (such as "Dec 1, 2026
   to Dec 31, 2026"), "N found" while you search, then In, Out and Costs.
   In a narrow window it wraps, the dates first. All transactions shows the
   same box.
9. Pick Range and type a "from" date after the "to" date: a yellow note
   says what is wrong, and the box and the "Top spending" note (in Charts)
   show no dates, never "All time"; the note starts with "All wallets.".
   Fix the dates: they come back. (The same when a month, year or day is
   missing.)
10. Open Charts: "Spending limits" is its first card, with "Add limit" in
    its header and room between the button and the note under it. The note
    ends with "Each limit counts its own day, week, month, year or dates,
    not the filters above."
11. Change the wallet, the type, the dates or the search: "Clear filters"
    appears at the end of the filter row. Press it: this month, All
    wallets, All types and an empty search come back, the button goes away,
    and the cursor is in the search box. The same on All transactions.
12. Add an expense with a Title (the box shows "Camping Adventure" as an
    example) and two items ("+ Add item"), such as fare ₱25.00 and food
    ₱150.00: Amount shows 175.00, fills itself and cannot be typed; its hint
    says "The total of the items. Remove every item to type the amount
    yourself." The Cost stays separate. Save: the row shows the title on top
    and below it the wallet, the category, "2 items", the cost and the note.
13. Edit it and press "Remove" on both items: Amount can be typed again,
    with the items' total still in it. Pick Transfer on a form with a title
    or items: both are cleared.
14. Search the title, an item name or an item amount: the entry is found.
15. Make a sync issue as in the Stage 2 checklist, step 8, but with this
    entry: save food ₱120.00 in the first browser, then food ₱130.00 in the
    second. Sync issues shows the items in words: "fare ₱25.00, food
    ₱130.00" (this browser) against "fare ₱25.00, food ₱120.00" (the other
    device).

On the web, the eye:

16. Sign out (and confirm). The password box has an eye on its right.
    Click it: the password shows; click again: it hides. The cursor stays
    where it was. A screen reader hears "Show password" or "Hide password"
    ("Show PIN" or "Hide PIN" in a PIN box).
17. Show the password, then press Sign in (or let a wrong password fail):
    the box is hidden again. The same eye is in every password and PIN box:
    Create an account, Forgot password and Settings.

On the phone:

18. Loans: the same search, filters and person rows as on the web. "Clear
    filters" shows at the bottom right of the filter card while a filter is
    changed, and puts back Open, every start date, Lent and borrowed and no
    search. "Add" at the top of the list opens an empty loan; "Add loan" on
    a person's screen fills in the name and the side; a loan's own screen
    has "Add entry" and "Edit loan", no "Add loan". Back from a loan goes to
    the person's screen. Delete a loan (Edit loan, Delete): while that
    person still has loans on that side, you land on their screen; after
    their last one, on the Loans list.
19. The badges as on the web (Settled teal, Archived and "Archived, not
    counted" grey, Overdue amber), and a loan's own screen shows the same
    badge as the person's screen, inside the top card, under the amount.
20. Edit an archived wallet, stash, category or loan: the button says
    "Bring back".
21. Activity: under the dates, "Wallet" (All wallets first) and "Type" (All
    types, Expense, Income, Transfer, With a cost). Pick a wallet and "With
    a cost": only those entries, and Costs counts only what that wallet
    paid. "View all transactions" keeps them. A choice with nothing in it
    says "No transactions for this choice."
22. Change any filter: "Clear filters" at the bottom right of the filter
    card. Tap it: this month, All wallets, All types and no search. The same
    on All transactions. There, change the search or the wallet, then Back
    (or Android's back button): Activity shows the same filters. Open All
    transactions again, tap "Clear filters", then Back: Activity starts
    again on this month, All wallets, All types and no search.
23. The totals card under the filters: the dates, "N found" while you
    search, In, Out and Costs on one line (it wraps on a narrow phone). A
    wrong range shows no dates. Inside Charts the limits card comes first,
    with room under "Add limit".
24. Add an expense with a Title and items ("+ Add item"): Amount shows their
    total and cannot be typed; "Remove" every item and it can be typed
    again. In the list: the title on top, then the wallet, the category,
    "N items", the cost and the note below it.
25. Every password and PIN box (sign-in, Create an account, Forgot
    password, Settings) has the eye; it shows and hides what was typed, and
    TalkBack or VoiceOver says "Show password" or "Hide password". A new
    screen starts hidden.

## Email setup at home

Until this is done, every code is written to a file in `apps\api\dev-outbox`
(it is in `.gitignore`). To send real emails:

1. **An email account for the app.** For example a new Gmail address just
   for Nami. Turn on 2-Step Verification for that account (Google Account,
   Security), then create an **app password** (Google Account, Security,
   App passwords; name it "Nami"). Google shows a 16-letter password once:
   that is `SMTP_PASS`. Never use the account's normal password here.
2. **The settings file.** Open `apps\api\.env` (create it if it is not
   there; keep its other lines) and add these lines with your own values:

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
     upgraded to an encrypted one, and the API refuses to send without it),
     or `465` with `true` (encrypted from the start).
   - `SMTP_USER` and `SMTP_PASS`: the account and its app password (both,
     or neither).
   - `MAIL_FROM`: the sender people see, on one line.
   - Optional `DEV_OUTBOX_DIR`: another folder for the outbox files.
   - The `.env` file stays on your PC: `.gitignore` keeps it out of git.
     Never put these values anywhere else (not in `apps/web`: anything
     there is built into the page).
3. **Restart the API** (Ctrl+C, then `npm run api`). It prints `Email: sent
   through smtp.gmail.com; made-up addresses (like demo@nami.local) go to
   ...\dev-outbox`. If a setting is wrong, it does not start and says which
   one.
4. **Try it:** create an account with a real address you own (or "Forgot
   password?" for one). The code arrives by email; check the spam folder
   too. If sending fails, the page says the email could not be sent, and
   the API window shows why (the code itself is never printed).
5. Made-up addresses (`.local`, `.test`, `.example`, `.invalid`,
   `.localhost`, `example.com`, `example.net`, `example.org`) still go to
   the outbox folder, so `demo@nami.local` keeps working.
6. **To stop sending emails:** delete the six lines and restart the API.
7. **Limits that protect the email account:** one device can make at most
   60 sign-in requests in 10 minutes, one email gets at most one code a
   minute, and no more codes after 10 wrong ones in an hour (20 in a
   day). Even so, with `HOST=0.0.0.0` (route 2) any device on that
   network can ask for codes, and each email sent counts against the
   email account's own sending limits: keep route 2 to your home Wi-Fi
   or your own hotspot.

## Build the APK at home

An APK is the phone app as a real app on the phone, without Expo Go. You
build it yourself at home; the office builds nothing. It still needs the
Nami API running on the laptop, as now: the APK is only the phone side.

**About plain http.** The API on the laptop is `http`, not `https`. A
release APK refuses plain http unless the app allows it, so Nami allows it
(`apps\mobile\plugins\with-plain-http.js`, listed in `app.json`). The trade-off:
your password, PIN and data are not encrypted between the phone and the
laptop. Over the USB cable that never leaves your two devices (route 1,
first choice); on Wi-Fi use only your home Wi-Fi or your own hotspot
(route 2), never a public or company network.

**About Expo's usage data.** Expo's command line sends anonymous usage
data to Expo unless `EXPO_NO_TELEMETRY` is set. Nami's own npm scripts set
it for you, but these steps run Expo directly (`npx expo prebuild`, and the
Gradle build runs Expo's bundler). So every command block below that runs
them starts with `$env:EXPO_NO_TELEMETRY = '1'`: it turns the usage data off for that
PowerShell window. In a new window, run that line first again.

**Once: the tools** (internet needed; this downloads a lot):

1. **Android Studio** from developer.android.com/studio. Install it and
   open it once: its setup wizard installs the Android SDK and
   "platform-tools" (`adb`). It also brings its own Java (a JDK, in its
   `jbr` folder), which is what the build needs.
2. **Tell Windows where they are** (PowerShell, then open a new window):

   ```
   setx JAVA_HOME "C:\Program Files\Android\Android Studio\jbr"
   setx ANDROID_HOME "$env:LOCALAPPDATA\Android\Sdk"
   ```

   Then add `%LOCALAPPDATA%\Android\Sdk\platform-tools` to your PATH (Settings,
   System, About, Advanced system settings, Environment Variables, Path,
   Edit, New), so `adb` works anywhere.

**Once: the Android project.** In PowerShell, in the Nami folder:

```
$env:EXPO_NO_TELEMETRY = '1'
cd apps\mobile
npx expo prebuild --platform android --no-install
```

- It creates `apps\mobile\android` from `app.json` (name, `local.nami.app`, icons,
  version, no backups, the plain-http plugin). It downloads Expo's Android
  template once (this needs the internet; only the usage data is off).
  `--no-install` makes sure it installs no packages.
- The `android` folder is generated: `.gitignore` keeps it out of git.
  Run the same command again after you change `app.json`.

**Once: your own signing key.** Android installs and updates only apps
signed with the same key, so you make one key and keep it for good. Use a
folder outside the Nami folder:

```
mkdir $env:USERPROFILE\.android-keys
& "$env:JAVA_HOME\bin\keytool.exe" -genkeypair -v -storetype PKCS12 -keystore $env:USERPROFILE\.android-keys\nami-release.keystore -alias nami -keyalg RSA -keysize 2048 -validity 10000
```

- `keytool` comes with the JDK (Android Studio's `jbr\bin`, found through
  `JAVA_HOME` from step 2, so run it in a new PowerShell window). It asks for a password
  for the key file and for your name; choose a strong password.
- **Never share** the key file or its passwords, and never put them in the
  Nami folder.
- **Keep a backup** of the key file and its passwords (for example a USB
  stick and your password manager). If you lose the key, you can never
  update the installed app again: you would have to uninstall it, which
  deletes the phone's own data (sync first).

**Once: the passwords, in your own Gradle settings.** Open (or create)
`%USERPROFILE%\.gradle\gradle.properties` (your user folder, not the project;
in PowerShell: `mkdir $env:USERPROFILE\.gradle` if that folder is not there
yet, then `notepad $env:USERPROFILE\.gradle\gradle.properties`) and add,
with your own values and forward slashes:

```
NAMI_RELEASE_STORE_FILE=C:/Users/you/.android-keys/nami-release.keystore
NAMI_RELEASE_KEY_ALIAS=nami
NAMI_RELEASE_STORE_PASSWORD=the-key-file-password
NAMI_RELEASE_KEY_PASSWORD=the-key-file-password
```

(With the PKCS12 key above, both passwords are the one you typed.)

**After each prebuild: the signing config.** Open
`apps\mobile\android\app\build.gradle` in a text editor:

1. Inside `signingConfigs { ... }` (next to `debug { ... }`), add:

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

2. Inside `buildTypes { release { ... } }`, change
   `signingConfig signingConfigs.debug` to
   `signingConfig signingConfigs.release`.

The file names your settings, never the passwords themselves. A prebuild
with `--clean` makes this file again: then redo these two edits.

**Build** (in PowerShell, in the Nami folder):

```
$env:EXPO_NO_TELEMETRY = '1'
cd apps\mobile\android
.\gradlew assembleRelease
```

The first build downloads Gradle and its parts and takes a while. The APK
is `apps\mobile\android\app\build\outputs\apk\release\app-release.apk`.

**Install:** phone on the cable with USB debugging on (route 1, "Once"),
then, in that `android` folder:

```
adb devices
adb install -r app\build\outputs\apk\release\app-release.apk
```

"NAMI" appears among the phone's apps with the new icon. (Copying the APK
to the phone and opening it works too, once you allow installs from that
app.)

**Use it:** start the API on the laptop (`npm run api`), then either

- **cable:** `adb reverse tcp:8787 tcp:8787` (again after each
  reconnect), and in the app the server address `http://127.0.0.1:8787`; or
- **home Wi-Fi:** route 2's settings, and the address
  `http://<your PC address>:8787`.

The APK needs no Expo server (no `npm run mobile`, no port 8081).

**Backups.** The APK tells Android not to back up its data
(`"allowBackup": false` in `app.json`), so the phone's money database
never goes into the phone's cloud backup. Your data lives on the laptop's
API: after a reinstall, sign in and it syncs back. Changes made on the
phone that have not synced yet are lost when you uninstall, so sync first.

**Update it later:**

1. In `apps\mobile\app.json`, raise `android.versionCode` by one (4, 5,
   ...; Android refuses an update with a lower number, and every new build
   gets a higher one anyway) and, if you like, `version` (for example
   `0.6.1`). `apps\mobile\test\polish-phone.test.ts` checks the exact
   `version` and `versionCode`: change them there too, or `npm test`
   fails. Stage 5 already set them to
   2 and `0.5.0`, so for the first stage 5 build skip this step. Since
   2026-12-29 they are 3 and `0.6.0`, already set: the title and items
   update needs a new APK that installs over the stage 5 one. So for the
   first 0.6.0 build skip this step too; the next raise is to 4.
2. Run the "Once: the Android project" block again, in a PowerShell
   window in the Nami folder, starting with its first line (usage data
   off). If you add `--clean`, redo the signing config.
3. Run the "Build" block again (the same first line), then `adb install -r
   ...` as above. The phone keeps its data, as long as the APK is signed
   with the same key.

## Sample transactions (for testing)

Adds 30 transactions over the last 10 days to your own account, so History
has enough entries to show "View all transactions" (more than 20). The API
must run (`npm run api`). In a second PowerShell window, in the Nami folder:

```powershell
node scripts/sample-transactions.mjs
```

- It asks for your email (or username) and your password (or your 6-digit
  PIN). The password is not shown while you type, and it and the sign-in
  token are never printed or saved anywhere.
- It signs in and adds through the API's normal sign-in and sync, like the
  apps, so the API checks every entry. Nothing writes to the data folder
  directly.
- What it adds: 27 expenses over up to 4 of your expense categories, 3
  incomes, 4 of them with a small cost; all in your first wallet that is
  not archived. Every note starts with `[sample]`. The incomes come early
  in the ten days, so a wallet that starts at ₱0 never goes below zero, and
  the ten days end higher than they started.
- The samples are real entries until you remove them: they change that
  wallet (about +₱1,905 in all) and count in the totals, the charts and the
  spending limits.
- Don't start your own notes with `[sample]`: `--remove` deletes those too.
- Use PowerShell or cmd. In Git Bash it usually works too; if the password
  could show while you type, the script stops by itself and says so. To see
  what your window gives Node (it only reads, changes nothing):
  `node -p "[process.stdin.isTTY, process.stdout.isTTY]"` (`[ true, true ]`
  means the password stays hidden).
- It stops with a message if you have no wallet or no expense category yet.
- At the end it says how many it added and the dates. Open Transactions and
  press **Ctrl+F5**.

To delete them again (only transactions whose note starts with `[sample]`;
nothing else is touched):

```powershell
node scripts/sample-transactions.mjs --remove
```

Another API address: set `NAMI_API_URL` first, for example
`$env:NAMI_API_URL = 'http://192.168.1.20:8787'`.

## The logo

Nami uses your own picture: `apps\web\public\nami-original.png` is the file you gave,
kept untouched. One command makes every logo and icon file from it:

```
npm run icons -w apps/mobile
```

It takes the white background away (only the white around the logo: white
inside the black outlines stays), drops faint stray marks, softens the edge
so no white halo shows on a dark background, trims the empty margins and
writes:

| Where | File |
|---|---|
| The logo, see-through (web header and sign-in page, `apps\web\src\logo.tsx`) | `apps\web\public\nami.png` |
| The same logo for Dark (stage 5): the picture unchanged, with a faint light edge around its outside only (none in holes inside it), so it stands out on a dark background | `apps\web\public\nami-dark.png` |
| Browser tab (favicon), see-through; linked in `apps\web\index.html` | `apps\web\public\favicon-32.png`, `favicon-64.png` |
| iPhone "Add to Home Screen" (solid background: iOS turns see-through parts black) | `apps\web\public\apple-touch-icon.png` (180 x 180) |
| Phone sign-in screen and menu (`apps\mobile\src\ui\logo.tsx`) | `apps\mobile\assets\logo.png`, and for dark mode `apps\mobile\assets\logo-dark.png` (stage 5, made the same way as `nami-dark.png`) |
| Phone app icon (`icon` in `app.json`), on a solid background | `apps\mobile\assets\icon.png` (1024 x 1024) |
| Android adaptive icon foreground, see-through, the logo inside the safe circle (66 of 108 units); `backgroundColor` in `app.json` | `apps\mobile\assets\adaptive-icon.png` (1024 x 1024) |
| Splash screen picture, see-through (not used yet, see below) | `apps\mobile\assets\splash-icon.png` (1024 x 1024) |

The solid background is Nami's pale teal `#e3f3f1` (the colour token
`LIGHT.accentSoft`). To change it, change `ICON_BACKGROUND` in
`apps\mobile\scripts\logo-image.mjs` and `backgroundColor` in `app.json`, then run the
command again.

**Another logo later.** Save it as a PNG (the logo on a white or
see-through background), then, in the Nami folder:

```
npm run icons -w apps/mobile -- C:\path\to\your-logo.png
```

(A full path, or a path from the Nami folder.) It first makes sure the
picture works; only then does it keep your file, untouched, as
`nami-original.png` (replacing the old one) and make every file above
again. A separate part of the logo (a dot, a caption) stays; only small or
very faint marks apart from it are dropped, and the command lists them. Or copy your file over
`nami-original.png` yourself and run `npm run icons -w apps/mobile`. Reload
the web page; on the phone, the app icon changes with the next APK build
("Build the APK at home": the Android project block again, then the
build).

Your logo is fine for this personal app on your own devices. Publishing
the app (a store or a public website) with artwork made by someone else
needs the owner's permission.

**Splash screen:** Android 12 and later show the app icon while the app
starts. A splash with its own picture and colour needs the
`expo-splash-screen` package, which Nami does not have; it is not installed
without asking first (`.npmrc` and the safety check). Once it is approved
and installed, this entry in the `plugins` list of `app.json` uses the
picture above:

```
["expo-splash-screen", { "image": "./assets/splash-icon.png", "imageWidth": 200, "backgroundColor": "#e3f3f1" }]
```

## Folders

```
Nami/
├─ packages/shared/   rules shared by API, web and phone (+ tests)
├─ apps/api/          the API: src/, drizzle/ (migrations), test/
├─ apps/web/          the web app: src/ (screens, lib, api), test/
├─ apps/mobile/       the phone app (Expo): src/ (db, repo, sync, screens, ui, state), test/,
│                     assets/ (icons), plugins/ (APK settings), scripts/ (make-icons.mjs)
├─ docs/              guides/, design/, reviews/, security/, progress/
├─ .npmrc             install safety settings
└─ package.json       npm workspaces
```
