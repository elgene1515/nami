// The push/pull wire protocol (03-sync.md, sections 5 and 7).
import { z } from 'zod';
import { ENTITIES, zUuid, type Entity, type WireRow } from '../entities';
import { MUTATION_OPS } from './merge';

/**
 * Bumped on every change to the synced tables (02-schema.md, section 8). 2 since
 * stage 4 (wallets.account_number); 3 since stage 5 (transactions.cost_minor and
 * the spending_limits table); 4 since the title and item rows of a transaction
 * (transactions.title and transactions.items, 2026-12-28).
 */
export const SCHEMA_VERSION = 4;
/**
 * The oldest app version the server serves, whatever MIN_SCHEMA_VERSION says
 * (stage 5; raised to 4 on 2026-12-28). An app below 3 would drop the cost of
 * every transaction it pulls; an app below 4 would drop the title and items,
 * and its next edit of the amount would no longer match the items. Either way
 * it gets 426 upgrade_required ("Please update the app") instead; its unsynced
 * changes wait on the phone and go out after the update (apps/api/src/sync/push.ts,
 * withAddedFieldDefaults).
 */
export const OLDEST_SAFE_SCHEMA_VERSION = 4;
export const MAX_BATCH = 100;
export const DEFAULT_PULL_LIMIT = 500;
export const MAX_PULL_LIMIT = 1000;
export const PLATFORMS = ['android', 'ios', 'web'] as const;
export type Platform = (typeof PLATFORMS)[number];

export const PushMutationSchema = z
  .object({
    mutation_id: zUuid,
    entity: z.enum(ENTITIES),
    op: z.enum(MUTATION_OPS),
    id: zUuid,
    set: z.record(z.string(), z.unknown()),
    expect: z.record(z.string(), z.unknown()).nullable(),
  })
  .strict();
export type PushMutation = z.infer<typeof PushMutationSchema>;

export const PushRequestSchema = z
  .object({
    device_id: zUuid,
    platform: z.enum(PLATFORMS),
    dataset_id: z.string().max(64).nullable().optional(),
    schema_version: z.number().int().min(0),
    mutations: z.array(PushMutationSchema).max(MAX_BATCH),
  })
  .strict();
export type PushRequest = z.infer<typeof PushRequestSchema>;

export const PullQuerySchema = z.object({
  cursor: z.coerce.number().int().min(0).default(0),
  limit: z.coerce.number().int().min(1).max(MAX_PULL_LIMIT).default(DEFAULT_PULL_LIMIT),
  device_id: zUuid,
  platform: z.enum(PLATFORMS),
  dataset_id: z.string().max(64).optional(),
  schema_version: z.coerce.number().int().min(0),
});
export type PullQuery = z.infer<typeof PullQuerySchema>;

export type PushStatus = 'applied' | 'unchanged' | 'conflict' | 'deferred' | 'rejected';

export type ServerRow = WireRow & { server_seq: number };

export interface PushResult {
  mutation_id: string;
  status: PushStatus;
  /** conflict: edit_edit | edit_deleted | delete_edited | has_children; deferred: parent_missing | row_missing; rejected: validation | rule | forbidden */
  reason?: string;
  fields?: string[];
  message?: string;
  /** The server's current row, when it has one. */
  row?: ServerRow | null;
  replayed?: true;
  restored?: Array<{ entity: Entity; id: string }>;
  parent?: { entity: Entity; id: string };
}

export interface PushResponse {
  server_time: string;
  dataset_id: string;
  results: PushResult[];
}

export interface PullChange {
  entity: Entity;
  row: ServerRow;
}

export interface PullResponse {
  changes: PullChange[];
  cursor: number;
  has_more: boolean;
  server_time: string;
  dataset_id: string;
}

export type ErrorCode =
  | 'unauthorized'
  | 'forbidden_device'
  // A web page of a site not in the API's CORS list (garp-stage4 RN2); the apps never get it.
  | 'forbidden_origin'
  | 'dataset_changed'
  | 'resync_required'
  | 'upgrade_required'
  | 'server_too_old'
  | 'total_too_large'
  | 'bad_request'
  | 'not_found'
  | 'too_large'
  | 'internal'
  // Accounts (stage 4, part B)
  | 'email_taken'
  | 'username_taken'
  | 'not_verified'
  | 'not_registered'
  | 'bad_credentials'
  | 'locked'
  | 'pin_locked'
  | 'code_wrong'
  | 'code_expired'
  // Stage 5 (option A): a sign-up again from another device while the code still works.
  | 'signup_waiting'
  | 'too_many'
  | 'email_failed';

export interface ErrorBody {
  error: ErrorCode;
  message: string;
  details?: string[];
}
