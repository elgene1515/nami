# Nami: database schema (phone SQLite and server PostgreSQL)

The phone keeps a full copy of the user's data in SQLite. The server keeps
the shared copy in PostgreSQL (PGlite now, Supabase later). Both have the
same seven **synced tables** with the same column names; each side adds a
few columns and tables of its own for syncing.

Code below is design sketch (Drizzle ORM syntax, imports left out). It shows
the shape; check the exact Drizzle API against the installed version when
coding (see `01-structure.md`, section 5).

---

## 1. Ground rules

| Topic | Rule | Why |
|---|---|---|
| **IDs** | Every synced row has a UUID made on the device that creates it (v7). The only exceptions are the fixed IDs of default categories and dev-mode users (v5, section 4). Phone: `TEXT`, lowercase. Server: `uuid`. | Rows can be created offline; a retried upload of the same row can never create a second row. |
| **Money** | Columns ending in `_minor` hold whole centavos (or the currency's smallest unit). Phone: SQLite `INTEGER`. Server: PostgreSQL `bigint`. In TypeScript: `number`. | No floating-point rounding. See "Money types" below. |
| **Sign of amounts** | Amounts are always positive (1 or more). The direction comes from the row: `kind` (expense/income), `direction` (lent/borrowed), `kind` (allocate/withdraw). The only signed money column is `wallets.opening_balance_minor`. | A positive amount plus a kind cannot be "minus a minus" by mistake. |
| **Calendar dates** | `occurred_on`, `started_on`, `due_on`, `target_on`: phone `TEXT 'YYYY-MM-DD'`, server `date`. | The user picks a day; storing a timestamp would shift a late-night expense to the next day in UTC. |
| **Timestamps** | `created_at`, `updated_at`, `deleted_at`, `archived_at`: phone `TEXT` ISO-8601 UTC (`2026-12-22T05:11:00.123Z`), server `timestamptz`. The API always sends them in that ISO form. | These come from the device clock and are **display only**. Nothing in sync depends on them. |
| **Fixed lists** | `kind`, `direction` and similar: `TEXT` plus a `CHECK` on both sides. | A PostgreSQL enum type needs an `ALTER TYPE` migration for every new value; text plus check is easy to change and identical on SQLite. |
| **Soft delete** | Deleting sets `deleted_at`. Synced rows are never removed. (One exception: a row created on the phone and deleted before it ever left the phone is simply removed there.) | Other devices must learn about deletes; a removed row cannot tell them. |
| **Archive vs delete** | Wallets, categories, stashes and loans that already have entries are **archived** (`archived_at`), not deleted. Delete is offered only for empty ones and for mistakes. **Categories** (the user's request, 2026-12-22) can also be deleted when in use: the web first moves their transactions to another category of the same kind or to no category, then deletes the category (03-sync section 12). | Archiving hides without changing any total. (Since 2026-12-28: archived loans are left out of the Loans totals, the user's decision.) Moving changes no amount, so no total changes either. |
| **Owner** | Every synced row has `user_id`. The API sets the rules: a device can only write rows of the signed-in user. | Ready for several users and for Supabase row-level security. |
| **Wire names** | The sync contract (JSON) uses the column names (`amount_minor`, `wallet_id`). Drizzle properties are camelCase in code. | The same JSON maps straight onto both databases. |

### Money types

**As built (fix round, 2026-12-22, Garp's review S3).** The read endpoints
check every total (balance, stashed, available, saved, outstanding) before
sending it: a total beyond 9,007,199,254,740,991 centavos, or a SUM beyond
PostgreSQL's `bigint`, answers `422 total_too_large` with a plain message,
instead of a rounded number or a `500`. Only typing mistakes in amounts can
get there (about 90 trillion pesos).

| Side | Column type | TypeScript | Limit |
|---|---|---|---|
| Phone | SQLite `INTEGER` (8-byte signed), Drizzle `integer(name, { mode: 'number' })` | `number` | Exact up to 9,007,199,254,740,991 centavos (about 90 trillion pesos). |
| Server | PostgreSQL `bigint` (int8), Drizzle `bigint(name, { mode: 'number' })` | `number` | Same, enforced by a `CHECK`. |

- **Why `bigint` and not `integer` on the server:** a PostgreSQL `integer`
  stops at 2,147,483,647 centavos, which is only about 21.5 million pesos.
  A house or car loan could pass that.
- **Why `number` and not JavaScript `bigint`:** every amount has a `CHECK`
  that keeps it at or below 9,007,199,254,740,991 (`Number.MAX_SAFE_INTEGER`),
  so a plain number is always exact, and JSON can carry it without strings.
- **Sums on the server:** PostgreSQL's `SUM(bigint)` returns `numeric`. The
  balance views cast it back with `::bigint`, and the API checks the result
  is a safe integer before sending it.
- **Currency exponent** (PHP and USD 2, JPY 0) lives in
  `packages/shared/src/money.ts`, not in the database. Amounts never mix
  currencies (decision D11: pesos only in v1, so every `currency_code` is
  `PHP` for now), so no row needs more than its record's
  `currency_code`.

### Who owns which column

| Column | Phone | Server | Set by | Used for |
|---|---|---|---|---|
| `id`, `user_id`, domain fields | yes | yes | device (server validates) | the data |
| `created_at`, `updated_at` | yes | yes | device clock | display only |
| `deleted_at` | yes | yes | device | soft delete (only "set or not" matters) |
| `server_seq` | no (copied into `synced_seq`) | yes | server trigger | the pull cursor and row revision |
| `server_updated_at` | no | yes | server trigger, server clock | audit, "last changed" on the web |
| `last_device_id` | no | yes | API | which device wrote last |
| `sync_status` | yes | no | phone | `pending`, `synced`, `conflict` badge |
| `synced_seq` | yes | no | phone | the server revision this phone last applied; `null` = never on the server |

---

## 2. Entity map

```
app_users (server only)
 ├─ wallets
 ├─ categories
 ├─ transactions      wallet_id, to_wallet_id -> wallets ; category_id -> categories
 ├─ stashes
 │   └─ stash_movements   stash_id -> stashes ; wallet_id -> wallets
 └─ loans             wallet_id -> wallets (optional)
     └─ loan_entries      loan_id -> loans ; wallet_id -> wallets (payments only, optional)
```

Seven synced tables: `wallets`, `categories`, `transactions`, `stashes`,
`stash_movements`, `loans`, `loan_entries`.

In the column tables below, the **Class** column says how the sync conflict
rule treats the field (`03-sync.md`, section 9):
- **M** = money or meaning: a concurrent change on two devices is a conflict.
- **D** = display only: the later change to reach the server wins quietly.

---

## 3. Common columns

Every synced table starts with these.

Phone (`apps/mobile/src/db/columns.ts`):

```ts
export const money = (name: string) => integer(name, { mode: 'number' });

export const syncedColumns = () => ({
  id: text('id').primaryKey(),                  // UUID v7, made on the device
  userId: text('user_id').notNull(),
  createdAt: text('created_at').notNull(),      // ISO UTC, device clock, display only
  updatedAt: text('updated_at').notNull(),      // ISO UTC, device clock, display only
  deletedAt: text('deleted_at'),                // soft delete; null = live
  // phone only
  syncStatus: text('sync_status', { enum: ['pending', 'synced', 'conflict'] })
    .notNull().default('pending'),
  syncedSeq: integer('synced_seq'),             // server_seq last applied here
});
```

Server (`apps/api/src/db/columns.ts`):

```ts
export const ts = (name: string) =>
  timestamp(name, { withTimezone: true, mode: 'string' });
export const money = (name: string) => bigint(name, { mode: 'number' });

export const syncedColumns = () => ({
  id: uuid('id').primaryKey(),
  userId: uuid('user_id').notNull().references(() => appUsers.id),
  createdAt: ts('created_at').notNull(),
  updatedAt: ts('updated_at').notNull(),
  deletedAt: ts('deleted_at'),
  // server only: the trigger in section 5.3 sets the first two
  serverSeq: bigint('server_seq', { mode: 'number' }).notNull().default(0),
  serverUpdatedAt: ts('server_updated_at').notNull().defaultNow(),
  lastDeviceId: uuid('last_device_id'),
});
```

The sync contract in `packages/shared/src/entities.ts` describes the same
row once, for both sides (example for one table):

```ts
export const TransactionRow = z.object({
  id: Uuid, user_id: Uuid,
  kind: z.enum(['expense', 'income', 'transfer']),
  wallet_id: Uuid, to_wallet_id: Uuid.nullable(), category_id: Uuid.nullable(),
  amount_minor: MinorAmount,          // integer, 1 .. Number.MAX_SAFE_INTEGER
  occurred_on: CalendarDate,          // 'YYYY-MM-DD'
  note: z.string().max(1000).nullable(),
  created_at: IsoTime, updated_at: IsoTime, deleted_at: IsoTime.nullable(),
}).superRefine(transferShape);        // same rule as the CHECK below
```

---

## 4. The synced tables

### 4.1 `app_users` (server only)

Signing up creates users here (stage 4 part B; before that, the dev login
did). In dev mode `id` is a UUID v5 made from the email, so after a local
database reset, signing up again with the same email gets the same ID.
With Supabase Auth, `id` is the Supabase user ID (the token's `sub`) and the
row is created on the user's first API call. There is deliberately **no** foreign key to Supabase's `auth.users`:
PGlite has no `auth` schema, and the same migrations must run on both.

```ts
export const appUsers = pgTable('app_users', {
  id: uuid('id').primaryKey(),
  email: text('email').notNull().unique(),
  displayName: text('display_name'),
  createdAt: ts('created_at').notNull().defaultNow(),
});
```

Creating a user is one server transaction: insert `app_users`, insert its
`user_sync_counters` row (section 5.2), then insert the default categories
from `packages/shared/src/seeds.ts`.

**Stage 4, part B: accounts (server migration `0004_accounts`, additive
only).** `app_users` gains, all nullable or with a default, so existing rows
stay as they are:

| Column | Type | Meaning |
|---|---|---|
| `username` | text, unique, nullable | Optional; lowercase `a-z 0-9 . _ -`, 3 to 30 characters, starts and ends with a letter or digit (check `app_users_username_chk`) |
| `password_hash` | text, nullable | scrypt (Node's built-in crypto): `scrypt$N$r$p$salt$hash`. Null = a row from before accounts (dev sign-in); its owner signs up with the same email and keeps the row's `id`, so every record stays theirs |
| `pin_hash` | text, nullable | The optional 6-digit PIN, hashed the same way. Null = no PIN |
| `email_verified_at` | timestamptz, nullable | Set when the emailed code is confirmed. No sign-in and no API call before it |
| `session_version` | integer, default 0 | In every token (`sv`). A password reset adds 1, so older tokens stop working (other devices are signed out) |
| `password_failures`, `password_locked_until` | integer default 0, timestamptz | 5 wrong passwords lock password sign-in for 15 minutes (at sign-up confirmation only counted with the right code, re-check RS1) |
| `pin_failures`, `pin_locked_at` | integer default 0, timestamptz | 5 wrong PINs lock PIN sign-in until a password sign-in or a reset |
| `first_name`, `middle_name`, `last_name`, `suffix` | text, nullable | Personal details; first and last name are required (with the birth date) on sign-up and when the details are edited. `display_name` is kept as "first last suffix" |
| `birth_date` | date, nullable (null only on rows from before accounts) | Required from the app; the age is computed from it, never stored |
| `mobile_number`, `address` | text, nullable | Optional |
| `updated_at` | timestamptz, nullable | Last change of the details |

Check `app_users_counts_chk` keeps `session_version` and the failure counters at 0 or more.

New table `auth_codes` (server only, never synced): one row per emailed
code.

| Column | Type | Meaning |
|---|---|---|
| `id` | uuid, primary key | |
| `user_id` | uuid, references `app_users` (on delete cascade) | |
| `purpose` | text, `verify` or `reset` | Sign-up confirmation or password reset |
| `code_hash` | text | The 6-digit code, hashed (scrypt); the code itself is never stored or logged |
| `created_at`, `expires_at` | timestamptz | A code works for 15 minutes; a new one at most once a minute |
| `tries` | integer, default 0 (check: 0 or more) | The wrong tries, at most 5: a try is counted before the code is checked, in one `UPDATE ... WHERE tries < 5`, so parallel guesses cannot pass 5, and given back when the code works |
| `used_at` | timestamptz, nullable | Set when the code worked, or when a newer code replaced it; a code works once |

Index `auth_codes_user_purpose_idx` on (`user_id`, `purpose`). Sending a new
code marks the older ones of the same purpose as used (they stop working)
and deletes the ones older than a day. The rows of the last day are kept so
their wrong tries keep counting (stage 4 review, S1): after 10 wrong codes
in an hour or 20 in a day, per user and purpose, no new code is sent and
no code is accepted until the window has passed. On the PC that runs the
API the limits are twice that (re-check RS1: a loopback connection sent to
a loopback name, with no proxy header and no other site's origin), so
someone else who filled the window from another device never locks the
owner out there. Every try counts for every device; the count never starts
over.

Row-level security is on for `auth_codes` too (migration
`0005_auth_codes_rls`, custom, additive), like every other table (section
5). A test checks that every table in the `public` schema has it.

### 4.2 `wallets` (accounts: cash, bank, e-wallet, credit card)

| Column | Phone | Server | Class | Rule |
|---|---|---|---|---|
| `name` | TEXT | text | M | required |
| `kind` | TEXT | text | M | `cash`, `bank`, `ewallet`, `credit`, `other` |
| `currency_code` | TEXT | char(3) | M | ISO 4217, default `PHP`; cannot change once the wallet has entries (API check) |
| `opening_balance_minor` | INTEGER | bigint | M | signed; the balance before the first entry in Nami |
| `account_number` | TEXT | text | M | stage 4 (`SCHEMA_VERSION` 2; server migration 0003, phone migration 0001): optional bank, e-wallet or card number, kept in full and shown masked (•••• and the last 4). Letters, digits, spaces and dashes, 1 to 40 (server CHECK `wallets_account_number_chk`). Not tied to `kind` on the server, so a kind change and a number change from two devices never get refused; the forms clear it when the kind becomes cash or other |
| `icon`, `color` | TEXT | text | D | |
| `sort_order` | INTEGER | integer | D | |
| `archived_at` | TEXT | timestamptz | D | hidden from pickers; totals unchanged |

```ts
// phone
export const wallets = sqliteTable('wallets', {
  ...syncedColumns(),
  name: text('name').notNull(),
  kind: text('kind', { enum: WALLET_KINDS }).notNull(),
  currencyCode: text('currency_code').notNull().default('PHP'),
  openingBalanceMinor: money('opening_balance_minor').notNull().default(0),
  icon: text('icon'), color: text('color'),
  sortOrder: integer('sort_order').notNull().default(0),
  archivedAt: text('archived_at'),
}, (t) => [
  check('wallets_kind_chk', sql`${t.kind} in ('cash','bank','ewallet','credit','other')`),
]);

// server
export const wallets = pgTable('wallets', {
  ...syncedColumns(),
  name: text('name').notNull(),
  kind: text('kind', { enum: WALLET_KINDS }).notNull(),
  currencyCode: char('currency_code', { length: 3 }).notNull().default('PHP'),
  openingBalanceMinor: money('opening_balance_minor').notNull().default(0),
  icon: text('icon'), color: text('color'),
  sortOrder: integer('sort_order').notNull().default(0),
  archivedAt: ts('archived_at'),
}, (t) => [
  unique('wallets_user_id_id_uq').on(t.userId, t.id),          // target of composite FKs
  uniqueIndex('wallets_user_seq_uq').on(t.userId, t.serverSeq), // the pull
  check('wallets_kind_chk', sql`${t.kind} in ('cash','bank','ewallet','credit','other')`),
  check('wallets_opening_chk', sql`abs(${t.openingBalanceMinor}) <= 9007199254740991`),
]);
```

### 4.3 `categories`

| Column | Phone | Server | Class | Rule |
|---|---|---|---|---|
| `name` | TEXT | text | M | required |
| `kind` | TEXT | text | M | `expense` or `income` |
| `icon`, `color` | TEXT | text | D | |
| `sort_order` | INTEGER | integer | D | |
| `archived_at` | TEXT | timestamptz | D | |

**Default categories** ("Food", "Transport", "Salary", ...) get **fixed IDs**:
a UUID v5 made from the user ID and the category's slug (`ids.ts`). The
server inserts them when the user is created; the phone inserts the same
rows at first sign-in, marked `synced`, with no outbox entry. Both copies have
the same ID and the same values, so they never become duplicates.
Default categories can be deleted like any other (2026-12-22); the server
inserts them only when the user is created, so a deleted one never comes
back. Stage 3 note: the phone's first pull brings the deleted row
(`deleted_at` set) and must apply it over the seeded copy.

```ts
// phone
export const categories = sqliteTable('categories', {
  ...syncedColumns(),
  name: text('name').notNull(),
  kind: text('kind', { enum: ['expense', 'income'] }).notNull(),
  icon: text('icon'), color: text('color'),
  sortOrder: integer('sort_order').notNull().default(0),
  archivedAt: text('archived_at'),
}, (t) => [check('categories_kind_chk', sql`${t.kind} in ('expense','income')`)]);

// server
export const categories = pgTable('categories', {
  ...syncedColumns(),
  name: text('name').notNull(),
  kind: text('kind', { enum: ['expense', 'income'] }).notNull(),
  icon: text('icon'), color: text('color'),
  sortOrder: integer('sort_order').notNull().default(0),
  archivedAt: ts('archived_at'),
}, (t) => [
  unique('categories_user_id_id_uq').on(t.userId, t.id),
  uniqueIndex('categories_user_seq_uq').on(t.userId, t.serverSeq),
  check('categories_kind_chk', sql`${t.kind} in ('expense','income')`),
]);
```

### 4.4 `transactions` (expenses, income and wallet-to-wallet transfers)

**Transfers are one row**, `kind = 'transfer'`, from `wallet_id` to
`to_wallet_id`. One row means a transfer can never arrive half-synced (money
out of one wallet but not into the other), and an edit to it is one unit for
the conflict rule. A transfer fee is recorded as a separate expense.

| Column | Phone | Server | Class | Rule |
|---|---|---|---|---|
| `kind` | TEXT | text | M | `expense`, `income`, `transfer` |
| `wallet_id` | TEXT | uuid | M | required; for a transfer: the source wallet |
| `to_wallet_id` | TEXT | uuid | M | transfers only; not the same as `wallet_id`; same currency (API check) |
| `category_id` | TEXT | uuid | M | expense/income only, optional ("uncategorized"); its kind must match (API check) |
| `amount_minor` | INTEGER | bigint | M | 1 or more |
| `occurred_on` | TEXT | date | M | the day it happened |
| `note` | TEXT | text | M | optional, up to 1,000 characters |
| `title` | TEXT | text | M | since 2026-12-28 (section 4.10): optional, 1 to 100 characters; expense and income only |
| `items` | TEXT (JSON) | jsonb | M | since 2026-12-28 (section 4.10): optional, 1 to 50 rows, each a name and an amount; the amount is then exactly their total; expense and income only |

```ts
// phone
export const transactions = sqliteTable('transactions', {
  ...syncedColumns(),
  kind: text('kind', { enum: ['expense', 'income', 'transfer'] }).notNull(),
  walletId: text('wallet_id').notNull(),
  toWalletId: text('to_wallet_id'),
  categoryId: text('category_id'),
  amountMinor: money('amount_minor').notNull(),
  occurredOn: text('occurred_on').notNull(),
  note: text('note'),
}, (t) => [
  index('tx_wallet_date_idx').on(t.walletId, t.occurredOn),
  index('tx_to_wallet_idx').on(t.toWalletId),
  index('tx_date_idx').on(t.occurredOn),
  index('tx_category_idx').on(t.categoryId),
  check('tx_amount_chk', sql`${t.amountMinor} between 1 and 9007199254740991`),
  check('tx_shape_chk', TRANSFER_SHAPE_SQL(t)),
]);

// server
export const transactions = pgTable('transactions', {
  ...syncedColumns(),
  kind: text('kind', { enum: ['expense', 'income', 'transfer'] }).notNull(),
  walletId: uuid('wallet_id').notNull(),
  toWalletId: uuid('to_wallet_id'),
  categoryId: uuid('category_id'),
  amountMinor: money('amount_minor').notNull(),
  occurredOn: date('occurred_on', { mode: 'string' }).notNull(),
  note: text('note'),
}, (t) => [
  uniqueIndex('tx_user_seq_uq').on(t.userId, t.serverSeq),
  index('tx_user_date_idx').on(t.userId, t.occurredOn),
  index('tx_wallet_idx').on(t.walletId),
  index('tx_to_wallet_idx').on(t.toWalletId),
  index('tx_category_idx').on(t.categoryId),
  foreignKey({ name: 'tx_wallet_fk', columns: [t.userId, t.walletId],
               foreignColumns: [wallets.userId, wallets.id] }),
  foreignKey({ name: 'tx_to_wallet_fk', columns: [t.userId, t.toWalletId],
               foreignColumns: [wallets.userId, wallets.id] }),
  foreignKey({ name: 'tx_category_fk', columns: [t.userId, t.categoryId],
               foreignColumns: [categories.userId, categories.id] }),
  check('tx_kind_chk', sql`${t.kind} in ('expense','income','transfer')`),
  check('tx_amount_chk', sql`${t.amountMinor} between 1 and 9007199254740991`),
  check('tx_shape_chk', TRANSFER_SHAPE_SQL(t)),
]);
```

`TRANSFER_SHAPE_SQL` is the same condition on both sides:

```sql
(kind = 'transfer' AND to_wallet_id IS NOT NULL
                   AND to_wallet_id <> wallet_id
                   AND category_id IS NULL)
OR (kind <> 'transfer' AND to_wallet_id IS NULL)
```

The **composite foreign keys** `(user_id, wallet_id) -> wallets(user_id, id)`
make it impossible, at database level, for a transaction to point at another
user's wallet. When `to_wallet_id` or `category_id` is null, PostgreSQL skips
that key (default `MATCH SIMPLE`), which is what we want.

### 4.5 `stashes` (savings goals)

| Column | Phone | Server | Class | Rule |
|---|---|---|---|---|
| `name` | TEXT | text | M | required |
| `currency_code` | TEXT | char(3) | M | default `PHP` |
| `target_minor` | INTEGER | bigint | M | optional goal amount |
| `target_on` | TEXT | date | M | optional goal date |
| `note` | TEXT | text | M | optional |
| `icon`, `color` | TEXT | text | D | |
| `sort_order` | INTEGER | integer | D | |
| `archived_at` | TEXT | timestamptz | D | e.g. goal reached |

```ts
// phone
export const stashes = sqliteTable('stashes', {
  ...syncedColumns(),
  name: text('name').notNull(),
  currencyCode: text('currency_code').notNull().default('PHP'),
  targetMinor: money('target_minor'),
  targetOn: text('target_on'),
  note: text('note'),
  icon: text('icon'), color: text('color'),
  sortOrder: integer('sort_order').notNull().default(0),
  archivedAt: text('archived_at'),
}, (t) => [
  check('stashes_target_chk',
    sql`${t.targetMinor} is null or ${t.targetMinor} between 1 and 9007199254740991`),
]);

// server
export const stashes = pgTable('stashes', {
  ...syncedColumns(),
  name: text('name').notNull(),
  currencyCode: char('currency_code', { length: 3 }).notNull().default('PHP'),
  targetMinor: money('target_minor'),
  targetOn: date('target_on', { mode: 'string' }),
  note: text('note'),
  icon: text('icon'), color: text('color'),
  sortOrder: integer('sort_order').notNull().default(0),
  archivedAt: ts('archived_at'),
}, (t) => [
  unique('stashes_user_id_id_uq').on(t.userId, t.id),
  uniqueIndex('stashes_user_seq_uq').on(t.userId, t.serverSeq),
  check('stashes_target_chk',
    sql`${t.targetMinor} is null or ${t.targetMinor} between 1 and 9007199254740991`),
]);
```

### 4.6 `stash_movements` (allocate / withdraw)

How stashes relate to wallets (decision D9, confirmed by the user on
2026-12-22): a stash is money **set aside
inside a wallet**. Each movement names the wallet the money sits in.
Allocating does not change the wallet's balance; it raises the wallet's
"stashed" amount and lowers its "available" amount (section 6). To keep a
stash in a different real account, first record a transfer to that wallet,
then allocate there.

| Column | Phone | Server | Class | Rule |
|---|---|---|---|---|
| `stash_id` | TEXT | uuid | M | required |
| `wallet_id` | TEXT | uuid | M | required; same currency as the stash (API check) |
| `kind` | TEXT | text | M | `allocate` or `withdraw` |
| `amount_minor` | INTEGER | bigint | M | 1 or more |
| `occurred_on` | TEXT | date | M | |
| `note` | TEXT | text | M | optional |

```ts
// phone
export const stashMovements = sqliteTable('stash_movements', {
  ...syncedColumns(),
  stashId: text('stash_id').notNull(),
  walletId: text('wallet_id').notNull(),
  kind: text('kind', { enum: ['allocate', 'withdraw'] }).notNull(),
  amountMinor: money('amount_minor').notNull(),
  occurredOn: text('occurred_on').notNull(),
  note: text('note'),
}, (t) => [
  index('sm_stash_idx').on(t.stashId),
  index('sm_wallet_idx').on(t.walletId),
  check('sm_kind_chk', sql`${t.kind} in ('allocate','withdraw')`),
  check('sm_amount_chk', sql`${t.amountMinor} between 1 and 9007199254740991`),
]);

// server
export const stashMovements = pgTable('stash_movements', {
  ...syncedColumns(),
  stashId: uuid('stash_id').notNull(),
  walletId: uuid('wallet_id').notNull(),
  kind: text('kind', { enum: ['allocate', 'withdraw'] }).notNull(),
  amountMinor: money('amount_minor').notNull(),
  occurredOn: date('occurred_on', { mode: 'string' }).notNull(),
  note: text('note'),
}, (t) => [
  uniqueIndex('sm_user_seq_uq').on(t.userId, t.serverSeq),
  index('sm_stash_idx').on(t.stashId),
  index('sm_wallet_idx').on(t.walletId),
  foreignKey({ name: 'sm_stash_fk', columns: [t.userId, t.stashId],
               foreignColumns: [stashes.userId, stashes.id] }),
  foreignKey({ name: 'sm_wallet_fk', columns: [t.userId, t.walletId],
               foreignColumns: [wallets.userId, wallets.id] }),
  check('sm_kind_chk', sql`${t.kind} in ('allocate','withdraw')`),
  check('sm_amount_chk', sql`${t.amountMinor} between 1 and 9007199254740991`),
]);
```

### 4.7 `loans` (money lent out and money borrowed)

| Column | Phone | Server | Class | Rule |
|---|---|---|---|---|
| `direction` | TEXT | text | M | `lent` (they owe the user) or `borrowed` (the user owes them) |
| `counterparty_name` | TEXT | text | M | required, free text (assumption A5) |
| `principal_minor` | INTEGER | bigint | M | 1 or more |
| `currency_code` | TEXT | char(3) | M | default `PHP` |
| `wallet_id` | TEXT | uuid | M | optional: the wallet the money left (lent) or arrived in (borrowed). Null = not through a tracked wallet, e.g. a loan from before the user started using Nami |
| `started_on` | TEXT | date | M | |
| `due_on` | TEXT | date | M | optional |
| `terms_note` | TEXT | text | M | optional, free text ("5% a month, pay every 15th") |
| `archived_at` | TEXT | timestamptz | D | hide settled loans; since 2026-12-28 left out of the Loans totals |

Whether a loan is settled is **not stored**: it is "outstanding is zero or
less" (section 6). Interest and penalties are entries (assumption A4).

```ts
// phone
export const loans = sqliteTable('loans', {
  ...syncedColumns(),
  direction: text('direction', { enum: ['lent', 'borrowed'] }).notNull(),
  counterpartyName: text('counterparty_name').notNull(),
  principalMinor: money('principal_minor').notNull(),
  currencyCode: text('currency_code').notNull().default('PHP'),
  walletId: text('wallet_id'),
  startedOn: text('started_on').notNull(),
  dueOn: text('due_on'),
  termsNote: text('terms_note'),
  archivedAt: text('archived_at'),
}, (t) => [
  index('loans_wallet_idx').on(t.walletId),
  check('loans_direction_chk', sql`${t.direction} in ('lent','borrowed')`),
  check('loans_principal_chk', sql`${t.principalMinor} between 1 and 9007199254740991`),
]);

// server
export const loans = pgTable('loans', {
  ...syncedColumns(),
  direction: text('direction', { enum: ['lent', 'borrowed'] }).notNull(),
  counterpartyName: text('counterparty_name').notNull(),
  principalMinor: money('principal_minor').notNull(),
  currencyCode: char('currency_code', { length: 3 }).notNull().default('PHP'),
  walletId: uuid('wallet_id'),
  startedOn: date('started_on', { mode: 'string' }).notNull(),
  dueOn: date('due_on', { mode: 'string' }),
  termsNote: text('terms_note'),
  archivedAt: ts('archived_at'),
}, (t) => [
  unique('loans_user_id_id_uq').on(t.userId, t.id),
  uniqueIndex('loans_user_seq_uq').on(t.userId, t.serverSeq),
  index('loans_wallet_idx').on(t.walletId),
  foreignKey({ name: 'loans_wallet_fk', columns: [t.userId, t.walletId],
               foreignColumns: [wallets.userId, wallets.id] }),
  check('loans_direction_chk', sql`${t.direction} in ('lent','borrowed')`),
  check('loans_principal_chk', sql`${t.principalMinor} between 1 and 9007199254740991`),
]);
```

### 4.8 `loan_entries` (repayments, collections, charges, write-offs)

One table for everything that changes what is still owed on a loan.

| `kind` | Meaning | Outstanding | Wallet |
|---|---|---|---|
| `payment` | Lent loan: a **collection** (they paid the user back). Borrowed loan: a **repayment** (the user paid them). Partial payments are normal. | goes down | optional `wallet_id`: collection goes into it / repayment comes out of it |
| `charge` | Interest or a penalty both sides agreed on. | goes up | none |
| `writeoff` | Forgiven or given up. | goes down | none |

| Column | Phone | Server | Class | Rule |
|---|---|---|---|---|
| `loan_id` | TEXT | uuid | M | required |
| `kind` | TEXT | text | M | `payment`, `charge`, `writeoff` |
| `amount_minor` | INTEGER | bigint | M | 1 or more |
| `wallet_id` | TEXT | uuid | M | payments only, optional; same currency as the loan (API check) |
| `occurred_on` | TEXT | date | M | |
| `note` | TEXT | text | M | optional |

```ts
// phone
export const loanEntries = sqliteTable('loan_entries', {
  ...syncedColumns(),
  loanId: text('loan_id').notNull(),
  kind: text('kind', { enum: ['payment', 'charge', 'writeoff'] }).notNull(),
  amountMinor: money('amount_minor').notNull(),
  walletId: text('wallet_id'),
  occurredOn: text('occurred_on').notNull(),
  note: text('note'),
}, (t) => [
  index('le_loan_idx').on(t.loanId),
  index('le_wallet_idx').on(t.walletId),
  check('le_kind_chk', sql`${t.kind} in ('payment','charge','writeoff')`),
  check('le_amount_chk', sql`${t.amountMinor} between 1 and 9007199254740991`),
  check('le_wallet_chk', sql`${t.kind} = 'payment' or ${t.walletId} is null`),
]);

// server
export const loanEntries = pgTable('loan_entries', {
  ...syncedColumns(),
  loanId: uuid('loan_id').notNull(),
  kind: text('kind', { enum: ['payment', 'charge', 'writeoff'] }).notNull(),
  amountMinor: money('amount_minor').notNull(),
  walletId: uuid('wallet_id'),
  occurredOn: date('occurred_on', { mode: 'string' }).notNull(),
  note: text('note'),
}, (t) => [
  uniqueIndex('le_user_seq_uq').on(t.userId, t.serverSeq),
  index('le_loan_idx').on(t.loanId),
  index('le_wallet_idx').on(t.walletId),
  foreignKey({ name: 'le_loan_fk', columns: [t.userId, t.loanId],
               foreignColumns: [loans.userId, loans.id] }),
  foreignKey({ name: 'le_wallet_fk', columns: [t.userId, t.walletId],
               foreignColumns: [wallets.userId, wallets.id] }),
  check('le_kind_chk', sql`${t.kind} in ('payment','charge','writeoff')`),
  check('le_amount_chk', sql`${t.amountMinor} between 1 and 9007199254740991`),
  check('le_wallet_chk', sql`${t.kind} = 'payment' or ${t.walletId} is null`),
]);
```

### Foreign keys: server yes, phone no

- **Server:** real composite foreign keys (above). The server is the source
  of truth; the push handler also checks parents itself first, so a missing
  parent becomes a clean "deferred" answer instead of a database error
  (`03-sync.md`, section 11).
- **Phone:** **no foreign key constraints** on synced tables (no
  `.references()`, and SQLite's `foreign_keys` pragma is left off). The pull
  sends rows in server order, and a child can legitimately arrive before its
  parent (`03-sync.md`, section 11). Screens use left joins and treat a
  missing parent as "still syncing". The FK columns are indexed anyway.

### 4.9 Stage 5 (2026-12-23): `transactions.cost_minor` and `spending_limits`

**`transactions.cost_minor`** (server migration `0006_stage5_cost_limits`,
phone migration `0002_stage5_cost_limits`; `SCHEMA_VERSION` 3).

| Column | Phone | Server | Class | Rule |
|---|---|---|---|---|
| `cost_minor` | INTEGER, not null, default 0 | bigint, not null, default 0 | M | 0 or more; empty in a form means 0; amount + cost at most the money cap. A fee on any kind |

- Server check `tx_cost_chk`: `cost_minor between 0 and <cap> and
  amount_minor + cost_minor <= <cap>`. The phone has no CHECK for it:
  SQLite can only add a CHECK by copying the whole table, and the shared row
  schema (every save on the phone) and the server already check it.
- Effect on the paying wallet (`ledger.ts` `payingDelta`, the server view
  `wallet_entries`, the phone's balances): expense −(amount + cost); income
  +amount − cost; transfer −(amount + cost) on the source wallet, +amount on
  the destination. The rule "a transfer fee is a separate expense" above
  still works, but a cost on the transfer is now the simpler way.
- Costs are spending: `flowTotals` gives `income`, `expense`, `cost` and
  `spending` (expense + cost); the month net is income − expense − cost;
  `/api/summary` adds one `cost` row per month (all kinds, no category).

**`spending_limits`** (a new synced entity, the eighth; owner-only, row-level
security on the server, the same sequence trigger as the others).

| Column | Phone | Server | Class | Rule |
|---|---|---|---|---|
| `name` | TEXT | text | M | optional, up to 100 characters |
| `period` | TEXT | text | M | `day`, `week`, `month`, `year`, `range` (check `sl_period_chk`) |
| `amount_minor` | INTEGER | bigint | M | 1 or more (check `sl_amount_chk`) |
| `currency_code` | TEXT | char(3) | M | `PHP` (default) |
| `category_id` | TEXT | uuid | M | optional: one expense category (push rule); null = all spending. Server key `sl_category_fk` `(user_id, category_id)` |
| `starts_on`, `ends_on` | TEXT | date | M | only for `range`, both set, start ≤ end; null otherwise (check `sl_range_chk`) |

- Spent in a window = expense amounts + every cost (of any kind) with
  `occurred_on` in the window, in the limit's category when it has one
  (`limits.ts` `limitsProgress` on the phone, `GET /api/spending-limits`
  on the server: the same numbers). **Weeks run Monday to Sunday.** Day,
  week, month and year count the one holding the device's today.
- Levels: `near` from 80% (rounded down), `over` when spent > amount.
- On the phone the table has the period and amount checks only; the dates
  rule (`sl_range_chk`), the amount cap and the cost rule above are kept by
  the shared row schema, which checks every save on the phone and every row
  the server accepts (adding a CHECK later would mean copying the table).
- Category children: a limit is a child of its category (`CHILDREN`), so a
  category with a live limit cannot be deleted (`has_children`). Deleting a
  category in the apps moves its limits along with the transactions, or
  deletes them with "No category". A limit whose category was deleted on
  another device shows "Deleted category"; an archived one shows
  "(archived)".

### 4.10 Title and item rows (2026-12-28): `transactions.title` and `transactions.items`

**Server migration `0007_title_items`, phone migration `0003_title_items`;
`SCHEMA_VERSION` 4.** Two new columns, both nullable. Rows from before keep
null in both, so existing entries stay as they are.

| Column | Phone | Server | Class | Rule |
|---|---|---|---|---|
| `title` | TEXT | text | M | optional; trimmed, 1 to 100 characters (`TITLE_MAX`); null = none |
| `items` | TEXT (JSON text) | jsonb | M | optional; a list of 1 to 50 rows (`MAX_ITEMS`), each `{ name, amount_minor }`: the name trimmed, 1 to 100 characters (`ITEM_NAME_MAX`), the amount 1 or more; null = none |

- Expense and income only: a transfer has no title and no items (server
  check `tx_detail_chk`, and the shared row schema). Picking Transfer in a
  form clears both.
- With items, `amount_minor` is exactly their total (`itemsMatchAmount` in
  the shared row schema): the forms fill Amount from the items, and it
  cannot be typed. Without items, the amount is typed as before.
  `cost_minor` stays separate and is never part of the items.
- Server checks `tx_title_chk` (1 to 100 characters) and `tx_items_chk` (a
  JSON list of 1 to 50 rows). The phone adds the two columns without a
  CHECK, as for `cost_minor` above. The shared row schema checks the rest
  on both sides (every save on the phone, every row the server accepts):
  the item names and amounts, the total, and the transfer rule. So the
  server refuses items that do not add up to the amount, and a title or
  items on a transfer.
- The items live on the transaction row itself, not in a table of their
  own, so they always sync together with its amount. In a sync clash the
  amount and the items are one group (`FIELD_GROUPS`, `03-sync.md`
  section 9): one device's items never end up with the other device's
  amount.
- Balances, totals, charts and limits still count `amount_minor` and
  `cost_minor` only; the items add nothing on top.
- `SCHEMA_VERSION` and `OLDEST_SAFE_SCHEMA_VERSION` are both 4 (section 8,
  rule 5).

---

## 5. Sync tables

### 5.1 Phone only

**`outbox`**: the queue of local changes not yet confirmed by the server.

```ts
export const outbox = sqliteTable('outbox', {
  seq: integer('seq').primaryKey({ autoIncrement: true }), // local order = order of the user's actions
  mutationId: text('mutation_id').notNull().unique(),      // UUID; the idempotency key
  entity: text('entity').notNull(),                        // 'transactions', 'loans', ...
  rowId: text('row_id').notNull(),
  op: text('op', { enum: ['create', 'update', 'delete'] }).notNull(),
  fields: text('fields', { mode: 'json' }).$type<string[]>().notNull(),   // fields this entry changes
  expect: text('expect', { mode: 'json' }).$type<Record<string, unknown> | null>(), // values before the edit
  sentBody: text('sent_body', { mode: 'json' }),           // frozen request item, set at first send
  attempts: integer('attempts').notNull().default(0),
  state: text('state', { enum: ['queued', 'deferred'] }).notNull().default('queued'),
  lastError: text('last_error'),
  createdAt: text('created_at').notNull(),
}, (t) => [index('outbox_row_idx').on(t.rowId)]);
```

**`sync_conflicts`**: changes the server did not accept, kept for the user to
decide. Never synced; a conflict belongs to the device that holds the edit.

```ts
export const syncConflicts = sqliteTable('sync_conflicts', {
  id: text('id').primaryKey(),
  entity: text('entity').notNull(),
  rowId: text('row_id').notNull(),
  reason: text('reason', {
    enum: ['edit_edit', 'edit_deleted', 'delete_edited', 'rejected'],
  }).notNull(),
  fields: text('fields', { mode: 'json' }).$type<string[]>().notNull(),
  mine: text('mine', { mode: 'json' }).notNull(),       // what this device tried to save
  theirs: text('theirs', { mode: 'json' }),             // server values when found (null if rejected)
  message: text('message'),                             // server's reason when rejected
  mutationIds: text('mutation_ids', { mode: 'json' }).$type<string[]>().notNull(),
  detectedAt: text('detected_at').notNull(),
  resolvedAt: text('resolved_at'),
  resolution: text('resolution', { enum: ['kept_mine', 'kept_theirs', 'discarded'] }),
}, (t) => [index('conflicts_row_idx').on(t.rowId)]);
```

**`sync_state`**: small key/value table.

```ts
export const syncState = sqliteTable('sync_state', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
});
```

| Key | Meaning |
|---|---|
| `device_id` | UUID made at first launch; identifies this install |
| `user_id` | the signed-in user this database belongs to |
| `dataset_id` | the server database this phone syncs with (section 5.2, `server_meta`) |
| `pull_cursor` | highest `server_seq` fully applied here; starts at `0` |
| `last_sync_ok_at` | device time of the last full sync, for "Synced 2 min ago" only |
| `server_clock_offset_ms` | server time minus phone time from the last response; for the wrong-clock warning only |

**`sync_status` on each row** is kept in step with the outbox and
conflicts, inside the same SQLite transaction that changes them:
`conflict` if the row has an open `sync_conflicts` entry, else `pending` if
it has any outbox entry, else `synced`.

**As built (stage 3, 2026-12-22)** in `apps/mobile/src/db/schema.ts`:
- The seven synced tables have exactly the wire fields plus `sync_status`
  and `synced_seq` (a test checks it), the CHECK rules on kinds, amounts and shapes (the whole shared contract is checked in code before every save)
  and no foreign keys. Money columns are SQLite integers read as numbers.
- `sync_conflicts` has one more column, `entries` (JSON): the outbox
  entries it took out (entity, row, op, fields, expect), so "Try again" can
  queue them again and "Discard" can undo them. A refused create keeps its
  children's entries in the same record.
- `sync_state` has one more key, `blocked` (`dataset_changed` or
  `resync_required`): sync waits for the user's choice.
- No SQL views on the phone: the screens compute balances with the
  shared functions in `packages/shared/src/ledger.ts` (the same numbers as
  the server views; the two-phone simulation compares them with the
  API's own totals).
- Migrations: `npm run db:generate -w apps/mobile` (drizzle-kit, no
  database opened) writes `drizzle/`; `scripts/bundle-migrations.mjs` turns
  it into `src/db/migrations.ts`, which Drizzle's expo-sqlite migrator runs
  at every start (works in Expo Go, no `.sql` imports).

### 5.2 Server only

```ts
export const userSyncCounters = pgTable('user_sync_counters', {
  userId: uuid('user_id').primaryKey().references(() => appUsers.id),
  lastSeq: bigint('last_seq', { mode: 'number' }).notNull().default(0),
});

export const devices = pgTable('devices', {
  id: uuid('id').primaryKey(),                       // made by the device
  userId: uuid('user_id').notNull().references(() => appUsers.id),
  platform: text('platform', { enum: ['android', 'ios', 'web'] }).notNull(),
  label: text('label'),
  createdAt: ts('created_at').notNull().defaultNow(),
  lastPushAt: ts('last_push_at'),
  lastPullAt: ts('last_pull_at'),
  lastPullCursor: bigint('last_pull_cursor', { mode: 'number' }),
}, (t) => [index('devices_user_idx').on(t.userId)]);

export const syncMutations = pgTable('sync_mutations', {   // the retry log
  userId: uuid('user_id').notNull(),
  mutationId: uuid('mutation_id').notNull(),
  deviceId: uuid('device_id').notNull(),
  entity: text('entity').notNull(),
  rowId: uuid('row_id').notNull(),
  outcome: text('outcome', { enum: ['applied', 'unchanged', 'conflict', 'rejected'] }).notNull(),
  resultSeq: bigint('result_seq', { mode: 'number' }),
  receivedAt: ts('received_at').notNull().defaultNow(),
}, (t) => [
  primaryKey({ columns: [t.userId, t.mutationId] }),
  index('sync_mutations_received_idx').on(t.receivedAt),
]);

export const serverMeta = pgTable('server_meta', {
  key: text('key').primaryKey(),      // 'dataset_id'
  value: text('value').notNull(),
});
```

| Table | Purpose |
|---|---|
| `user_sync_counters` | One row per user: the last `server_seq` handed out. Every write locks this row, which is what makes the cursor safe (`03-sync.md`, section 8). |
| `devices` | Which installs a user has; last push and pull, for "last seen" and for a future clean-up of old deleted rows. |
| `sync_mutations` | Every processed mutation ID and its outcome, written **in the same transaction** as the change itself. A retry of the same mutation gets the same answer without being applied twice. Rows older than 30 days are cleaned up; a later retry is still safe (`03-sync.md`, section 10). |
| `server_meta` | `dataset_id`: a random UUID created by the first migration. If the server database is reset or replaced (PGlite to Supabase), the ID changes and phones know they must start over (`03-sync.md`, section 13). |

**As built (stage 1, 2026-12-22)** in `apps/api/src/db/schema.ts`:
- Drizzle property names on the server are snake_case, the same as the
  column names and the wire names (`user_id`, not `userId`), so rows go to
  and from JSON without a mapping layer. The phone schema (stage 3) will do
  the same.
- `sync_mutations` has one more column, `detail jsonb`: the reason, fields,
  message and restored parents of the stored outcome, so a replay gives the
  same answer as the first time.
- The views carry `WITH (security_invoker = true)`, so row-level security
  still applies through them on Supabase.
- Migrations: `apps/api/drizzle/0000_init.sql` (generated) and
  `0001_sync_triggers_views.sql` (custom: trigger, views, row-level
  security, `dataset_id`).

### 5.3 The sequence trigger (custom migration, server)

Every insert or update of a synced row gets the next number from the user's
counter row. drizzle-kit does not generate triggers, so this goes into a
custom migration file (`drizzle-kit generate --custom`, to verify).

```sql
CREATE FUNCTION nami_stamp_row() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.user_id <> OLD.user_id THEN
    RAISE EXCEPTION 'user_id cannot change';
  END IF;

  -- Locks this user's counter row until the transaction ends.
  UPDATE user_sync_counters
     SET last_seq = last_seq + 1
   WHERE user_id = NEW.user_id
  RETURNING last_seq INTO NEW.server_seq;

  IF NEW.server_seq IS NULL THEN
    RAISE EXCEPTION 'no sync counter for user %', NEW.user_id;
  END IF;

  NEW.server_updated_at := now();
  RETURN NEW;
END $$;

CREATE TRIGGER wallets_stamp         BEFORE INSERT OR UPDATE ON wallets
  FOR EACH ROW EXECUTE FUNCTION nami_stamp_row();
CREATE TRIGGER categories_stamp      BEFORE INSERT OR UPDATE ON categories
  FOR EACH ROW EXECUTE FUNCTION nami_stamp_row();
CREATE TRIGGER transactions_stamp    BEFORE INSERT OR UPDATE ON transactions
  FOR EACH ROW EXECUTE FUNCTION nami_stamp_row();
CREATE TRIGGER stashes_stamp         BEFORE INSERT OR UPDATE ON stashes
  FOR EACH ROW EXECUTE FUNCTION nami_stamp_row();
CREATE TRIGGER stash_movements_stamp BEFORE INSERT OR UPDATE ON stash_movements
  FOR EACH ROW EXECUTE FUNCTION nami_stamp_row();
CREATE TRIGGER loans_stamp           BEFORE INSERT OR UPDATE ON loans
  FOR EACH ROW EXECUTE FUNCTION nami_stamp_row();
CREATE TRIGGER loan_entries_stamp    BEFORE INSERT OR UPDATE ON loan_entries
  FOR EACH ROW EXECUTE FUNCTION nami_stamp_row();

INSERT INTO server_meta (key, value)
VALUES ('dataset_id', gen_random_uuid()::text)
ON CONFLICT (key) DO NOTHING;
```

Why a trigger and not API code: **any** writer (the API, a fix-up script,
or later a Supabase client) gets a correct sequence number and takes the
same lock. Nothing can write a synced row around it.

The same custom migration also turns on row-level security for every table
(`ALTER TABLE ... ENABLE ROW LEVEL SECURITY;`, no policies). Tables added
later get it in their own custom migration (`auth_codes`: `0005_auth_codes_rls`),
and the API test `review-stage4.test.ts` fails if any table in `public` lacks it. The API
connects as the owner of the tables, which row-level security does not
restrict, so nothing changes on PGlite; on Supabase it closes the public
REST access to these tables (`04-local-and-deploy.md`, section 3).

---

## 6. Balances: always computed from entries

**Rule: no total is ever stored.** Wallet balances, stash amounts and loan
outstanding amounts are computed from the entry rows every time they are
shown.

**Why this is safe with two devices offline.** Say GCash starts at ₱1,000.
Offline, the phone records a ₱200 expense and the web records a ₱300 expense.

| Design | Phone writes | Web writes | After both sync |
|---|---|---|---|
| Stored total | balance = 800 | balance = 700 | whichever arrives last wins: **700 or 800, both wrong** |
| Computed from entries | entry −200 | entry −300 | both entries everywhere: 1,000 − 200 − 300 = **500 on every device** |

A sum gives the same answer in any order, so once every device has the same
entries, every device shows the same totals. There is nothing to overwrite.
At personal data volume (assumption A10) the sums are instant with the
indexes above. If it ever gets slow, a local cache table can be added that
the device rebuilds itself and never syncs.

### The formulas

| Figure | Formula (live rows only, `deleted_at IS NULL`) |
|---|---|
| Wallet balance | `opening_balance` + income − expense − transfers out + transfers in − principal lent from it + principal borrowed into it + collections into it (payments on lent loans) − repayments out of it (payments on borrowed loans) − the costs of its expenses, income and transfers out (stage 5; a transfer in brings the amount only) |
| Wallet stashed | allocations − withdrawals of stash movements in this wallet |
| Wallet available | balance − stashed |
| Stash saved | allocations − withdrawals (all wallets); progress = saved ÷ `target_minor` |
| Loan outstanding | `principal` + charges − payments − write-offs; settled when 0 or less |

### Views (same SQL on both sides; the server adds `::bigint` casts)

```sql
CREATE VIEW wallet_entries AS
  -- expense, income, and the "out" side of a transfer
  SELECT t.user_id, t.wallet_id,
         CASE t.kind WHEN 'income' THEN t.amount_minor ELSE -t.amount_minor END AS delta_minor,
         t.occurred_on, 'transaction' AS source, t.id AS source_id
    FROM transactions t WHERE t.deleted_at IS NULL
  UNION ALL
  -- the "in" side of a transfer
  SELECT t.user_id, t.to_wallet_id, t.amount_minor,
         t.occurred_on, 'transfer_in', t.id
    FROM transactions t WHERE t.kind = 'transfer' AND t.deleted_at IS NULL
  UNION ALL
  -- loan principal leaving (lent) or arriving (borrowed)
  SELECT l.user_id, l.wallet_id,
         CASE l.direction WHEN 'lent' THEN -l.principal_minor ELSE l.principal_minor END,
         l.started_on, 'loan', l.id
    FROM loans l WHERE l.wallet_id IS NOT NULL AND l.deleted_at IS NULL
  UNION ALL
  -- payments: collected into a wallet (lent) or paid out of one (borrowed)
  SELECT e.user_id, e.wallet_id,
         CASE l.direction WHEN 'lent' THEN e.amount_minor ELSE -e.amount_minor END,
         e.occurred_on, 'loan_entry', e.id
    FROM loan_entries e JOIN loans l ON l.id = e.loan_id
   WHERE e.kind = 'payment' AND e.wallet_id IS NOT NULL
     AND e.deleted_at IS NULL AND l.deleted_at IS NULL;

CREATE VIEW wallet_balances AS
  SELECT w.user_id, w.id AS wallet_id,
         w.opening_balance_minor + COALESCE(SUM(e.delta_minor), 0) AS balance_minor
    FROM wallets w LEFT JOIN wallet_entries e ON e.wallet_id = w.id
   WHERE w.deleted_at IS NULL
   GROUP BY w.user_id, w.id, w.opening_balance_minor;

CREATE VIEW stash_wallet_totals AS          -- sum by stash for "saved", by wallet for "stashed"
  SELECT m.user_id, m.stash_id, m.wallet_id,
         SUM(CASE m.kind WHEN 'allocate' THEN m.amount_minor ELSE -m.amount_minor END) AS saved_minor
    FROM stash_movements m JOIN stashes s ON s.id = m.stash_id
   WHERE m.deleted_at IS NULL AND s.deleted_at IS NULL
   GROUP BY m.user_id, m.stash_id, m.wallet_id;

CREATE VIEW loan_balances AS
  SELECT l.user_id, l.id AS loan_id,
         l.principal_minor
         + COALESCE(SUM(CASE e.kind WHEN 'charge' THEN e.amount_minor
                                    ELSE -e.amount_minor END), 0) AS outstanding_minor
    FROM loans l LEFT JOIN loan_entries e ON e.loan_id = l.id AND e.deleted_at IS NULL
   WHERE l.deleted_at IS NULL
   GROUP BY l.user_id, l.id, l.principal_minor;
```

The inner join to `loans` in the last part of `wallet_entries` also means a
payment whose loan has not arrived on the phone yet simply does not count
until it does; nothing breaks. The same formulas exist as pure functions in
`packages/shared/src/ledger.ts`, and a test checks that SQL and TypeScript
agree, in any order of entries.

### Warnings, not blocks

Checks that involve more than one row are **warnings**, never database
constraints and never sync rejections:
- a wallet balance or "available" below zero (except `credit` wallets),
- withdrawing more from a stash than it holds,
- a loan paid back more than it was owed ("overpaid by ₱X"),
- two entries with the same amount and day on the same loan from two
  devices ("possible duplicate").

Two devices offline can each pass such a check on their own and break it
together. The events already happened in real life, so refusing them at sync
time would only lose data. The app shows the warning and lets the user fix
it.

---

## 7. Indexes

| Where | Index | Used by |
|---|---|---|
| Server, every synced table | unique `(user_id, server_seq)` | **the pull** (`WHERE user_id = ? AND server_seq > ? ORDER BY server_seq`); also proves no two rows of a table share a number |
| Server, parent tables (`wallets`, `categories`, `stashes`, `loans`) | unique `(user_id, id)` | target of the composite foreign keys |
| Server `transactions` | `(user_id, occurred_on)`; `wallet_id`; `to_wallet_id`; `category_id` | web lists by date; balances; foreign keys |
| Server `stash_movements`, `loan_entries`, `loans` | `stash_id`, `wallet_id`, `loan_id` | totals; foreign keys |
| Server `sync_mutations` | primary key `(user_id, mutation_id)`; `received_at` | retry lookup; 30-day clean-up |
| Phone `transactions` | `(wallet_id, occurred_on)`; `to_wallet_id`; `occurred_on`; `category_id` | wallet history, daily list, balances, category reports |
| Phone `stash_movements`, `loan_entries`, `loans` | `stash_id`, `wallet_id`, `loan_id` | totals |
| Phone `outbox` | unique `mutation_id`; `row_id` | building a batch; "does this row have pending changes?" |
| Phone `sync_conflicts` | `row_id` | conflict badge per row |

The phone needs no index for the pull: it applies incoming rows by primary
key.

---

## 8. Migrations and schema changes

| Side | How |
|---|---|
| Phone | `drizzle-kit generate` in `apps/mobile` writes SQL files and a `migrations.js` into `apps/mobile/drizzle/`. The app bundles them and runs them at start (Drizzle's `useMigrations` for expo-sqlite). Views go in with the schema or in a custom migration. |
| Server | `drizzle-kit generate` in `apps/api` writes to `apps/api/drizzle/`. Triggers, views, row-level security and the `dataset_id` row go in custom migrations. `npm run db:migrate -w apps/api` applies them with Drizzle's migrator on whichever driver the env file names (PGlite now, PostgreSQL later). |

Rules for changing a synced table later (old app versions keep working):
1. Only add. New columns are nullable or have a default.
2. Never rename or reuse a synced column in place: add the new one, copy,
   drop the old one in a later release.
3. Bump `SCHEMA_VERSION` in `packages/shared`. Every push and pull sends it;
   the server answers `upgrade_required` to apps older than the minimum it
   still supports (`03-sync.md`, section 13).
4. Clients ignore fields they do not know (zod `strip`), so a new server
   column never breaks an old app.
5. Unless ignoring it would show wrong numbers. Stage 5's
   `transactions.cost_minor` changes balances, so an app that drops it
   would show wrong balances without any sign. For such a change the floor
   `OLDEST_SAFE_SCHEMA_VERSION` goes up with `SCHEMA_VERSION` (both 3 since
   stage 5), and older apps get `upgrade_required` ("update the app").
   (Since 2026-12-28 both are 4, for `transactions.title` and `items`: an
   app that drops them would, on its next edit of the amount, leave an
   amount that no longer matches the items. Section 4.10.)
