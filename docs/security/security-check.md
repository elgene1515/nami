# Nami: npm security check (Shai-Hulud checklist)

Checked by Judai. Install settings in `Nami\.npmrc`: `ignore-scripts=true`
(no package install script ever ran), `save-exact=true`,
`before=2026-12-15` (only versions published at least 7 days before today),
`registry=https://registry.npmjs.org/`.

## Run 1: 2026-12-22 14:12, after the stage-1 installs

### Finding before the checklist: plain-HTTP registry

The first install warned that npm was talking to the public registry over
plain **http** (the PC's default npm setting; its value was not printed, only
checked against `http://registry.npmjs.org/`). Over http a download can be
changed on the way. What I did:
- added `registry=https://registry.npmjs.org/` to the project's `.npmrc`
  (affects only the Nami folder) and confirmed the registry answers over
  https;
- deleted the first `node_modules` and `package-lock.json` (two minutes old)
  and installed everything again over https. Every package in
  `package-lock.json` now has a `resolved` URL on `https://registry.npmjs.org/`
  and a sha512 `integrity` hash that npm checked at install.

### 1. Dependency tree

`npm ls --all --json` saved as `docs/security/npm-ls-all.json` (exit code 0,
no errors: `docs/security/npm-ls-stderr.txt` is empty).

### 2. Lock file

`package-lock.json` exists (103 KB, 181 entries; most are platform builds for
other systems that npm lists but does not install on Windows).

### 3. Unknown, typosquatted or random-named packages

Direct dependencies (exact versions, all well known):

| Package | Version | Where |
|---|---|---|
| typescript | 7.0.2 | root, dev (the native Go-based compiler; 7.1.2 was too new for the 7-day rule) |
| vitest | 5.1.2 | root, dev |
| @types/node | 24.19.5 | root, dev (matches Node 24 on this PC) |
| zod | 4.6.7 | shared, api |
| uuid | 14.0.3 | shared |
| hono | 5.0.3 | api (5.0.4 was too new) |
| @hono/node-server | 2.1.12 | api (2.1.13 was too new) |
| drizzle-orm | 0.45.4 | api |
| @electric-sql/pglite | 0.6.3 | api (0.6.4 was too new) |
| jose | 6.3.1 | api |
| drizzle-kit | 0.31.11 | api, dev |
| tsx | 4.23.16 | api, dev |

Indirect packages: all recognised as the normal dependencies of Vitest/Vite 8
(rolldown, lightningcss, oxc types, tinybench, tinyexec, tinyglobby, obug,
std-env, chai, magic-string, postcss, nanoid, picomatch, fdir, ...),
drizzle-kit (esbuild 0.25, @esbuild-kit/*, @drizzle-team/brocli,
source-map-support, buffer-from) and tsx (esbuild 0.28, get-tsconfig,
resolve-pkg-maps). No look-alike names.

One name I did not know, checked in detail:
- **napi-windows-process-start-time 0.1.0** (optional dependency of vite
  8.4.3, Windows only). Maintainer `sapphi-red` (a Vite core team member);
  created on the registry 2026-11-13; `integrity` in the lock file equals the
  registry's. Contents: a 1.3 KB `dist/index.js` that only loads its own
  3.5 KB native file (`native/process-start-time.win32-x64.node`) and reads
  a process start time. No network, no shell, no install script. **OK.**

### 4. Packages with install scripts

| Package | Script | Contents | Ran? |
|---|---|---|---|
| esbuild 0.28.2 (for tsx) | `postinstall: node install.js` | the standard esbuild installer: checks the platform binary's version (`execFileSync` of the binary), and only if the binary package is missing, runs `npm install` of it or downloads it from `https://registry.npmjs.org/`. No curl, wget or PowerShell. | **No** (ignore-scripts) |
| esbuild 0.25.12 (for drizzle-kit) | same | same | **No** |
| esbuild 0.18.20 (for @esbuild-kit/core-utils) | same | same | **No** |
| fsevents 2.3.3 | install script | macOS only; listed in the lock file, **not installed** on this PC | n/a |

None of these scripts is needed: esbuild finds its binary in the
`@esbuild/win32-x64` package that npm installed as a normal dependency. No
install script was run by hand.

### 5. Stray executables in node_modules

| File | Explanation |
|---|---|
| `@esbuild/win32-x64/esbuild.exe` | esbuild 0.28.2 binary (tsx) |
| `drizzle-kit/node_modules/@esbuild/win32-x64/esbuild.exe` | esbuild 0.25.12 binary (drizzle-kit) |
| `@esbuild-kit/core-utils/node_modules/@esbuild/win32-x64/esbuild.exe` | esbuild 0.18.20 binary (drizzle-kit's loader) |
| `@typescript/typescript-win32-x64/lib/tsc.exe` | the TypeScript 7 native compiler |

Everything else with `.cmd` / `.ps1` is a normal `.bin` shim (drizzle-kit,
esbuild, nanoid, rolldown, tsc, tsx, uuid, vite, vitest,
why-is-node-running). No `.bat`, `.sh`, `.vbs`, `.msi`, `.dll` or `.scr`
files. Native `.node` add-ons present: rolldown, lightningcss,
napi-windows-process-start-time (all from their official packages).

### 6. npm audit

4 moderate, all one advisory:
**GHSA-67mh-4wv8-2f99** (esbuild up to 0.24.2: a website can send requests to
esbuild's *development server* and read the answers). It comes through
drizzle-kit 0.31.11 → @esbuild-kit/esm-loader → @esbuild-kit/core-utils →
esbuild 0.18.20.
- **Risk here: none in practice.** drizzle-kit uses esbuild only to load the
  schema and config files when generating migrations; it never starts
  esbuild's development server. drizzle-kit is a dev tool and is not part of
  the running API.
- `npm audit fix --force` would *downgrade* drizzle-kit to 0.18.1 (breaking);
  not done. The fix will come with drizzle-kit 1.0 (still beta).

### Verdict (run 1)

Nothing malicious found. One process change (https registry) and one
accepted, explained advisory.

---

## Run 2: 2026-12-22 14:38 (after stage 1's last install)

No package was installed or removed after run 1, so this run confirms that
nothing changed.

1. **Dependency tree:** `npm ls --all --json` exit code 0, no warnings; the
   output is byte-for-byte the same as `security/npm-ls-all.json` from run 1
   (kept as is).
2. **Lock file:** `package-lock.json` exists, last written 14:10 (the run 1
   install), 181 package entries.
3. **Unknown or odd names:** none new (same tree).
4. **Install scripts:** the same three esbuild copies (`node install.js`),
   none of them run; still not needed: drizzle-kit generated the migrations
   and tsx loaded TypeScript files without them.
5. **Executables:** the same four (3x `esbuild.exe` from the official
   `@esbuild/win32-x64` package, `tsc.exe` from
   `@typescript/typescript-win32-x64`) plus normal `.bin` shims.
6. **npm audit:** the same 4 moderate findings of GHSA-67mh-4wv8-2f99
   (old esbuild inside drizzle-kit, development server only). Accepted as in
   run 1; `npm audit fix --force` not run.

### Verdict (run 2)

Unchanged since run 1. Nothing malicious found.

---

## Run 3: 2026-12-22 14:45 (stage 2, after installing the web app's packages)

Installed with Nami's `.npmrc` (https registry, `ignore-scripts`,
`save-exact`, `before=2026-12-15`): react 19.3.0 and react-dom 19.3.0
(the version Expo SDK 58's template pins), @types/react 19.3.4,
@types/react-dom 19.3.0, @vitejs/plugin-react 6.3.1, and vite 8.4.3 as a
direct dependency of the web app (already in the tree through vitest).

1. **Dependency tree:** `npm ls --all --json` exit code 0, no warnings.
   Saved as `security/npm-ls-all-stage2.json` (run 1's file is kept).
2. **Lock file:** `package-lock.json` exists, 189 package entries (181
   before).
3. **New packages (8, all expected):** `@nami/web` (our own workspace link),
   react, react-dom, scheduler (React's own scheduler), csstype (types used
   by @types/react), @types/react, @types/react-dom, @vitejs/plugin-react.
   For each: the lock file's integrity hash matches the registry; publish
   dates 2026-09-09 to 2026-12-14 (all before the `before` date); published
   by the official maintainers (React team accounts, DefinitelyTyped's
   "types" account, the Vite team; csstype by its long-time maintainers).
   No look-alike or random names.
4. **Install scripts:** none of the new packages has preinstall, install,
   postinstall or prepare scripts. The only install scripts in the tree are
   still the three esbuild ones from run 1 (not run, not needed).
5. **Executables:** none in the new packages (no .exe, .ps1, .bat, .cmd,
   .sh, .node or .dll files, no `bin` entries); no `child_process`,
   curl, wget, PowerShell or download strings in them. The tree's
   executables are the same four as in run 1.
6. **npm audit:** unchanged: the same 4 moderate findings of
   GHSA-67mh-4wv8-2f99 (old esbuild inside drizzle-kit, development server
   only), accepted as in run 1. Nothing for the new packages.

### Verdict (run 3)

Nothing malicious found. Eight expected new packages, no install scripts,
no executables.

---

## Run 4: 2026-12-22 (stage 3, after installing the phone app's packages)

Installed with Nami's `.npmrc` (https registry, `ignore-scripts`,
`save-exact`, `before=2026-12-15`) for `apps/mobile`, versions taken from
the `bundledNativeModules.json` of expo 58.1.3 (read from the package file;
`expo install` was not used):

| Package | Version | Note |
|---|---|---|
| expo | 58.1.3 | 58.1.4 (2026-12-16) is newer than the `before` date; Expo Go for SDK 58 runs any 58.x |
| react-native | 0.88.2 | the version SDK 58 asks for (2026-12-07) |
| expo-sqlite | 58.0.19 | (2026-12-12) |
| expo-secure-store | 58.0.4 | (2026-12-08) |
| expo-crypto | 58.0.9 | (2026-11-26) |
| @react-native-community/netinfo | 12.0.1 | 12.0.2 (2026-12-15 23:23) is past the date; SDK 58 asks for 12.0.1 anyway |
| react-native-safe-area-context | 5.11.1 | (2026-11-03) |
| drizzle-orm, drizzle-kit, react | 0.45.4, 0.31.11, 19.3.0 | already in the tree (same versions, one copy each) |

No version that SDK 58 asks for was hidden by the `before` date, so the
date was not moved.

1. **Dependency tree:** `npm ls --all --json` exit code 0, nothing on
   stderr. Saved as `security/npm-ls-all-stage3.json` (earlier files kept).
   One copy of react (19.3.0).
2. **Lock file:** `package-lock.json` exists, 668 package entries (189
   before; 542 are installed on this PC, the rest are builds for other
   systems). Every entry has a `resolved` URL on `https://registry.npmjs.org/`
   and an `integrity` hash (0 exceptions, checked by script).
3. **New packages (376 names):** the normal tree of Expo and React Native:
   Babel and its plugins, Metro, `@expo/*` (cli, config, metro-config,
   prebuild-config, ...), `@react-native/*`, Hermes (`hermes-compiler`,
   `hermes-parser`), Jest helper types, and common utilities (chalk, debug,
   semver, ws, yargs, send, mime, ...). Names I did not know, each checked
   on the registry (maintainer, source repository, first publish) and its
   lock-file integrity compared with the registry's:

   | Package | Pulled in by | Maintainer / repository | Verdict |
   |---|---|---|---|
   | 2g 1.0.1 | @expo/cli, @expo/metro-config | philpl (Expo team), github.com/kitten/2g; "structured event logs" | OK |
   | noxcturnal 0.2.2 + @noxcturnal/noxcturnal-win32-x64-msvc | @expo/metro-config | philpl, github.com/expo/noxcturnal; a native JS transform runtime (one `.node` file) | OK |
   | agent-cli-detector 0.1.8 | @expo/cli | the Expo team accounts, github.com/expo/agent-cli-detector | OK |
   | sandbox-cli-detector 0.2.0 | @expo/cli | davidmokos (in the Expo team list) | OK |
   | toqr, multitars, fetch-nodeshim, dnssd-advertise, lan-network, whatwg-url-minimum | @expo/cli, expo | philpl, repositories under github.com/kitten or github.com/expo (QR code, tar, fetch shim, mDNS, LAN address) | OK |
   | expo-modules-macros + @expo/modules-macros-win32-x64 | expo-modules-core | Expo team, github.com/expo/expo-modules-macros (one `.exe`) | OK |
   | fb-dotslash 0.5.8 | @react-native/debugger-shell | Meta (`dotslash.exe`) | OK |

   All integrity hashes match the registry. No look-alike or random names.
4. **Install scripts:** none of the new packages has a `preinstall`,
   `install` or `postinstall` script, and none has a `binding.gyp`. Some
   list a `prepare` script (bob build, tshy, husky, ...): npm runs
   `prepare` only for git or local folders, never for registry packages,
   and `ignore-scripts` blocks it anyway. The only install scripts in the
   tree are still the three esbuild ones from run 1 (not run, not needed).
5. **Executables and native files (new):** `hermes-compiler`
   (`hermesc.exe` and its ICU `.dll` files, Meta's Hermes compiler for the
   bundle), `fb-dotslash` (`dotslash.exe`, Meta), `ExpoModulesMacros.exe`
   (Expo), `noxcturnal` (`.node`, Expo), Android `.jar` and `.so` files
   inside expo-sqlite, expo-crypto, expo-secure-store, netinfo and the
   React Native Gradle plugin (used only for native builds, which Nami does
   not run), and `.sh` / `gradlew.bat` build helpers for Xcode and Gradle
   (never run here). All from the official packages above. A text search
   of the whole `node_modules` found no Shai-Hulud files (`setup_bun.js`,
   `bun_environment.js`) and no `trufflehog`, `webhook.site` or
   Shai-Hulud strings; the unfamiliar packages above contain no
   curl/wget/Invoke-WebRequest downloads and no `NPM_TOKEN` or
   `npm publish` strings.
6. **npm audit:** 17 (6 moderate, 11 high), from four advisories:
   - GHSA-67mh-4wv8-2f99 (old esbuild in drizzle-kit): accepted as in
     run 1.
   - GHSA-g3hv-75wg-m249 and GHSA-c859-jr93-m5j4 (minimatch 10.2.6:
     denial of service with crafted glob patterns, and `escape()`
     mismatches): used by the Expo CLI to match the project's own file
     patterns on this PC. No outside input reaches it. Accepted.
   - GHSA-rwwr-mcmf-whxp (plist below 5.0.1: deep recursion in the binary
     plist parser; this one gives the 11 "high" lines through xcode and
     `@expo/config-plugins`): used to read iOS `Info.plist` files during a
     native iOS build. Nami builds nothing for iOS and only reads its own
     files. Accepted.
   - `npm audit fix --force` would move Expo to another SDK (breaking): not
     run. These go away with a later SDK 58 patch or SDK 59.

### Verdict (run 4)

Nothing malicious found. All new packages are the normal Expo SDK 58 and
React Native 0.88 tree, from the official maintainers, over https with
matching integrity hashes. No install script ran. Four advisories, all in
developer tooling that never sees outside input: accepted and explained.

## Run 5: 2026-12-23 (stage 4, after installing react-native-svg for the phone charts)

Installed with Nami's `.npmrc` (https registry, `ignore-scripts`,
`save-exact`, `before=2026-12-15`) for `apps/mobile`:
`react-native-svg@15.16.0`, the version in the `bundledNativeModules.json`
of the installed expo 58.1.3 (`expo install` was not used). 15.16.0 was
published on 2026-10-15, so the `before` date did not hide it and was not
moved. (15.16.1 and 15.16.2 exist; SDK 58 asks for 15.16.0.)

1. **Dependency tree:** `npm ls --all --json` exit code 0, nothing on
   stderr. Saved as `security/npm-ls-all-stage4.json` (earlier files kept).
   `npm ls react-native-svg` shows one copy, under `@nami/mobile`.
2. **Lock file:** 685 package entries (673 before; npm said "added 12
   packages"). Every registry entry has a `resolved` URL on
   `https://registry.npmjs.org/` and an `integrity` hash, checked by
   script; the only entries without one are the four workspace folders
   (`apps/api`, `apps/mobile`, `apps/web`, `packages/shared`), which are
   Nami's own code.
3. **New packages (12):** each one's lock-file integrity compared with the
   registry's (all match), with its source repository and maintainers:

   | Package | Pulled in by | Maintainer / repository | Verdict |
   |---|---|---|---|
   | react-native-svg 15.16.0 | apps/mobile | Software Mansion, github.com/software-mansion/react-native-svg | OK |
   | css-select 5.2.2, css-what 6.2.2, domhandler 5.0.3, domutils 3.2.2, domelementtype 2.3.0, entities 4.5.0, nth-check 2.1.1, boolbase 1.0.0 | react-native-svg (css-select) | fb55 (npm account feedic), github.com/fb55/* | OK |
   | dom-serializer 2.0.0 | domutils | the cheerio maintainers, github.com/cheeriojs/dom-serializer | OK |
   | css-tree 1.1.3, mdn-data 2.0.14 | react-native-svg (css-tree) | lahmatiy (csstree), github.com/csstree/csstree; MDN, github.com/mdn/data | OK |

   All well-known parsing libraries (they are also in cheerio and svgo).
   No look-alike or random names.
4. **Install scripts:** none of the 12 has a `preinstall`, `install` or
   `postinstall` script or a `binding.gyp`; none has a `bin`.
5. **Executables and native files (new):** only the Android Gradle helper
   of react-native-svg (`android/gradlew`, `gradlew.bat`,
   `gradle-wrapper.jar`), used for native Android builds, which Nami does
   not run (Expo Go already contains react-native-svg). A text search of
   the 12 packages found no Shai-Hulud files or strings, no
   `trufflehog`/`webhook.site`, no curl/wget/Invoke-WebRequest downloads
   and no `NPM_TOKEN` or `npm publish` strings.
6. **npm audit:** 21 (8 moderate, 13 high), was 17. The four advisories
   of run 4 are unchanged (same reasons). New, through react-native-svg ->
   css-select:
   - css-what 6.2.2 (GHSA-4x64-245j-54h4, GHSA-2xp8-p559-r942,
     GHSA-9j36-46c5-8qff, moderate) and domutils 3.2.2
     (GHSA-42h4-gpjh-8xhf, GHSA-qx47-vpjg-465w, GHSA-f3vc-4w2g-4762,
     GHSA-5pwf-qwq7-cwxj, GHSA-pvqx-4ghw-x6gp, GHSA-67qx-9g9r-35qr; two
     high): slow or crashing parsing of deeply nested CSS selectors or
     XML documents. react-native-svg uses them only to read SVG or CSS
     *text* (its `SvgXml`/`SvgCss` parts). Nami never does that: its
     charts are drawn from Nami's own numbers with the `Svg`, `Path`,
     `Circle`, `Rect` and `G` parts, so no outside text reaches these
     parsers. Accepted.
   - The fixes are in css-what 8.1.0 (2026-12-02) and domutils 4.1.x
     (2026-12-03), new major versions that css-select 5 (what
     react-native-svg 15 needs) does not accept. `npm audit fix --force`
     would go back to react-native-svg 10 (breaking, and not the SDK 58
     version): not run. An `overrides` entry forcing the new majors could
     break css-select, and is not needed while the parsers stay unused:
     not done.

### Verdict (run 5)

Nothing malicious found. react-native-svg 15.16.0 and its 11 helpers come
from their known maintainers over https with matching integrity hashes; no
install script ran. The new advisories are in SVG/CSS text parsing that
Nami never uses: accepted and explained.

## Run 6: 2026-12-23 (stage 4 part B, after installing nodemailer for the API's email)

Installed with Nami's `.npmrc` (https registry, `ignore-scripts`,
`save-exact`, `before=2026-12-15`) for `apps/api`: `nodemailer@10.6.7`,
published 2026-12-13, the newest version before the `before` date (11.x came
out on 2026-12-22 and is skipped by it; the date was not moved).

1. **Dependency tree:** `npm ls --all --json` exit code 0, nothing on
   stderr. Saved as `security/npm-ls-all-stage4b.json` (earlier files kept).
2. **Lock file:** 686 package entries (685 before; one added). Every
   registry entry has a `resolved` URL on `https://registry.npmjs.org/` and
   an `integrity` hash, checked by script; the only entries without one are
   Nami's own workspace folders.
3. **New package (1):** nodemailer 10.6.7, maintainer andris (Andris
   Reinman), github.com/nodemailer/nodemailer, licence MIT-0. Lock-file
   integrity equals the registry's
   (`sha512-oM3qCUHeOdWD7Y88IymeI/zl33dbg585hKl49e1inGhb5Z9fSOGSdrXXTCkbw6389t6Dhwf369nyF1z2tGnvLQ==`).
   No dependencies at all, and its own type files (no `@types` package
   needed). OK.
4. **Install scripts:** none (`preinstall`, `install` and `postinstall` are
   absent; its `prepare` script runs only when installing from git, never
   from the registry, and `ignore-scripts` is on anyway); no `bin`, no
   `binding.gyp`. The install scripts the lock file lists (esbuild,
   fsevents) are the same as before and still never run.
5. **Executables and native files (new):** none (no `.node`, `.sh`,
   `.bat` or `.exe` files). The only use of `child_process` is
   nodemailer's sendmail transport, which starts the PC's `sendmail`
   program; Nami uses only the SMTP transport and loads nodemailer only
   when SMTP settings exist. No Shai-Hulud strings, no
   `trufflehog`/`webhook.site`, no `NPM_TOKEN` or `npm publish`.
6. **npm audit:** 21, unchanged from run 5; nodemailer is not flagged.

### Verdict (run 6)

Nothing suspicious. nodemailer 10.6.7 is kept.
