# Nami: sync flow and conflict rules

How changes made on the phone (offline) reach the server, how changes from
the web or another phone come back, and what happens when two devices change
the same record. Table and column names are the ones in `02-schema.md`.

---

## 1. The picture

```
 Phone (offline-first)                               Server
 ┌──────────────────────────────┐                  ┌───────────────────────────────┐
 │ screens                      │                  │ API (Hono, Node)              │
 │   │ save                     │ POST /sync/push  │   checks every change,        │
 │   ▼                          │ ───────────────▶ │   applies in one transaction  │
 │ SQLite: row + outbox entry   │                  │   ▼                           │
 │   ▲                          │ GET /sync/pull   │ PostgreSQL (PGlite now)       │
 │   │ apply                    │ ◀─────────────── │   rows numbered by server_seq │
 └──────────────────────────────┘                  └───────────────────────────────┘
                                                        ▲
                  Web app (online only) ────────────────┘
                  writes: the same POST /sync/push; reads: list and balance endpoints
```

Words used below:

| Word | Meaning |
|---|---|
| **mutation** | One change to one row, sent to the server: `create`, `update` or `delete`, with its own `mutation_id` (UUID). |
| **outbox** | The phone's queue of mutations the server has not confirmed yet. |
| **expect** | The values the device last saw for the fields it is changing (update), or for all money/meaning fields (delete). The server applies the change only if those values are still there. |
| **`server_seq`** | A number the server gives every write, counting up per user. Never from a phone clock. |
| **cursor** | The highest `server_seq` the phone has fully applied. The next pull asks for "everything after this". |
| **M / D fields** | Money-or-meaning fields (conflict-checked) and display-only fields (later change wins). Listed per table in `02-schema.md` and in section 9. |

---

## 2. What starts a sync

| When | What runs |
|---|---|
| App start (after the database opens) | full sync |
| App comes back to the foreground | full sync |
| Connection comes back (NetInfo event) | full sync |
| A local save | full sync, 3 seconds after the last save (so a burst of edits goes in one batch) |
| Pull-to-refresh, "Sync now" button | full sync, ignoring any back-off wait |
| Every 60 seconds while the app is open | full sync (cheap when nothing changed) |
| Background task (Android decides, roughly every 15 minutes at best) | full sync, best effort |
| The user resolves a conflict | full sync |

A **full sync** is: push until nothing sendable is left, then pull until the
server says there is no more. Only one sync runs at a time; a request that
comes in while one is running makes it run once more at the end.

```ts
async function runSync() {
  if (running) { again = true; return; }
  running = true;
  try {
    do {
      again = false;
      while (await pushOneBatch()) {}   // false when nothing sendable is left
      while (await pullOnePage()) {}    // false when has_more is false
    } while (again);
    resetBackoff();
  } catch (err) {
    scheduleRetry(err);                 // section 13
  } finally {
    running = false;
  }
}
```

NetInfo saying "offline" skips the attempt, but "online" is never trusted
blindly: a failed request is the real signal.

---

## 3. Saving on the phone (writing the outbox)

Screens never write tables directly. Every save goes through `src/repo/`,
which does all of this **in one SQLite transaction** (so a crash can never
leave a row without its outbox entry, or the reverse):

1. Check the row with the shared zod contract. Compute warnings (overdrawn
   wallet, overpaid loan); warnings never block the save.
2. Write the row with `updated_at` = now (phone clock, display only) and
   `sync_status = 'pending'`.
3. Record the change in the outbox:

| Action | Outbox entry |
|---|---|
| **Create** | New entry: `op = create`, `fields` = all fields, `expect = null`. |
| **Update** | Work out which fields really changed (nothing changed = nothing queued). If the row's newest entry is an unsent `create`: nothing to add (the create sends the whole row as it is at send time). If it is an unsent `update`: merge into it: add the new fields; keep the `expect` values already there; add the old values of newly changed fields to `expect`. Otherwise add a new entry: `op = update`, `fields` = changed fields, `expect` = their values before this edit. Since 2026-12-28 the rest of a changed field's group goes along in `fields` and `expect`, as the row was before this edit (a transaction's amount and items, section 9). |
| **Delete** | If the row's only entry is an unsent `create`: remove the entry **and** the row; nothing ever left the phone. Otherwise add a new entry: `op = delete`, `fields = ['deleted_at']`, `expect` = the row's current values of every M field, with `deleted_at: null`. Any earlier entries of the row are sent and confirmed first (section 4, one per row), so by the time the delete is checked the server should hold exactly those values. Set the row's `deleted_at`. |
| **Restore** (undo a delete) | If the delete entry has not been sent yet: remove it and clear `deleted_at`. Otherwise: an ordinary update of `deleted_at` back to null, with `expect {deleted_at: <the delete time>}`. |

4. Set the row's `sync_status` (`pending`, or `conflict` if it has an open
   conflict).
5. Commit, then ask for a sync (debounced).

**The freeze rule.** Once an entry has been sent (`attempts` is 1 or more),
its body is stored in `sent_body` and **never changes again**. New edits to
the same row go into a new entry. Reason: if the first send reached the
server but the answer was lost, the retry must be exactly the same change.
If the entry had been edited in between, the server would answer "already
done" (it knows that `mutation_id`) and the newer edit would be silently
lost.

---

## 4. Push, step by step (phone side)

1. Take the sync lock (section 2).
2. **Build a batch:** walk the outbox in `seq` order and take the oldest
   entry of each row, **at most one entry per row**, up to 100 entries.
   Skip entries already deferred during this run. (Why one per row: the
   second edit's `expect` includes the first edit's values, so it must wait
   until the first one is confirmed.) Since 2026-12-28 a batch also stops
   at about 512 KB of JSON (`PUSH_BYTE_BUDGET` in `src/sync/push.ts`, half
   the server's 1 MiB request limit); the first entry always goes. A
   transaction with 50 long item names can weigh up to about 80 KB at worst
   (escaped characters weigh more, and an update carries the items twice, in
   `set` and in `expect`), so 100 such changes would not fit in one request.
3. **Freeze before sending:** for each entry sent for the first time, build
   its body (`set` = the current values of its `fields`; for a create, the
   whole row) and store it in `sent_body`. Add 1 to `attempts` for every
   entry. Commit this **before** the network call, so a crash during the
   call just leads to a retry of the same body.
4. `POST /sync/push` with the token, 20-second timeout.
5. No answer, a timeout or a 5xx: change nothing, stop this run, retry later
   with back-off (section 13).
6. An answer: apply all results in **one SQLite transaction**:

| Result | What the phone does |
|---|---|
| `applied` or `unchanged` | Remove the entry. Copy the server's row into the local row for every field that is **not** pending in another outbox entry of that row. Set `synced_seq` to the row's `server_seq`. Update `sync_status`. |
| `conflict` | Remove this entry **and any later entries of the same row**. Add one `sync_conflicts` record: `mine` = the values those entries tried to save, `theirs` = the server row, `fields` = the conflicting fields. Copy the whole server row into the local row and its `server_seq` into `synced_seq`. `sync_status = 'conflict'`. |
| `deferred` | Keep the entry; `state = 'deferred'`, `last_error` = the reason. It goes again in a later batch, after its parent. |
| `rejected` | Remove this entry and any later entries of the row; add a `sync_conflicts` record with `reason = 'rejected'` and the server's message. If the server has the row, copy it in; if not (a rejected create), keep the local row so the user can fix it. Rows whose outbox entries point at a rejected create (its children) join the same conflict record. `sync_status = 'conflict'`. |

A result marked `"replayed": true` (the server had seen that `mutation_id`
before) is handled exactly the same way.

7. More sendable entries left: back to step 2. Otherwise: pull.

---

## 5. Push: request and response

```http
POST /sync/push
Authorization: Bearer <token>
Content-Type: application/json
```

```json
{
  "device_id": "0193f0a2-7c1e-7b55-9a0e-5d1f3c2b9a10",
  "dataset_id": "6f1c2d3e-4b5a-4c6d-8e7f-0a1b2c3d4e5f",
  "schema_version": 1,
  "mutations": [
    {
      "mutation_id": "0193f0b1-0001-7aaa-8bbb-000000000001",
      "entity": "loans",
      "op": "create",
      "id": "0193f0b1-0002-7aaa-8bbb-000000000002",
      "set": {
        "user_id": "0193e000-0000-7000-8000-00000000000a",
        "direction": "lent",
        "counterparty_name": "Neighbor",
        "principal_minor": 500000,
        "currency_code": "PHP",
        "wallet_id": "0193e000-0000-7000-8000-0000000000c1",
        "started_on": "2026-12-20",
        "due_on": null,
        "terms_note": null,
        "archived_at": null,
        "created_at": "2026-12-20T02:15:00.000Z",
        "updated_at": "2026-12-20T02:15:00.000Z",
        "deleted_at": null
      },
      "expect": null
    },
    {
      "mutation_id": "0193f0b1-0003-7aaa-8bbb-000000000003",
      "entity": "transactions",
      "op": "update",
      "id": "0193e111-0000-7000-8000-0000000000e1",
      "set": { "amount_minor": 12000, "note": "lunch + coffee",
               "updated_at": "2026-12-22T05:11:00.123Z" },
      "expect": { "amount_minor": 10000, "note": "lunch" }
    },
    {
      "mutation_id": "0193f0b1-0004-7aaa-8bbb-000000000004",
      "entity": "transactions",
      "op": "delete",
      "id": "0193e111-0000-7000-8000-0000000000e2",
      "set": { "deleted_at": "2026-12-22T05:12:00.000Z",
               "updated_at": "2026-12-22T05:12:00.000Z" },
      "expect": { "kind": "expense", "wallet_id": "0193e000-0000-7000-8000-0000000000c1",
                  "to_wallet_id": null, "category_id": "0193e000-0000-5000-8000-0000000000f0",
                  "amount_minor": 5000, "occurred_on": "2026-12-21", "note": null,
                  "deleted_at": null }
    }
  ]
}
```

(IDs are shortened examples. `created_at` and `updated_at` travel with the
change but are never compared.)

(Since 2026-12-28 the request says `"schema_version": 4`; an update that
changes `amount_minor` also sends `items` in `set` and `expect` (here
`null`), as one group (section 9); and a delete's `expect` holds every
transaction field, `cost_minor`, `title` and `items` too. The example above
is kept as first written.)

```json
{
  "server_time": "2026-12-22T05:12:03.456Z",
  "results": [
    { "mutation_id": "0193f0b1-0001-7aaa-8bbb-000000000001",
      "status": "applied",
      "row": { "id": "0193f0b1-0002-7aaa-8bbb-000000000002", "...": "full row",
               "server_seq": 1041 } },
    { "mutation_id": "0193f0b1-0003-7aaa-8bbb-000000000003",
      "status": "conflict", "reason": "edit_edit", "fields": ["amount_minor"],
      "row": { "id": "0193e111-0000-7000-8000-0000000000e1", "amount_minor": 13000,
               "note": "lunch", "...": "full row", "server_seq": 1037 } },
    { "mutation_id": "0193f0b1-0004-7aaa-8bbb-000000000004",
      "status": "unchanged",
      "row": { "id": "0193e111-0000-7000-8000-0000000000e2",
               "deleted_at": "2026-12-22T04:00:00.000Z", "...": "full row",
               "server_seq": 1020 } }
  ]
}
```

Other result shapes:

```json
{ "mutation_id": "…", "status": "deferred", "reason": "parent_missing",
  "parent": { "entity": "loans", "id": "…" } }

{ "mutation_id": "…", "status": "rejected", "reason": "validation",
  "message": "amount_minor must be 1 or more" }

{ "mutation_id": "…", "status": "applied", "replayed": true, "row": { "…": "…" } }

{ "mutation_id": "…", "status": "applied", "row": { "…": "…" },
  "restored": [ { "entity": "loans", "id": "…" } ] }
```

Whole-request errors: `401` (sign in again), `403` (device belongs to
another user; `403 forbidden_origin` only for web pages of sites not in
`CORS_ORIGINS`, which the apps never get), `409 dataset_changed`, `409 resync_required`,
`426 upgrade_required`, `400` / `413` (bad or too large request). Section 13
says what the phone does with each.

---

## 6. Push, step by step (server side)

1. Check the token: it gives `user_id`. Check the request shape (zod), at
   most 100 mutations. A request body over 1 MiB gets `413 too_large`
   (since 2026-12-28 the phone keeps each push under about 512 KB,
   section 4).
2. `schema_version` below the supported minimum: `426`. `dataset_id` not
   this server's: `409 dataset_changed`.
3. Register the device (`devices` row for this user). If that device ID
   belongs to another user: `403`.
4. `BEGIN`. **Lock the user:**
   `SELECT last_seq FROM user_sync_counters WHERE user_id = $1 FOR UPDATE`.
   From here until `COMMIT`, no other write for this user can run (section 8).
5. For each mutation, **in the order sent**:
   1. **Seen before?** Look up `(user_id, mutation_id)` in `sync_mutations`.
      If found: return its stored outcome with the current row and
      `"replayed": true`. Nothing is applied again. Next mutation.
   2. **Validate:** known table; only contract fields in `set` and `expect`
      (server-owned columns like `server_seq` are refused); types and rules
      from the shared zod contract; for a create, `set.user_id` equals the
      token's user; an update never changes `user_id` (checked here, so the
      trigger's own guard never has to abort the batch). Failure: `rejected`.
   3. **Load the current row** (`SELECT ... WHERE id = $id FOR UPDATE`). If it
      exists but belongs to another user: `rejected` (`forbidden`). It is
      never overwritten and never shown.
   4. **Decide** with the shared `decide()` function (section 9): `apply`,
      `unchanged`, `conflict`, or `deferred` (`row_missing`: an update for a
      row the server does not have yet).
   5. **Parents** (for `apply` of a create, of an update that sets a
      reference, or of a restore):
      look up each parent with the same `user_id`.
      Missing: `deferred` (`parent_missing`), nothing written.
      Soft-deleted: **restore it** (set its `deleted_at` back to null, which
      gives it a new `server_seq`, and walk up to its own parents the same
      way); list it under `restored`.
   6. **Rules across rows:** same currency (transfer wallets; stash and
      wallet; loan and wallet; loan payment wallet and loan); category kind
      matches the transaction kind. Failure: `rejected` (`rule`).
   7. **Write:** `INSERT`, or `UPDATE` of just the fields that differ, plus
      `updated_at` and `last_device_id`. The trigger sets `server_seq` and
      `server_updated_at`.
   8. **Log:** insert `(user_id, mutation_id, outcome, result_seq)` into
      `sync_mutations`, **in this same transaction**, for `applied`,
      `unchanged`, `conflict` and `rejected`. (`deferred` is not logged,
      so it is decided again next time.)
6. Update `devices.last_push_at`. `COMMIT`.
7. Answer with one result per mutation, each with the current server row
   when there is one.

If anything unexpected fails, the whole transaction rolls back and the API
answers `500`. The phone retries the whole batch later; that is safe
because nothing from it was applied.

Conflicts and rejections are decided **before** writing, so they never
abort the transaction: one bad mutation does not hold back the rest of the
batch.

**As built (stage 1, 2026-12-22).** `apps/api/src/sync/push.ts` follows the
steps above, with these details:
- The request also carries `platform` (`android`, `ios`, `web`), needed to
  register a new device. `dataset_id` may be `null` or left out by a device
  that has never synced; the response carries the server's `dataset_id`.
- Step 3 runs inside the transaction, so a `403` leaves nothing behind.
- The owner check (`forbidden`) comes before a validation rejection. An
  update or delete is also checked as a whole row after merging (for
  example, an expense cannot become a transfer without `to_wallet_id`).
- Step 5.6 runs before any restore from step 5.5 is written, so a rejected
  mutation writes nothing at all.
- A create of a row that is already deleted (for example "upload this
  phone's data") does not bring its deleted parents back.
- Step 5.6 checks a create in full, but an update or restore only when it
  changes the linked fields, so an old row whose category later changed kind
  can still be edited or restored.
- `sync_mutations.detail` keeps the reason, fields, message and restored
  parents, so a replay gives the same answer. `deferred` results carry the
  current row when there is one.

**As built (fix round, 2026-12-22, Garp's review M1 and S1).**
- The shared contract refuses what PostgreSQL would refuse: timestamps that
  JavaScript rolls over (2026-02-30, hour 24, year 0000) and text with a NUL
  character or a lone surrogate.
- Each mutation runs in its own savepoint. If the database still refuses
  its values (SQLSTATE class 22, 23502 not null or 23514 CHECK, for example
  a future CHECK), only that mutation is rolled back. It is answered and logged as `rejected`
  (`validation`, "The database refused this change: ..."), so a retry gets
  the same answer, and the rest of the batch is applied. Any other database
  error (lost connection, `40001`, `40P01`, and also `23505` unique or
  `23503` foreign key, which here come from the database state, not the
  values; garp-recheck R1) still fails the whole request, so the device
  keeps the change and the retry stays safe.
- A `mutation_id` that was already used for another row is answered
  `rejected` ("already used for another change"), not logged, instead of
  replaying the other row's answer (stage 1 N2, fixed before the phone).
- The current row and parents are locked only when they belong to this user
  (Garp's N3); another user's row is read without a lock and answered
  `forbidden`.

---

## 7. Pull, step by step

**Phone:**
1. Read `pull_cursor` from `sync_state` (`0` on a new device).
2. `GET /sync/pull?cursor=1036&limit=500` with the token, `device_id`,
   `dataset_id` and `schema_version`.
3. Apply the page **in one SQLite transaction**. For each change, in order:
   - The local row has `synced_seq` greater than or equal to the incoming
     `server_seq`: skip (already have it; this is how the phone's own pushes
     come back without effect).
   - No local row: insert it, `sync_status = 'synced'`,
     `synced_seq = server_seq`.
   - Otherwise: work out the row's **pending fields** (all `fields` of its
     outbox entries). Write the incoming value of **every other field**; keep
     the pending ones as they are (the push will settle them). Set
     `synced_seq`, update `sync_status`.
   - Then store the response's `cursor` as the new `pull_cursor`, in the
     same transaction.
4. `has_more` is true: next page. Otherwise note `last_sync_ok_at` and
   `server_clock_offset_ms`.

A crash in the middle loses nothing: either the page and its cursor were
saved together, or neither was, and the same page comes again.

**Server:** one SQL statement reads all seven tables, so all of them come
from **the same snapshot** (section 8 explains why that matters):

```sql
SELECT entity, server_seq, row_data FROM (
  (SELECT 'wallets' AS entity, w.server_seq, to_jsonb(w) AS row_data
     FROM wallets w
    WHERE w.user_id = $1 AND w.server_seq > $2
    ORDER BY w.server_seq LIMIT $3)
  UNION ALL
  (SELECT 'categories', c.server_seq, to_jsonb(c)
     FROM categories c
    WHERE c.user_id = $1 AND c.server_seq > $2
    ORDER BY c.server_seq LIMIT $3)
  UNION ALL
  -- transactions, stashes, stash_movements, loans, loan_entries: same pattern
  ...
) AS changes
ORDER BY server_seq
LIMIT $3;
```

- Each part uses the `(user_id, server_seq)` index and reads at most
  `limit` rows.
- The new cursor is the `server_seq` of the last row returned (or the old
  cursor if nothing came back). `has_more` = the page is full.
- No row can be skipped by paging: every row of any table with a number up
  to the new cursor was among that table's lowest `limit` rows, so it was
  either returned or is still ahead of the cursor.
- The API removes server-only columns except `server_seq`, writes timestamps
  in ISO form, and records `devices.last_pull_at` and `last_pull_cursor`.
- A pull returns the **current** state of each changed row, not its
  history: a row edited five times since the cursor comes once.

```json
{
  "changes": [
    { "entity": "wallets",
      "row": { "id": "0193e000-0000-7000-8000-0000000000c1", "name": "GCash",
               "...": "full row", "server_seq": 1037 } },
    { "entity": "transactions",
      "row": { "id": "0193e111-0000-7000-8000-0000000000e9", "amount_minor": 25000,
               "...": "full row", "server_seq": 1038 } }
  ],
  "cursor": 1038,
  "has_more": false,
  "server_time": "2026-12-22T05:12:04.001Z"
}
```

**As built (stage 1, 2026-12-22).** `apps/api/src/sync/pull.ts`: the query
also carries `platform` (to register a new device); the response also
carries `dataset_id`; a cursor higher than the user's counter answers
`409 resync_required`.

---

## 8. The cursor: why no row is ever missed

**What it is.** `server_seq` is handed out by the server's trigger from the
user's own counter row (`user_sync_counters`). The phone clock is never
involved, so a wrong or changed phone clock cannot move the cursor.

**The trap it avoids.** With a plain global sequence (or a timestamp),
numbers are handed out when a write *starts*, but become visible when it
*commits*:

| Time | Transaction A | Transaction B | A phone pulls |
|---|---|---|---|
| 1 | takes number 101 | | |
| 2 | | takes number 102 | |
| 3 | | commits | |
| 4 | | | sees 102 (101 is not committed yet), sets cursor = 102 |
| 5 | commits | | |
| 6 | | | asks for "after 102": **row 101 is never sent** |

**Why Nami's cursor cannot do that.** Every write takes a lock on the
user's counter row (the trigger's `UPDATE`, or the push handler's
`SELECT ... FOR UPDATE` that comes first) and keeps it until it commits. A
second write for the same user waits for the first to commit, then gets a
higher number. So, **for one user, number order is commit order**. Any
snapshot sees the user's writes as a complete run 1 to N; nothing with a
lower number can become visible later. Step 4 above can no longer happen:
B would have waited for A.

More details:
- **No gaps from rollbacks.** The counter is an ordinary row, so a
  rolled-back write also rolls back its number. (The design does not rely
  on that; gaps would be harmless.)
- **Users don't block each other.** Each user has their own counter row.
  Writes of one person's devices are serialized, which costs nothing at this
  scale.
- **One snapshot per pull page.** The pull reads the seven tables in one
  statement. Reading them in separate statements could see a newer write
  in one table but miss an older one in a table read earlier, and the
  cursor would jump past it.
- **Works with Supabase's connection pooler.** It uses an ordinary row lock
  inside a transaction. A session-level advisory lock would not survive the
  pooler's transaction mode; that is why the design uses a counter row.
- **PGlite** has a single connection, so writes are serialized there
  anyway. The design matters once the API runs against hosted PostgreSQL,
  and it is the same code.
- **Alternative considered:** transaction-ID snapshots
  (`pg_current_xact_id()` with `pg_snapshot_xmin()`). They avoid serializing
  writers, but are harder to reason about and test. Not needed for a
  personal app.

---

## 9. Conflict rules

### The rules

1. **Creates never conflict.** Every row has its own UUID. Two devices adding
   records means both records are kept.
2. **Field by field.** A change carries `expect` (what the device last saw).
   If nobody else changed those fields, it applies, even when other fields of
   the same record were changed elsewhere. The two changes merge.
3. **First to reach the server wins** when two devices change the same money
   or meaning (M) field to different values. The later change is **not
   applied**; it is parked as a conflict on the device that sent it, and
   the user decides there. Nothing is lost.
4. **Display-only (D) fields never conflict.** The later change to reach the
   server wins. "Later" means arrival order at the server, never a device
   clock.
5. **No difference, no conflict.** If the server already has the values a
   change wants (both devices made the same edit, or both deleted the row),
   the answer is `unchanged`.
6. **One save is one unit.** If any field of a mutation conflicts, none of
   that mutation is applied. No half-edits.
7. **Delete against edit** is a conflict for whichever arrives second,
   unless the edit only touched D fields.
8. **New entry under a deleted parent:** the entry is kept and the parent is
   restored (section 6, step 5.5), so money never disappears because of a
   race. The device that deleted the parent sees it come back on its next
   pull, with a note "restored: another device added an entry".
9. **Delete of a parent that still has live children** (the mirror of rule
   8; added 2026-12-22 after Garp's review, S2). A delete of a wallet,
   category, stash or loan is **not applied** while any live (not deleted)
   row of the same user still points at it: a transaction, stash movement,
   loan or loan entry. The deleting device gets a conflict with reason
   `has_children` and a message such as "Not deleted: it still has 1 loan
   entry. Delete or move them first, or archive it.", and nothing is written. A device that
   knows the children deletes them first, earlier in the same push (section
   12), so its own deletes are never caught by this rule. Choices:
   **Archive it instead** (a normal update setting `archived_at`; the
   children keep counting) or **Keep it**. So money never disappears because
   of a race in either order.

### M and D fields

| Table | D fields (later wins) | M fields (conflict-checked) |
|---|---|---|
| `wallets` | `icon`, `color`, `sort_order`, `archived_at` | `name`, `kind`, `currency_code`, `opening_balance_minor`, `deleted_at` |
| `categories` | `icon`, `color`, `sort_order`, `archived_at` | `name`, `kind`, `deleted_at` |
| `stashes` | `icon`, `color`, `sort_order`, `archived_at` | `name`, `currency_code`, `target_minor`, `target_on`, `note`, `deleted_at` |
| `loans` | `archived_at` | all other fields |
| `transactions`, `stash_movements`, `loan_entries` | none | all fields |

`created_at` and `updated_at` are never compared. `deleted_at` and
`archived_at` compare as "set or not set", whatever the timestamp.

**Field groups (since 2026-12-28).** A transaction's `title` and `items`
are M fields like the rest of its fields. The amount and the items are only
right together (with items, the amount is their total), so they form one
group (`FIELD_GROUPS` in `packages/shared/src/sync/fields.ts`), an
exception to rule 2's field-by-field merge. An update that changes either
one sends both, and expects both as the device saw them. If another device
changed either one in the meantime, the update is the usual `edit_edit`
conflict, so one device's items never end up with the other device's
amount. The conflict's "mine" holds the whole pair, so "Keep this phone's"
sends it again as one change. For an update an older app queued (without
`items` in its `expect`), the server reads the missing value as null, the
only value that app ever saw (`withAddedFieldDefaults` in
`apps/api/src/sync/push.ts`).

### The decision (server, shared code)

```ts
// packages/shared/src/sync/merge.ts (pure function, sketch)
function decide(op, cur, set, expect, cls): Decision {
  if (op === 'create') return cur ? UNCHANGED : APPLY;     // earlier attempt already landed
  if (!cur) return deferred('row_missing');

  const isDeleted = cur.deleted_at !== null;

  if (op === 'delete') {
    if (isDeleted) return UNCHANGED;                        // both deleted
    const edited = mFields(cls).filter(f => f !== 'deleted_at' && !same(cur[f], expect[f]));
    return edited.length ? conflict('delete_edited', edited) : APPLY;
  }

  // update (a restore is an update with deleted_at: null)
  const differing = fieldsOf(set).filter(f => !same(cur[f], set[f]));
  if (differing.length === 0) return UNCHANGED;

  if (isDeleted && !('deleted_at' in set)) {
    const m = differing.filter(f => cls[f] === 'M');
    return m.length ? conflict('edit_deleted', m) : UNCHANGED;
  }

  const clashing = differing.filter(f => cls[f] === 'M' && !same(cur[f], expect?.[f]));
  return clashing.length ? conflict('edit_edit', clashing) : apply(differing);
}
```

| Situation | Result |
|---|---|
| create, no row on the server | `applied` (insert) |
| create, row already there (same user) | `unchanged` |
| update, every field already has the wanted value | `unchanged` |
| update, an M field was changed by someone else to another value | `conflict` `edit_edit` |
| update, row deleted on the server, the update does not restore it | `conflict` `edit_deleted` (or `unchanged` if only D fields) |
| update, otherwise | `applied` |
| delete, already deleted | `unchanged` |
| delete, an M field changed since the device last saw it | `conflict` `delete_edited` |
| delete, otherwise | `applied` |

### What the user sees

On the phone:
- The record shows the version that won (the server's), so **totals are the
  same on every device** even while a conflict is open.
- An orange "Needs review" badge on the record, and a banner on the home
  screen: "1 change needs your review". A "Sync issues" list collects them.
- The review screen, per conflict:

| Reason | What is shown | Choices |
|---|---|---|
| `edit_edit` | Field by field: "This phone: ₱120.00" next to "Saved from another device: ₱130.00" | **Keep this phone's** / **Keep the other** |
| `edit_deleted` | "Deleted on another device after you edited it", with your changes | **Restore with my changes** / **Leave it deleted** |
| `delete_edited` | "Changed on another device after you deleted it", with the current values | **Delete anyway** / **Keep it** |
| `has_children` | "Not deleted: it still has entries", with the server's message (rule 9) | **Archive it instead** / **Keep it** |
| `rejected` | The server's reason in plain words | **Edit and try again** / **Discard** |

- "Keep this phone's", "Restore" and "Delete anyway" queue a normal new
  mutation whose `expect` is the server's **current** values, so it applies
  (unless the record changed yet again, which shows a fresh conflict).
  "Keep the other", "Leave it deleted" and "Keep it" just close the
  conflict. Nothing about conflicts is stored on the server.

On the web: nothing is queued. If a save comes back as a conflict, the form
shows "This was changed on another device since you opened it", reloads the
current values, and the user can apply their change again.

**As built (stage 2, 2026-12-22).** The web keeps a small **Sync issues**
list instead of only reloading the form (the stage 2 brief asked for a
conflict list and resolve view):
- Still nothing is queued: a conflicting save writes nothing, the form
  closes with a short note, and the lists reload with the server's values.
- The conflict (what this browser wanted, the server's row, the reason) is
  kept in the browser's local storage, per user, until the user picks a
  side. It never goes to the server. A newer conflict on the same record
  replaces the older one.
- The screen shows both versions field by field ("This browser" and "Saved
  from another device") and the same two choices per reason as the phone,
  with "this browser's" in place of "this phone's". "Keep this browser's",
  "Restore with my changes" and "Delete anyway" send a new mutation whose
  `expect` is the stored server row (`apps/web/src/lib/conflicts.ts`); if
  the record changed yet again, the fresh conflict takes its place.
- `rejected` and `deferred` answers are not kept: the form stays open
  with the reason, which covers "Edit and try again" / "Discard".
- When the user signs in to a server database with a new `dataset_id`
  (reset or replaced), the open sync issues of that user are dropped.
- A save sends at most 100 changes per push (`MAX_BATCH`); a longer save
  goes in parts, and a later part is sent only when every change before it
  went through. Deleting a loan sends its entry deletes first and the loan
  delete only after all of them went through, so no entry is ever left
  under a deleted loan (the phone does both in one SQLite transaction,
  section 12). (Since 2026-12-28 the phone's batches also have a byte
  budget, section 4. The web needs none: it saves one row at a time, and
  its bulk deletes, moves and restores carry no items, so each part stays
  far below the server's 1 MiB limit.)

---

## 10. Retries and idempotency

Three layers make a retried push harmless:

| Layer | What it protects |
|---|---|
| **Row UUID** | A create can only ever make one row. The second attempt finds the row and answers `unchanged`. |
| **Mutation log** (`sync_mutations`) | The same `mutation_id` gets the stored answer back (`replayed`); nothing is applied twice. The log line is written in the same transaction as the change, so "applied" and "logged" always go together. |
| **Value comparison** | After the 30-day log clean-up, an old retry is checked against the values: if the server already has them, `unchanged`; if someone changed them since, `conflict`. Never a silent overwrite. |

On the phone: the freeze rule (section 3) and "store `sent_body` before
sending" (section 4, step 3) mean a retry is always the exact same change.
Applying a pull page twice gives the same result, because rows and cursor
are saved together.

---

## 11. Ordering and foreign keys

**Push (phone to server):**
- The outbox `seq` follows the order of the user's actions, so a parent's
  create always comes before its children's creates. Batches keep that
  order.
- The server handles a batch in order inside one transaction, so a loan
  created earlier in the batch is there for the payment that follows.
- If a parent is not on the server, the child gets `deferred`; nothing is
  written and it goes again after the parent.
- If a parent's create is **rejected**, its children can never land. The
  phone moves their entries into the parent's conflict record, so the user
  fixes the parent once and everything goes again.
- If the parent was deleted on the server meanwhile, it is restored
  (rule 8).

**Pull (server to phone):**
- Rows arrive in `server_seq` order, which is **not** parent first. Example:
  a loan is created (seq 5), a payment is added (seq 6), then the loan is
  renamed (seq 7). A new phone pulling from 0 gets the payment (6) before
  the loan's current version (7), and paging can even put them on
  different pages.
- That is why the phone has **no foreign key constraints**. The payment row
  simply waits; the balance views join to the loan, so it does not count
  until the loan arrives (usually the next page, a moment later). Screens
  show a missing parent as "syncing".
- When the pull finishes (`has_more` false), everything is consistent again.

---

## 12. Soft deletes

- Delete = set `deleted_at`: one field change with `expect`, synced like any
  other change. Every other device hides the row after its next pull.
- Every list and every balance view filters `deleted_at IS NULL`.
- Undo = set `deleted_at` back to null (a normal update).
- The server never removes a synced row: the deleted row is how other
  devices find out about the delete.
- Wallets, categories, stashes and loans that have entries are archived, not
  deleted. The web can also delete a category that has transactions (the
  user's request, 2026-12-22): it first moves them, with normal updates, to a
  category of the same kind the user picks or to no category, then deletes
  the category. If another device adds a transaction meanwhile, rule 9
  (section 9) refuses the delete. Deleting a loan in the app also deletes its entries (one mutation
  each, saved in the same SQLite transaction), so its totals disappear
  together. The entry deletes are queued **before** the loan's delete, so
  the server never sees the loan deleted while it still has live entries
  (section 9, rule 9).
- Shortcut: a row created and deleted before it ever left the phone is just
  removed locally.
- Later (not in v1): remove deleted rows older than a year once every
  device's `last_pull_cursor` is past them. A device that comes back with an
  older cursor gets `409 resync_required` and downloads everything again.

---

## 13. Errors, resets and upgrades

| Server answer | What the phone does |
|---|---|
| No answer, timeout, `5xx` | Keep everything. Retry after 5 s, 15 s, 1 min, 5 min, then every 15 min, with a little random spread. Reset after a success. "Sync now" skips the wait. (Waits are measured as elapsed time, so a wrong phone clock does not matter.) |
| `401` | Stop syncing, ask the user to sign in again; the outbox stays. If a **different** user signs in, they get a separate local database (assumption A11). |
| `403` (device ID belongs to another user) | Make a new `device_id` and try once more. |
| `409 dataset_changed` | The server database was reset or replaced (for example the move from PGlite to Supabase). Sync stops and the user chooses: **upload this phone's data** (every local row is sent as a create; meant for a fresh, empty server) or **download fresh** (local data wiped and pulled from 0; any unsynced changes are listed first). |
| `409 resync_required` | Push the outbox, then download fresh. |
| `426 upgrade_required` | Ask the user to update the app. Saving offline keeps working; sync waits. |
| `409 server_too_old` | The app is newer than the server (its `schema_version` is above the server's). Show "The server needs an update"; saving offline keeps working; sync waits. (Added 2026-12-22, Garp's review N7.) |
| `400`, `413` | A bug. Log it, show "Sync problem", keep all data. |

**As built (stage 4, 2026-12-23).** `SCHEMA_VERSION` is 2 since
`wallets.account_number` was added (an M field like the other wallet
fields, so two devices changing it at once give an `edit_edit` sync
issue). The server still accepts apps at version 1 (`MIN_SCHEMA_VERSION`
stays 1): they create wallets without the field (it defaults to null) and
ignore it on pull (tests in `apps/mobile/test/stage4-wallet-number.test.ts`).

**As built (stage 5, 2026-12-23).** `SCHEMA_VERSION` is 3:
`transactions.cost_minor` (an M field) and the new entity
`spending_limits`. Unlike the wallet number, an app that does not know the
cost would silently show wrong balances (it would drop the field on pull
and count an expense of ₱100 with a ₱5 cost as ₱100), and could not keep
a cost on an edit. So the server now refuses versions 1 and 2 with
`426 upgrade_required`: `OLDEST_SAFE_SCHEMA_VERSION` (3, in
`packages/shared` `sync/protocol.ts`) is a floor that `MIN_SCHEMA_VERSION`
can raise but never lower (`apps/api/src/config.ts`), so an older `.env`
that still says 1 does not let them in. The phone already shows "This app
version is too old for the server. Please update the app. Saving offline
keeps working."; the web page shows "This page is older than the API.
Reload the page (Ctrl+F5), then try again." An old phone keeps its outbox
and pushes it after the update. Tests: `apps/api/test/stage5.test.ts` ("the version floor") and
`apps/web/test/stage5-web.test.ts`.

**As built (2026-12-28).** `SCHEMA_VERSION` and
`OLDEST_SAFE_SCHEMA_VERSION` are both 4: `transactions.title` and
`transactions.items` (both M fields; server migration `0007_title_items`,
phone migration `0003_title_items`; `02-schema.md` section 4.10). An app
below 4 would drop the title and the items on pull, and its next edit of
the amount would no longer match the items, so it gets
`426 upgrade_required` ("Please update the app"), like versions 1 and 2. Its
unsynced changes wait on the phone and go out after the update: a create
without the two fields gets null for both (`CREATE_DEFAULTS`), and a
delete or update without them in its `expect` is read as expecting null
(`withAddedFieldDefaults`, section 9, "Field groups").

**Stage 5, also:**
- **Deleting a stash** deletes its movements first, then the stash (on the
  phone in the outbox order, on the web in steps), so the server's
  `has_children` rule never trips. The web first reads the stash and its
  movements again: if they are not the ones the page shows (changed or
  added on another device), nothing is deleted; if a later step fails, it
  brings back the movements it deleted (`apps/web/src/lib/parentDelete.ts`,
  shared with the loan delete).
- **An old phone's outbox** after the update (garp-stage5 S2): a create
  sent without `cost_minor` gets the default 0 (`CREATE_DEFAULTS`). A
  transaction delete expects every meaning field the phone knew when it
  queued it, so one queued on a stage 4 phone has no `cost_minor` in its
  `expect` (and `sent_body` keeps it that way). The server reads the
  missing value as 0, the only cost that phone ever saw
  (`withAddedFieldDefaults` in `apps/api/src/sync/push.ts`): applied while
  the cost is still 0, `delete_edited` if another device set one. A stage 5
  delete always sends the field and is checked as before. Updates need
  nothing: their `expect` holds only the fields they change.
- **"Upload this phone's data"** (after a server reset) queues every table,
  the spending limits too, parents first (`UPLOAD_ORDER` in
  `apps/mobile/src/sync/reset.ts`, garp-stage5 S1).
- **Paging** (`GET /api/transactions`): newest first by
  `(occurred_on, created_at, id)`; `after=<occurred_on>|<created_at>|<id>`
  of the last row gives the next page. `created_at` is compared at
  millisecond precision (`date_trunc`), the precision the JSON carries, so
  no row is skipped or repeated between pages. The web reads every page
  (pages of 1000) and shows 50 at a time; filters, search and totals use
  every match. (Since 2026-12-26 the Transactions tab shows the latest 20,
  and the All transactions page shows 50 at a time.)
- **Signing up again** (`POST /auth/register` for an email whose sign-up
  still waits for its code): only the PC that runs the API may replace it
  while the code works (unused, tries left, not expired); other devices get
  `409 signup_waiting` with the minutes left. The check runs under the row
  lock, so two sign-ups at once cannot both pass.

**Wrong-clock warning.** Every response carries `server_time`. If the phone
clock is more than an hour off, the app shows a soft warning, because new
entries take today's date from the phone clock. Sync itself does not care.

**As built (stage 3, 2026-12-22), `apps/mobile`.**
- `src/repo/outbox.ts` writes each row and its outbox entry in one SQLite
  transaction with the section 3 rules (merge into an unsent update,
  nothing added after an unsent create, the delete shortcut, restore). A
  delete with live children is refused on the phone too (rule 9).
  Deleting a loan queues its entry deletes first; deleting a category
  moves its transactions first (same as the web).
- `src/sync/push.ts` builds the batch (one entry per row, at most 100,
  deferred ones skipped for the run; the batch ends at the first later entry
  of a row already in it, so nothing overtakes that entry: a loan's delete
  never goes ahead of the delete of an entry whose create is unconfirmed;
  since 2026-12-28 also at most about 512 KB of JSON, `PUSH_BYTE_BUDGET`,
  section 4), freezes it before the call, and
  applies the answers in one transaction. `src/sync/pull.ts` applies a
  page and its cursor in one transaction. While a row has pending
  entries, a server copy keeps its pending fields and its `updated_at`.
  A push answer at the same revision the phone already has is copied
  again (a conflict or refusal must replace the phone's own change); a
  pull skips it, as above.
- `src/sync/engine.ts`: one sync at a time, push then pull, back-off 5 s,
  15 s, 1 min, 5 min, then 15 min (elapsed clock), and every row of the
  table above. `409 resync_required` downloads fresh on its own when the
  outbox is empty after the push and no sync issue is open (an open issue
  holds the user's change, or a record the server never had); otherwise the
  user chooses in Settings: resolve the issues and tap Sync now (a forced
  sync runs after resync_required, sends what is left and then downloads
  fresh on its own), or download fresh at once (the open issues are listed
  among the changes that would be lost).
- "Upload this phone's data" also covers the default categories: the new
  server makes them at sign-in (same IDs), so their creates come back
  unchanged; one this phone renamed, archived or deleted gets an update or
  delete that expects the default values, so the server takes this phone's
  version.
- A record whose create the server refused (held in Sync issues) cannot get
  new links (a new transaction on that wallet, an edit that moves one onto
  it): the phone refuses the save until the user picks Try again or Discard,
  so Discard never leaves a child pointing at nothing.
- **Fix round (2026-12-23, Garp's stage 3 review).** M1: an edit sheet
  keeps the row it opened with (`useOpened` in `src/screens/common.tsx`),
  and `updateLocal(..., base)` sends only the fields the user changed
  against that row, expecting its values (like the web's `buildUpdate`). A
  change pulled from another device while the sheet was open is not written
  back; the same field changed on both devices comes back as `edit_edit`.
  Fields checked together (a transaction's kind, wallets and category; a
  movement's kind, stash and wallet; a loan's direction, wallet and currency;
  an entry's kind, loan and wallet) go out together, as the form shows them,
  when one of them changes.
  S1: `buildBatch` takes the queued create of a new row ahead of a change
  that links to it (an edit folded into an older entry, or an unsent create
  that now points at a newer wallet or category), so the server never sees
  the link first. S2: each sign-in is a `PhoneSession`
  (`src/state/session.ts`) with its own token; `stop()` (sign-out, another
  user, a new address) ends its engine for good: no new request, a late
  answer is dropped (a push replays from its frozen body later), no sign-out
  callback. A new address is checked (`/health`) and asks for a new
  sign-in. S3: a sync issue lists every field of the held change, the
  clashing ones marked, because the second choice drops all of it.
  `dataset_changed` waits for "Upload this phone's data" or "Download
  fresh" (Settings), even for the Sync button.
- `src/state/scheduler.ts` runs it at app start, on return to the
  foreground, when NetInfo reports the connection back, 3 s after the
  last save, every 60 s, and when a back-off wait ends. NetInfo's own
  internet check is switched off (the API is on the local network; the
  app pings no outside host). Not built: the background task (best
  effort, needs more than Expo Go).
- Sync issues (`src/sync/resolve.ts`, `src/screens/SyncIssues.tsx`): the
  same choices as the web; "Keep this phone's", "Restore with my
  changes", "Delete anyway" and "Archive it instead" are normal new local
  saves made from the row as the server has it now. A refused change
  offers "Try again" (queue the held changes again; a refused create
  sends the row as it is now, so the user can fix it first) and "Discard".
- Tests (`apps/mobile/test`): the section 3 rules, every result type,
  E1 to E3, deferred and refused changes, 401/403/426/409, and the
  section 15 simulation (two phones, random offline edits, three fixed
  seeds; `NAMI_SIM_SEEDS=40` runs 40). It found two real problems that
  are fixed: the copy after a conflict at the same revision, and
  `updated_at` drifting on one phone.

---

## 14. Worked examples

Starting point unless stated: transaction **T**, an expense of ₱100.00
(`amount_minor 10000`), note "lunch", `server_seq 1037`. The phone has it
synced (`synced_seq 1037`).

(Since 2026-12-28 every amount change below also carries `items`, `null`
for T, in its `set` and `expect`, because the amount and the items are one
group (section 9). The steps leave it out.)

### E1. The same transaction edited on the phone and on the web while the phone is offline

The web is online-only (`01-structure.md`), so "offline" here is the phone.

**(a) Different fields.**
1. Phone (offline): note changed to "lunch + coffee". Outbox:
   `update`, `fields [note]`, `expect {note: "lunch"}`.
2. Web: amount changed to ₱130.00. Push: `expect {amount_minor: 10000}`,
   server has 10000: **applied**, `server_seq 1050`.
3. Phone back online, pushes. Server: `note` is still "lunch" = expect:
   **applied**, `server_seq 1051`, row = ₱130.00, "lunch + coffee". The phone
   copies the row in (`synced_seq 1051`).
4. Phone pulls: T comes with 1051, already have it, skipped.
5. Result everywhere: ₱130.00, "lunch + coffee". **No conflict; both edits
   kept.**

**(b) Same field.**
1. Phone (offline): amount ₱120.00, `expect {amount_minor: 10000}`.
2. Web: amount ₱130.00: applied (1050).
3. Phone pushes. Server has 13000: not the expected 10000, not the wanted
   12000: **conflict** `edit_edit [amount_minor]`. Nothing written.
4. Phone: T shows ₱130.00 with "Needs review"; the conflict holds
   mine = ₱120.00, theirs = ₱130.00. Totals match the web.
5. The user taps "Keep this phone's": new update `{amount_minor: 12000}`,
   `expect {amount_minor: 13000}` → applied (1060). The web shows ₱120.00 on
   its next refresh.
6. If both had typed ₱120.00: `unchanged`, no conflict.

If the web loses its connection, its save fails visibly and nothing is
queued there. (A future web cache would follow the phone's rules exactly.)

### E2. Delete on one device, edit on the other

**(a) Phone deletes (offline); web edits the amount first.**
1. Web: ₱130.00, applied (1050).
2. Phone pushes the delete with `expect {…, amount_minor: 10000, …}`. Server
   has 13000: **conflict** `delete_edited`.
3. Phone: T comes back (not deleted, ₱130.00) with "Changed on another
   device after you deleted it": **Delete anyway** (new delete, expecting
   13000) or **Keep it**.

**(b) Web deletes first; phone edits (offline).**
1. Web delete: applied (1050).
2. Phone pushes `update amount 12000, expect 10000`. Row is deleted on the
   server: **conflict** `edit_deleted`.
3. Phone: T disappears from lists (server state), Sync issues shows "Deleted
   on another device after you edited it": **Restore with my changes**
   (`set {deleted_at: null, amount_minor: 12000}`,
   `expect {deleted_at: set, amount_minor: 10000}` → applied) or **Leave it
   deleted**.

**(c) Both delete:** the second delete is `unchanged`. No conflict.

### E3. A push retried after a timeout

1. Phone pushes a batch with mutation **M1**: create expense **E**, ₱250.00.
2. Server commits: row E (`server_seq 1070`) and `sync_mutations (M1, applied)`.
3. The answer is lost (Wi-Fi drops). Phone times out after 20 s. M1 stays in
   the outbox, `attempts 1`, `sent_body` frozen.
4. Meanwhile the user adds a note to E. M1 is frozen, so this becomes a new
   entry **M2**: `update [note]`, `expect {note: null}`.
5. Next sync: the batch takes only M1 (one per row). Server finds M1 in the
   log: `applied`, `"replayed": true`, current row (1070). Phone removes M1,
   `synced_seq 1070`.
6. Next batch: M2: applied (1071).
7. Result: **one** row E, with the note. Never two rows.

Variants:
- The request never reached the server: M1 is simply processed normally the
  second time.
- The phone was off for 45 days and the log line for M1 was cleaned up: M1 is
  a create and E exists: `unchanged`. Still one row.

### E4. A phone with a wrong clock

The phone's clock is two years behind after a reset.

| Thing | Effect |
|---|---|
| New entry's default date | "today" by the phone clock, so two years ago. **The one visible effect.** The wrong-clock warning (section 13) tells the user; they can fix the clock or pick the date. |
| `created_at`, `updated_at`, `deleted_at` values | Wrong, but display only. |
| UUID v7 time part | Old, but the ID is still unique (74 random bits). Nothing reads the time part. |
| Push | Not affected: decided by `expect` values and arrival order. |
| Pull | Not affected: the cursor is `server_seq`. The phone gets exactly what is new. |
| Conflicts | Not affected. With "last write wins by `updated_at`", this phone's edits would always lose (or, with a clock in the future, always win). Nami never compares device times. |

### E5. Two devices add repayments to the same loan while offline

Loan **L**: lent ₱5,000.00 to "Neighbor", no entries yet. Two phones (A and
B) both have it synced, then both go offline.

1. Phone A: payment ₱1,000.00 into Cash (`loan_entries` row, new UUID).
2. Phone B: payment ₱1,000.00 into GCash (another row, another UUID).
3. A comes online: create **applied** (1080). B comes online: create
   **applied** (1081). L itself was not edited, so there is nothing to
   compare.
4. After both pull: outstanding = 5,000 − 1,000 − 1,000 = **₱3,000.00 on
   every device**; Cash +₱1,000, GCash +₱1,000.
5. If it was really the same ₱1,000 recorded twice, the app shows "possible
   duplicate" (same loan, same amount, same day, different devices); the
   user deletes one. Never deleted automatically.
6. If the payments together exceed what was owed: "overpaid by ₱X" warning,
   not a block.

If the outstanding amount were stored on the loan, both phones would write
₱4,000.00 and one repayment would vanish from the balance. That is why totals
are computed (`02-schema.md`, section 6).

### E6. A repayment arriving before its loan

**On a new phone (pull):** the loan was created (seq 5), a payment was added
(6), the loan was renamed later (7). Page 1 ends at 6, so the payment
arrives first and is stored. The balance view joins to the loan, so the
payment does not count yet. Page 2 brings the loan; the totals are right.
There is no foreign key error because the phone has no foreign key
constraints.

**On push:** a loan and its payment created offline are outbox entries 1
and 2, sent in that order in the same batch: both applied. If the loan's
create were rejected, the payment would come back `deferred`, and the phone
moves it into the loan's conflict so the user fixes the loan once.

---

## 15. Tests to write first (when coding starts)

| Test | Where | Proves |
|---|---|---|
| `decide()` table: every row of the section 9 table | `packages/shared`, Vitest | the conflict rule |
| Pull merge: pending fields kept, others taken | `packages/shared` | no local edit is overwritten |
| Ledger formulas give the same totals in any order of entries | `packages/shared` | balance rule |
| Push the same batch twice; push after the log is cleaned | API + in-memory PGlite | idempotency |
| `server_seq` always increases per user; unique per table | API + in-memory PGlite | cursor basics |
| Paged pull equals one full read | API + in-memory PGlite | no row skipped by paging |
| Two simulated phones, random offline edits, then sync both | Node simulation with the real API and PGlite | after syncing, both phones equal the server and all totals match |
| Two concurrent pushes for one user, pull in between | **needs a real PostgreSQL** (PGlite has one connection) | the commit-order guarantee in section 8; run later against a local or hosted development database, never production |
